// A hover hint belongs to the visible trigger. It does not grant an action
// index to the hidden control, or reveal any text from that control.
export function isSelectClear(element: HTMLElement): boolean {
	const parent = element.parentElement
	if (!parent || !element.matches('span,button')) return false
	return Array.from(element.classList).some((name) => {
		if (!name.endsWith('-select-clear')) return false
		const base = name.slice(0, name.lastIndexOf('-'))
		const inputs = parent.querySelectorAll('input[role="combobox"]')
		return (
			parent.classList.contains(base) &&
			parent.classList.contains(base + '-allow-clear') &&
			inputs.length === 1 &&
			!inputs[0].matches(':disabled,[aria-disabled="true"]')
		)
	})
}

export function hoverTarget(element: HTMLElement): HTMLElement | null {
	const spin = element.matches('input[role="spinbutton"]')
	const combo = element.matches('input[role="combobox"]')
	if (!spin && !combo && !element.matches('[class*="-input-number"],[class*="-select"]'))
		return null
	if (element.closest(':disabled,[inert],[aria-disabled="true"],[aria-hidden="true"]')) return null
	let root: HTMLElement | null = element
	for (let i = 0; root && i <= (spin || combo ? 3 : 0); i++, root = root.parentElement) {
		const base = Array.from(root.classList).find((name) => /-(?:select|input-number)$/.test(name))
		if (!base) continue
		let target: HTMLElement | null
		if (base.endsWith('-select')) {
			if (!root.classList.contains(base + '-allow-clear')) return null
			target = root.querySelector<HTMLElement>(':scope > [class*="-select-clear"]')
			if (!target || !isSelectClear(target)) return null
		} else {
			if (!root.querySelector('input[role="spinbutton"]:not(:disabled)')) return null
			const actions = Array.from(root.children).find(
				(child) =>
					child.classList.contains(base + '-actions') ||
					child.classList.contains(base + '-handler-wrap')
			)
			const buttons = actions?.querySelectorAll<HTMLElement>(':scope > [role="button"]')
			if (buttons?.length !== 2) return null
			target =
				Array.from(buttons).find((button) => !button.matches('[aria-disabled="true"],:disabled')) ??
				null
			if (!target) return null
		}
		if (typeof target.checkVisibility !== 'function') return null
		return target.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ? null : target
	}
	return null
}
