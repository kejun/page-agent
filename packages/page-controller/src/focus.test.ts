import { afterEach, describe, expect, it, vi } from 'vitest'

import { clickElement, hoverElement } from './actions'

// Enter the field through the controller so the next action also exercises pointer exit.
async function start(fast: boolean, next: HTMLElement) {
	const field = document.createElement('input')
	document.body.append(field, next)
	for (const el of [field, next]) {
		vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 120, 30))
	}
	const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(field)
	vi.useFakeTimers()
	async function click(target: HTMLElement) {
		await Promise.all([clickElement(target, fast), vi.runAllTimersAsync()])
	}
	await click(field)
	expect(document.activeElement).toBe(field)
	hit.mockReturnValue(next)
	return { field, press: () => click(next) }
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

describe.each([false, true])('pointer focus, fastClicks=%s', (fast) => {
	it('keeps a picker open when its control cancels mousedown', async () => {
		const option = document.createElement('button')
		const { field, press } = await start(fast, option)
		field.onblur = () => option.remove()
		option.onmousedown = (event) => event.preventDefault()
		option.onclick = () => {
			field.value = '03:05'
		}

		await press()
		expect(field.value).toBe('03:05')
		expect(document.activeElement).toBe(field)
	})

	it('transfers focus between fields after mousedown and before release', async () => {
		const next = document.createElement('input')
		const { field, press } = await start(fast, next)
		const events: string[] = []
		field.onpointerout = () => events.push('out')
		field.onblur = () => events.push('blur')
		next.onmousedown = () => events.push('down')
		next.onfocus = () => events.push('focus')
		next.onmouseup = () => events.push('up')

		await press()
		expect(events).toEqual(['out', 'down', 'blur', 'focus', 'up'])
		expect(document.activeElement).toBe(next)
	})

	it('does not blur the field on a rejected press or hover', async () => {
		const control = document.createElement('button')
		const { field, press } = await start(fast, control)
		control.disabled = true
		await expect(press()).rejects.toThrow(/disabled/)
		expect(document.activeElement).toBe(field)
		control.disabled = false
		await hoverElement(control)
		expect(document.activeElement).toBe(field)
	})
})
