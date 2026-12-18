import { afterEach, describe, expect, it, vi } from 'vitest'

import { handlePageControlMessage } from './RemotePageController.background'
import { handleNativeMouseMessage } from './nativeMouse.background'

const id = 'a'.repeat(32)
const getURL = (path: string) => 'chrome-extension://' + id + '/' + path
const panel = { id, url: getURL('sidepanel.html') }
const url = 'https://app.test/list'
const tab = { id: 17, windowId: 8, active: true, status: 'complete', url }
const sender = { id, url, tab: tab as chrome.tabs.Tab, frameId: 0, documentId: 'doc-17' }
const action = {
	type: 'PAGE_CONTROL' as const,
	action: 'click_element',
	targetTabId: tab.id,
	expectedUrl: url,
	expectedWindowId: tab.windowId,
	payload: [3],
	snapshotId: 'snapshot',
}
const input = { action: 'input_text', payload: [3, 'private input'] }
interface Reply {
	ok: boolean
	disabled?: boolean
	uncertain?: boolean
	error?: string
}

function fixture() {
	const attach = vi.fn(async () => {})
	const detach = vi.fn(async () => {})
	const sendCommand = vi.fn(
		async (_target: unknown, _method: string, _params: { type: string }) => {}
	)
	const get = vi.fn().mockResolvedValue(tab)
	const windowInfo = vi.fn().mockResolvedValue({ id: tab.windowId, focused: true })
	const check = vi.fn().mockResolvedValue({ ok: true, x: 90.5, y: 41 })
	const waiting = Promise.withResolvers<unknown>()
	const sendMessage = vi.fn(
		(tabId: number, command: { type: string; nativeToken?: string }, options: unknown) =>
			command.type === 'PAGE_CONTROL' ? waiting.promise : check(tabId, command, options)
	)
	const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() })
	const focus = event()
	const setting = vi.fn().mockResolvedValue({})
	vi.stubGlobal('chrome', {
		runtime: { id, getURL },
		storage: { local: { get: setting } },
		tabs: { get, sendMessage, onActivated: event(), onUpdated: event() },
		windows: { get: windowInfo, onFocusChanged: focus },
		debugger: { attach, detach, sendCommand },
	})
	const start = async (change = {}, from: chrome.runtime.MessageSender = panel) => {
		const closed = new Promise((resolve) =>
			handlePageControlMessage({ ...action, ...change }, from, resolve)
		)
		await Promise.resolve()
		const token = sendMessage.mock.calls.at(-1)?.[1].nativeToken
		const request = (params = {}, source: chrome.runtime.MessageSender = sender) =>
			new Promise<Reply>((resolve) =>
				handleNativeMouseMessage(
					{ type: 'NATIVE_MOUSE', token, failures: 3, ...params },
					source,
					(reply) => resolve(reply as Reply)
				)
			)
		return {
			token,
			request,
			finish: async () => {
				waiting.resolve({ success: true })
				await closed
			},
		}
	}
	return { start, get, windowInfo, attach, detach, check, sendCommand, focus, setting }
}
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

describe('one-use native mouse grant', () => {
	it.each(['click_element', 'hover_element'])(
		'checks the same document after moving for %s',
		async (name) => {
			const { start, attach, detach, check, sendCommand, get, windowInfo } = fixture()
			const { request, finish, token } = await start({ action: name })
			expect(token).toBeTruthy()
			expect(get).not.toHaveBeenCalled()
			expect(windowInfo).not.toHaveBeenCalled()
			expect(await request()).toEqual({ ok: true })
			expect((await request()).ok).toBe(false)
			await finish()
			expect(attach).toHaveBeenCalledExactlyOnceWith({ tabId: 17 }, '1.3')
			expect(detach).toHaveBeenCalledExactlyOnceWith({ tabId: 17 })
			expect(check.mock.calls).toEqual(
				['move', 'press'].map((stage) => [
					17,
					{ type: 'NATIVE_MOUSE_CHECK', token, stage },
					{ documentId: 'doc-17' },
				])
			)
			expect(sendCommand.mock.calls.map(([, , params]) => params.type)).toEqual(
				name === 'click_element' ? ['mouseMoved', 'mousePressed', 'mouseReleased'] : ['mouseMoved']
			)
			for (const [target, method, params] of sendCommand.mock.calls) {
				expect(target).toEqual({ tabId: 17 })
				expect(method).toBe('Input.dispatchMouseEvent')
				expect(params).toMatchObject({ x: 90.5, y: 41 })
			}
		}
	)
	it('accepts the panel opened as a tab but expires the grant when the original call returns', async () => {
		const { start, attach } = fixture()
		const { token, request, finish } = await start(
			{},
			{ ...panel, tab: { ...tab, url: panel.url } as chrome.tabs.Tab, frameId: 0 }
		)
		expect(token).toBeTruthy()
		await finish()
		expect((await request()).ok).toBe(false)
		expect(attach).not.toHaveBeenCalled()
	})
	it.each(['private input', ''])('uses only mouse commands to focus an input %#', async (text) => {
		const { start, sendCommand, check } = fixture()
		const { request, finish, token } = await start({ action: 'input_text', payload: [3, text] })
		expect(token).toBeTruthy()
		expect(await request()).toEqual({ ok: true })
		expect((await request()).ok).toBe(false)
		await finish()
		expect(sendCommand.mock.calls.map(([, , params]) => params.type)).toEqual([
			'mouseMoved',
			'mousePressed',
			'mouseReleased',
		])
		for (const [, method] of sendCommand.mock.calls) expect(method).toBe('Input.dispatchMouseEvent')
		expect(JSON.stringify([check.mock.calls, sendCommand.mock.calls])).not.toContain(
			'private input'
		)
	})
	it('rejects a valid input payload from a content script', async () => {
		const { start, attach } = fixture()
		const { token, request, finish } = await start(input, sender)
		expect(token).toBeUndefined()
		expect((await request()).ok).toBe(false)
		await finish()
		expect(attach).not.toHaveBeenCalled()
	})
	it.each([
		{ action: 'input_text' },
		{ action: 'input_text', payload: [3, null] },
		{ action: 'input_text', payload: [3, { text: 'test' }] },
		{ action: 'input_text', payload: [3, 'test', true] },
		{ action: 'input_text', payload: [-1, 'test'] },
		{ action: 'input_text', payload: ['3', 'test'] },
		{ action: 'select_option', payload: [3, 'test'] },
		{ payload: [-1] },
		{ payload: [1.5] },
		{ payload: ['2'] },
		{ payload: [1, 2] },
		{ snapshotId: '' },
		{ nativeToken: 'supplied' },
		{ expectedUrl: 'chrome://extensions/' },
		{ expectedUrl: 'https://user:password@app.test/' },
		{ expectedWindowId: undefined },
	])('does not mint a token for invalid input %#', async (change) => {
		const { start } = fixture()
		const { token, finish } = await start(change)
		await finish()
		expect(token).toBeUndefined()
	})
	it.each([
		sender,
		{ ...panel, id: 'other' },
		{ ...panel, url: getURL('hub.html') },
		{ ...panel, frameId: 1 },
	])('does not grant a different initiating context %#', async (from) => {
		const { start } = fixture()
		const { token, finish } = await start({}, from)
		await finish()
		expect(token).toBeUndefined()
	})
	it.each([
		{ failures: 2 },
		{ failures: 4 },
		{ x: 10, y: 20 },
		{ method: 'CustomCommand' },
		{ token: 'forged' },
	])('declines an invalid native request %#', async (params) => {
		const { start, attach } = fixture()
		const { request, finish } = await start()
		expect((await request(params)).ok).toBe(false)
		await finish()
		expect(attach).not.toHaveBeenCalled()
	})
	it.each([
		{ id: 'other' },
		{ url: url + '/moved' },
		{ tab: undefined },
		{ frameId: 1 },
		{ documentId: '' },
		{ tab: { ...tab, id: 18 } },
		{ tab: { ...tab, windowId: 19 } },
		{ tab: { ...tab, url: url + '?changed' } },
	])('denies a mismatched content sender %#', async (change) => {
		const { start, attach } = fixture()
		const { request, finish } = await start()
		expect((await request({}, { ...sender, ...change } as chrome.runtime.MessageSender)).ok).toBe(
			false
		)
		await finish()
		expect(attach).not.toHaveBeenCalled()
	})
	it.each([
		{ active: false },
		{ frozen: true },
		{ discarded: true },
		{ url: url + '/moved' },
		{ pendingUrl: url },
		{ status: 'loading' },
		{ windowId: 44 },
	])('refuses an unavailable target %#', async (change) => {
		const { start, get, attach } = fixture()
		const { request, finish } = await start()
		get.mockResolvedValue({ ...tab, ...change })
		expect((await request()).ok).toBe(false)
		await finish()
		expect(attach).not.toHaveBeenCalled()
	})
	it.each([
		{ mode: 'disabled', change: action },
		{ mode: 'disabled', change: input },
		{ mode: 'unavailable', change: action },
	])(
		'does not attach with native mouse settings $mode for $change.action',
		async ({ mode, change }) => {
			const { start, setting, attach, check } = fixture()
			const { request, finish } = await start(change)
			expect(setting).not.toHaveBeenCalled()
			if (mode === 'disabled') setting.mockResolvedValue({ nativeMouseEnabled: false })
			else setting.mockRejectedValue(new Error('Storage unavailable'))
			const reply = await request()
			expect(reply.ok).toBe(false)
			expect(reply.disabled).toBe(mode === 'disabled' ? true : undefined)
			await finish()
			expect(setting).toHaveBeenCalledExactlyOnceWith('nativeMouseEnabled')
			expect(attach).not.toHaveBeenCalled()
			expect(check).not.toHaveBeenCalled()
		}
	)
	it('atomically consumes the token before awaiting browser checks', async () => {
		const { start, setting, attach } = fixture()
		const { request, finish } = await start()
		setting.mockResolvedValue({ nativeMouseEnabled: true })
		const first = request()
		expect((await request()).ok).toBe(false)
		expect(await first).toEqual({ ok: true })
		await finish()
		expect(attach).toHaveBeenCalledOnce()
	})
	it('rejects an intervening focus round trip and removes listeners', async () => {
		const { start, sendCommand, focus, detach } = fixture()
		const { request, finish } = await start()
		sendCommand.mockImplementationOnce(async () => {
			const onFocus = focus.addListener.mock.calls[0][0]
			onFocus(-1)
			onFocus(tab.windowId)
		})
		expect((await request()).ok).toBe(false)
		await finish()
		expect(sendCommand).toHaveBeenCalledOnce()
		expect(focus.removeListener).toHaveBeenCalledExactlyOnceWith(focus.addListener.mock.calls[0][0])
		expect(detach).toHaveBeenCalledOnce()
	})
	it('releases the debugger if the original command ends during a check', async () => {
		const { start, check, detach, sendCommand } = fixture()
		const { request, finish } = await start()
		check.mockImplementationOnce(async () => {
			await finish()
			return { ok: true, x: 10, y: 10 }
		})
		expect((await request()).ok).toBe(false)
		expect(sendCommand).not.toHaveBeenCalled()
		expect(detach).toHaveBeenCalledOnce()
	})
	it('detaches when the content receiver never replies', async () => {
		vi.useFakeTimers()
		const { start, check, detach, sendCommand } = fixture()
		const { request, finish } = await start()
		check.mockReturnValueOnce(new Promise(() => {}))
		const result = request()
		await vi.advanceTimersByTimeAsync(3000)
		expect((await result).ok).toBe(false)
		await finish()
		expect(sendCommand).not.toHaveBeenCalled()
		expect(detach).toHaveBeenCalledOnce()
	})
	it('does not attach in a background window', async () => {
		const { start, windowInfo, attach } = fixture()
		const { request, finish } = await start()
		windowInfo.mockResolvedValue({ id: 8, focused: false })
		expect((await request()).ok).toBe(false)
		await finish()
		expect(attach).not.toHaveBeenCalled()
	})
	it('never detaches another debugger when attach fails', async () => {
		const { start, attach, detach, sendCommand } = fixture()
		const { request, finish } = await start()
		attach.mockRejectedValueOnce(new Error('Another debugger is attached'))
		expect((await request()).ok).toBe(false)
		expect((await request()).ok).toBe(false)
		await finish()
		expect(detach).not.toHaveBeenCalled()
		expect(sendCommand).not.toHaveBeenCalled()
	})
	it.each([
		{ ok: false },
		{ ok: true, x: 10, y: 41 },
		{ ok: true, x: NaN, y: 41 },
		{ ok: true, x: 90.5, y: -10 },
	])('never presses a moved or invalid target %#', async (point) => {
		const { start, check, sendCommand, detach } = fixture()
		const { request, finish } = await start()
		check.mockResolvedValueOnce({ ok: true, x: 90.5, y: 41 }).mockResolvedValueOnce(point)
		expect((await request()).ok).toBe(false)
		await finish()
		expect(sendCommand).toHaveBeenCalledOnce()
		expect(detach).toHaveBeenCalledOnce()
	})
	it.each(['move', 'press'])(
		'detects a target replaced during the browser context check before %s',
		async (stage) => {
			const { start, check, get, sendCommand, detach } = fixture()
			const { request, finish } = await start()
			get.mockImplementation(async () => {
				// First get is before attach. The next two precede move and press.
				if (get.mock.calls.length === (stage === 'move' ? 2 : 3))
					check.mockResolvedValue({ ok: false })
				return tab
			})
			expect((await request()).ok).toBe(false)
			await finish()
			expect(sendCommand).toHaveBeenCalledTimes(stage === 'move' ? 0 : 1)
			expect(detach).toHaveBeenCalledOnce()
		}
	)
	it.each(['move', 'press'])(
		'refuses input when focus changes during the %s point check',
		async (when) => {
			const { start, check, focus, sendCommand, detach } = fixture()
			const { request, finish } = await start()
			check.mockImplementation(async (_id, { stage }) => {
				if (stage === when) focus.addListener.mock.calls[0][0](-1)
				return { ok: true, x: 10, y: 15 }
			})
			expect((await request()).ok).toBe(false)
			await finish()
			expect(sendCommand).toHaveBeenCalledTimes(when === 'move' ? 0 : 1)
			expect(detach).toHaveBeenCalledOnce()
		}
	)
	it.each([action, input])(
		'releases and detaches exactly once after a lost press acknowledgement for $action',
		async (change) => {
			const { start, sendCommand, detach } = fixture()
			const { request, finish } = await start(change)
			sendCommand.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('lost'))
			expect(await request()).toMatchObject({ ok: false, uncertain: true })
			expect((await request()).ok).toBe(false)
			await finish()
			expect(sendCommand.mock.calls.map(([, , p]) => p.type)).toEqual([
				'mouseMoved',
				'mousePressed',
				'mouseReleased',
			])
			expect(detach).toHaveBeenCalledOnce()
		}
	)
})
