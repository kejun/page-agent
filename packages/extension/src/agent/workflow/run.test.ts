import { afterEach, describe, expect, it, vi } from 'vitest'

import { listTabs, openReviewed } from '../parallel/batch'
import type { PageReply, PageRequest } from '../parallel/targets'
import { runWorkflow } from './run'
import { routeWorkflow } from './scope'
import { Traces } from './traces'
import type { Progress } from './types'

const task = '在当前窗口的所有标签页中，打开「Pricing」，再展开「FAQ」，然后读取「Monthly」'
const free = 'Across all tabs, how much would a monthly plan cost?'
const provider = { baseURL: 'https://planner.test/v1', model: 'mock' }
const step = { action: 'open', target: 'Pricing' } as const

// Only the browser boundary and HTTP providers are simulated. The real planner,
// queue, IPC deadlines, link checks and trace lifecycle all run together.
function fixture(count = 2) {
	const traces = new Traces()
	const controller = new AbortController()
	const makeTab = (id: number, url: string) => ({
		id,
		url,
		windowId: 8,
		status: 'complete',
		title: new URL(url).hostname,
		active: id === 1,
	})
	const pages = Array.from({ length: count }, (_, i) =>
		makeTab(i + 1, `https://site${i + 1}.test/`)
	)
	const create = vi.fn(async ({ url }: { url: string }) => {
		const tab = makeTab(pages.length + 1, url)
		pages.push(tab)
		return tab
	})
	const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() })
	function reply(id: number, command: PageRequest): PageReply {
		const href = new URL('/pricing', command.url).href
		const target = { id: 'current-' + id, label: 'Pricing', role: 'link', href }
		switch (command.action) {
			case 'find':
				if (command.mode === 'expand')
					return { kind: 'preview', target: { id: 'faq-' + id, label: 'FAQ', role: 'summary' } }
				if (command.hint)
					return { kind: 'preview', target: { ...command.hint, id: target.id }, viaHint: true }
				if (command.semantic)
					return { kind: 'choices', candidates: [{ id: target.id, label: 'Plans' }] }
				return { kind: 'preview', target }
			case 'reveal':
				return { kind: 'preview', target: { ...target, label: 'Plans' } }
			case 'verify':
				return { kind: 'verified', href }
			case 'expand':
				return { kind: 'expanded' }
			case 'read':
				return { kind: 'text', text: `${command.query} on tab ${id}`, truncated: false }
		}
	}
	const send = vi.fn(async (id: number, command: PageRequest) => reply(id, command))
	vi.stubGlobal('chrome', {
		tabs: {
			query: async () => structuredClone(pages),
			get: async (id: number) => structuredClone(pages.find((p) => p.id === id)),
			create,
			sendMessage: send,
			onUpdated: event(),
			onRemoved: event(),
		},
	})
	const http = vi.fn<typeof fetch>()
	vi.stubGlobal('fetch', http)
	const progress: Progress[] = []
	const run = (message = task, jevKey?: string) =>
		runWorkflow({
			task: message,
			scope: routeWorkflow(message)!,
			traces,
			provider,
			jevKey,
			signal: controller.signal,
			onProgress: (snapshot) => progress.push(snapshot),
		})
	return { traces, pages, create, send, reply, http, progress, run, controller }
}
afterEach(() => vi.unstubAllGlobals())

function planReply(): Response {
	const content = JSON.stringify({ steps: [step, { action: 'read', target: 'Monthly' }] })
	return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
}

describe('one command across tabs', () => {
	it('allows the second tab to finish its dependent steps while the first lookup is pending', async () => {
		const { run, progress, http, send, reply } = fixture()
		const slow = Promise.withResolvers<PageReply>()
		const fast = Promise.withResolvers<undefined>()
		send.mockImplementation(async (id, message) => {
			if (id === 1 && message.action === 'find') return slow.promise
			if (message.action === 'read') fast.resolve(undefined)
			return reply(id, message)
		})
		const pending = run()
		await fast.promise
		const calls = send.mock.calls.map(([id, m]) => [id, m.action])
		expect(calls.filter(([id]) => id !== 1)).toEqual([
			[2, 'find'],
			[2, 'verify'],
			[3, 'find'],
			[3, 'expand'],
			[3, 'read'],
		])
		expect(calls.filter(([id]) => id === 1)).toEqual([[1, 'find']])
		const request = send.mock.calls.find(([id]) => id === 1)![1]
		slow.resolve(reply(1, request))
		const result = await pending
		expect(result).toMatchObject({
			route: 'local',
			phase: 'completed',
			metrics: { planner: 0, jev: 0 },
			lanes: [
				{ current: 3, text: 'Monthly on tab 4', url: 'https://site1.test/pricing' },
				{ current: 3, text: 'Monthly on tab 3', url: 'https://site2.test/pricing' },
			],
		})
		expect(progress[0].phase).toBe('planning')
		expect(progress.at(-1)).toEqual(result)
		expect(http).not.toHaveBeenCalled()
	})

	it('plans once, batches unresolved choices and replays with fresh reads but no model calls', async () => {
		const { http, run, send } = fixture()
		const answers = Object.fromEntries(
			['page0', 'page1'].map((page) => {
				const choice = page + '_item0'
				return [
					page,
					{
						type: 'choice',
						choice,
						confidence: 0.95,
						probabilities: { [choice]: 0.95, none: 0.05 },
					},
				]
			})
		)
		http
			.mockResolvedValueOnce(planReply())
			.mockResolvedValueOnce(Response.json({ model: 'jev-1.16.0', answers }))
		const first = await run(free, 'fixture-key')
		expect(first).toMatchObject({
			phase: 'completed',
			route: 'planner',
			metrics: { planner: 1, jev: 1, questions: 2, reused: 0 },
		})
		expect(http.mock.calls.map(([address]) => address)).toEqual([
			provider.baseURL + '/chat/completions',
			'https://api.typesafe.ai/v1/systemone',
		])
		http.mockClear()
		send.mockClear()
		const replay = await run(free, 'fixture-key')
		expect(replay).toMatchObject({
			phase: 'completed',
			route: 'trace',
			metrics: { planner: 0, jev: 0, questions: 0, reused: 2 },
			lanes: [{ text: 'Monthly on tab 5' }, { text: 'Monthly on tab 6' }],
		})
		expect(http).not.toHaveBeenCalled()
		expect(send.mock.calls.filter(([, c]) => c.action === 'verify')).toHaveLength(2)
		expect(send.mock.calls.filter(([, c]) => c.action === 'read')).toHaveLength(2)
	})

	it('replans when a shared goal moves to a different set of source URLs', async () => {
		const { pages, http, run } = fixture()
		http.mockResolvedValueOnce(planReply()).mockResolvedValueOnce(planReply())
		expect(await run(free)).toMatchObject({ phase: 'completed', route: 'planner' })
		expect(await run(free)).toMatchObject({ phase: 'completed', route: 'trace' })
		pages[1].url = 'https://another.test/'
		expect(await run(free)).toMatchObject({ phase: 'completed', route: 'planner' })
		expect(http).toHaveBeenCalledTimes(2)
	})

	it('plans distinct instructions in one request and binds results to explicitly named tabs in the requested order', async () => {
		const { run, http } = fixture()
		const request = '在「site2.test」标签页里，我想了解月费；在「site1.test」标签页里，我想了解年费'
		const plans = ['Monthly', 'Annual'].map((target) => ({ steps: [{ action: 'read', target }] }))
		http.mockResolvedValueOnce(
			Response.json({
				choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ plans }) } }],
			})
		)
		const lanes = [
			{ tabId: 2, text: 'Monthly on tab 2' },
			{ tabId: 1, text: 'Annual on tab 1' },
		]
		expect(await run(request)).toMatchObject({
			phase: 'completed',
			route: 'planner',
			metrics: { planner: 1 },
			lanes,
		})
		expect(await run(request)).toMatchObject({
			phase: 'completed',
			route: 'trace',
			metrics: { planner: 0 },
			lanes,
		})
		expect(http).toHaveBeenCalledOnce()
		expect(http.mock.calls[0][1]?.body).not.toContain('site2.test')
	})

	it('abstains without calling the planner when Jev finds no match', async () => {
		const { run, http, create, send } = fixture(1)
		http.mockResolvedValueOnce(
			Response.json({
				model: 'jev-1.16.0',
				answers: {
					page0: {
						type: 'choice',
						choice: 'none',
						confidence: 0.97,
						probabilities: { page0_item0: 0.03, none: 0.97 },
					},
				},
			})
		)
		expect(await run(task, 'fixture-key')).toMatchObject({
			phase: 'failed',
			metrics: { planner: 0, jev: 1, questions: 1 },
		})
		expect(http).toHaveBeenCalledOnce()
		expect(send).toHaveBeenCalledOnce()
		expect(create).not.toHaveBeenCalled()
	})

	it('keeps the other result when a creation outcome is unknown, without retrying or learning any part of the run', async () => {
		const { run, traces, create, pages } = fixture()
		create.mockRejectedValueOnce(new Error('uncertain'))
		const result = await run()
		expect(result.phase).toBe('partial')
		expect(result.lanes.filter((lane) => lane.status === 'completed' && lane.text)).toHaveLength(1)
		expect(result.lanes.filter((lane) => lane.status === 'failed' && !lane.text)).toHaveLength(1)
		expect(create).toHaveBeenCalledTimes(2)
		expect(
			traces.plan(routeWorkflow(task)!.instruction, ['https://site1.test/', 'https://site2.test/'])
		).toBeUndefined()
		for (const page of pages) expect(traces.hint(page.url, step)).toBeUndefined()
	})

	it.each([
		['external', 'https://elsewhere.test/', 'Pricing'],
		['mutating', 'https://site1.test/%64elete', 'Pricing'],
		['dangerous label', 'https://site1.test/plans', 'Approve'],
	])('stops before verification on a link with %s semantics', async (_, href, label) => {
		const { run, create, send, http } = fixture(1)
		send.mockResolvedValueOnce({
			kind: 'preview',
			target: { id: 'link', role: 'link', label, href },
		})
		expect((await run()).phase).toBe('failed')
		expect(create).not.toHaveBeenCalled()
		expect(send).toHaveBeenCalledOnce()
		expect(http).not.toHaveBeenCalled()
	})

	it('stops the chain on a same-origin redirect to a sensitive action', async () => {
		const { run, pages, create, send } = fixture(1)
		create.mockImplementationOnce(async () => {
			const next = { ...pages[0], id: 2, active: false, url: 'https://site1.test/checkout' }
			pages.push(next)
			return next
		})
		expect((await run()).phase).toBe('failed')
		expect(send.mock.calls.map(([, command]) => command.action)).toEqual(['find', 'verify'])
		expect(create).toHaveBeenCalledOnce()
	})

	it('rejects a changed verification URL, evicts the stale hint and plan and only replans on a fresh request', async () => {
		const { run, traces, create, send, reply, http, pages } = fixture(1)
		http.mockImplementation(async () => planReply())
		expect((await run(free)).phase).toBe('completed')
		expect(traces.hint(pages[0].url, step)).toMatchObject({ label: 'Pricing' })
		send.mockImplementation(async (id, message) =>
			message.action === 'verify'
				? { kind: 'verified', href: 'https://site1.test/other' }
				: reply(id, message)
		)
		expect(await run(free)).toMatchObject({
			phase: 'failed',
			route: 'trace',
			metrics: { planner: 0 },
		})
		expect(traces.hint(pages[0].url, step)).toBeUndefined()
		expect(traces.plan(routeWorkflow(free)!.instruction, ['https://site1.test/'])).toBeUndefined()
		expect(http).toHaveBeenCalledOnce()
		expect(create).toHaveBeenCalledOnce()
		send.mockImplementation(async (id, message) => reply(id, message))
		expect(await run(free)).toMatchObject({
			phase: 'completed',
			route: 'planner',
			metrics: { planner: 1 },
		})
		expect(http).toHaveBeenCalledTimes(2)
	})

	it('does not expose a stale excerpt when the source navigates during a read', async () => {
		const { run, send, pages, reply } = fixture(1)
		send.mockImplementation(async (id, message) => {
			if (message.action === 'read') pages[id - 1].url = 'https://site1.test/changed'
			return reply(id, message)
		})
		const result = await run()
		expect(result.phase).toBe('failed')
		expect(result.lanes[0].text).toBeUndefined()
	})

	it('stops without a fallback request or page access after a planner failure', async () => {
		const { run, send, http, create } = fixture()
		http.mockResolvedValueOnce(new Response('private diagnostic', { status: 503 }))
		const result = await run(free, 'fixture-key')
		expect(result).toMatchObject({ phase: 'failed', metrics: { planner: 1, jev: 0 } })
		expect(result.message).not.toContain('private diagnostic')
		expect(http).toHaveBeenCalledOnce()
		expect(send).not.toHaveBeenCalled()
		expect(create).not.toHaveBeenCalled()
	})

	it('cancels an in-flight lookup and discards a late reply without opening the link', async () => {
		const { run, controller, send, reply, create, traces, progress } = fixture(1)
		const started = Promise.withResolvers<PageRequest>()
		const late = Promise.withResolvers<PageReply>()
		send.mockImplementationOnce(async (_, command) => {
			started.resolve(command)
			return late.promise
		})
		const pending = run()
		const msg = await started.promise
		controller.abort()
		expect(await pending).toMatchObject({ phase: 'stopped', lanes: [{ status: 'stopped' }] })
		const emitted = progress.length
		late.resolve(reply(1, msg))
		await late.promise
		expect(traces.plan(routeWorkflow(task)!.instruction, ['https://site1.test/'])).toBeUndefined()
		expect(progress).toHaveLength(emitted)
		expect(send).toHaveBeenCalledOnce()
		expect(create).not.toHaveBeenCalled()
	})
})

describe('link review in chat', () => {
	it('offers only unpinned sources for explicit tab selection', async () => {
		const { pages } = fixture()
		Object.assign(pages[1], { pinned: true })
		expect((await listTabs()).map((tab) => tab.id)).toEqual([1])
	})

	it('publishes a terminal match for explicit review without learning or dispatching its token', async () => {
		const { run, send, create, http, traces, progress, controller, pages } = fixture(1)
		const result = await run('在所有标签页查找「Pricing」')
		const preview = result.lanes[0].preview!
		expect(result.phase).toBe('completed')
		expect(preview).toMatchObject({
			tab: { id: 1, windowId: 8, url: pages[0].url },
			target: {
				id: 'current-1',
				label: 'Pricing',
				role: 'link',
				href: 'https://site1.test/pricing',
			},
			ms: expect.any(Number),
			message: 'Find Pricing',
		})
		expect(progress.slice(0, -1).every((s) => !s.lanes[0]?.preview)).toBe(true)
		expect(traces.hint(pages[0].url, { action: 'find', target: 'Pricing' })).not.toHaveProperty(
			'id'
		)
		expect(http).not.toHaveBeenCalled()
		expect(send.mock.calls.map(([, msg]) => msg.action)).toEqual(['find'])
		expect(create).not.toHaveBeenCalled()
		expect(await openReviewed([preview], controller.signal)).toMatchObject([{ opened: true }])
		expect(send.mock.calls.at(-1)).toMatchObject([
			1,
			{ action: 'verify', id: 'current-1' },
			{ frameId: 0 },
		])
		expect(create).toHaveBeenCalledWith({
			url: 'https://site1.test/pricing',
			windowId: 8,
			active: false,
		})
	})

	it('binds review to the page that actually produced the match after navigation', async () => {
		const { run } = fixture(1)
		const result = await run('Across all tabs open Pricing, then find Pricing')
		expect(result.lanes[0].preview).toMatchObject({
			tab: { id: 2, url: 'https://site1.test/pricing' },
			target: { id: 'current-2' },
		})
	})

	it('never offers an intermediate match when another step follows it', async () => {
		const { run, progress } = fixture(1)
		expect((await run('Across all tabs find Pricing, then read Monthly')).phase).toBe('completed')
		expect(progress.every((s) => !s.lanes[0]?.preview)).toBe(true)
	})

	it('keeps only the verified match when another source changes during the final lookup', async () => {
		const { run, send, pages, reply } = fixture()
		send.mockImplementation(async (id, msg) => {
			if (id === 1) pages[0].url = 'https://site1.test/changed'
			return reply(id, msg)
		})
		const result = await run('Across all tabs find Pricing')
		expect(result.phase).toBe('partial')
		expect(result.lanes[0].preview).toBeUndefined()
		expect(result.lanes[1].preview?.target?.id).toBe('current-2')
	})

	it('withholds completed matches on cancellation while a sibling lookup is still pending', async () => {
		const { run, send, reply, progress, controller } = fixture()
		const slow = Promise.withResolvers<PageReply>()
		send.mockImplementation(async (id, cmd) => (id === 2 ? slow.promise : reply(id, cmd)))
		const running = run('Across all tabs find Pricing')
		await vi.waitFor(() => expect(progress.at(-1)?.lanes[0]?.status).toBe('completed'))
		controller.abort()
		const result = await running
		slow.resolve({ kind: 'error', message: 'Stopped' })
		expect(result.phase).toBe('stopped')
		expect(progress.every((s) => s.lanes.every((lane) => !lane.preview))).toBe(true)
	})
})
