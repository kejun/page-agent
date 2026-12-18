import type { BrowserState } from '@page-agent/page-controller'

export const repeatWarning =
	'❌ Repeated action blocked before dispatch. Inspect the latest state and choose a different approach or report the blocker.'
export const pageChanged =
	'❌ Page changed after observation. No action was performed. Locate the target again in the latest browser state.'
export const invalidIndexPrefix = '❌ Invalid control index'
export const invalidIndexStopped =
	'Repeated invalid control indexes. Check that the target is visible before trying again.'
export const pageChangedStopped =
	'Page changed repeatedly before the action. Wait for the page to settle and try again.'
export const loopStopped =
	'Repeated actions without progress. Check the current page before trying again.'

export function wasBlocked(output: string): boolean {
	return output === repeatWarning || output === pageChanged || output.startsWith(invalidIndexPrefix)
}

interface Attempt {
	state: string
	position: number
	action: string
	argument?: string | boolean
}

// input_text can also press the indexed field to focus it.
function canPress(action: string) {
	return action === 'click_element' || action === 'input_text'
}

// Compare positions only within identical observations. A new index or a
// disappearing "*" does not mean progress. Keep visible values, order, ARIA
// attributes and scroll offsets, so actual changes allow the next action.
export class ActionGuard {
	private state?: string
	private indexes: number[] = []
	private controls: string[] = []
	private scope = ''
	private uncertain = new Set<string>()
	private attempts: Attempt[] = []
	private blocked = 0
	private misses = 0
	private lastMiss?: 'page' | 'index'
	private pending?: Attempt

	// The model sees this only next to the current observation, never as a
	// reusable list in history. Avoid repeating a large list on dense pages.
	get recoveryHint(): string {
		if (this.lastMiss !== 'index') return ''
		const allowed =
			this.indexes.length > 64
				? 'use only numbers on the matching indexed controls below'
				: this.indexes.join(', ') || 'none'
		return 'Valid control indexes: ' + allowed + '. Match the label and context. Do not guess.\n'
	}

	observe(tabId: number, page: BrowserState, keys: number[]): string | undefined {
		// Changing text, tab metadata and new URLs do not prove that an action
		// was dispatched. Bound rejected proposals independently of state churn.
		if (this.misses >= 2) {
			throw new Error(this.lastMiss === 'page' ? pageChangedStopped : invalidIndexStopped)
		}
		this.indexes = []
		this.controls = []
		this.scope = JSON.stringify([tabId, page.url])
		const actual = new Set(keys)
		const content = page.content.replace(
			/^([ \t]*)\*?\[(\d+)\](<[^\n]*)/gm,
			(line, indent, id, control) => {
				if (!actual.has(Number(id))) return line
				this.indexes.push(Number(id))
				this.controls.push(control)
				return indent + '[]' + control
			}
		)
		const state = JSON.stringify([tabId, page.url, page.title, page.header, content, page.footer])
		if (state !== this.state) this.blocked = 0
		this.state = state
		// Allow a delayed page update to arrive before giving up. Throw outside
		// the tool call so model transport retries cannot replay the action.
		if (this.blocked >= 2) throw new Error(loopStopped)
		const tried = this.attempts.findLast((entry) => entry.state === state)
		if (!tried || this.blocked) return
		const target = tried.position < 0 ? 'the document' : '[' + this.indexes[tried.position] + ']'
		return `The page matches an earlier state in which you tried ${target}. Check the result and take a different route if needed.`
	}

	rejectPageChange(): string {
		this.lastMiss = 'page'
		this.misses++
		this.pending = undefined
		return pageChanged
	}

	/** A warning prevents dispatch. No action is automatically retried. */
	before(tabId: number, url: string, action: string, payload: unknown[]): string | undefined {
		if (!this.state) return
		if (JSON.stringify([tabId, url]) !== this.scope) return this.rejectPageChange()
		const scroll = action === 'scroll' || action === 'scroll_horizontally'
		const options = payload[0] as { index?: number; down?: boolean; right?: boolean }
		const index = scroll ? options.index : payload[0]
		const position = index === undefined ? -1 : this.indexes.indexOf(Number(index))
		// An unknown container must never turn into a page-level scroll.
		if (
			index !== undefined &&
			(position === -1 || this.indexes.lastIndexOf(Number(index)) !== position)
		) {
			this.misses++
			this.lastMiss = 'index'
			return `${invalidIndexPrefix} [${Number(index)}]. No action was performed. Reidentify the control in the latest browser state.`
		}
		const argument = scroll
			? (options.down ?? options.right)
			: typeof payload[1] === 'string'
				? payload[1]
				: undefined
		const last = this.attempts.findLast(
			(entry) =>
				entry.state === this.state && entry.position === position && entry.action === action
		)
		if (
			(last && last.argument === argument) ||
			(canPress(action) && this.uncertain.has(this.scope + this.controls[position]))
		) {
			this.blocked++
			return repeatWarning
		}
		this.pending = { state: this.state, position, action, argument }
	}

	// There is at most one in-flight action. Lost replies can mean a page
	// handled a press, even if an unrelated label or timestamp then changes.
	after(message: string | undefined): void {
		const last = this.pending
		if (!last) return
		this.pending = undefined
		this.blocked = this.misses = 0
		this.lastMiss = undefined
		this.attempts.push(last)
		// Only keep the last few local DOM attempts, never a persistent trace.
		if (this.attempts.length > 6) this.attempts.shift()
		if (canPress(last.action) && !message) {
			this.uncertain.add(this.scope + this.controls[last.position])
		}
		// Document scrollX is not in every snapshot. Accept actual movement
		// even when a wide table has identical text over multiple viewports.
		if (last.action === 'scroll_horizontally' || last.action === 'scroll') {
			const moved = /Scrolled (?:page|container \([^)]+\))(?: horizontally)? by (-?[\d.]+)px/u.exec(
				message ?? ''
			)
			if (moved && Number(moved[1])) this.attempts.pop()
		}
	}
}
