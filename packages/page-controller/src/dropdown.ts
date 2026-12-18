/** Virtualized selects put role=option on a hidden accessibility copy. The
 * rendered rows have the library's option class, sometimes without aria-selected. */
const rowSelector = [
	'[role="menuitem"]',
	'[role="menuitemcheckbox"]',
	'[role="menuitemradio"]',
	'[role="option"]',
	'.ant-select-item-option',
	'[aria-selected][class*="-select-item-option"]',
].join(',')

const separateAction = [
	'a[href]',
	'button',
	'input',
	'textarea',
	'select',
	'label',
	'summary',
	'[contenteditable]',
	'[role="link"]',
	'[role="button"]',
	'[role="switch"]',
	'[role="checkbox"]',
	'[role="radio"]',
	'[role="textbox"]',
	'[tabindex]:not([tabindex="-1"])',
	'[data-page-agent-not-interactive]',
	'[aria-disabled="true"]',
	'[inert]',
	'.ant-select-selection-item-remove',
	'.ant-select-clear',
	rowSelector,
].join(',')

function dropdownRow(element: HTMLElement): HTMLElement | null {
	return element.closest<HTMLElement>(rowSelector)
}

function identity(row: HTMLElement): string {
	return JSON.stringify([
		row.textContent,
		row.id,
		row.getAttribute('aria-label'),
		row.getAttribute('data-menu-id'),
		row.getAttribute('data-value'),
		row.getAttribute('data-key'),
		row.getAttribute('role'),
	])
}

export interface RowSnapshot {
	row: HTMLElement
	key: string
}

export function snapshotRow(element: HTMLElement): RowSnapshot | undefined {
	const row = dropdownRow(element)
	return row ? { row, key: identity(row) } : undefined
}

/** Validate at observation, pointer movement, hover and release. Never retry a click. */
export function checkRow(element: HTMLElement, snapshot: RowSnapshot): void {
	const { row, key } = snapshot
	if (!element.isConnected || dropdownRow(element) !== row || identity(row) !== key)
		throw new Error('Dropdown item changed. Observe the menu again.')
	if (
		element.closest('[inert], [aria-hidden="true"], [aria-disabled="true"], [hidden], :disabled') ||
		Array.from(row.classList).some((name) =>
			/-(?:menu-item|submenu-title|select-item-option)-disabled$/.test(name)
		)
	)
		throw new Error('Dropdown item is hidden or disabled.')
}

/** A read-only Ant Select input can be transparent by design. The visible
 * selector wrapping that exact combobox owns its mousedown handler. */
export function clickSurface(element: HTMLElement): HTMLElement {
	if (
		!element.matches('input[role="combobox"][aria-haspopup="listbox"]') ||
		element.ownerDocument.defaultView?.getComputedStyle(element).opacity !== '0'
	)
		return element
	const selector = element.closest<HTMLElement>('.ant-select-selector')
	if (!selector || selector.querySelectorAll('input[role="combobox"]').length !== 1) return element
	if (
		element.closest(
			':disabled, [inert], [aria-disabled="true"], [aria-hidden="true"], .ant-select-disabled'
		)
	)
		throw new Error('Selector is hidden or disabled.')
	return selector
}

export function guardNestedAction(element: HTMLElement, hit: Element): void {
	const action = hit.closest(separateAction)
	if (action && action !== element && element.contains(action)) {
		throw new Error('Target contains a separate control. Choose its own index.')
	}
}

/** A searchable Select can expose the same trigger twice. Only the exact
 * input under the pointer may share the surface. Never choose a sibling. */
export function selectorInput(surface: HTMLElement): HTMLInputElement | undefined {
	if (!surface.matches('div.ant-select-selector')) return
	const actions = surface.querySelectorAll<HTMLElement>(separateAction)
	if (actions.length !== 1) return
	const input = actions[0]
	if (
		!input.matches(
			'input[role="combobox"][aria-haspopup="listbox"]:not([data-page-agent-not-interactive])'
		) ||
		input.closest(
			':disabled, [inert], [hidden], [aria-hidden="true"], [aria-disabled="true"], .ant-select-disabled'
		)
	)
		return
	return input as HTMLInputElement
}

interface ClickPoint {
	x: number
	y: number
	label: HTMLElement
}

/** A menu row may span the full panel while only its inline label opens a
 * dialog. The DOM event must originate on that label to reach its handlers. */
export function dropdownPoint(element: HTMLElement, bounds: DOMRect): ClickPoint | undefined {
	const doc = element.ownerDocument
	const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT)
	let point: ClickPoint | undefined
	for (let text = walker.nextNode(); text; text = walker.nextNode()) {
		if (!text.textContent?.trim()) continue
		const label = text.parentElement
		if (!label || label.closest('svg, [hidden], [aria-hidden="true"], script, style, template'))
			continue
		if (!label.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
		guardNestedAction(element, label)
		const range = doc.createRange()
		range.selectNodeContents(text)
		const rects = Array.from(range.getClientRects())
		const rect = rects.find((r) => r.width > 0 && r.height > 0)
		if (!rect) continue
		// Distinct labels can name different actions. Never choose one arbitrarily.
		if (point && point.label !== label)
			throw new Error('Multiple labels in this item. Choose a specific control.')
		// A Range includes overflow hidden by text-overflow: ellipsis.
		const box = label.getBoundingClientRect()
		const view = doc.defaultView!
		const left = Math.max(0, rect.left, bounds.left, box.left)
		const top = Math.max(0, rect.top, bounds.top, box.top)
		const right = Math.min(view.innerWidth, rect.right, bounds.right, box.right)
		const bottom = Math.min(view.innerHeight, rect.bottom, bounds.bottom, box.bottom)
		if (left >= right || top >= bottom) throw new Error('Dropdown label is outside its item.')
		const x = (left + right) / 2
		const y = (top + bottom) / 2
		point = { x, y, label }
	}
	return point
}
