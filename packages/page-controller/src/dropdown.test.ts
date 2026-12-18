import { afterEach, describe, expect, it, vi } from 'vitest'

import { PageController } from './PageController'
import { clickElement } from './actions'
import * as dom from './dom'

/** Simulate a wide indexed row and a short, left-aligned nested label. */
async function fixture(fastClicks: boolean) {
	document.body.innerHTML =
		'<input role="combobox"><section role="menu"><div role="menuitem" tabindex="-1"><span><span><strong>Settings</strong></span></span></div></section>'
	const input = document.querySelector('input')!
	const row = document.querySelector('div')!
	const padding = row.querySelector('span')!
	const label = padding.firstElementChild as HTMLElement
	const text = document.querySelector('strong')!
	for (const element of [row, padding, label, text, input]) {
		vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(
			new DOMRect(10, 10, element === text || element === label ? 64 : 300, 40)
		)
	}
	vi.spyOn(document, 'elementFromPoint').mockImplementation((x) => (x < 80 ? text : padding))
	const range = document.createRange()
	vi.spyOn(range, 'getClientRects').mockReturnValue([
		new DOMRect(12, 16, 60, 22),
	] as unknown as DOMRectList)
	vi.spyOn(document, 'createRange').mockReturnValue(range)
	vi.spyOn(dom, 'getFlatTree').mockReturnValue({
		rootId: 'row',
		map: {
			row: {
				tagName: 'div',
				attributes: { role: 'menuitem' },
				isInteractive: true,
				highlightIndex: 0,
				ref: row,
			},
		},
	})
	const controller = new PageController({ fastClicks })
	await controller.updateTree()
	const open = vi.fn()
	label.onclick = open
	vi.useFakeTimers()
	async function click() {
		const result = controller.clickElement(0)
		await vi.runAllTimersAsync()
		return result
	}
	return { row, padding, label, text, input, open, click }
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

describe.each([false, true])('dropdown actions, fastClicks=%s', (fast) => {
	it('reaches the nested label and bubbles to its menu item exactly once', async () => {
		const { row, text, open, click } = await fixture(fast)
		const outer = vi.fn()
		row.onclick = outer
		expect((await click()).success).toBe(true)
		expect(open).toHaveBeenCalledOnce()
		expect(outer).toHaveBeenCalledOnce()
		expect(outer.mock.calls[0][0].target).toBe(text)
	})
	it('preserves combobox focus when mousedown is cancelled', async () => {
		const { input, row, click, open } = await fixture(fast)
		input.focus()
		input.onblur = () => row.remove()
		row.onmousedown = (e) => e.preventDefault()
		expect((await click()).success).toBe(true)
		expect(document.activeElement).toBe(input)
		expect(open).toHaveBeenCalledOnce()
	})
	it.each([
		'indexed',
		'transparent',
		'not indexed',
		'replaced',
		'disabled',
		'second control',
		'generic wrapper',
	])('presses an indexed select surface only on its own search input (%s)', async (kind) => {
		document.body.innerHTML =
			'<main id="app" data-page-agent-not-interactive="true"><div class="ant-select-selector"><span><input role="combobox" aria-haspopup="listbox"></span></div></main>'
		const wrapper = document.querySelector('div')!
		const input = document.querySelector('input')!
		if (kind === 'generic wrapper') wrapper.className = ''
		if (kind === 'transparent') {
			input.style.opacity = '0'
			vi.spyOn(input, 'checkVisibility').mockReturnValue(false)
		}
		const tree: ReturnType<typeof dom.getFlatTree> = {
			rootId: 'wrapper',
			map: {
				wrapper: {
					tagName: 'div',
					isInteractive: true,
					highlightIndex: 36,
					ref: wrapper,
					children: [],
				},
			},
		}
		if (kind !== 'not indexed') {
			tree.map.input = { tagName: 'input', isInteractive: true, highlightIndex: 37, ref: input }
			tree.map.wrapper.children = ['input']
		}
		vi.spyOn(dom, 'getFlatTree').mockReturnValue(tree)
		const controller = new PageController({ fastClicks: fast })
		await controller.updateTree()
		if (kind === 'replaced') input.replaceWith(input.cloneNode())
		if (kind === 'disabled') input.disabled = true
		if (kind === 'second control') wrapper.appendChild(document.createElement('button'))
		const hit = document.querySelector('input')!
		const press = vi.fn()
		const clicked = vi.fn()
		hit.onmousedown = press
		wrapper.onclick = clicked
		for (const node of [wrapper, hit])
			vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 280, 32))
		vi.spyOn(document, 'elementFromPoint').mockReturnValue(hit)
		vi.useFakeTimers()
		const result = controller.clickElement(36)
		await vi.runAllTimersAsync()
		const expected = kind === 'indexed' || kind === 'transparent'
		expect((await result).success).toBe(expected)
		expect(press).toHaveBeenCalledTimes(expected ? 1 : 0)
		expect(clicked).toHaveBeenCalledTimes(expected ? 1 : 0)
	})
	it('clips the click to the visible part of a long, ellipsized label', async () => {
		const { text, click, open } = await fixture(fast)
		const range = document.createRange()
		vi.spyOn(range, 'getClientRects').mockReturnValue([
			new DOMRect(12, 16, 900, 22),
		] as unknown as DOMRectList)
		vi.spyOn(text, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 64, 40))
		expect((await click()).success).toBe(true)
		expect(open).toHaveBeenCalledOnce()
	})

	it('does not activate an icon button that covers the label inside its own row', async () => {
		const { text, click, open } = await fixture(fast)
		const icon = text.appendChild(document.createElement('button'))
		icon.setAttribute('aria-label', 'Remove')
		const remove = vi.fn()
		icon.onclick = remove
		vi.spyOn(document, 'elementFromPoint').mockReturnValue(icon)
		expect((await click()).success).toBe(false)
		expect(remove).not.toHaveBeenCalled()
		expect(open).not.toHaveBeenCalled()
	})

	it.each(['overlay', 'remove'])(
		'never proxies a transparent combobox through a %s control',
		async (kind) => {
			document.body.innerHTML =
				'<div class="ant-select-selector"><input role="combobox" aria-haspopup="listbox" style="opacity:0"><span class="ant-select-selection-item-remove"></span></div>'
			const selector = document.querySelector('div')!
			const input = document.querySelector('input')!
			const remove = document.querySelector('span')!
			const clicked = vi.fn()
			selector.onclick = clicked
			vi.spyOn(selector, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 280, 40))
			vi.spyOn(document, 'elementFromPoint').mockReturnValue(
				kind === 'overlay' ? document.body : remove
			)
			vi.useFakeTimers()
			const result = expect(clickElement(input, fast)).rejects.toThrow()
			await vi.runAllTimersAsync()
			await result
			expect(clicked).not.toHaveBeenCalled()
		}
	)

	it.each([
		'removed',
		'recycled',
		'disabled',
		'overlay',
		'button',
		'link',
		'aria-hidden',
		'changed on hover',
	])('refuses a %s row or unsafe label without triggering any action', async (state) => {
		const { row, label, text, open, click } = await fixture(fast)
		const outer = vi.fn()
		row.onclick = outer
		if (state === 'removed') row.remove()
		if (state === 'recycled') text.textContent = 'Different action'
		if (state === 'disabled') row.setAttribute('aria-disabled', 'true')
		if (state === 'overlay') vi.spyOn(document, 'elementFromPoint').mockReturnValue(document.body)
		if (state === 'button') label.setAttribute('role', 'button')
		if (state === 'link') label.setAttribute('role', 'link')
		if (state === 'aria-hidden') row.parentElement!.setAttribute('aria-hidden', 'true')
		if (state === 'changed on hover')
			row.onmouseover = () => {
				text.textContent = 'Different action'
			}
		expect((await click()).success).toBe(false)
		expect(open).not.toHaveBeenCalled()
		expect(outer).not.toHaveBeenCalled()
	})
})
