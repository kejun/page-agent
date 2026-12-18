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
	'[role="tab"]',
	'[role="treeitem"]',
	'[role="slider"]',
	'[role="spinbutton"]',
	'[role="combobox"]',
	'[role="searchbox"]',
	'[role="scrollbar"]',
	'[role="gridcell"][tabindex]',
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

export class TargetConflict extends Error {}

const normalized = (value: string | null) => value?.trim().replace(/\s+/g, ' ') || ''

/** Match the action, not just the number of descendants. Require a real
 * text label for button aliases. A form submitter, link, menu or distinct
 * command always has its own meaning, even if its title matches. */
export function equivalentChild(owner: HTMLElement): HTMLElement | undefined {
	if (
		!owner.childElementCount ||
		!owner.matches(
			'label, :is(div,span):is([role="button"],[role="textbox"],[role="searchbox"],[role="combobox"])'
		) ||
		owner.onclick ||
		owner.onpointerdown ||
		owner.onmousedown
	)
		return
	const candidates = owner.querySelectorAll<HTMLElement>(separateAction)
	if (candidates.length !== 1) return
	const child = candidates[0]
	if (child.matches('[data-page-agent-not-interactive]')) return
	for (const attribute of [
		'data-key',
		'data-value',
		'aria-controls',
		'aria-owns',
		'aria-labelledby',
	]) {
		if (
			owner.hasAttribute(attribute) &&
			child.hasAttribute(attribute) &&
			owner.getAttribute(attribute) !== child.getAttribute(attribute)
		)
			return
	}
	if (
		child.closest(unavailable + ',[aria-busy="true"],[contenteditable],.ant-btn-loading') ||
		// React roots suppress only their own index, not the entire app.
		owner.matches('[data-page-agent-not-interactive]') ||
		child.matches(
			'[href],[formaction],[formmethod],[formtarget],[popovertarget],[aria-haspopup]:not([role="combobox"])'
		) ||
		owner.matches(
			'[href],[onclick],[onmousedown],[onpointerdown],[aria-pressed],[aria-expanded]:not([role="combobox"])'
		)
	)
		return
	const name = normalized(owner.getAttribute('aria-label'))
	const childName = normalized(child.getAttribute('aria-label'))
	const text = normalized(child.textContent)
	if (
		owner.matches('div[role="button"],span[role="button"]') &&
		child.matches('button:not([role]),button[role="button"]') &&
		(child.getAttribute('type') === 'button' ||
			(!child.hasAttribute('type') && !(child as HTMLButtonElement).form)) &&
		!child.matches('[aria-pressed],[aria-expanded]') &&
		name &&
		name === text &&
		(!childName || name === childName) &&
		normalized(owner.textContent) === name
	)
		return child
	if (
		!child.matches(
			'input:not([type]),input[type=text],input[type=search],input[type=email],input[type=tel],input[type=url],textarea'
		)
	)
		return
	if (owner.matches('label') && (owner as HTMLLabelElement).control === child) return child
	if (
		!name ||
		name !== childName ||
		(normalized(owner.textContent) && normalized(owner.textContent) !== name)
	)
		return
	const role =
		child.getAttribute('role') || (child.matches('[type=search]') ? 'searchbox' : 'textbox')
	if (['combobox', 'textbox', 'searchbox'].includes(role) && role === owner.getAttribute('role'))
		return child
}

// An ineligible child may be temporarily skipped by elementFromPoint.
// A hit on the containing proxy must not be mistaken for an activation.
export function checkProxy(owner: HTMLElement, alias?: HTMLElement) {
	if (
		alias ||
		!owner.childElementCount ||
		!owner.matches('div[role="button"], span[role="button"], [role="textbox"]')
	)
		return
	if (
		owner.querySelector(
			'button,input,textarea,select,a[href],[role="link"],[role="checkbox"],[role="switch"],[role="tab"]'
		)
	)
		throw new TargetConflict('Target contains a separate control. Choose its own index.')
}

export function guardNestedAction(element: HTMLElement, hit: Element): void {
	const action = hit.closest(separateAction)
	if (action && action !== element && element.contains(action)) {
		if (
			ownsCheckable(element, hit) ||
			sharesButton(element, action) ||
			equivalentChild(element) === action
		)
			return
		throw new TargetConflict('Target contains a separate control. Choose its own index.')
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

export interface ClickPoint {
	x: number
	y: number
	label: HTMLElement
}

function visiblePoint(bounds: DOMRect, label: HTMLElement, rect: DOMRect): ClickPoint | undefined {
	const box = label.getBoundingClientRect()
	const view = label.ownerDocument.defaultView!
	const left = Math.max(0, rect.left, bounds.left, box.left)
	const top = Math.max(0, rect.top, bounds.top, box.top)
	const right = Math.min(view.innerWidth, rect.right, bounds.right, box.right)
	const bottom = Math.min(view.innerHeight, rect.bottom, bounds.bottom, box.bottom)
	if (left >= right || top >= bottom) return
	return { x: (left + right) / 2, y: (top + bottom) / 2, label }
}

export function childPoint(bounds: DOMRect, child: HTMLElement): ClickPoint {
	const point = visiblePoint(bounds, child, child.getBoundingClientRect())
	if (!point) throw new Error('Click target is not ready. Observe again.')
	return point
}

// Multiple text nodes can be one option. Keep the first visible text hit only
// when all fragments belong to one action. Inline handlers on distinct labels
// count as separate owners even without ARIA roles.
function textOwner(element: HTMLElement, label: HTMLElement) {
	for (let node: HTMLElement | null = label; node && node !== element; node = node.parentElement) {
		if (
			node.onclick ||
			node.onmousedown ||
			node.onpointerdown ||
			node.matches('[onclick],[onmousedown],[onpointerdown],[data-action]')
		)
			return node
	}
	return element
}

/** A menu row may span the full panel while only its inline label opens a
 * dialog. The DOM event must originate on that label to reach its handlers. */
export function dropdownPoint(element: HTMLElement, bounds: DOMRect): ClickPoint | undefined {
	const doc = element.ownerDocument
	const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT)
	let point: ClickPoint | undefined
	let primary: HTMLElement | undefined
	let transparent: ClickPoint | undefined
	let clipped = false
	for (let text = walker.nextNode(); text; text = walker.nextNode()) {
		if (!text.textContent?.trim()) continue
		const label = text.parentElement
		if (!label || label.closest('svg, [hidden], [aria-hidden="true"], script, style, template'))
			continue
		if (!label.checkVisibility({ checkVisibilityCSS: true })) continue
		const painted = label.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
		if (painted) guardNestedAction(element, label)
		// Losing opacity during animation must not merge independent commands.
		const owner = textOwner(element, label)
		if (primary && primary !== owner)
			throw new TargetConflict('Multiple labels in this item. Choose a specific control.')
		primary ??= owner
		const range = doc.createRange()
		range.selectNodeContents(text)
		for (const rect of Array.from(range.getClientRects())) {
			if (rect.width <= 0 || rect.height <= 0) continue
			const candidate = visiblePoint(bounds, label, rect)
			if (!candidate) {
				if (painted) clipped = true
				continue
			}
			if (!painted) {
				transparent ??= candidate
				break
			}
			if (point && point.label !== label) {
				if (element.querySelector(separateAction))
					throw new TargetConflict('Multiple labels in this item. Choose a specific control.')
			}
			point ??= candidate
			break
		}
	}
	if (point) return point
	if (clipped) throw new Error('Dropdown label is outside its item.')
	// Only an entirely transparent row can use a transparent label as a hover
	// anchor. Never choose hidden text over a visible, actionable sibling.
	if (transparent && !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
		guardNestedAction(element, transparent.label)
		if (element.querySelector(separateAction))
			throw new TargetConflict('Multiple labels in this item. Choose a specific control.')
		return transparent
	}
}
