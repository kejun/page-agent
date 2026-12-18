import type { BrowserState } from '@page-agent/page-controller'

export const repeatWarning =
	'❌ Repeated action blocked before dispatch. Inspect the latest state and choose a different approach or report the blocker.'
export const staleIndex =
	'❌ The control index is missing from the latest observation. No action was sent. Locate the control again.'
export const loopStopped =
	'Repeated actions without progress. Check the current page before trying again.'

interface Attempt {
	state: string
	position: number
	action: string
	argument?: string | boolean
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

	observe(tabId: number, page: BrowserState): string | undefined {
		this.indexes = []
		this.controls = []
		this.scope = JSON.stringify([tabId, page.url])
		const content = page.content.replace(
			/^([ \t]*)\*?\[(\d+)\](<[^\n]*)/gm,
			(_, indent, id, control) => {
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

	/** A warning prevents dispatch. No action is automatically retried. */
	before(tabId: number, url: string, action: string, payload: unknown[]): string | undefined {
		if (!this.state) return
		if (JSON.stringify([tabId, url]) !== this.scope) return staleIndex
		const scroll = action === 'scroll' || action === 'scroll_horizontally'
		const options = payload[0] as { index?: number; down?: boolean; right?: boolean }
		const index = scroll ? options.index : payload[0]
		const position = index === undefined ? -1 : this.indexes.indexOf(Number(index))
		// An unknown container must never turn into a page-level scroll.
		if (position === -1 && index !== undefined) {
			this.blocked++
			return staleIndex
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
			(action === 'click_element' && this.uncertain.has(this.scope + this.controls[position]))
		) {
			this.blocked++
			return repeatWarning
		}
		this.blocked = 0
		this.attempts.push({ state: this.state, position, action, argument })
		// Only keep the last few local DOM attempts, never a persistent trace.
		if (this.attempts.length > 6) this.attempts.shift()
	}

	// There is at most one in-flight action. Lost replies can mean a page
	// handled a press, even if an unrelated label or timestamp then changes.
	after(message: string | undefined): void {
		const last = this.attempts.at(-1)
		if (!last) return
		if (last.action === 'click_element' && !message) {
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
