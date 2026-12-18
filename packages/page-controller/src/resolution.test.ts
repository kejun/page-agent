import { afterEach, describe, expect, it, vi } from 'vitest'

import { clickElement } from './actions'
import { dropdownPoint, equivalentChild, guardNestedAction } from './dropdown'
import type { MouseRecovery } from './pointerRecovery'

const option = '<div role="option"><span>Person</span><span>Address</span></div>'
const proxy =
	'<div role="button" aria-label="Preview"><button type="button" aria-label="Preview">Preview</button></div>'
const box = new DOMRect(20, 20, 120, 36)

function fixture(markup: string) {
	document.body.innerHTML = markup
	const owner = document.body.firstElementChild as HTMLElement
	const child = (owner.firstElementChild as HTMLElement) ?? owner
	for (const node of [owner, ...owner.querySelectorAll('*')])
		vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(box)
	const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(child)
	const ranges = vi
		.spyOn(Range.prototype, 'getClientRects')
		.mockReturnValue([box] as unknown as DOMRectList)
	const events: string[] = []
	for (const type of ['mouseover', 'pointerdown', 'click'])
		owner.addEventListener(type, () => events.push(type))
	vi.useFakeTimers()
	const activate = vi.fn<MouseRecovery['activate']>(async (count, check) => {
		expect(count).toBe(3)
		expect(events).toEqual(['mouseover', 'mouseover', 'mouseover'])
		await check('move')
		child.style.pointerEvents = 'auto'
		child.style.opacity = '1'
		hit.mockReturnValue(child)
		await check('press')
		events.push('native')
	})
	const recovery = { activate, isCurrent: () => true }
	async function click() {
		const result = clickElement(owner, true, undefined, recovery).then(
			() => 'ok',
			(e: Error) => e.message
		)
		await vi.runAllTimersAsync()
		return result
	}
	return { owner, child, hit, events, activate, recovery, click, ranges }
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})
describe.each([
	['multi-part option', option],
	['same-name button', proxy],
])('%s', (_, html) => {
	it('resolves a visible target locally', async () => {
		const { click, events, activate } = fixture(html)
		expect(await click()).toBe('ok')
		expect(events).toEqual(['mouseover', 'pointerdown', 'click'])
		expect(activate).not.toHaveBeenCalled()
	})
	it('uses one native move and press only after three unresolved hit tests', async () => {
		const { click, child, owner, hit, events, activate } = fixture(html)
		child.style.pointerEvents = 'none'
		hit.mockReturnValue(owner)
		expect(await click()).toBe('ok')
		expect(events.at(-1)).toBe('native')
		expect(activate).toHaveBeenCalledOnce()
	})
	it('uses the original target if the second local attempt works', async () => {
		const { click, child, owner, hit, events, activate } = fixture(html)
		child.style.pointerEvents = 'none'
		hit.mockReturnValue(owner)
		owner.onmouseover = () => {
			if (events.length === 2) {
				child.style.pointerEvents = 'auto'
				hit.mockReturnValue(child)
			}
		}
		expect(await click()).toBe('ok')
		expect(events).toEqual(['mouseover', 'mouseover', 'pointerdown', 'click'])
		expect(activate).not.toHaveBeenCalled()
	})
	it('does not accept a replacement at the same point on native move', async () => {
		const { click, child, owner, hit, activate, events } = fixture(html)
		child.style.pointerEvents = 'none'
		hit.mockReturnValue(owner)
		activate.mockImplementation(async (_, check) => {
			await check('move')
			const next = child.cloneNode(true) as HTMLElement
			child.replaceWith(next)
			hit.mockReturnValue(next)
			await check('press')
			events.push('native')
		})
		expect(await click()).not.toBe('ok')
		expect(activate).toHaveBeenCalledOnce()
		expect(events).toEqual(['mouseover', 'mouseover', 'mouseover'])
	})
})

it('clips to the next visible line of the original label', () => {
	const { owner, child, ranges } = fixture(option)
	ranges.mockReturnValue([new DOMRect(-200, 0, 10, 8), box] as unknown as DOMRectList)
	expect(dropdownPoint(owner, box)?.label).toBe(child)
})
it.each(['button', 'switch', 'tab', 'treeitem', 'combobox', 'slider', 'link'])(
	'does not resolve another role=%s as a row',
	async (role) => {
		const { click, activate, events } = fixture(
			'<div role="option"><span role="' + role + '">Remove</span></div>'
		)
		expect(await click()).toMatch(/separate control/)
		expect(activate).not.toHaveBeenCalled()
		expect(events).toEqual([])
	}
)
it('does not merge two distinct label handlers', async () => {
	const { owner, child, click, events, activate } = fixture(option)
	child.onclick = vi.fn()
	;(owner.lastElementChild as HTMLElement).onclick = vi.fn()
	expect(await click()).toMatch(/Multiple labels/)
	expect(activate).not.toHaveBeenCalled()
	expect(events).toEqual([])
})
it.each(['name', 'disabled', 'link', 'submit', 'other child', 'intent'])(
	'does not redirect a %s mismatch',
	(kind) => {
		const { owner, child } = fixture(proxy)
		if (kind === 'name') child.setAttribute('aria-label', 'Remove')
		if (kind === 'disabled') child.setAttribute('disabled', '')
		if (kind === 'link') child.setAttribute('href', '/other')
		if (kind === 'submit') child.setAttribute('type', 'submit')
		if (kind === 'other child') owner.appendChild(document.createElement('button'))
		if (kind === 'intent') child.textContent = 'Remove'
		expect(equivalentChild(owner)).toBeUndefined()
		expect(() => guardNestedAction(owner, child)).toThrow(/separate control/)
	}
)

it('stops if leaving the previous control already activated the new one', async () => {
	const { owner, click, events, hit, activate, recovery } = fixture(proxy)
	const previous = document.createElement('button')
	document.body.prepend(previous)
	vi.spyOn(previous, 'getBoundingClientRect').mockReturnValue(box)
	// Keep the first hit stable across every validation of the previous click.
	hit.mockReturnValue(previous)
	const first = clickElement(previous, true, undefined, recovery)
	await vi.runAllTimersAsync()
	await first

	const button = owner.querySelector('button')!
	previous.onmouseleave = () => button.click()
	hit.mockReturnValue(button)
	expect(await click()).toMatch(/Activation observed/)
	expect(events).toEqual(['click'])
	expect(activate).not.toHaveBeenCalled()
})
