import { afterEach, expect, it, vi } from 'vitest'

import { SimulatorMask } from './SimulatorMask'

import styles from './SimulatorMask.module.css'

vi.mock('ai-motion', () => ({
	Motion: class {
		element = document.createElement('div')
		autoResize() {}
		start() {}
		pause() {}
		fadeIn() {}
		fadeOut() {}
		dispose() {}
	},
}))

afterEach(() => {
	vi.restoreAllMocks()
	vi.useRealTimers()
	document.body.replaceChildren()
})

it('cancels a stale fade when switching back and stops scheduling frames at rest', () => {
	vi.useFakeTimers()
	const frame = vi.spyOn(window, 'requestAnimationFrame')
	const mask = new SimulatorMask()
	mask.show()
	expect(frame).not.toHaveBeenCalled()
	mask.setCursorPosition(24, 24)
	mask.setCursorPosition(25, 25)
	expect(frame).toHaveBeenCalledTimes(1)
	vi.advanceTimersByTime(1600)
	const calls = frame.mock.calls.length
	expect(calls).toBeGreaterThan(1)
	vi.advanceTimersByTime(1600)
	expect(frame).toHaveBeenCalledTimes(calls)

	mask.hide()
	vi.advanceTimersByTime(500)
	mask.show()
	vi.advanceTimersByTime(500)
	expect(mask.wrapper.classList.contains(styles.visible)).toBe(true)
	mask.hide()
	vi.advanceTimersByTime(800)
	expect(mask.wrapper.classList.contains(styles.visible)).toBe(false)
	mask.dispose()
})

it('keeps only the native hover point exposed and consumes accidental input', () => {
	vi.useFakeTimers()
	const mask = new SimulatorMask()
	mask.show()
	const button = document.body.appendChild(document.createElement('button'))
	const click = vi.fn()
	button.addEventListener('click', click)
	mask.holdHover(32.5, 22)
	expect(mask.wrapper.style.clipPath).toContain('polygon')
	button.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 32, clientY: 22 }))
	expect(click).not.toHaveBeenCalled()
	expect(mask.wrapper.style.clipPath).toBe('')
	mask.holdHover(32.5, 22)
	window.dispatchEvent(new CustomEvent('PageAgent::EnablePassThrough'))
	expect(mask.wrapper.style.clipPath).toBe('')
	button.click()
	expect(click).toHaveBeenCalledOnce()
	mask.holdHover(32.5, 22)
	vi.advanceTimersByTime(15001)
	expect(mask.wrapper.style.clipPath).toBe('')
	mask.holdHover(32.5, 22)
	mask.dispose()
	button.click()
	expect(click).toHaveBeenCalledTimes(2)
})
