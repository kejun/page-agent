// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { type Root, createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LocalCopyReview } from './LocalCopyReview'

// The DOM emulator has no trusted input source. Mark only the test user's actions.
function trusted(event: Event) {
	return Object.defineProperty(event, 'isTrusted', { value: true })
}

describe('local clipboard review', () => {
	let host: HTMLDivElement
	let root: Root
	let clock = Date.now()
	const read = vi.fn<() => Promise<string>>()
	const send = vi.fn()
	const save = vi.fn()
	const render = async (requestedAt = clock) =>
		act(async () => root.render(createElement(LocalCopyReview, { requestedAt })))
	const click = async (label: string) => {
		const button = Array.from(host.querySelectorAll('button')).find(
			(el) => (el.getAttribute('aria-label') ?? el.textContent) === label
		)
		expect(button).toBeDefined()
		await act(async () => {
			button!.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true })))
		})
	}
	beforeEach(() => {
		clock += 100_000
		vi.useFakeTimers()
		vi.setSystemTime(clock)
		vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
		vi.stubGlobal('navigator', { clipboard: { readText: read.mockReset() } })
		vi.stubGlobal('fetch', send)
		vi.stubGlobal('chrome', { storage: { local: { set: save } }, runtime: { sendMessage: send } })
		host = document.createElement('div')
		root = createRoot(host)
	})
	afterEach(async () => {
		await act(async () => root.unmount())
		vi.useRealTimers()
		vi.unstubAllGlobals()
		expect(send).not.toHaveBeenCalled()
		expect(save).not.toHaveBeenCalled()
	})

	it('does not read on mount or synthetic clicks, displays plain text only once and forgets it on close', async () => {
		const input = '<img src="x">\nexample'
		read.mockResolvedValue(input)
		await render()
		expect(host.textContent).toContain('unverified')
		await act(async () => {
			host.querySelector<HTMLButtonElement>('button:not([aria-label])')!.click()
		})
		expect(read).not.toHaveBeenCalled()
		await click('Read clipboard once')
		expect(read).toHaveBeenCalledTimes(1)
		expect(host.textContent).toContain(input)
		expect(host.querySelector('img')).toBeNull()
		await click('Close clipboard review')
		expect(host.textContent).toBe('')
		await act(async () => root.render(null))
		await render()
		expect(host.textContent).toBe('')
	})

	it('ignores expired requests and late clipboard reads across new requests', async () => {
		const pending = Promise.withResolvers<string>()
		read.mockReturnValue(pending.promise)
		await render(clock - 60_001)
		expect(host.textContent).toBe('')
		await render()
		await click('Read clipboard once')
		await act(async () => vi.advanceTimersByTimeAsync(60_000))
		expect(host.textContent).toBe('')
		await render(Date.now())
		await act(async () => pending.resolve('expired'))
		expect(host.textContent).not.toContain('expired')
		expect(host.textContent).toContain('Read clipboard once')
	})

	it('removes visible results at the original deadline', async () => {
		read.mockResolvedValue('fixture')
		await render(clock - 50_000)
		await click('Read clipboard once')
		expect(host.textContent).toContain('fixture')
		await act(async () => vi.advanceTimersByTimeAsync(10_000))
		expect(host.textContent).toBe('')
		expect(read).toHaveBeenCalledTimes(1)
	})

	it('allows one trusted click and drops a response that arrives after close', async () => {
		const pending = Promise.withResolvers<string>()
		read.mockReturnValue(pending.promise)
		await render()
		const button = host.querySelector('button:not([aria-label])')!
		await act(async () => {
			for (let i = 0; i < 2; i++) {
				button.dispatchEvent(trusted(new MouseEvent('click', { bubbles: true })))
			}
		})
		expect(read).toHaveBeenCalledTimes(1)
		await click('Close clipboard review')
		await act(async () => pending.resolve('late'))
		expect(host.textContent).toBe('')
	})

	it('accepts a local paste after a denied read without disclosing clipboard errors', async () => {
		read.mockRejectedValue(new Error('private failure details'))
		await render()
		await click('Read clipboard once')
		expect(host.textContent).not.toContain('private failure details')
		const input = host.querySelector('textarea')!
		const getData = vi.fn(() => 'example')
		const event = trusted(new Event('paste', { bubbles: true, cancelable: true }))
		Object.defineProperty(event, 'clipboardData', { value: { getData } })
		await act(async () => {
			input.dispatchEvent(event)
		})
		expect(event.defaultPrevented).toBe(true)
		expect(getData).toHaveBeenCalledWith('text/plain')
		expect(host.querySelector('textarea')).toBeNull()
		expect(host.textContent).toContain('example')
		expect(read).toHaveBeenCalledTimes(1)
	})
})
