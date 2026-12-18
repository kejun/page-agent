import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { routeWorkflow, safeAddress, sourcesFor } from './scope'

describe('workflow routing', () => {
	it.each([
		['在当前窗口的所有标签页中，打开「Plans」，再读取「Team」', '打开「Plans」，再读取「Team」'],
		['请帮我对每个打开的标签页，分别进入定价页', '分别进入定价页'],
		['Across all open tabs, open Plans then read Team', 'open Plans then read Team'],
		['read monthly fees in each tab.', 'read monthly fees'],
	])('separates the all-tab scope in %s', (task, instruction) => {
		expect(routeWorkflow(task)).toEqual({ kind: 'all', instruction })
	})

	it('keeps explicitly named tab labels in input order without mixing in control names', () => {
		expect(
			routeWorkflow('在「Help」和「example.org」这两个标签页里，各自展开「FAQ」然后读取「Refund」')
		).toEqual({
			kind: 'named',
			names: ['Help', 'example.org'],
			instruction: '展开「FAQ」然后读取「Refund」',
		})
	})
	it.each(['请', '请帮我', '帮我'])(
		'keeps a polite prefix (%s) out of active and named instructions',
		(prefix) => {
			expect(routeWorkflow(prefix + '在当前标签页中，读取「Team」')).toEqual({
				kind: 'active',
				instruction: '读取「Team」',
			})
			expect(
				routeWorkflow(prefix + '对「Docs」标签页读取正文；' + prefix + '从「Store」标签页提取定价')
			).toMatchObject({
				kind: 'named',
				names: ['Docs', 'Store'],
				goals: ['读取正文', '提取定价'],
			})
		}
	)
	it('keeps explicit single-page writing requests in chat without rerouting other scopes', () => {
		expect(routeWorkflow('请在当前页面总结这篇文章')).toBeNull()
		expect(routeWorkflow('On this tab, translate the introduction')).toBeNull()
		expect(routeWorkflow('请在所有标签页总结这些文章')?.kind).toBe('all')
		expect(routeWorkflow('在当前页面填写并提交表单')?.kind).toBe('active')
	})
	it('accepts current-tab requests and infers current-tab scope for local multi-step commands', () => {
		expect(routeWorkflow('在当前页面中，查看订阅费用')).toEqual({
			kind: 'active',
			instruction: '查看订阅费用',
		})
		expect(routeWorkflow('On this tab, read news')).toEqual({
			kind: 'active',
			instruction: 'read news',
		})
		const instruction = 'open Plans then expand FAQ then read Team'
		expect(routeWorkflow(instruction)).toEqual({ kind: 'active', instruction })
	})
	it.each([
		'read this page',
		'打开「Pricing」',
		'Explain the words “all tabs”',
		'Visit https://a.test/',
		'Find the current exchange rate.',
	])('leaves ordinary chat and isolated actions to the existing agent (%s)', (task) => {
		expect(routeWorkflow(task)).toBeNull()
	})
	it('isolates user-specified site addresses from the planner instruction and supplies a default read', () => {
		const urls = ['https://a.test', 'https://b.test/docs']
		expect(
			routeWorkflow('分别打开 https://a.test、https://b.test/docs，再打开「Pricing」')
		).toEqual({ kind: 'sites', urls, instruction: '打开「Pricing」' })
		expect(routeWorkflow('visit https://a.test and https://b.test/docs')).toEqual({
			kind: 'sites',
			urls,
			instruction: 'read page',
		})
	})
})

describe('navigation filters', () => {
	it.each([
		['file:///tmp/document', ''],
		['javascript:void(0)', ''],
		['https://account:unsafe@example.test/', ''],
		['https://example.test/log-out', ''],
		['https://example.test/path?mode=DELETE', ''],
		['https://example.test/#%E6%8F%90%E4%BA%A4', ''],
		['https://example.test/%', ''],
		['https://example.test/' + 'x'.repeat(2048), ''],
		['https://example.test/', '确认付款'],
		['https://example.test/', 'Approve'],
	])('blocks an ineligible URL or visible action (case %#)', (url, label) => {
		expect(safeAddress(url, label)).toBe(false)
	})
	it('allows ordinary page destinations and does not block partial word matches', () => {
		expect(safeAddress('https://docs.test/billing?view=plans#available', 'Plans')).toBe(true)
		expect(safeAddress('http://localhost:3030/sender', 'Sender')).toBe(true)
	})
})

describe('workflow sources', () => {
	const alpha = { id: 1, title: 'Docs', url: 'https://a.test/', windowId: 4 }
	const beta = { id: 2, title: 'Pricing', url: 'https://b.test/plans', windowId: 4 }
	const generated = new Map([[2, beta.url]])
	const all = { kind: 'all', instruction: 'read page' } as const
	const sites = { kind: 'sites', instruction: 'read page' } as const
	const named = { kind: 'named', instruction: 'read page' } as const
	const active = { kind: 'active', instruction: 'read page' } as const
	const query = vi.fn()
	beforeEach(() => {
		query
			.mockReset()
			.mockResolvedValue([
				{ ...alpha, active: true },
				beta,
				{ ...alpha, id: 3, pinned: true },
				{ ...alpha, id: 4, url: 'chrome://settings/' },
				{ ...alpha, id: 5, url: 'https://user:password@private.test/' },
			])
		vi.stubGlobal('chrome', { tabs: { query } })
	})
	afterEach(() => vi.unstubAllGlobals())

	it('limits all-tabs to the current window and excludes generated tabs only while still at their recorded URLs', async () => {
		expect(await sourcesFor(all, generated)).toEqual([{ tab: alpha }])
		expect(query).toHaveBeenCalledWith({ currentWindow: true })
		expect(await sourcesFor(all, new Map([[2, 'https://b.test/previous']]))).toEqual([
			{ tab: alpha },
			{ tab: beta },
		])
	})
	it('permits deliberate reuse of a generated tab by an exact title, hostname or active selection', async () => {
		expect(await sourcesFor({ ...named, names: [' PRICING ', 'a.TEST'] }, generated)).toEqual([
			{ tab: beta },
			{ tab: alpha },
		])
		expect(await sourcesFor(active, new Map([[1, alpha.url]]))).toEqual([{ tab: alpha }])
	})
	it('prefers a unique original tab for a hostname shared with unchanged workflow results', async () => {
		const source = { ...alpha, url: 'https://b.test/' }
		const scope = { ...named, names: ['b.test'] }
		query.mockResolvedValue([beta, source])
		expect(await sourcesFor(scope, generated)).toEqual([{ tab: source }])
		expect(await sourcesFor({ ...named, names: ['Pricing'] }, generated)).toEqual([{ tab: beta }])
		await expect(sourcesFor(scope, new Map([[2, 'https://b.test/old']]))).rejects.toThrow(/unique/)
		await expect(
			sourcesFor(
				scope,
				new Map([
					[1, source.url],
					[2, beta.url],
				])
			)
		).rejects.toThrow(/unique/)
		query.mockResolvedValue([beta, source, { ...source, id: 3 }])
		await expect(sourcesFor(scope, generated)).rejects.toThrow(/unique/)
	})
	it('refuses partial names, ambiguous matches, duplicate targets and over-large windows', async () => {
		await expect(sourcesFor({ ...named, names: ['Pric'] }, generated)).rejects.toThrow()
		await expect(sourcesFor({ ...named, names: ['docs', 'A.test'] }, generated)).rejects.toThrow()
		query.mockResolvedValue(Array.from({ length: 5 }, (_, id) => ({ ...alpha, id: id + 1 })))
		await expect(sourcesFor({ ...named, names: ['Docs'] }, generated)).rejects.toThrow()
		await expect(sourcesFor(all, new Map())).rejects.toThrow()
	})
	it('uses one active source and normalizes distinct URLs in the given order', async () => {
		expect(
			await sourcesFor({ ...sites, urls: ['https://A.test', 'https://b.test/plans'] }, generated)
		).toEqual([
			{ tab: alpha, seed: alpha.url },
			{ tab: alpha, seed: beta.url },
		])
	})
	it.each([
		{ urls: [alpha.url] },
		{ urls: ['https://a.test', alpha.url] },
		{ urls: [alpha.url, 'https://b.test/checkout'] },
		{ urls: Array.from({ length: 5 }, (_, id) => 'https://site' + id + '.test') },
	])('rejects an invalid seed batch before opening pages (%#)', async ({ urls }) => {
		await expect(sourcesFor({ ...sites, urls }, generated)).rejects.toThrow()
	})
	it.each(['chrome://newtab/', 'chrome://new-tab-page/'])(
		'uses %s only as an explicit URL launcher',
		async (url) => {
			const launcher = { ...alpha, url }
			query.mockResolvedValue([{ ...launcher, active: true }, beta])
			const launch = { ...sites, urls: [alpha.url, beta.url] }
			expect(await sourcesFor(launch, generated)).toEqual([
				{ tab: launcher, seed: alpha.url },
				{ tab: launcher, seed: beta.url },
			])
			await expect(sourcesFor(active, generated)).rejects.toThrow()
			await expect(sourcesFor({ ...named, names: [alpha.title] }, generated)).rejects.toThrow()
			expect(await sourcesFor(all, new Map())).toEqual([{ tab: beta }])
			query.mockResolvedValue([{ ...launcher, active: true, pinned: true }, beta])
			await expect(sourcesFor(launch, generated)).rejects.toThrow()
		}
	)
	it.each([
		'chrome://settings/',
		'chrome://newtab/?q=x',
		'chrome://new-tab-page/path',
		'about:blank',
	])('rejects other launcher pages including %s', async (url) => {
		query.mockResolvedValue([{ ...alpha, active: true, url }, beta])
		await expect(sourcesFor({ ...sites, urls: [alpha.url, beta.url] }, generated)).rejects.toThrow()
	})
	it('does not silently substitute another tab when the active tab is pinned', async () => {
		query.mockResolvedValue([{ ...alpha, pinned: true, active: true }, beta])
		await expect(sourcesFor(active, generated)).rejects.toThrow()
		await expect(sourcesFor({ ...sites, urls: [alpha.url, beta.url] }, generated)).rejects.toThrow()
	})
})

describe('distinct plans and adjacent URLs', () => {
	it('keeps instructions assigned to their named source', () => {
		expect(
			routeWorkflow(
				'在「Docs」标签页打开「Guide」再读取「Install」；在「Store」标签页打开「Pricing」再读取「Pro」'
			)
		).toMatchObject({
			names: ['Docs', 'Store'],
			goals: ['打开「Guide」再读取「Install」', '打开「Pricing」再读取「Pro」'],
		})
	})
	it.each([',', '和', '与', '以及'])('separates sites joined by %s', (separator) => {
		expect(
			routeWorkflow('打开 https://a.test' + separator + 'https://b.test，再读取「Pro」')
		).toMatchObject({
			kind: 'sites',
			urls: ['https://a.test', 'https://b.test'],
			instruction: '读取「Pro」',
		})
	})
	it.each(['deleteAccount', 'settings?accessToken=abc', '%2564elete'])(
		'blocks sensitive link %s',
		(part) => {
			expect(safeAddress('https://a.test/' + part)).toBe(false)
		}
	)
})
