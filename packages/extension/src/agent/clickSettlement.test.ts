// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { withClickSettlement } from './clickSettlement'

const clicked = { success: true, message: 'Clicked' }

// Simulate geometry only. Visibility, event propagation and timing run against the DOM.
function addDialog(
	html = '<section role="dialog"></section>',
	rect = new DOMRect(10, 10, 100, 80)
) {
	const portal = document.body.appendChild(document.createElement('div'))
	portal.innerHTML = html
	const dialog = portal.firstElementChild!
	vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(rect)
	return dialog
}

function nestedChoice(attributes: string) {
	const portal = document.body.appendChild(document.createElement('ul'))
	portal.innerHTML = '<li ' + attributes + '><span><strong>Inspect</strong></span></li>'
	return portal.querySelector('strong')!
}

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

describe('menu click observations', () => {
	it.each([false, true])(
		'compares the visible dialogs across a nested menu click (fast=%s)',
		async (fast) => {
			const item = nestedChoice('role="menuitem"')
			addDialog()
			const handler = vi.fn(() => {
				item.closest('li')!.remove()
				addDialog('<section role="alertdialog"></section>')
			})
			item.closest('li')!.addEventListener('click', handler)
			const result = withClickSettlement(async () => {
				item.click()
				return clicked
			}, fast)
			if (fast) await vi.advanceTimersByTimeAsync(220)
			expect(await result).toMatchObject({
				success: true,
				message: expect.stringContaining('Clicked New visible dialog observed.'),
			})
			expect(handler).toHaveBeenCalledOnce()
			expect(clicked.message).toBe('Clicked')
		}
	)

	it('sees a delayed portal reopening within the existing wait for a virtual list option', async () => {
		const item = nestedChoice('class="ant-select-item-option" aria-selected="false"')
		const dialog = addDialog()
		const wrapper = dialog.parentElement!
		wrapper.style.display = 'none'
		item.onclick = () => {
			setTimeout(() => {
				wrapper.style.display = ''
			}, 100)
		}
		const result = withClickSettlement(async () => {
			item.click()
			return clicked
		})
		await vi.advanceTimersByTimeAsync(220)
		expect((await result).message).toContain('New visible dialog observed.')
	})

	it('recognizes a native dialog that was previously closed', async () => {
		const item = nestedChoice('role="option"')
		const dialog = addDialog('<dialog></dialog>')
		item.onclick = () => dialog.setAttribute('open', '')
		const result = await withClickSettlement(async () => {
			item.click()
			return clicked
		}, false)
		expect(result.message).toContain('New visible dialog observed.')
	})

	it.each([false, true])(
		'ignores stale, hidden, closed and offscreen dialogs without retrying (fast=%s)',
		async (fast) => {
			addDialog()
			const item = nestedChoice('role="menuitemcheckbox"')
			const click = vi.fn(async () => {
				item.click()
				addDialog('<dialog></dialog>')
				addDialog().parentElement!.setAttribute('aria-hidden', 'true')
				addDialog().parentElement!.hidden = true
				addDialog().parentElement!.style.opacity = '0'
				addDialog().parentElement!.style.display = 'none'
				addDialog().parentElement!.style.visibility = 'hidden'
				addDialog(undefined, new DOMRect(1, 1, 0, 0))
				addDialog(undefined, new DOMRect(-200, 10, 80, 80))
				return clicked
			})
			const result = withClickSettlement(click, fast)
			if (fast) await vi.advanceTimersByTimeAsync(220)
			expect(await result).toMatchObject({
				success: true,
				message: expect.stringContaining('No new visible dialog observed yet.'),
			})
			expect(click).toHaveBeenCalledOnce()
		}
	)

	it('preserves ordinary click and failure results with no extra delay in normal mode', async () => {
		const button = document.body.appendChild(document.createElement('button'))
		button.onclick = () => {
			addDialog()
		}
		const result = await withClickSettlement(async () => {
			button.click()
			return clicked
		}, false)
		expect(result).toBe(clicked)
		const failed = { success: false, message: 'Blocked' }
		const item = nestedChoice('role="menuitem"')
		expect(
			await withClickSettlement(async () => {
				item.click()
				return failed
			})
		).toBe(failed)
	})
})
