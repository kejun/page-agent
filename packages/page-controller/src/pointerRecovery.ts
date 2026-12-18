import { waitFor } from './utils'

export interface MouseRecovery {
	isCurrent(): boolean
	activate(
		failures: number,
		check: (stage: 'move' | 'press') => Promise<{ x: number; y: number }>
	): Promise<void>
}

// Keep identity local to a single action. A recycled DOM node can point to a
// different row even when its rectangle and the URL did not change.
function identity(node: HTMLElement): string {
	return JSON.stringify([
		node.id,
		node.getAttribute('role'),
		node.getAttribute('aria-label'),
		node.getAttribute('href'),
		node.getAttribute('type'),
		node.getAttribute('name'),
		node.getAttribute('data-action'),
		node.getAttribute('data-key'),
		node.getAttribute('data-value'),
		node.getAttribute('title'),
		node.textContent,
	])
}

function revealed(control: HTMLElement): boolean {
	if (
		!control.isConnected ||
		!control.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
	)
		return false
	const rect = control.getBoundingClientRect()
	if (rect.width < 2 || rect.height < 2) return false
	return control.contains(
		control.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
	)
}

/**
 * Count failed local resolutions for one target at a stable hit point. Never
 * repeat a press, including a press caused by the page's own hover handlers.
 * A trusted move is followed by a fresh visibility and hit check before press.
 */
export async function recoverPointer(
	recovery: MouseRecovery,
	indexed: HTMLElement,
	point: { x: number; y: number },
	hover: () => void,
	validate: () => boolean,
	reveal: HTMLElement | null
): Promise<'synthetic' | 'native'> {
	const doc = indexed.ownerDocument
	const original = identity(indexed)
	const parent = indexed.parentElement
	const { x, y } = point
	const check = () => {
		if (
			!recovery.isCurrent() ||
			!indexed.isConnected ||
			indexed.parentElement !== parent ||
			identity(indexed) !== original ||
			(reveal && !reveal.isConnected)
		) {
			throw Error('Click target changed during recovery. Check the page before retrying.')
		}
		return validate() && (!reveal || revealed(reveal))
	}
	// Give JS hover handlers time to settle. An already visible control takes
	// the standard path without consuming this budget.
	let failures = 0
	for (const delays of [[0.016, 0.032, 0.064, 0.1], [0.064], [0.096]]) {
		if (check()) return 'synthetic'
		hover()
		for (const delay of delays) {
			await waitFor(delay)
			if (check()) return 'synthetic'
		}
		failures++
	}
	if (
		doc !== document ||
		window !== window.top ||
		!Number.isFinite(x) ||
		!Number.isFinite(y) ||
		x < 0 ||
		x >= window.innerWidth ||
		y < 0 ||
		y >= window.innerHeight
	)
		throw Error('Native mouse requires the current top-level viewport.')
	// Moving the physical pointer can reveal a CSS-only target. It cannot
	// authorize hitting a replacement, a different point, or a hidden button.
	await recovery.activate(failures, async (stage) => {
		if (stage === 'move') {
			check()
		} else {
			for (const delay of [0.016, 0.032, 0.064, 0.1, 0.12]) {
				if (check()) break
				await waitFor(delay)
			}
			if (!check()) throw Error('Native mouse could not resolve the original target.')
		}
		return { x, y }
	})
	return 'native'
}
