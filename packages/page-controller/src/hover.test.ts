import { afterEach, describe, expect, it, vi } from 'vitest'

import { PageController } from './PageController'
import { clickElement } from './actions'
import * as dom from './dom'

async function setup(fastClicks = true) {
	const container = document.body.appendChild(document.createElement('section'))
	const control = container.appendChild(document.createElement('button'))
	const label = control.appendChild(document.createElement('span'))
	const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(label)
	vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 110, 40))
	vi.spyOn(dom, 'getFlatTree').mockReturnValue({
		rootId: 'control',
		map: {
			control: { tagName: 'button', isInteractive: true, highlightIndex: 0, ref: control },
		},
	})
	const controller = new PageController({ fastClicks })
	await controller.updateTree()
	const events: string[] = []
	for (const type of ['pointerover', 'mousedown', 'pointerdown', 'focus', 'click']) {
		control.addEventListener(type, () => events.push(type))
	}
	vi.useFakeTimers()
	async function click() {
		const result = controller.clickElement(0)
		await vi.runAllTimersAsync()
		return result
	}
	return { container, control, label, controller, hit, click, events }
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

it('hovers a visible nested target and enters its ancestor without pressing or focusing', async () => {
	const { controller, container, control, label, events } = await setup()
	const enter = vi.fn()
	container.onmouseenter = enter
	control.onpointerenter = enter
	label.onmousemove = enter
	label.onpointermove = enter
	const result = await controller.hoverElement(0)
	expect(result.success).toBe(true)
	expect(enter).toHaveBeenCalledTimes(4)
	expect(events).toEqual(['pointerover'])
})

describe.each([false, true])('target guards, fastClicks=%s', (fast) => {
	it('accepts a transparent combobox only through its original visible selector', async () => {
		document.body.innerHTML =
			'<div class="ant-select-selector"><input role="combobox" aria-haspopup="listbox" style="opacity:0"></div>'
		const selector = document.querySelector('div')!
		const input = document.querySelector('input')!
		vi.spyOn(selector, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 120, 40))
		vi.spyOn(document, 'elementFromPoint').mockReturnValue(input)
		const press = vi.fn()
		selector.onmousedown = press
		vi.useFakeTimers()
		const result = clickElement(input, fast)
		await vi.runAllTimersAsync()
		await result
		expect(press).toHaveBeenCalledOnce()
		input.onmouseover = () => input.remove()
		const changed = expect(clickElement(input, fast)).rejects.toThrow()
		await vi.runAllTimersAsync()
		await changed
		expect(press).toHaveBeenCalledOnce()
	})

	it.each(['aria-busy', 'ant-btn-loading'])('does not press a %s button', async (state) => {
		const { control, click, events } = await setup(fast)
		if (state === 'aria-busy') control.setAttribute('aria-busy', 'true')
		else control.className = 'ant-btn ant-btn-loading'
		const result = await click()
		expect(result.success).toBe(false)
		expect(result.message).toContain('busy')
		expect(events).toEqual([])
	})

	it('never tries a different point around a blocking dialog', async () => {
		const { hit, label, click, events } = await setup(fast)
		const modal = document.body.appendChild(document.createElement('dialog'))
		hit.mockImplementation((x) => (x < 25 ? label : modal))
		expect((await click()).success).toBe(false)
		expect(events).toEqual([])
	})

	it('waits for one asynchronous reveal triggered by entering the parent', async () => {
		const { control, container, events, click } = await setup(fast)
		control.style.opacity = '0'
		container.onmouseenter = () =>
			setTimeout(() => {
				control.style.opacity = '1'
				events.push('revealed')
			}, 50)
		expect((await click()).success).toBe(true)
		expect(events).toEqual([
			'pointerover',
			'revealed',
			'pointerdown',
			'mousedown',
			'focus',
			'click',
		])
	})

	it('requests real hover if the control stays transparent and never presses', async () => {
		const { control, events, click } = await setup(fast)
		control.style.opacity = '0'
		const result = await click()
		expect(result.success).toBe(false)
		expect(result.message).toContain('real pointer')
		expect(events).toEqual(['pointerover'])
	})

	it.each(['disabled', 'covered', 'hidden', 'detached', 'empty', 'nested action'])(
		'does not attempt hover or click when %s',
		async (state) => {
			const { control, label, hit, events, click, controller } = await setup(fast)
			control.style.opacity = '0'
			if (state === 'disabled') control.disabled = true
			if (state === 'covered') hit.mockReturnValue(document.body)
			if (state === 'hidden') control.style.visibility = 'hidden'
			if (state === 'detached') control.remove()
			if (state === 'empty')
				vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect())
			if (state === 'nested action') label.setAttribute('role', 'button')
			expect((await click()).success).toBe(false)
			expect((await controller.hoverElement(0)).success).toBe(false)
			expect(events).toEqual([])
		}
	)

	it('chooses an exposed point before sending any event and keeps it for the click', async () => {
		const { control, label, hit, events, click } = await setup(fast)
		hit.mockImplementation((x) => (x < 25 ? label : document.body))
		const points: number[] = []
		control.onpointerover = control.onpointerdown = (e) => {
			points.push(e.clientX)
		}
		expect((await click()).success).toBe(true)
		expect(points).toHaveLength(2)
		expect(points[0]).toBeLessThan(25)
		expect(points[0]).toBe(points[1])
		expect(events.filter((e) => e === 'click')).toHaveLength(1)
	})

	it('does not look for a different point after a hover changes the hit', async () => {
		const { control, label, hit, events, click } = await setup(fast)
		control.style.opacity = '0'
		control.onmouseover = () =>
			setTimeout(() => {
				control.style.opacity = '1'
				hit.mockImplementation((x) => (x < 25 ? label : control))
			}, 20)
		expect((await click()).success).toBe(false)
		expect(events).toEqual(['pointerover'])
	})

	it('does not repeat a press or activate a replacement after mousedown', async () => {
		const { control, events, click } = await setup(fast)
		control.onmousedown = () => control.replaceWith(control.cloneNode(true))
		expect((await click()).success).toBe(false)
		expect(events).toEqual(['pointerover', 'pointerdown', 'mousedown'])
	})
})

it('honors pixel units on both axes and stops at the nearest container boundary', async () => {
	const { controller, container } = await setup()
	for (const element of [container, document.body]) {
		element.style.overflowX = element.style.overflowY = 'auto'
		vi.spyOn(element, 'scrollHeight', 'get').mockReturnValue(500)
		vi.spyOn(element, 'clientHeight', 'get').mockReturnValue(200)
		vi.spyOn(element, 'scrollWidth', 'get').mockReturnValue(400)
		vi.spyOn(element, 'clientWidth', 'get').mockReturnValue(100)
	}
	await controller.scroll({ index: 0, numPages: 1, down: true, pixels: 120 })
	await controller.scrollHorizontally({ index: 0, right: true, pixels: 180 })
	expect([container.scrollTop, container.scrollLeft]).toEqual([120, 180])
	for (let i = 0; i < 2; i++) {
		await controller.scroll({ index: 0, numPages: 1, down: true, pixels: 300 })
		await controller.scrollHorizontally({ index: 0, right: true, pixels: 300 })
	}
	expect([container.scrollTop, container.scrollLeft]).toEqual([300, 300])
	expect([document.body.scrollTop, document.body.scrollLeft]).toEqual([0, 0])
	await controller.scroll({ index: 0, numPages: 1, down: false, pixels: 75 })
	await controller.scrollHorizontally({ index: 0, right: false, pixels: 100 })
	expect([container.scrollTop, container.scrollLeft]).toEqual([225, 200])
	document.body.removeAttribute('style')
})
