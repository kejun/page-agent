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
