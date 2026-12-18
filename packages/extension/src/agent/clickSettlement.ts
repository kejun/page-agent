// A short quiet period after a visible update. Allow more time for the first
// change, but don't let live widgets hold the agent indefinitely.
const QUIET_MS = 80
const FIRST_CHANGE_MS = 220
const MAX_WAIT_MS = 500

/** Run exactly one click. These signals pace observation, not business success. */
export async function withClickSettlement<T extends { success: boolean }>(
	click: () => Promise<T>
): Promise<T> {
	let changed = false
	// Install before dispatch so synchronous handlers and document exits are captured.
	let finish!: () => void
	const settled = new Promise<void>((resolve) => {
		finish = resolve
	})
	let quietTimer: number | undefined
	let deadline: number | undefined
	let control: Element | undefined
	function schedule(ms: number): void {
		window.clearTimeout(quietTimer)
		quietTimer = window.setTimeout(() => {
			// Busy controls wake us on a subsequent change or at the hard deadline.
			if (control?.isConnected && control.closest('[aria-busy="true"]')) return
			finish()
		}, ms)
	}
	function onChange(): void {
		changed = true
		if (deadline !== undefined) schedule(QUIET_MS)
	}

	const observer = new MutationObserver(onChange)
	function observeTarget(event: MouseEvent): void {
		const target = event.composedPath()[0]
		if (!(target instanceof Element)) return
		control = target
		const scope = target.closest('form, dialog, [role="dialog"]') || target.parentElement || target
		// Avoid global animation churn, including the simulator cursor.
		observer.observe(scope, {
			subtree: true,
			childList: true,
			characterData: true,
			attributeFilter: [
				'hidden',
				'open',
				'disabled',
				'aria-busy',
				'aria-expanded',
				'aria-checked',
				'aria-selected',
			],
		})
	}

	window.addEventListener('click', observeTarget, { capture: true, once: true })
	window.addEventListener('pagehide', finish)
	window.addEventListener('hashchange', onChange)
	window.addEventListener('popstate', onChange)
	try {
		const result = await click()
		if (result.success) {
			deadline = window.setTimeout(finish, MAX_WAIT_MS)
			schedule(changed ? QUIET_MS : FIRST_CHANGE_MS)
			await settled
		}
		return result
	} finally {
		observer.disconnect()
		window.clearTimeout(quietTimer)
		window.clearTimeout(deadline)
		window.removeEventListener('click', observeTarget, true)
		window.removeEventListener('pagehide', finish)
		window.removeEventListener('hashchange', onChange)
		window.removeEventListener('popstate', onChange)
	}
}
