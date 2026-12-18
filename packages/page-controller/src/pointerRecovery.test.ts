import { afterEach, describe, expect, it, vi } from 'vitest'

import { clickElement, hoverElement } from './actions'
import type { MouseRecovery } from './pointerRecovery'

function fixture() {
	const control = document.body.appendChild(document.createElement('button'))
	control.textContent = 'Menu'
	control.style.opacity = '0'
	const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(control)
	vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 12, 80, 20))
	const events: string[] = []
	for (const type of ['pointerover', 'pointerdown', 'mousedown', 'click'])
		control.addEventListener(type, () => events.push(type))
	const current = vi.fn(() => true)
	const activate = vi.fn<MouseRecovery['activate']>(async (failures, check) => {
		expect(failures).toBe(3)
		expect(events).toEqual(['pointerover', 'pointerover', 'pointerover'])
		expect(await check('move')).toEqual({ x: 50, y: 22 })
		control.style.opacity = '1'
		expect(await check('press')).toEqual({ x: 50, y: 22 })
		events.push('native')
	})
	const recovery = { isCurrent: current, activate }
	vi.useFakeTimers()
	const run = async (hover = false) => {
		const action = hover
			? hoverElement(control, recovery)
			: clickElement(control, true, undefined, recovery)
		const result = action.then(
			() => true,
			(error: Error) => error.message
		)
		await vi.runAllTimersAsync()
		return result
	}
	return { control, hit, events, current, activate, run }
}
afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})
describe('pre-press recovery', () => {
	it.each([true, false])(
		'uses at most one native action after exactly three failed reveals, hover=%s',
		async (hover) => {
			const { activate, run, events } = fixture()
			expect(await run(hover)).toBe(true)
			expect(activate).toHaveBeenCalledOnce()
			expect(events).toEqual(['pointerover', 'pointerover', 'pointerover', 'native'])
		}
	)
	it.each([0, 1, 2, 3])('uses ordinary input when visible after %i attempts', async (reveal) => {
		const { activate, run, control, events } = fixture()
		let count = 0
		if (!reveal) control.style.opacity = '1'
		control.onmouseover = () => {
			if (++count === reveal) control.style.opacity = '1'
		}
		expect(await run()).toBe(true)
		expect(activate).not.toHaveBeenCalled()
		expect(count).toBe(Math.max(1, reveal))
		expect(events.slice(-3)).toEqual(['pointerdown', 'mousedown', 'click'])
	})
	it.each(['stale', 'covered', 'disabled', 'recycled', 'replacement', 'activated'])(
		'stops on %s during recovery',
		async (kind) => {
			const { control, current, activate, run, hit, events } = fixture()
			control.onmouseover = () => {
				if (kind === 'stale') current.mockReturnValue(false)
				if (kind === 'covered') hit.mockReturnValue(document.body)
				if (kind === 'disabled') control.disabled = true
				if (kind === 'recycled') control.textContent = 'Different operation'
				if (kind === 'replacement') control.replaceWith(control.cloneNode(true))
				if (kind === 'activated') control.click()
			}
			expect(await run()).not.toBe(true)
			expect(activate).not.toHaveBeenCalled()
			expect(events.filter((t) => t === 'click')).toHaveLength(kind === 'activated' ? 1 : 0)
		}
	)
	it.each(['hidden', 'moved', 'disabled'])(
		'checks again after the trusted move when %s',
		async (kind) => {
			const { control, hit, activate, run, events } = fixture()
			activate.mockImplementation(async (_, check) => {
				await check('move')
				if (kind === 'moved') hit.mockReturnValue(document.body)
				if (kind === 'disabled') control.disabled = true
				await check('press')
				events.push('native')
			})
			expect(await run()).not.toBe(true)
			expect(events).toEqual(['pointerover', 'pointerover', 'pointerover'])
		}
	)
	it.each([true, false])(
		'does not double click a visible self-activating control (bridge=%s)',
		async (bridge) => {
			const { control, events, activate, run } = fixture()
			control.style.opacity = '1'
			control.onmouseover = () => control.click()
			if (bridge) expect(await run()).toContain('Activation observed')
			else {
				const action = expect(clickElement(control, true)).rejects.toThrow('Activation observed')
				await vi.runAllTimersAsync()
				await action
			}
			expect(activate).not.toHaveBeenCalled()
			expect(events).toEqual(['pointerover', 'click'])
		}
	)
	it('never retries on missing acknowledgements or a failure after press', async () => {
		const { control, activate, run, events } = fixture()
		control.style.opacity = '1'
		control.onmousedown = () => control.remove()
		expect(await run()).not.toBe(true)
		expect(activate).not.toHaveBeenCalled()
		expect(events).toEqual(['pointerover', 'pointerdown', 'mousedown'])
	})
})
