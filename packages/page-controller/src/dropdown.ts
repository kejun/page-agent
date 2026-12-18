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

const unavailable =
	':disabled, [disabled], [inert], [hidden], [aria-disabled="true"], [aria-hidden="true"]'

/** A label and its own native toggle can be indexed separately. Never
 * substitute a different input, including one named by a mismatched for=. */
function ownsCheckable(element: HTMLElement, hit: Element): boolean {
	if (!hit.matches('input[type="checkbox"], input[type="radio"]')) return false
	const label = hit.closest('label')
	return !!(
		label &&
		(element === hit || element === label) &&
		label.control === hit &&
		!hit.closest(unavailable) &&
		[hit, label].every(
			(part) =>
				!part.matches('[data-page-agent-not-interactive], [contenteditable]') &&
				(!part.hasAttribute('role') || part.getAttribute('role') === hit.getAttribute('type'))
		) &&
		label.querySelectorAll(separateAction).length === 1
	)
}

function painted(color: string): boolean {
	return !!color && color !== 'transparent' && !/^rgba\(.*,\s*0\)$|\/\s*0%?\)$/.test(color)
}

/** A styled toggle puts its transparent input on top of a painted box.
 * The box may be a sibling (Ant 4/5) or the wrapper itself (Ant 6). Keep
 * the original hit for dispatch and require the same point on every check. */
export function isVisibleCheckable(
	element: HTMLElement,
	hit: Element,
	x: number,
	y: number
): boolean {
	if (!ownsCheckable(element, hit)) return false
	const view = hit.ownerDocument.defaultView
	if (
		!view ||
		view.getComputedStyle(hit).opacity !== '0' ||
		!hit.checkVisibility({ checkVisibilityCSS: true })
	)
		return false

	return [hit.nextElementSibling, hit.parentElement].some((box) => {
		if (
			!box ||
			box.matches('label, [hidden]') ||
			!box.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
		)
			return false
		const rect = box.getBoundingClientRect()
		if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) return false
		const style = view.getComputedStyle(box)
		return (
			parseFloat(style.borderTopWidth) > 0 &&
			(painted(style.borderTopColor) || painted(style.backgroundColor))
		)
	})
}

/** Some widgets repeat the same action on the only child. Require the
 * identity of the action to agree, not just a matching ARIA role. */
function sharesButton(element: HTMLElement, action: Element): boolean {
	if (
		!action.matches('[role="button"]') ||
		action.parentElement !== element ||
		element.childElementCount !== 1 ||
		action.closest(unavailable) ||
		action.matches('[contenteditable], [onclick], [data-page-agent-not-interactive]') ||
		element.querySelectorAll(separateAction).length !== 1
	)
		return false

	// A non-focusable SVG icon can repeat its owner's accessible name.
	if (element.matches('button, [role="button"]') && action.matches('span:not([tabindex])')) {
		const name = element.getAttribute('aria-label')?.trim().toLowerCase()
		return (
			!!name &&
			name === action.getAttribute('aria-label')?.trim().toLowerCase() &&
			!element.textContent?.trim() &&
			!(action as HTMLElement).onclick &&
			action.childElementCount === 1 &&
			!!action.firstElementChild?.matches('svg[aria-hidden="true"][focusable="false"]')
		)
	}

	// Confirm a numbered item against the current page's localized label.
	if (
		!element.matches('li[title]:not([role])') ||
		!action.matches('a:not([href])[tabindex="0"]') ||
		!/^\d+$/.test(element.title) ||
		element.textContent?.trim() !== element.title ||
		action.textContent?.trim() !== element.title
	)
		return false
	const current = element.parentElement?.querySelector(
		':scope > li > a[aria-current="page"][aria-label]'
	)
	const name = current?.getAttribute('aria-label')
	return (
		!!name &&
		/\d/.test(name) &&
		action.getAttribute('aria-label') === name.replace(/\d+/, element.title)
	)
}

export function guardNestedAction(element: HTMLElement, hit: Element): void {
	const action = hit.closest(separateAction)
	if (action && action !== element && element.contains(action)) {
		if (ownsCheckable(element, hit) || sharesButton(element, action)) return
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
