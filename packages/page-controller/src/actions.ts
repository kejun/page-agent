/**
 * Copyright (C) 2025 Alibaba Group Holding Limited
 * All rights reserved.
 */
import type { InteractiveElementDomNode } from './dom/dom_tree/type'
import { hoverTarget } from './dom/hoverReveal'
import {
	checkProxy,
	checkRow,
	childPoint,
	clickSurface,
	dropdownPoint,
	equivalentChild,
	guardNestedAction,
	isVisibleCheckable,
	selectorInput,
	snapshotRow,
} from './dropdown'
import { type MouseRecovery, recoverPointer } from './pointerRecovery'
import {
	clickPointer,
	disablePassThrough,
	enablePassThrough,
	getNativeValueSetter,
	isHTMLElement,
	isInputElement,
	isSelectElement,
	isTextAreaElement,
	movePointerToElement,
	waitFor,
} from './utils'

/**
 * Get the HTMLElement by index from a selectorMap.
 * @private Internal method, subject to change at any time.
 */
export function getElementByIndex(
	selectorMap: Map<number, InteractiveElementDomNode>,
	index: number
): HTMLElement {
	const interactiveNode = selectorMap.get(index)
	if (!interactiveNode) {
		throw new Error(`No interactive element found at index ${index}`)
	}

	const element = interactiveNode.ref
	if (!element) {
		throw new Error(`Element at index ${index} does not have a reference`)
	}

	if (!isHTMLElement(element)) {
		throw new Error(`Element at index ${index} is not an HTMLElement`)
	}

	return element
}

let lastClickedElement: HTMLElement | null = null

// Pointer exit must not blur a field. The next press may cancel the focus change.
function leaveLastClickedElement(next: HTMLElement) {
	if (lastClickedElement?.contains(next)) return
	if (lastClickedElement?.isConnected) {
		const relatedTarget = next
		lastClickedElement.dispatchEvent(
			new PointerEvent('pointerout', { bubbles: true, relatedTarget })
		)
		lastClickedElement.dispatchEvent(
			new PointerEvent('pointerleave', { bubbles: false, relatedTarget })
		)
		lastClickedElement.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget }))
		lastClickedElement.dispatchEvent(
			new MouseEvent('mouseleave', { bubbles: false, relatedTarget })
		)
		lastClickedElement = null
	}
}

/** A miss may permit trying a different point, but only before sending any page events. */
function hitAt(element: Element, x: number, y: number, allowTransparent = false): Element | null {
	const doc = element.ownerDocument
	if (!element.isConnected || !doc.defaultView) throw new Error('Click target is detached')
	if (element.closest(':disabled, [inert], [aria-disabled="true"]')) {
		throw new Error('Click target is disabled')
	}
	// Loading buttons can swallow a synthetic click without exposing native disabled.
	if (
		element.closest('button[aria-busy="true"], [role="button"][aria-busy="true"], .ant-btn-loading')
	) {
		throw new Error('Button is busy. Observe again after loading finishes.')
	}
	const rect = element.getBoundingClientRect()
	if (
		rect.width <= 0 ||
		rect.height <= 0 ||
		!element.checkVisibility({ checkOpacity: !allowTransparent, checkVisibilityCSS: true })
	) {
		throw new Error('Click target is not visible')
	}

	let hit = doc.elementFromPoint(x, y)
	// document.elementFromPoint returns the host for a target inside an open shadow root.
	while (hit?.shadowRoot && !element.contains(hit)) {
		const inner = hit.shadowRoot.elementFromPoint(x, y)
		if (inner === hit) break
		hit = inner
	}
	if (!hit) return null
	if (!element.contains(hit)) {
		// An exposed corner is not permission to interact behind a dialog.
		const dialog = hit.closest('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]')
		if (dialog && !dialog.contains(element)) throw new Error('Click target is covered by a dialog')
		return null
	}

	const frame = doc.defaultView.frameElement
	if (frame) {
		const bounds = frame.getBoundingClientRect()
		if (!hitAt(frame, bounds.left + frame.clientLeft + x, bounds.top + frame.clientTop + y))
			return null
	}
	return hit
}

function checkedHit(element: Element, x: number, y: number): Element {
	const hit = hitAt(element, x, y)
	if (!hit) throw new Error('Click target is covered or outside the viewport')
	return hit
}

/** Sample inside the indexed box, never outside it or across a menu label. */
function initialHit(element: HTMLElement, rect: DOMRect, point: ReturnType<typeof dropdownPoint>) {
	const centerX = rect.left + rect.width / 2
	const centerY = rect.top + rect.height / 2
	const dx = Math.min(5, rect.width / 4)
	const dy = Math.min(5, rect.height / 4)
	const candidates = point
		? [[point.x, point.y]]
		: [
				[centerX, centerY],
				[rect.left + dx, rect.top + dy],
				[rect.right - dx, rect.bottom - dy],
				[rect.left + dx, rect.bottom - dy],
				[rect.right - dx, rect.top + dy],
			]
	for (const [x, y] of candidates) {
		const hit = hitAt(element, x, y, true)
		if (hit) return { hit, x, y }
	}
	throw new Error('Click target is covered or outside the viewport')
}

export async function clickElement(
	element: HTMLElement,
	fastClicks = false,
	indexedInput?: HTMLInputElement,
	recovery?: MouseRecovery
): Promise<void> {
	await interact(element, 'click', fastClicks, indexedInput, recovery)
}

export async function hoverElement(
	element: HTMLElement,
	recovery?: MouseRecovery,
	holdHover?: (x: number, y: number) => void
): Promise<void> {
	await interact(element, 'hover', true, undefined, recovery, holdHover)
}

/** Lock the point and DOM identities before hover. A press is never retried. */
async function interact(
	indexed: HTMLElement,
	action: 'hover' | 'click',
	fast: boolean,
	indexedInput?: HTMLInputElement,
	recovery?: MouseRecovery,
	holdHover?: (x: number, y: number) => void
) {
	// A hover handler can activate an already visible control on its own.
	// Observe until our first press, including delayed JS reveals and native moves.
	const doc = indexed.ownerDocument
	let activated = false
	const mark = () => {
		activated = true
	}
	const events = ['pointerdown', 'mousedown', 'click']
	for (const type of events) doc.addEventListener(type, mark, true)
	const stopWatching = () => {
		for (const type of events) doc.removeEventListener(type, mark, true)
	}

	let passThrough = false
	try {
		const route = window.location.href
		const row = snapshotRow(indexed)
		if (row) checkRow(indexed, row)
		const element = clickSurface(indexed)
		const child = equivalentChild(element)
		checkProxy(element, child)
		if (!row) leaveLastClickedElement(element)
		await scrollIntoViewIfNeeded(element)
		const frame = element.ownerDocument.defaultView?.frameElement
		if (frame) await scrollIntoViewIfNeeded(frame)

		const rect = element.getBoundingClientRect()
		const point = child ? childPoint(rect, child) : row && dropdownPoint(element, rect)
		const centerX = point?.x ?? rect.left + rect.width / 2
		const centerY = point?.y ?? rect.top + rect.height / 2
		await movePointerToElement(element, centerX, centerY, fast)
		if (!fast) await waitFor(0.1)

		// Defer leaving a hover-triggered menu until the pointer reaches the next row.
		if (row) leaveLastClickedElement(element)
		await enablePassThrough()
		passThrough = true
		const { hit: initial, x, y } = initialHit(element, rect, point)
		let hit = initial
		// A label or an equivalent, unique child can opt out of hit testing
		// until its owner is hovered. Only allow the one-way transition from
		// that ancestor to this exact node. Never press the ancestor instead.
		const pending =
			point &&
			!point.label.contains(initial) &&
			initial.contains(point.label) &&
			doc.defaultView?.getComputedStyle(point.label).pointerEvents === 'none'
				? point.label
				: null
		if (x !== centerX || y !== centerY) await movePointerToElement(element, x, y, true)
		const reveal = recovery && action === 'hover' ? hoverTarget(indexed) : null
		const validate = () => {
			if (activated)
				throw Error('Activation observed during hover. Verify the page before retrying.')
			if (recovery && !recovery.isCurrent()) throw Error('Click target changed during observation.')
			// A SPA can reuse the same element across routes during pointer motion.
			if (window.location.href !== route) throw new Error('Click target changed after navigation')
			if (row) checkRow(indexed, row)
			if (element !== indexed && clickSurface(indexed) !== element)
				throw new Error('Dropdown trigger changed. Observe again.')
			checkProxy(element, child)
			if (child && equivalentChild(element) !== child)
				throw Error('Click target changed during observation.')
			if (point && (!point.label.isConnected || !element.contains(point.label)))
				throw Error('Click target changed during observation.')
			const now = hitAt(element, x, y, true)
			if (now !== hit) {
				if (!pending || hit !== initial || !now || !pending.contains(now))
					throw new Error('Click target changed or is covered. Observe again.')
				hit = now
			}
			if (hit === indexedInput) {
				if (selectorInput(element) !== hit)
					throw new Error('Dropdown trigger changed. Observe again.')
			} else if (
				hit !== indexed &&
				!(
					reveal &&
					hit.matches('input[role="combobox"]') &&
					element.querySelectorAll('input[role="combobox"]').length === 1
				)
			)
				guardNestedAction(element, hit)
			if (point && !point.label.contains(hit)) {
				if (
					pending &&
					hit === initial &&
					hit.contains(pending) &&
					!pending.closest(':disabled,[aria-disabled="true"],[inert],[hidden]')
				) {
					const bounds = pending.getBoundingClientRect()
					if (x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom)
						return false
				}
				throw new Error('Dropdown label moved or is covered. Observe the menu again.')
			}
			// A transparent combobox may receive events through its visible selector.
			const visibleTarget =
				hit === indexed ? element : hit === indexedInput ? clickSurface(indexedInput) : hit
			return (
				visibleTarget.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) ||
				isVisibleCheckable(element, hit, x, y)
			)
		}
		const visible = validate()
		lastClickedElement = element
		if (recovery && (!visible || reveal)) {
			const outcome = await recoverPointer(
				recovery,
				indexed,
				{ x, y },
				() => dispatchHover(hit, x, y),
				validate,
				reveal
			)
			if (outcome === 'native') {
				if (action === 'hover') holdHover?.(x, y)
				return
			}
		} else dispatchHover(hit, x, y)
		// A local-only controller can wait for a JS reveal but cannot set CSS :hover.
		if (!visible && !recovery) {
			for (const delay of [0.016, 0.032, 0.064, 0.1]) {
				if (validate()) break
				await waitFor(delay)
			}
			if (!validate() && pending) throw new Error('Click target is not ready. Observe again.')
			if (!validate())
				throw new Error(
					'Click target is still transparent. Hover it with the real pointer, then observe again.'
				)
		}
		if (action === 'hover') return
		await clickPointer()
		if (!validate()) throw new Error('Click target changed on hover')
		stopWatching()
		dispatchClick(child ?? element, hit, x, y, validate)
	} finally {
		stopWatching()
		if (passThrough) await disablePassThrough()
	}
	if (!fast) await waitFor(0.2)
}

function dispatchHover(target: Element, x: number, y: number): void {
	const opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType: 'mouse' }
	const enter = { ...opts, bubbles: false, cancelable: false }
	// Unlike over and move, enter does not bubble to the row owning the reveal handler.
	const path: Element[] = []
	for (
		let el: Element | null = target;
		el && el !== target.ownerDocument.body;
		el = el.parentElement
	)
		path.push(el)
	path.reverse()
	target.dispatchEvent(new PointerEvent('pointerover', opts))
	for (const el of path) el.dispatchEvent(new PointerEvent('pointerenter', enter))
	target.dispatchEvent(new MouseEvent('mouseover', opts))
	for (const el of path) el.dispatchEvent(new MouseEvent('mouseenter', enter))
	target.dispatchEvent(new PointerEvent('pointermove', opts))
	target.dispatchEvent(new MouseEvent('mousemove', opts))
}

function dispatchClick(
	element: HTMLElement,
	target: Element,
	x: number,
	y: number,
	stillTarget: () => boolean
): void {
	const pointerOpts = {
		bubbles: true,
		cancelable: true,
		clientX: x,
		clientY: y,
		pointerType: 'mouse',
	}
	const mouseOpts = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }

	// Press
	const pointerAllowed = target.dispatchEvent(new PointerEvent('pointerdown', pointerOpts))
	const mouseAllowed = target.dispatchEvent(new MouseEvent('mousedown', mouseOpts))

	// A combobox list can cancel mousedown to retain the search field's focus.
	if (pointerAllowed && mouseAllowed) element.focus({ preventScroll: true })

	// Release
	target.dispatchEvent(new PointerEvent('pointerup', pointerOpts))
	target.dispatchEvent(new MouseEvent('mouseup', mouseOpts))

	// Keep the exact hit even when an SVG icon is the innermost element.
	if (!stillTarget()) throw new Error('Click target changed before activation')
	if (target instanceof target.ownerDocument.defaultView!.HTMLElement) target.click()
	else target.dispatchEvent(new MouseEvent('click', mouseOpts))
}

/**
 * @private Internal method, subject to change at any time.
 */
export async function inputTextElement(
	element: HTMLElement,
	text: string,
	fastClicks = false,
	recovery?: MouseRecovery
): Promise<void> {
	const route = window.location.href
	const isContentEditable = element.isContentEditable
	if (!isInputElement(element) && !isTextAreaElement(element) && !isContentEditable) {
		throw new Error('Element is not an input, textarea, or contenteditable')
	}

	// Only use native input to focus a plain, writable text field. Keep
	// the value outside the native bridge, even if the field changes type.
	const field = isInputElement(element) || isTextAreaElement(element) ? element : null
	if (field?.readOnly || field?.matches('[aria-readonly="true"]'))
		throw new Error('Input is read-only.')
	const eligible = () =>
		!!field &&
		!field.readOnly &&
		!field.matches(':disabled,[aria-readonly="true"],[aria-disabled="true"]') &&
		!/(?:password|cc-|one-time-code|webauthn)/i.test(field.autocomplete) &&
		['text', 'search', 'email', 'url', 'tel', 'textarea'].includes(field.type)
	const type = field?.type
	const name = field?.name
	const fieldId = field?.id
	const focusRecovery =
		recovery && eligible()
			? {
					activate: recovery.activate.bind(recovery),
					isCurrent: () =>
						recovery.isCurrent() &&
						field?.type === type &&
						field?.name === name &&
						field?.id === fieldId &&
						eligible(),
				}
			: undefined
	await clickElement(element, fastClicks, undefined, focusRecovery)
	if (fastClicks || focusRecovery) {
		// Clicking an input can open a dialog or replace the field before the write.
		await enablePassThrough()
		try {
			const rect = element.getBoundingClientRect()
			checkedHit(element, rect.left + rect.width / 2, rect.top + rect.height / 2)
		} finally {
			await disablePassThrough()
		}
	}

	// A focus or click handler can navigate and reuse the same field.
	if (window.location.href !== route) throw new Error('Page changed before typing. Observe again.')
	if (
		focusRecovery &&
		(!focusRecovery.isCurrent() || !element.isConnected || !element.matches(':focus'))
	)
		throw new Error('Input focus changed before typing. Observe again.')
	if (isContentEditable) {
		// Contenteditable support (partial)
		// Not supported:
		// - Monaco/CodeMirror: Require direct JS instance access. No universal way to obtain.
		// - Draft.js: Not responsive to synthetic/execCommand/Range/DataTransfer. Unmaintained.
		//
		// Strategy: Try Plan A (synthetic events) first, then verify and fall back
		// to Plan B (execCommand) if the text wasn't actually inserted.
		//
		// Plan A: Dispatch synthetic events
		// Works: React contenteditable, Quill.
		// Fails: Slate.js, some contenteditable editors that ignore synthetic events.
		// Sequence: beforeinput -> mutation -> input -> change -> blur

		// Dispatch beforeinput + mutation + input for clearing
		if (
			element.dispatchEvent(
				new InputEvent('beforeinput', {
					bubbles: true,
					cancelable: true,
					inputType: 'deleteContent',
				})
			)
		) {
			element.innerText = ''
			element.dispatchEvent(
				new InputEvent('input', {
					bubbles: true,
					inputType: 'deleteContent',
				})
			)
		}

		// Dispatch beforeinput + mutation + input for insertion (important for React apps)
		if (
			element.dispatchEvent(
				new InputEvent('beforeinput', {
					bubbles: true,
					cancelable: true,
					inputType: 'insertText',
					data: text,
				})
			)
		) {
			element.innerText = text
			element.dispatchEvent(
				new InputEvent('input', {
					bubbles: true,
					inputType: 'insertText',
					data: text,
				})
			)
		}

		// Verify Plan A worked by checking if the text was actually inserted
		const planASucceeded = element.innerText.trim() === text.trim()

		if (!planASucceeded) {
			// Plan B: execCommand fallback (deprecated but widely supported)
			// Works: Quill, Slate.js, react contenteditable components.
			// This approach integrates with the browser's undo stack and is handled
			// natively by most rich-text editors.
			element.focus()

			// Select all existing content and delete it
			const doc = element.ownerDocument
			const selection = (doc.defaultView || window).getSelection()
			const range = doc.createRange()
			range.selectNodeContents(element)
			selection?.removeAllRanges()
			selection?.addRange(range)

			doc.execCommand('delete', false)
			doc.execCommand('insertText', false, text)
		}

		// Dispatch change event (for good measure)
		element.dispatchEvent(new Event('change', { bubbles: true }))

		// Trigger blur for validation
		element.blur()
	} else {
		getNativeValueSetter(element as HTMLInputElement | HTMLTextAreaElement).call(element, text)
	}

	// Only dispatch shared input event for non-contenteditable (contenteditable has its own)
	if (!isContentEditable) {
		element.dispatchEvent(new Event('input', { bubbles: true }))
	}

	await waitFor(0.1)
}

/**
 * @todo browser-use version is very complex and supports menu tags, need to follow up
 * @private Internal method, subject to change at any time.
 */
export async function selectOptionElement(selectElement: HTMLSelectElement, optionText: string) {
	if (!isSelectElement(selectElement)) {
		throw new Error('Element is not a select element')
	}

	const options = Array.from(selectElement.options)
	const option = options.find((opt) => opt.textContent?.trim() === optionText.trim())

	if (!option) {
		throw new Error(`Option with text "${optionText}" not found in select element`)
	}

	selectElement.value = option.value
	selectElement.dispatchEvent(new Event('change', { bubbles: true }))

	await waitFor(0.1) // Wait to ensure change event processing completes
}

interface ScrollableElement extends Element {
	scrollIntoViewIfNeeded?: (centerIfNeeded?: boolean) => void
}

/**
 * @private Internal method, subject to change at any time.
 */
export async function scrollIntoViewIfNeeded(element: Element) {
	const el = element as ScrollableElement
	if (typeof el.scrollIntoViewIfNeeded === 'function') {
		el.scrollIntoViewIfNeeded()
		// await waitFor(0.5) // Animation playback
	} else {
		// @todo visibility check
		element.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' })
		// await waitFor(0.5) // Animation playback
	}
}

/** Use CSS pixels and stop at the nearest scroll container even when it is at its limit. */
function scrollContainer(element: HTMLElement, delta: number, axis: 'x' | 'y'): string {
	const view = element.ownerDocument.defaultView
	if (!view || !element.isConnected) throw new Error('Scroll target is detached')
	const horizontal = axis === 'x'
	const position = horizontal ? 'scrollLeft' : 'scrollTop'
	let current: HTMLElement | null = element
	while (current) {
		const style = view.getComputedStyle(current)
		const overflow = horizontal ? style.overflowX : style.overflowY
		const extent = horizontal
			? current.scrollWidth - current.clientWidth
			: current.scrollHeight - current.clientHeight
		if (extent > 0 && /^(auto|scroll|overlay)$/.test(overflow)) {
			const before = current[position]
			const min = horizontal && style.direction === 'rtl' ? -extent : 0
			const next = Math.max(min, Math.min(min + extent, before + delta))
			current.scrollTo({ [horizontal ? 'left' : 'top']: next, behavior: 'instant' })
			const moved = current[position] - before
			if (!moved) {
				const edge = horizontal ? (delta > 0 ? 'right' : 'left') : delta > 0 ? 'bottom' : 'top'
				return `⚠️ Already at the ${edge} of container (${current.tagName}).`
			}
			return `Scrolled container (${current.tagName})${horizontal ? ' horizontally' : ''} by ${moved}px`
		}
		if (current === element.ownerDocument.body) break
		current = current.parentElement
	}
	return `No ${horizontal ? 'horizontally ' : ''}scrollable container found for element (${element.tagName})`
}

export async function scrollVertically(scroll_amount: number, element?: HTMLElement | null) {
	if (element) return scrollContainer(element, scroll_amount, 'y')

	// Page-level scrolling (default or fallback)

	const dy = scroll_amount
	const bigEnough = (el: HTMLElement) => el.clientHeight >= window.innerHeight * 0.5
	const canScroll = (el: HTMLElement | null): boolean =>
		Boolean(
			el &&
			/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY) &&
			el.scrollHeight > el.clientHeight &&
			bigEnough(el)
		)

	// @deprecated Heuristic container search.
	// Unreliable in multi-panel layouts. Should guide LLMs to use indexed scroll for consistency.
	// TODO: remove this fallback

	// try to find the nearest scrollable container
	// document.activeElement is usually body.
	// After a successful element.focus(), activeElement become the nearest focusable parent

	let el: HTMLElement | null = document.activeElement as HTMLElement | null
	while (el && !canScroll(el) && el !== document.body) el = el.parentElement

	// Something is wrong if it falls back to global '*' search
	// TODO: Return error message instead of global '*' search

	el = canScroll(el)
		? el
		: Array.from(document.querySelectorAll<HTMLElement>('*')).find(canScroll) ||
			(document.scrollingElement as HTMLElement) ||
			(document.documentElement as HTMLElement)

	if (el === document.scrollingElement || el === document.documentElement || el === document.body) {
		// Page-level scroll
		const scrollBefore = window.scrollY
		const scrollMax = document.documentElement.scrollHeight - window.innerHeight

		window.scrollBy(0, dy)

		const scrollAfter = window.scrollY
		const scrolled = scrollAfter - scrollBefore

		if (Math.abs(scrolled) < 1) {
			return dy > 0
				? `⚠️ Already at the bottom of the page, cannot scroll down further.`
				: `⚠️ Already at the top of the page, cannot scroll up further.`
		}

		const reachedBottom = dy > 0 && scrollAfter >= scrollMax - 1
		const reachedTop = dy < 0 && scrollAfter <= 1

		if (reachedBottom) return `✅ Scrolled page by ${scrolled}px. Reached the bottom of the page.`
		if (reachedTop) return `✅ Scrolled page by ${scrolled}px. Reached the top of the page.`
		return `✅ Scrolled page by ${scrolled}px.`
	} else {
		// Container scroll

		const warningMsg = `The document is not scrollable. Falling back to container scroll.`
		console.log(`[PageController] ${warningMsg}`)

		const scrollBefore = el!.scrollTop
		const scrollMax = el!.scrollHeight - el!.clientHeight

		el!.scrollBy({ top: dy, behavior: 'smooth' })
		await waitFor(0.1)

		const scrollAfter = el!.scrollTop
		const scrolled = scrollAfter - scrollBefore

		if (Math.abs(scrolled) < 1) {
			return dy > 0
				? `⚠️ ${warningMsg} Already at the bottom of container (${el!.tagName}), cannot scroll down further.`
				: `⚠️ ${warningMsg} Already at the top of container (${el!.tagName}), cannot scroll up further.`
		}

		const reachedBottom = dy > 0 && scrollAfter >= scrollMax - 1
		const reachedTop = dy < 0 && scrollAfter <= 1

		if (reachedBottom)
			return `✅ ${warningMsg} Scrolled container (${el!.tagName}) by ${scrolled}px. Reached the bottom.`
		if (reachedTop)
			return `✅ ${warningMsg} Scrolled container (${el!.tagName}) by ${scrolled}px. Reached the top.`
		return `✅ ${warningMsg} Scrolled container (${el!.tagName}) by ${scrolled}px.`
	}
}

export async function scrollHorizontally(scroll_amount: number, element?: HTMLElement | null) {
	if (element) return scrollContainer(element, scroll_amount, 'x')

	// Page-level scrolling (default or fallback)

	const dx = scroll_amount

	const bigEnough = (el: HTMLElement) => el.clientWidth >= window.innerWidth * 0.5
	const canScroll = (el: HTMLElement | null): boolean =>
		Boolean(
			el &&
			/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowX) &&
			el.scrollWidth > el.clientWidth &&
			bigEnough(el)
		)

	// @deprecated Same heuristic container search as scrollVertically.
	// TODO: Remove once LLMs reliably use indexed scrolling via data-scrollable.

	let el: HTMLElement | null = document.activeElement as HTMLElement | null
	while (el && !canScroll(el) && el !== document.body) el = el.parentElement

	el = canScroll(el)
		? el
		: Array.from(document.querySelectorAll<HTMLElement>('*')).find(canScroll) ||
			(document.scrollingElement as HTMLElement) ||
			(document.documentElement as HTMLElement)

	if (el === document.scrollingElement || el === document.documentElement || el === document.body) {
		// Page-level scroll
		const scrollBefore = window.scrollX
		const scrollMax = document.documentElement.scrollWidth - window.innerWidth

		window.scrollBy(dx, 0)

		const scrollAfter = window.scrollX
		const scrolled = scrollAfter - scrollBefore

		if (Math.abs(scrolled) < 1) {
			return dx > 0
				? `⚠️ Already at the right edge of the page, cannot scroll right further.`
				: `⚠️ Already at the left edge of the page, cannot scroll left further.`
		}

		const reachedRight = dx > 0 && scrollAfter >= scrollMax - 1
		const reachedLeft = dx < 0 && scrollAfter <= 1

		if (reachedRight)
			return `✅ Scrolled page by ${scrolled}px. Reached the right edge of the page.`
		if (reachedLeft) return `✅ Scrolled page by ${scrolled}px. Reached the left edge of the page.`
		return `✅ Scrolled page horizontally by ${scrolled}px.`
	} else {
		// Container scroll
		const warningMsg = `The document is not scrollable. Falling back to container scroll.`
		console.log(`[PageController] ${warningMsg}`)

		const scrollBefore = el!.scrollLeft
		const scrollMax = el!.scrollWidth - el!.clientWidth

		el!.scrollBy({ left: dx, behavior: 'smooth' })
		await waitFor(0.1)

		const scrollAfter = el!.scrollLeft
		const scrolled = scrollAfter - scrollBefore

		if (Math.abs(scrolled) < 1) {
			return dx > 0
				? `⚠️ ${warningMsg} Already at the right edge of container (${el!.tagName}), cannot scroll right further.`
				: `⚠️ ${warningMsg} Already at the left edge of container (${el!.tagName}), cannot scroll left further.`
		}

		const reachedRight = dx > 0 && scrollAfter >= scrollMax - 1
		const reachedLeft = dx < 0 && scrollAfter <= 1

		if (reachedRight)
			return `✅ ${warningMsg} Scrolled container (${el!.tagName}) by ${scrolled}px. Reached the right edge.`
		if (reachedLeft)
			return `✅ ${warningMsg} Scrolled container (${el!.tagName}) by ${scrolled}px. Reached the left edge.`
		return `✅ ${warningMsg} Scrolled container (${el!.tagName}) horizontally by ${scrolled}px.`
	}
}
