import { describe, expect, it } from 'vitest'

import { nativeMouseStatus } from './nativeMouseMessages'
import { nativeMouseUsed, taskMessage } from './taskMessage'

describe('pointer feedback', () => {
	it.each([
		['Multiple labels in this item. Choose a specific control.', '多个文本标签'],
		['Target contains a separate control. Choose its own index.', '独立控件'],
	])('preserves candidate indexes in %s', (reason, translated) => {
		expect(taskMessage(reason, true)).toContain(translated)
		for (const action of ['click', 'hover']) {
			const prefix = 'Failed to ' + action + ' element: Error: ' + reason
			expect(taskMessage(prefix, true)).toContain(translated)
			const message = prefix + ' Available indexes: [4], [7].'
			expect(taskMessage(message, true)).toContain('[4], [7]')
			expect(taskMessage(message, false)).toBe(message)
		}
	})
	it('reports a pending target separately from a forbidden or covered target', () => {
		const reason = 'Click target is not ready. Observe again.'
		for (const text of [reason, 'Failed to click element: Error: ' + reason])
			expect(taskMessage(text, true)).toContain('尚未就绪')
	})
	it('keeps the native badge for older steps and translates the current notice without losing labels or subsequent feedback', () => {
		const start = '✅ Clicked element (Item A). '
		const end = ' New visible dialog observed. Verify its contents in the next page state.'
		const old = start + 'Native mouse used after 3 failed reveals. Verify the result.' + end
		const current = start + nativeMouseStatus.used + end
		expect(nativeMouseUsed(old)).toBe(true)
		expect(nativeMouseUsed(current)).toBe(true)
		expect(nativeMouseUsed(start + end)).toBe(false)
		expect(taskMessage(current, false)).toBe(current)
		expect(taskMessage(current, true)).toMatch(
			/^✅ Clicked element \(Item A\)\. .*3 次.*原生鼠标.* New visible dialog observed\./
		)
		expect(
			taskMessage(
				'Native mouse stopped after 3 failed reveals. Check the active tab, target and debugger availability.',
				true
			)
		).toContain('模拟悬停')
	})
	it.each(['disabled', 'uncertain', 'stopped'] as const)(
		'reports three attempts on %s without labelling an action as successful',
		(status) => {
			const message = nativeMouseStatus[status]
			expect(nativeMouseUsed(message)).toBe(false)
			expect(taskMessage(message, true)).toContain('3 次')
			expect(taskMessage(message, false)).toBe(message)
		}
	)
})
