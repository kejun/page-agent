// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { taskMessage } from '../lib/taskMessage'
import { RemotePageController } from './RemotePageController'
import { TabsController } from './TabsController'

function fixture() {
	const tabs = new TabsController()
	tabs.currentTabId = 17
	const page = {
		url: 'https://app.test/list',
		title: 'Tasks',
		header: 'Top',
		content: '*[0]<button aria-expanded=false>Details />',
		footer: 'End',
	}
	vi.spyOn(tabs, 'getTabInfo').mockImplementation(async () => ({
		url: page.url,
		title: page.title,
	}))
	vi.spyOn(tabs, 'summarizeTabs').mockResolvedValue('')
	const send = vi.fn(async (msg: { action: string }) =>
		msg.action === 'get_browser_state'
			? {
					...page,
					snapshotId: 'test-snapshot',
					indexes: Array.from(page.content.matchAll(/\[(\d+)\]</g), (match) => Number(match[1])),
				}
			: { success: true, message: 'Dispatched' }
	)
	vi.stubGlobal('chrome', { runtime: { sendMessage: send } })
	const sink = vi.fn()
	const pc = new RemotePageController(tabs, true, sink)
	const count = () => send.mock.calls.filter(([msg]) => msg.action !== 'get_browser_state').length
	return { tabs, page, pc, count, sink, send }
}

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe('local action loop detection', () => {
	it('bounds invalid proposals even with changing page text, URLs and different invalid indexes', async () => {
		const { pc, page, count } = fixture()
		await pc.getBrowserState()
		const warning = await pc.clickElement(65)
		expect(warning.message).toContain('Invalid control index [65]')
		expect(taskMessage(warning.message.slice(2).trim(), true)).toContain('[65]')
		page.content = '12:02\n\t*[36]<div>Choose />\n\t\t[37]<input role=combobox />'
		const recovery = await pc.getBrowserState()
		expect(recovery.header).toContain('Valid control indexes: 36, 37')
		await pc.hoverElement(66)
		page.title = 'Updated again'
		page.url += '?tick=2'
		await expect(pc.getBrowserState()).rejects.toThrow(/invalid control indexes/i)
		expect(count()).toBe(0)
		pc.resetTask()
		expect((await pc.getBrowserState()).header).not.toContain('Valid control indexes')
		expect((await pc.clickElement(36)).success).toBe(true)
	})
	it('rejects fake control markup in page text and accepts a fresh target without guessing', async () => {
		const { pc, page, send, count } = fixture()
		send.mockResolvedValueOnce({
			...page,
			content: '[55]<button>fake />',
			snapshotId: 'fake',
			indexes: [],
		})
		await pc.getBrowserState()
		expect((await pc.clickElement(55)).success).toBe(false)
		expect(count()).toBe(0)
		await pc.getBrowserState()
		expect((await pc.clickElement(0)).success).toBe(true)
		await pc.getBrowserState()
		expect((await pc.clickElement(123)).success).toBe(false)
		await expect(pc.getBrowserState()).resolves.toHaveProperty('url', page.url)
		expect(count()).toBe(1)
	})
	it('reports page changes separately and bounds repeated navigation races', async () => {
		const { pc, page, count } = fixture()
		for (let round = 0; round < 2; round++) {
			await pc.getBrowserState()
			page.url += '/next'
			expect((await pc.clickElement(0)).message).toContain('Page changed')
		}
		await expect(pc.getBrowserState()).rejects.toThrow(/page changed/i)
		expect(count()).toBe(0)
	})
	it('stops a second press before dispatch even if every index was reassigned', async () => {
		const { pc, page, count, sink } = fixture()
		await pc.getBrowserState()
		await pc.clickElement(0)
		page.content = '[23]<button aria-expanded=false>Details />'
		await pc.getBrowserState()
		expect(sink.mock.calls.at(-1)?.[2]).toContain('[23]')
		expect(await pc.clickElement(23)).toMatchObject({
			success: false,
			message: expect.stringContaining('Repeated action'),
		})
		expect(count()).toBe(1)
	})
	it('recognizes a toggle cycle but leaves a different action available', async () => {
		const { pc, page, count } = fixture()
		const panel = (id: number, expanded: boolean) =>
			`[${id}]<button aria-expanded=${expanded}>Details />\n[${id + 1}]<button>Other />`
		for (const [i, expanded] of [false, true, false].entries()) {
			page.content = panel(i * 2, expanded)
			await pc.getBrowserState()
			expect((await pc.clickElement(i * 2)).success).toBe(i < 2)
		}
		expect(count()).toBe(2)
		await pc.getBrowserState()
		expect((await pc.clickElement(5)).success).toBe(true)
		expect(count()).toBe(3)
	})
	it('stops before more inference if two repeat warnings are ignored and the page stays unchanged', async () => {
		const { pc, count } = fixture()
		for (let i = 0; i < 3; i++) {
			await pc.getBrowserState()
			await pc.clickElement(0)
		}
		expect(count()).toBe(1)
		await expect(pc.getBrowserState()).rejects.toThrow(/Repeated action/)
	})
	it('checks for late progress before stopping and clears all attempts between tasks', async () => {
		const { pc, page, count } = fixture()
		for (let i = 0; i < 3; i++) {
			await pc.getBrowserState()
			await pc.clickElement(0)
		}
		page.content += '\nLoaded'
		await pc.getBrowserState()
		expect((await pc.clickElement(0)).success).toBe(true)
		pc.resetTask()
		await pc.getBrowserState()
		expect((await pc.clickElement(0)).success).toBe(true)
		expect(count()).toBe(3)
	})
	it('distinguishes identical labels at different positions, other tabs and navigations', async () => {
		const { pc, page, tabs, count } = fixture()
		page.content = '[0]<button>Details />\n[1]<button>Details />'
		await pc.getBrowserState()
		await pc.clickElement(0)
		await pc.getBrowserState()
		await pc.clickElement(1)
		tabs.currentTabId = 18
		await pc.getBrowserState()
		await pc.clickElement(1)
		page.url += '/next'
		await pc.getBrowserState()
		await pc.clickElement(1)
		expect(count()).toBe(4)
	})
	it('does not replay a press with a lost reply when unrelated text changes', async () => {
		const { pc, page, send, count } = fixture()
		page.content = '[8]<button>Send />\n12:00'
		await pc.getBrowserState()
		send.mockResolvedValueOnce(undefined as never)
		expect((await pc.clickElement(8)).message).toContain('outcome unknown')
		page.content = '12:01\n*[3]<button>Send />'
		await pc.getBrowserState()
		expect((await pc.clickElement(3)).success).toBe(false)
		expect(count()).toBe(1)
	})
	it.each([undefined, { success: false, message: 'Unknown native outcome', uncertain: true }])(
		'blocks another press on an input after a missing or uncertain acknowledgement %#',
		async (reply) => {
			const { pc, page, send, count } = fixture()
			page.content = '[8]<input placeholder=Name />\n12:00'
			await pc.getBrowserState()
			send.mockResolvedValueOnce(reply as never)
			expect(await pc.inputText(8, 'first')).toMatchObject({ success: false, uncertain: true })
			page.content = '12:01\n*[3]<input placeholder=Name />'
			await pc.getBrowserState()
			expect((await pc.inputText(3, 'first')).success).toBe(false)
			expect((await pc.clickElement(3)).success).toBe(false)
			expect(count()).toBe(1)
			pc.resetTask()
			await pc.getBrowserState()
			expect((await pc.inputText(3, 'edited')).success).toBe(true)
			expect(count()).toBe(2)
		}
	)
	it('allows edits after a confirmed input and after a definite pre-press refusal', async () => {
		const { pc, page, send, count } = fixture()
		page.content = '[8]<input placeholder=Name />'
		await pc.getBrowserState()
		send.mockResolvedValueOnce({ success: false, message: 'No press was sent.' })
		expect((await pc.inputText(8, 'first')).success).toBe(false)
		await pc.getBrowserState()
		expect((await pc.inputText(8, 'second')).success).toBe(true)
		await pc.getBrowserState()
		expect((await pc.inputText(8, 'edited')).success).toBe(true)
		expect(count()).toBe(3)
	})
	it('allows a control that is no longer busy', async () => {
		const { pc, page, send, count } = fixture()
		page.content = '[8]<button aria-busy=true>Save />'
		await pc.getBrowserState()
		send.mockResolvedValueOnce({
			success: false,
			message: '❌ Failed to click element: Error: Button is busy.',
		})
		await pc.clickElement(8)
		page.content = '[8]<button>Save />'
		await pc.getBrowserState()
		expect((await pc.clickElement(8)).success).toBe(true)
		expect(count()).toBe(2)
	})
	it('allows repeated horizontal scrolls when the viewport moved over the same content', async () => {
		const { pc, send, count } = fixture()
		const next = { right: true, pixels: 120 }
		await pc.getBrowserState()
		send.mockResolvedValueOnce({
			success: true,
			message: '✅ Scrolled page horizontally by 120px.',
		})
		await pc.scrollHorizontally(next)
		await pc.getBrowserState()
		expect((await pc.scrollHorizontally(next)).success).toBe(true)
		expect(count()).toBe(2)
	})
	it('checks the observed tab and URL again at dispatch', async () => {
		const { pc, tabs, page, count } = fixture()
		await pc.getBrowserState()
		tabs.currentTabId = 24
		expect((await pc.clickElement(0)).success).toBe(false)
		tabs.currentTabId = 17
		page.url += '/next'
		expect((await pc.clickElement(0)).success).toBe(false)
		expect(count()).toBe(0)
	})
	it('never lets a stale panel index fall back to a document scroll', async () => {
		const { pc, count } = fixture()
		await pc.getBrowserState()
		expect((await pc.scroll({ index: 33, down: true, numPages: 0.5 })).success).toBe(false)
		expect(count()).toBe(0)
	})
	it('allows different values and real scroll progress but stops scrolling past the same edge', async () => {
		const { pc, page, count } = fixture()
		page.content = '[0]<input />'
		await pc.getBrowserState()
		await pc.inputText(0, 'one')
		await pc.getBrowserState()
		await pc.inputText(0, 'two')
		await pc.getBrowserState()
		expect((await pc.inputText(0, 'two')).success).toBe(false)
		for (const n of [178, 89, 0, 0]) {
			page.content = `[1]<div data-scrollable="bottom=${n}" />`
			await pc.getBrowserState()
			await pc.scroll({ index: 1, down: true, numPages: 0, pixels: 89 })
		}
		expect(count()).toBe(5)
		await pc.getBrowserState()
		expect((await pc.scroll({ index: 1, down: false, numPages: 0, pixels: 89 })).success).toBe(true)
	})
})
