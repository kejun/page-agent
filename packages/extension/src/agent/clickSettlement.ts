// A short quiet period after a visible update. Allow more time for the first
// change, but don't let live widgets hold the agent indefinitely.
const QUIET_MS = 80
const FIRST_CHANGE_MS = 220
const MAX_WAIT_MS = 500

// Ant Design's virtual list puts the option roles on hidden accessibility replicas.
const MENU_CHOICE =
	'[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [aria-selected][class*="-select-item-option"], .ant-select-item-option, .ant-dropdown-menu-item'

function visibleDialogs(): Set<Element> {
	const visible = new Set<Element>()
	// Dialogs often mount through a portal outside the clicked control's subtree.
	for (const dialog of document.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"]')) {
		if (
			dialog.closest('[hidden], [inert], [aria-hidden="true"], dialog:not([open])') ||
			!dialog.checkVisibility({ opacityProperty: true, visibilityProperty: true })
		)
			continue
		const rect = dialog.getBoundingClientRect()
		if (
			rect.width > 0 &&
			rect.height > 0 &&
			rect.right > 0 &&
			rect.bottom > 0 &&
			rect.left < window.innerWidth &&
			rect.top < window.innerHeight
		)
			visible.add(dialog)
	}
	return visible
}

/** Capture the outcome of one click. Normal mode already waits in PageController. */
export async function withClickSettlement<T extends { success: boolean; message: string }>(
	click: () => Promise<T>,
	fastClicks = true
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

	let copyControl = false
	let dialogsBefore: Set<Element> | undefined
	const observer = fastClicks ? new MutationObserver(onChange) : undefined
	function observeTarget(event: MouseEvent): void {
		const path = event.composedPath()
		if (path.some((node) => node instanceof Element && node.matches(MENU_CHOICE))) {
			dialogsBefore = visibleDialogs()
		}
		// Recognizing a control only enables a local review offer. It does not
		// establish that the clipboard changed or authorize a clipboard read.
		const button = path.find(
			(node): node is HTMLElement =>
				node instanceof HTMLElement && node.matches('button, [role="button"], [role="menuitem"], a')
		)
		if (button) {
			const label = button.getAttribute('aria-label') || button.title || button.innerText || ''
			copyControl = /^(?:copy(?:\b|$)|复制|複製|拷贝|コピー|copier\b|copiar\b|kopieren\b)/i.test(
				label.trim()
			)
		}
		const target = path[0]
		if (!observer || !(target instanceof Element)) return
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
	if (fastClicks) {
		window.addEventListener('pagehide', finish)
		window.addEventListener('hashchange', onChange)
		window.addEventListener('popstate', onChange)
	}
	try {
		const result = await click()
		if (!result.success) return result
		if (fastClicks) {
			deadline = window.setTimeout(finish, MAX_WAIT_MS)
			schedule(changed ? QUIET_MS : FIRST_CHANGE_MS)
			await settled
		}
		if (copyControl)
			return {
				...result,
				copyControl: true,
				message:
					result.message + ' Copy control clicked. No clipboard content was read or verified.',
			}
		if (!dialogsBefore) return result
		// A click dispatch cannot establish the user's intent or the identity of a new dialog.
		const previous = dialogsBefore
		const opened = [...visibleDialogs()].some((dialog) => !previous.has(dialog))
		const observation = opened
			? 'New visible dialog observed. Verify its contents in the next page state.'
			: 'No new visible dialog observed yet. Check the next page state before retrying.'
		return { ...result, message: result.message + ' ' + observation }
	} finally {
		observer?.disconnect()
		window.clearTimeout(quietTimer)
		window.clearTimeout(deadline)
		window.removeEventListener('click', observeTarget, true)
		window.removeEventListener('pagehide', finish)
		window.removeEventListener('hashchange', onChange)
		window.removeEventListener('popstate', onChange)
	}
}
