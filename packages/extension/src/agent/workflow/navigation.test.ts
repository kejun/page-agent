import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { checkSource, openPage } from './navigation'

const source = { id: 1, windowId: 7, url: 'https://start.test/', title: 'Source' }
const seed = 'http://localhost:8080/plans'
const destination = { id: 2, windowId: 7, url: seed, status: 'complete', title: 'Plans' } as const
const signal = new AbortController().signal
type Update = (id: number, info: chrome.tabs.OnUpdatedInfo, tab: Partial<chrome.tabs.Tab>) => void
function channel<F>() {
	const listeners = new Set<F>()
	return {
		addListener: (fn: F) => listeners.add(fn),
		removeListener: (fn: F) => listeners.delete(fn),
		listeners,
	}
}
const updated = channel<Update>()
const removed = channel<(id: number) => void>()
const get = vi.fn<(id: number) => Promise<Partial<chrome.tabs.Tab>>>()
const create = vi.fn<(options: chrome.tabs.CreateProperties) => Promise<Partial<chrome.tabs.Tab>>>()

function notify(tab: typeof destination | Partial<chrome.tabs.Tab>) {
	for (const listener of updated.listeners)
		listener(tab.id!, { status: tab.status, url: tab.url }, tab)
}

beforeEach(() => {
	vi.useFakeTimers()
	get
		.mockReset()
		.mockImplementation(async (id) =>
			id === source.id ? { ...source, status: 'complete' } : destination
		)
	create.mockReset().mockResolvedValue({ id: destination.id })
	vi.stubGlobal('chrome', { tabs: { onUpdated: updated, onRemoved: removed, get, create } })
})
afterEach(() => {
	vi.unstubAllGlobals()
	expect(updated.listeners.size).toBe(0)
	expect(removed.listeners.size).toBe(0)
	expect(vi.getTimerCount()).toBe(0)
	vi.useRealTimers()
})

describe('navigation', () => {
	it('uses the new tab page only as a launcher and never as a content source', async () => {
		const launcher = { ...source, url: 'chrome://newtab/', status: 'complete' as const }
		get.mockResolvedValueOnce(launcher).mockResolvedValueOnce(launcher)
		await expect(checkSource(launcher, signal)).rejects.toThrow()
		await expect(openPage(launcher, seed, signal)).resolves.toMatchObject({ url: seed })
		expect(create).toHaveBeenCalledOnce()
	})

	it('opens a seed in a new inactive tab and reconciles a same-origin redirect already completed at creation', async () => {
		const redirected = 'http://localhost:8080/annual'
		get
			.mockResolvedValueOnce({ ...source, status: 'complete' })
			.mockResolvedValueOnce({ ...destination, url: redirected })
		const result = await openPage(source, seed, signal)
		expect(result).toEqual({ id: 2, windowId: 7, url: redirected, title: 'Plans' })
		expect(create.mock.calls).toEqual([[{ url: seed, windowId: 7, active: false }]])
		expect(get.mock.calls).toEqual([[1], [2]])
	})

	it('keeps simultaneous lanes isolated through provisional URLs, completion and removal', async () => {
		let ready = false
		const third = { ...destination, id: 3, url: 'https://other.test/' }
		get.mockImplementation(async (id) => {
			if (id === 1) return { ...source, status: 'complete' }
			const tab = id === 2 ? destination : third
			return ready ? tab : { ...tab, url: 'about:blank', pendingUrl: tab.url }
		})
		create.mockResolvedValueOnce({ id: 2 }).mockResolvedValueOnce({ id: 3 })
		const left = openPage(source, seed, signal)
		const right = openPage(source, third.url, signal)
		await vi.advanceTimersByTimeAsync(0)
		expect(updated.listeners.size).toBe(2)
		notify({ ...destination, id: 99, url: 'https://ignored.test/' })
		ready = true
		notify(third)
		for (const listener of removed.listeners) listener(2)
		await expect(left).rejects.toThrow(/closed/)
		expect(await right).toMatchObject({ id: 3, url: third.url })
		expect(create).toHaveBeenCalledTimes(2)
	})

	it('ignores stale get replies and validates the live tab after the final event', async () => {
		const early = Promise.withResolvers<Partial<chrome.tabs.Tab>>()
		get
			.mockResolvedValueOnce({ ...source, status: 'complete' })
			.mockReturnValueOnce(early.promise)
			.mockResolvedValueOnce({ ...destination, status: 'loading' })
			.mockResolvedValueOnce({ ...destination, windowId: 9 })
		const result = openPage(source, seed, signal)
		await vi.advanceTimersByTimeAsync(0)
		notify({ ...destination, status: 'loading' })
		early.resolve(destination)
		await vi.advanceTimersByTimeAsync(0)
		expect(updated.listeners.size).toBe(1)
		notify(destination)
		await expect(result).rejects.toThrow(/changed/)
	})

	it.each([
		{ id: 55 },
		{ windowId: 9 },
		{ status: 'loading' },
		{ url: 'https://different.test/' },
		{ pinned: true },
		{ frozen: true },
		{ discarded: true },
		{ pendingUrl: 'https://next.test/' },
	])('does not navigate from a stale source %j', async (change) => {
		get.mockResolvedValueOnce({
			...source,
			status: 'complete',
			...change,
		} as Partial<chrome.tabs.Tab>)
		await expect(openPage(source, seed, signal)).rejects.toThrow(/Source/)
		expect(create).not.toHaveBeenCalled()
	})

	it.each([
		'javascript:alert(1)',
		'https://user:secret@valid.test/',
		'file:///tmp/file',
		'/relative',
	])('rejects unsafe or relative URLs before dispatch', async (url) => {
		await expect(openPage(source, url, signal)).rejects.toThrow(/HTTP/)
		expect(create).not.toHaveBeenCalled()
	})

	it('halts on an observed cross-origin redirect even if the final snapshot comes back to the right site', async () => {
		get
			.mockResolvedValueOnce({ ...source, status: 'complete' })
			.mockResolvedValueOnce({ ...destination, status: 'loading' })
		const result = openPage(source, seed, signal)
		await vi.advanceTimersByTimeAsync(0)
		notify({ ...destination, pendingUrl: 'http://localhost:8081/' })
		notify(destination)
		await expect(result).rejects.toThrow(/origin/)
	})

	it('refuses a cross-origin tab even if the entire navigation happened before subscription', async () => {
		get
			.mockResolvedValueOnce({ ...source, status: 'complete' })
			.mockResolvedValueOnce({ ...destination, url: 'https://wrong.test/' })
		await expect(openPage(source, seed, signal)).rejects.toThrow(/origin/)
	})

	it('sanitizes tab errors and never retries a possibly successful create', async () => {
		get.mockRejectedValueOnce(new Error('secret=foo'))
		await expect(checkSource(source, signal)).rejects.toThrow(/^Tab closed or inaccessible\.$/)
		create.mockRejectedValueOnce(new Error('secret=foo'))
		await expect(openPage(source, seed, signal)).rejects.toThrow(
			/^Tab creation was not confirmed. Check the browser before retrying\.$/
		)
		expect(create).toHaveBeenCalledOnce()
	})

	it('aborts an outstanding source lookup without creating any tab', async () => {
		const controller = new AbortController()
		const late = Promise.withResolvers<Partial<chrome.tabs.Tab>>()
		get.mockReturnValueOnce(late.promise)
		const result = openPage(source, seed, controller.signal)
		controller.abort()
		await expect(result).rejects.toMatchObject({ name: 'AbortError' })
		late.resolve({ ...source, status: 'complete' })
		await vi.advanceTimersByTimeAsync(0)
		expect(create).not.toHaveBeenCalled()
	})

	it('never follows a late creation response after the browser call timed out', async () => {
		const late = Promise.withResolvers<Partial<chrome.tabs.Tab>>()
		create.mockReturnValueOnce(late.promise)
		const result = openPage(source, seed, signal)
		const assertion = expect(result).rejects.toThrow(/timed out/)
		await vi.advanceTimersByTimeAsync(3000)
		await assertion
		late.resolve(destination)
		await vi.advanceTimersByTimeAsync(0)
		expect(create).toHaveBeenCalledOnce()
		expect(get.mock.calls).toEqual([[source.id]])
	})

	it.each(['abort', 'timeout'])(
		'cleans up on %s while loading, without redispatching',
		async (mode) => {
			const controller = new AbortController()
			get
				.mockResolvedValueOnce({ ...source, status: 'complete' })
				.mockResolvedValueOnce({ ...destination, status: 'loading' })
			const result = openPage(source, seed, controller.signal)
			await vi.advanceTimersByTimeAsync(0)
			expect(updated.listeners.size).toBe(1)
			if (mode === 'abort') {
				controller.abort()
				await expect(result).rejects.toMatchObject({ name: 'AbortError' })
			} else {
				const assertion = expect(result).rejects.toThrow(/timed out/)
				await vi.advanceTimersByTimeAsync(15_000)
				await assertion
			}
			expect(create).toHaveBeenCalledOnce()
		}
	)
})
