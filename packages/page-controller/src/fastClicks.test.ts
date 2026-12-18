import { afterEach, describe, expect, it, vi } from 'vitest'

import { PageController, type PageControllerConfig } from './PageController'
import * as dom from './dom'

// happy-dom has no layout. Provide a single indexed control and its hit-test result.
async function indexControl(element: HTMLElement, config: PageControllerConfig = {}) {
	document.body.append(element)
	vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 100, 40))
	const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(element)
	vi.spyOn(dom, 'getFlatTree').mockReturnValue({
		rootId: 'control',
		map: {
			control: {
				tagName: element.localName,
				isInteractive: true,
				highlightIndex: 0,
				ref: element,
			},
		},
	})
	const controller = new PageController(config)
	await controller.updateTree()
	return { controller, hit }
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

describe('PageController fastClicks', () => {
	it('preserves the default 600ms click delay and removes it only when requested', async () => {
		const button = document.createElement('button')
		const { controller } = await indexControl(button)
		vi.useFakeTimers()
		const start = Date.now()
		const normal = controller.clickElement(0)
		await vi.runAllTimersAsync()
		expect((await normal).success).toBe(true)
		expect(Date.now() - start).toBe(600)

		const fast = controller.clickElement(0, true)
		await vi.runAllTimersAsync()
		expect((await fast).success).toBe(true)
		expect(Date.now() - start).toBe(600)
	})

	it('still sends hover, press, focus, release and click in order for a nested hit', async () => {
		const button = document.createElement('button')
		const label = button.appendChild(document.createElement('span'))
		const { controller, hit } = await indexControl(button, { fastClicks: true })
		hit.mockReturnValue(label)
		const events: string[] = []
		for (const type of ['pointerover', 'mousedown', 'mouseup', 'click']) {
			label.addEventListener(type, () => events.push(type))
		}
		button.addEventListener('focus', () => events.push('focus'))
		expect((await controller.clickElement(0)).success).toBe(true)
		expect(events).toEqual(['pointerover', 'mousedown', 'focus', 'mouseup', 'click'])
	})

	it.each(['detached', 'hidden', 'disabled', 'covered', 'offscreen'])(
		'refuses a %s control without clicking it or its replacement',
		async (state) => {
			const button = document.createElement('button')
			const overlay = document.body.appendChild(document.createElement('div'))
			const { controller, hit } = await indexControl(button, { fastClicks: true })
			const onClick = vi.fn()
			button.onclick = overlay.onclick = onClick
			if (state === 'detached') button.remove()
			if (state === 'hidden') button.style.visibility = 'hidden'
			if (state === 'disabled') button.disabled = true
			if (state === 'covered') hit.mockReturnValue(overlay)
			if (state === 'offscreen') hit.mockReturnValue(null)
			const restoreMask = vi.fn()
			window.addEventListener('PageAgent::DisablePassThrough', restoreMask, { once: true })
			expect((await controller.clickElement(0)).success).toBe(false)
			expect(onClick).not.toHaveBeenCalled()
			expect(restoreMask).toHaveBeenCalledOnce()
		}
	)

	it('does not activate a control removed synchronously by its focus handler', async () => {
		const button = document.createElement('button')
		const { controller } = await indexControl(button, { fastClicks: true })
		button.onfocus = () => button.remove()
		const onClick = vi.fn()
		button.onclick = onClick
		expect((await controller.clickElement(0)).success).toBe(false)
		expect(onClick).not.toHaveBeenCalled()
	})

	it('does not press a target covered by a popup on hover', async () => {
		const button = document.createElement('button')
		const { controller, hit } = await indexControl(button, { fastClicks: true })
		button.onmouseover = () => {
			hit.mockReturnValue(document.body.appendChild(document.createElement('dialog')))
		}
		const onPress = vi.fn()
		button.onmousedown = onPress
		expect((await controller.clickElement(0)).success).toBe(false)
		expect(onPress).not.toHaveBeenCalled()
	})

	it('cancels typing when the field becomes covered on click', async () => {
		const input = document.createElement('input')
		const { controller, hit } = await indexControl(input, { fastClicks: true })
		input.onclick = () => {
			hit.mockReturnValue(document.body.appendChild(document.createElement('dialog')))
		}
		expect((await controller.inputText(0, 'blocked')).success).toBe(false)
		expect(input.value).toBe('')
	})

	it.each([false, true])(
		'never writes across a route change on click (fast=%s)',
		async (fastClicks) => {
			const input = document.createElement('input')
			const { controller } = await indexControl(input, { fastClicks })
			const url = window.location.href
			input.onclick = () => history.replaceState(null, '', '#changed')
			vi.useFakeTimers()
			try {
				const result = controller.inputText(0, 'blocked')
				await vi.runAllTimersAsync()
				expect(await result).toMatchObject({
					success: false,
					message: expect.stringContaining('Page changed before typing'),
				})
				expect(input.value).toBe('')
			} finally {
				history.replaceState(null, '', url)
			}
		}
	)

	it('uses fast click guards for typing and never writes through an overlay', async () => {
		const input = document.createElement('input')
		const { controller, hit } = await indexControl(input)
		hit.mockReturnValue(document.body)
		expect((await controller.inputText(0, 'blocked', true)).success).toBe(false)
		expect(input.value).toBe('')
		hit.mockReturnValue(input)
		vi.useFakeTimers()
		const start = Date.now()
		const result = controller.inputText(0, 'allowed', true)
		await vi.runAllTimersAsync()
		expect((await result).success).toBe(true)
		expect(input.value).toBe('allowed')
		expect(Date.now() - start).toBe(100)
	})
})
