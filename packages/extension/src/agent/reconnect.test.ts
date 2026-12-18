// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { RemotePageController } from './RemotePageController'
import { handlePageControlMessage } from './RemotePageController.background'
import { TabsController } from './TabsController'

const id = 'a'.repeat(32)
const panel = 'chrome-extension://' + id + '/sidepanel.html'
const url = 'https://app.example.test/'
const current = { id: 42, windowId: 7, url, title: 'Test', active: true, status: 'complete' }
const state = {
	snapshotId: 'doc-42-snapshot',
	indexes: [1],
	title: 'Test',
	url,
	header: 'Page',
	content: '[1]<button>Test</button>',
	footer: '',
}
const missing = new Error('Could not establish connection. Receiving end does not exist.')

function fixture(sender: chrome.runtime.MessageSender = { id, url: panel }) {
	const tabs = new TabsController()
	tabs.currentTabId = current.id
	vi.spyOn(tabs, 'getTabInfo').mockResolvedValue(current)
	vi.spyOn(tabs, 'getTrackedTab').mockReturnValue(current)
	const send = vi.fn().mockRejectedValueOnce(missing).mockResolvedValue(state)
	const get = vi.fn().mockResolvedValue(current)
	const inject = vi.fn().mockResolvedValue([{ frameId: 0, documentId: 'doc-42' }])
	const runtime = {
		id,
		getURL: (path: string) => 'chrome-extension://' + id + '/' + path,
		sendMessage: (msg: Parameters<typeof handlePageControlMessage>[0]) =>
			new Promise((resolve) => handlePageControlMessage(msg, sender, resolve)),
	}
	vi.stubGlobal('chrome', {
		runtime,
		tabs: { get, sendMessage: send },
		scripting: { executeScript: inject },
	})
	vi.spyOn(console, 'error').mockImplementation(() => {})
	return { send, get, inject, controller: new RemotePageController(tabs, true) }
}

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe('Active page connection after an extension update', () => {
	it('restores a missing receiver once, then reads the bound document and uses a local clock', async () => {
		const { controller, inject, send } = fixture()
		await expect(controller.getBrowserState()).resolves.toMatchObject({ content: state.content })
		expect(inject).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				target: { tabId: 42, frameIds: [0] },
				files: ['content-scripts/content.js'],
			})
		)
		expect(send).toHaveBeenLastCalledWith(
			42,
			expect.objectContaining({ action: 'get_browser_state' }),
			{ documentId: 'doc-42' }
		)
		expect(Number.isFinite(await controller.getLastUpdateTime())).toBe(true)
		expect(send).toHaveBeenCalledTimes(2)
	})
	it('adds no extra browser calls on the normal path', async () => {
		const { controller, inject, get, send } = fixture()
		send.mockReset().mockResolvedValue(state)
		await controller.getBrowserState()
		expect(Number.isFinite(await controller.getLastUpdateTime())).toBe(true)
		expect(send).toHaveBeenCalledOnce()
		expect(get).not.toHaveBeenCalled()
		expect(inject).not.toHaveBeenCalled()
	})
	it.each([
		null,
		undefined,
		{ ...state, snapshotId: undefined },
		{ ...state, indexes: ['1'] },
		{ ...state, url: 'https://unrelated.example.test/' },
		{ success: false, error: 'no receiver' },
		{ ...state, content: null },
		{ ...state, footer: undefined },
	])('rejects an invalid observation before prompting the model (%#)', async (reply) => {
		const { controller, inject, send } = fixture()
		send.mockReset().mockResolvedValue(reply)
		await expect(controller.getBrowserState()).rejects.toThrow(/refresh/i)
		expect(inject).not.toHaveBeenCalled()
	})
	it.each([
		{ active: false },
		{ pendingUrl: url + 'next' },
		{ windowId: 8 },
		{ url: 'chrome://extensions' },
		{ url: url + 'other' },
		{ status: 'loading' },
		{ discarded: true },
	])('does not reconnect an unavailable or changed tab (%#)', async (delta) => {
		const { controller, get, inject } = fixture()
		get.mockResolvedValue({ ...current, ...delta })
		await expect(controller.getBrowserState()).rejects.toThrow(/refresh/i)
		expect(inject).not.toHaveBeenCalled()
	})
	it('never lets a content script initiate a repair', async () => {
		const { controller, inject } = fixture({ id, url, tab: current as chrome.tabs.Tab })
		await expect(controller.getBrowserState()).rejects.toThrow(/refresh/i)
		expect(inject).not.toHaveBeenCalled()
	})
	it('stops if the tab changes during attachment', async () => {
		const { controller, send, get } = fixture()
		get.mockResolvedValueOnce(current).mockResolvedValueOnce({ ...current, url: url + 'elsewhere' })
		await expect(controller.getBrowserState()).rejects.toThrow(/refresh/i)
		expect(send).toHaveBeenCalledOnce()
	})
	it('does not retry a second connection failure or re-run actions', async () => {
		const { controller, send, inject } = fixture()
		send.mockRejectedValue(missing)
		await expect(controller.getBrowserState()).rejects.toThrow(/refresh/i)
		expect(send).toHaveBeenCalledTimes(2)
		expect(inject).toHaveBeenCalledOnce()
		await expect(controller.clickElement(1)).resolves.toMatchObject({ success: false })
		expect(send).toHaveBeenCalledTimes(3)
		expect(inject).toHaveBeenCalledOnce()
	})
	it('does not replace a listener that failed during a read', async () => {
		const { controller, send, inject } = fixture()
		send
			.mockReset()
			.mockRejectedValue(new Error('The message port closed before a response was received.'))
		await expect(controller.getBrowserState()).rejects.toThrow(/refresh/i)
		expect(inject).not.toHaveBeenCalled()
	})
})
