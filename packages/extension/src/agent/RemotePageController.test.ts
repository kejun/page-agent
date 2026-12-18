// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RemotePageController } from './RemotePageController'
import { handlePageControlMessage } from './RemotePageController.background'
import { initPageController } from './RemotePageController.content'
import { TabsController } from './TabsController'

const { click, input, show, hide, dispose, hover } = vi.hoisted(() => ({
	click: vi.fn(),
	hover: vi.fn(),
	input: vi.fn(),
	show: vi.fn(),
	hide: vi.fn(),
	dispose: vi.fn(),
}))
vi.mock('@page-agent/page-controller', () => ({
	PageController: class {
		async getBrowserState() {
			return { title: 'Task', url: location.href, header: '', content: '[0]<input />', footer: '' }
		}
		async getIndexedControls() {
			return [0]
		}
		clickElement = click
		hoverElement = hover
		inputText = input
		initMask() {}
		showMask = show
		hideMask = hide
		dispose = dispose
		cleanUpHighlights() {}
	},
}))

const ok = { success: true, message: 'Clicked' }
type Message = Parameters<typeof handlePageControlMessage>[0]
type Listener = (message: Message, sender: object, reply: (v: unknown) => void) => void

const storageGet = vi.fn<() => Promise<Record<string, unknown>>>()
const onChange =
	vi.fn<(listener: Parameters<typeof chrome.storage.onChanged.addListener>[0]) => void>()
function update(values: Record<string, unknown>) {
	const changes = Object.fromEntries(
		Object.entries(values).map(([key, newValue]) => [key, { newValue }])
	)
	for (const [listener] of onChange.mock.calls) listener(changes, 'local')
}

// Simulate Chrome's two message hops. Each tab owns one content script.
function connectTabs(...ids: number[]) {
	const listeners = new Map<number, Listener>()
	const extensionId = 'a'.repeat(32)
	const getURL = (path: string) => 'chrome-extension://' + extensionId + '/' + path
	let current = 0
	const sendMessage = vi.fn(
		(id: number, msg: Message) =>
			new Promise((resolve) => listeners.get(id)!(msg, { id: extensionId }, resolve))
	)
	vi.stubGlobal('chrome', {
		tabs: { sendMessage },
		storage: { local: { get: storageGet }, onChanged: { addListener: onChange } },
		runtime: {
			id: extensionId,
			getURL,
			sendMessage: (msg: Message) =>
				new Promise((resolve) =>
					handlePageControlMessage(
						msg,
						msg.action === 'get_my_tab_id'
							? ({ tab: { id: current } } as chrome.runtime.MessageSender)
							: { id: extensionId, url: getURL('sidepanel.html') },
						resolve
					)
				),
			onMessage: { addListener: (listener: Listener) => listeners.set(current, listener) },
		},
	})
	for (current of ids) initPageController()
	return sendMessage
}

function makeTabs(id: number, url = 'https://example.test/') {
	const tabs = new TabsController()
	tabs.currentTabId = id
	vi.spyOn(tabs, 'getTabInfo').mockResolvedValue({ title: 'Test', url })
	return tabs
}

describe('Remote page controller', () => {
	beforeEach(() => {
		vi.useFakeTimers()
		storageGet.mockReset().mockResolvedValue({})
		onChange.mockClear()
		show.mockReset()
		hide.mockReset()
		dispose.mockReset()
		click.mockReset().mockImplementation(async () => {
			document.querySelector('button')!.click()
			return ok
		})
		input.mockReset().mockResolvedValue(ok)
		document.body.innerHTML =
			'<form><button type="button">Next</button><output></output></form><aside></aside>'
	})
	afterEach(async () => {
		window.dispatchEvent(new Event('pagehide'))
		await vi.advanceTimersByTimeAsync(0)
		vi.clearAllTimers()
		vi.useRealTimers()
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
		document.body.replaceChildren()
	})

	it('rejects a superseded snapshot at the same URL and allows a fresh attempt', async () => {
		connectTabs(8)
		const tabs = makeTabs(8, location.href)
		const first = new RemotePageController(tabs, true)
		const second = new RemotePageController(tabs, true)
		await first.getBrowserState()
		await second.getBrowserState()
		expect((await first.inputText(0, 'value')).message).toContain('Page changed')
		expect(input).not.toHaveBeenCalled()
		await first.getBrowserState()
		expect((await first.inputText(0, 'value')).success).toBe(true)
		expect(input).toHaveBeenCalledOnce()
	})

	it('routes hover to the same indexed tab without sending a click', async () => {
		const send = connectTabs(8)
		hover.mockResolvedValueOnce(ok)
		await new RemotePageController(makeTabs(8), true).hoverElement(0)
		expect(send).toHaveBeenCalledWith(
			8,
			expect.objectContaining({ action: 'hover_element', payload: [0] }),
			{ frameId: 0 }
		)
		expect(hover).toHaveBeenCalledWith(0)
		expect(click).not.toHaveBeenCalled()
	})

	it.each([true, false])(
		'passes an optional focus recovery only for a bound input (fast=%s)',
		async (fast) => {
			const send = connectTabs(8)
			const tabs = makeTabs(8, location.href)
			vi.spyOn(tabs, 'getTrackedTab').mockReturnValue({
				id: 8,
				windowId: 5,
				url: location.href,
				title: 'Test',
			})
			const pc = new RemotePageController(tabs, fast)
			await pc.getBrowserState()
			expect((await pc.inputText(0, 'value')).success).toBe(true)
			expect(send).toHaveBeenLastCalledWith(
				8,
				expect.objectContaining({
					action: 'input_text',
					payload: [0, 'value'],
					snapshotId: expect.any(String),
					nativeToken: expect.any(String),
				}),
				{ frameId: 0 }
			)
			expect(input).toHaveBeenCalledExactlyOnceWith(
				0,
				'value',
				fast,
				expect.objectContaining({ activate: expect.any(Function) })
			)
			await pc.inputText(0, 'other', true)
			expect(input).toHaveBeenLastCalledWith(0, 'other', fast)
			expect(click).not.toHaveBeenCalled()
		}
	)

	it('only offers local review after clicking a copy control, invalidating on the next action', async () => {
		connectTabs(1)
		const pc = new RemotePageController(makeTabs(1), true)
		document.querySelector('button')!.setAttribute('aria-label', 'Copy value')
		const result = pc.clickElement(2)
		await vi.advanceTimersByTimeAsync(250)
		expect(await result).toMatchObject({ success: true, copyControl: true })
		expect(pc.copyRequestedAt).toBeDefined()
		await pc.inputText(5, 'test')
		expect(pc.copyRequestedAt).toBeUndefined()
	})

	it('forwards the choice per action, with no sticky mode on a reused tab or a second tab', async () => {
		const send = connectTabs(1, 2)
		const first = makeTabs(1)
		const fast = new RemotePageController(first, true)
		const normal = new RemotePageController(first)
		const other = new RemotePageController(makeTabs(2))
		await fast.inputText(6, 'alpha')
		await other.inputText(7, 'beta')
		await normal.inputText(6, 'gamma', true)
		expect(input.mock.calls).toEqual([
			[6, 'alpha', true],
			[7, 'beta', false],
			[6, 'gamma', false],
		])
		expect(send.mock.calls.map(([id]) => id)).toEqual([1, 2, 1])

		const complete = vi.fn()
		const result = normal.clickElement(6, true).then(complete)
		await vi.advanceTimersByTimeAsync(999)
		expect(complete).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		await result
		expect(click.mock.calls).toEqual([[6, false]])
		expect(complete).toHaveBeenCalledWith(ok)
	})

	it('waits for local changes to go quiet, ignoring a busy sibling and without dispatching twice', async () => {
		connectTabs(1)
		const button = document.querySelector('button')!
		button.onclick = () => button.setAttribute('aria-expanded', 'true')
		const complete = vi.fn()
		const result = new RemotePageController(makeTabs(1), true).clickElement(5).then(complete)
		await vi.advanceTimersByTimeAsync(55)
		expect(complete).not.toHaveBeenCalled()
		document.querySelector('output')!.textContent = 'Updated'
		await vi.advanceTimersByTimeAsync(55)
		expect(complete).not.toHaveBeenCalled()
		document.querySelector('aside')!.textContent = 'Unrelated'
		await vi.advanceTimersByTimeAsync(40)
		expect(complete).toHaveBeenCalledWith(ok)
		await result
		expect(click.mock.calls).toEqual([[5, true]])
	})

	it('allows pending navigation to start and stops waiting when the document leaves', async () => {
		connectTabs(1)
		const complete = vi.fn()
		const result = new RemotePageController(makeTabs(1), true).clickElement(7).then(complete)
		await vi.advanceTimersByTimeAsync(140)
		expect(complete).not.toHaveBeenCalled()
		window.dispatchEvent(new Event('pagehide'))
		await vi.advanceTimersByTimeAsync(0)
		expect(complete).toHaveBeenCalledWith(ok)
		await result
		expect(click).toHaveBeenCalledOnce()
	})

	it('does not treat the start of a busy form as completion', async () => {
		connectTabs(1)
		const form = document.querySelector('form')!
		document.querySelector('button')!.onclick = () => form.setAttribute('aria-busy', 'true')
		const complete = vi.fn()
		const result = new RemotePageController(makeTabs(1), true).clickElement(8).then(complete)
		await vi.advanceTimersByTimeAsync(280)
		expect(complete).not.toHaveBeenCalled()
		form.removeAttribute('aria-busy')
		await vi.advanceTimersByTimeAsync(100)
		expect(complete).toHaveBeenCalledWith(ok)
		await result
	})

	it('returns a blocked click immediately without a fallback click', async () => {
		connectTabs(1)
		const blocked = { success: false, message: 'Control is covered' }
		click.mockResolvedValueOnce(blocked)
		await expect(new RemotePageController(makeTabs(1), true).clickElement(4)).resolves.toEqual(
			blocked
		)
		expect(click).toHaveBeenCalledOnce()
	})

	it('caps the wait for a continuously changing control', async () => {
		connectTabs(1)
		const output = document.querySelector('output')!
		const complete = vi.fn()
		const result = new RemotePageController(makeTabs(1), true).clickElement(7).then(complete)
		for (let tick = 1; tick <= 10; tick++) {
			await vi.advanceTimersByTimeAsync(45)
			output.textContent = String(tick)
		}
		expect(complete).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(60)
		expect(complete).toHaveBeenCalledWith(ok)
		await result
		expect(click).toHaveBeenCalledOnce()
	})

	it('does not send a stale index to a new tab during an asynchronous URL check', async () => {
		const send = connectTabs(1, 2)
		const tabs = makeTabs(1)
		const result = new RemotePageController(tabs, true).clickElement(4)
		tabs.currentTabId = 2
		await expect(result).resolves.toMatchObject({ success: false })
		expect(send).not.toHaveBeenCalled()
	})

	it('reports uncertainty without retrying when a navigation closes the message port', async () => {
		const send = connectTabs(1)
		vi.spyOn(console, 'error').mockImplementation(() => {})
		send.mockRejectedValueOnce(new Error('Channel closed'))
		await expect(
			new RemotePageController(makeTabs(1), true).clickElement(9)
		).resolves.toMatchObject({
			success: false,
			message: expect.stringMatching(/outcome unknown.*Channel closed/),
		})
		expect(send).toHaveBeenCalledOnce()
	})

	it('reads once per tab, then renews only the owner timer without repainting or losing its index', async () => {
		connectTabs(1, 2)
		await vi.advanceTimersByTimeAsync(20_000)
		expect(storageGet).toHaveBeenCalledTimes(2)
		expect(vi.getTimerCount()).toBe(0)
		update({ currentTabId: 1, isAgentRunning: true, agentHeartbeat: Date.now() })
		await vi.advanceTimersByTimeAsync(1_500)
		update({ agentHeartbeat: Date.now() })
		await vi.advanceTimersByTimeAsync(1_000)
		expect(show).toHaveBeenCalledOnce()
		expect(hide).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(1)
		await vi.advanceTimersByTimeAsync(1_000)
		expect(hide).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
		update({ agentHeartbeat: Date.now() })
		await vi.advanceTimersByTimeAsync(0)
		expect(show.mock.contexts[1]).toBe(show.mock.contexts[0])
		expect(dispose).not.toHaveBeenCalled()
		expect(storageGet).toHaveBeenCalledTimes(2)
	})

	it('merges a racing ownership change ahead of a delayed startup snapshot', async () => {
		const read = Promise.withResolvers<Record<string, unknown>>()
		storageGet.mockReturnValueOnce(read.promise)
		connectTabs(1)
		update({ currentTabId: 2 })
		read.resolve({ currentTabId: 1, isAgentRunning: true, agentHeartbeat: Date.now() })
		await vi.advanceTimersByTimeAsync(0)
		expect(show).not.toHaveBeenCalled()
		update({ currentTabId: 1 })
		await vi.advanceTimersByTimeAsync(0)
		expect(show).toHaveBeenCalledOnce()
		update({ currentTabId: 2 })
		await vi.advanceTimersByTimeAsync(0)
		expect(hide).toHaveBeenCalledOnce()
		expect(dispose).not.toHaveBeenCalled()
		expect(vi.getTimerCount()).toBe(0)
	})

	it('serializes stop after late mask initialization', async () => {
		const loading = Promise.withResolvers<undefined>()
		show.mockReturnValueOnce(loading.promise)
		connectTabs(1)
		update({ currentTabId: 1, isAgentRunning: true, agentHeartbeat: Date.now() })
		await vi.advanceTimersByTimeAsync(0)
		update({ isAgentRunning: false })
		await vi.advanceTimersByTimeAsync(0)
		expect(dispose).not.toHaveBeenCalled()
		loading.resolve(undefined)
		await vi.advanceTimersByTimeAsync(0)
		expect(dispose).toHaveBeenCalledOnce()
		expect(dispose.mock.contexts[0]).toBe(show.mock.contexts[0])
		expect(vi.getTimerCount()).toBe(0)
	})

	it('suspends the owner timer in BFCache and refreshes the snapshot once on restoration', async () => {
		storageGet.mockResolvedValue({
			currentTabId: 1,
			isAgentRunning: true,
			agentHeartbeat: Date.now(),
		})
		connectTabs(1)
		await vi.advanceTimersByTimeAsync(0)
		window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }))
		await vi.advanceTimersByTimeAsync(0)
		expect(hide).toHaveBeenCalledOnce()
		expect(vi.getTimerCount()).toBe(0)
		await vi.advanceTimersByTimeAsync(2_500)
		window.dispatchEvent(new Event('pageshow'))
		await vi.advanceTimersByTimeAsync(0)
		expect(storageGet).toHaveBeenCalledTimes(2)
		expect(show).toHaveBeenCalledOnce()
		expect(dispose).not.toHaveBeenCalled()
	})
})
