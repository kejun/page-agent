import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Recipes } from './recipes'
import type { Plan, Source } from './types'

const source = (url: string, id = 1): Source => ({
	tab: { id, url, windowId: 8, title: 'Private title' },
})
const sources = [source('https://private.test/plans'), source('https://other.test/', 2)]
const plan: Plan = {
	steps: [
		{ action: 'open', target: 'Nonpublic link' },
		{ action: 'read', target: 'Monthly' },
	],
}
const prior = '帮我查查月费到底是多少'
const goal = '每月收费多少'
const key = 'test-key'
const request = vi.fn()
const fetchMock = vi.fn<typeof fetch>()

function answer(probability = 0.97, choice = 'page0_item0'): Response {
	return Response.json({
		model: 'jev-1.16.0',
		answers: {
			page0: {
				type: 'choice',
				choice,
				confidence: 0.9,
				probabilities: { page0_item0: probability, none: 1 - probability },
			},
		},
	})
}

let recipes: Recipes
let cancel: AbortController
const match = (text = goal, scope = sources) =>
	recipes.match(scope, text, key, cancel.signal, request)

beforeEach(() => {
	recipes = new Recipes()
	cancel = new AbortController()
	request.mockClear()
	vi.stubGlobal(
		'fetch',
		fetchMock.mockReset().mockImplementation(async () => answer())
	)
})
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

describe('semantic workflow lookup', () => {
	it('matches across reordered tabs, isolates copies and sends only phrases in one question', async () => {
		const input = structuredClone(plan)
		recipes.remember(sources, prior, input)
		input.steps[0].target = 'changed'
		const result = await match(goal, [...sources].reverse())
		expect(result).toEqual({ instruction: prior, plan })
		expect(fetchMock).toHaveBeenCalledOnce()
		expect(request).toHaveBeenCalledOnce()
		const body = fetchMock.mock.calls[0][1]?.body as string
		expect(body).not.toMatch(/Nonpublic|Monthly|test-key|private|other\.test/i)
		const payload = JSON.parse(body)
		expect(payload.state).toBe(goal)
		expect(Object.keys(payload.questions)).toEqual(['page0'])
		expect(payload.questions.page0.instructions).toContain('identical intent and constraints')
		expect(payload.questions.page0.criteria).toEqual({
			page0_item0: prior,
			none: expect.any(String),
		})
		result!.plan.steps[0].target = 'changed again'
		expect(await match()).toEqual({ instruction: prior, plan })
	})
	it('requires the same source paths and uses explicit seeds instead of a launcher tab', async () => {
		const seed = 'https://other.test/seed'
		const launch = [{ ...sources[0], seed }]
		recipes.remember(launch, prior, plan)
		expect(await match(goal, sources.slice(0, 1))).toBeNull()
		expect(await match(goal, [source(seed + '/other')])).toBeNull()
		expect(await match(goal, [...launch, sources[1]])).toBeNull()
		expect(request).not.toHaveBeenCalled()
		expect(await match(goal, [{ ...sources[1], seed }])).toEqual({ instruction: prior, plan })
	})
	it('does not learn from credentialed, non-web, query or fragment URLs', async () => {
		for (const url of [
			'https://secret@example.test/',
			'file:///tmp',
			'https://a.test/?token=a',
			'https://a.test/#fragment',
		]) {
			const tabs = [source(url)]
			recipes.remember(tabs, prior, plan)
			expect(await match(goal, tabs)).toBeNull()
		}
		expect(fetchMock).not.toHaveBeenCalled()
	})
	it('requires safe phrases on both sides and a validated plan ending in a literal read', async () => {
		const forbidden = [
			'帮我查查「团队」价格',
			'每月收费3元',
			'发邮件到 anna@example.test',
			'what is the price for Rosa',
			'price on https://example.com',
			'delete the plan',
			'buy the plan',
			'do not check pricing',
			'不要看月费',
			'帮我支付月费',
			'帮我订阅服务',
			'费用\n多少',
			'帮我查查张三的月费',
			'查'.repeat(80) + '费用',
		]
		for (const text of forbidden) recipes.remember(sources, text, plan)
		for (const invalid of [
			{ steps: [{ action: 'open', target: 'pricing' }] },
			{ steps: [{ action: 'read', target: ' ' }] },
			{
				steps: [
					{ action: 'click', target: 'Pay' },
					{ action: 'read', target: 'fee' },
				],
			},
		])
			recipes.remember(sources, prior, invalid as Plan)
		expect(await match()).toBeNull()
		recipes.remember(sources, prior, plan)
		for (const text of forbidden) expect(await match(text)).toBeNull()
		expect(await recipes.match(sources, goal, '', cancel.signal, request)).toBeNull()
		expect(request).not.toHaveBeenCalled()
		expect(fetchMock).not.toHaveBeenCalled()
	})
	it('does not transmit a previously successful goal with a different billing period', async () => {
		recipes.remember(sources, '我想了解年费', plan)
		expect(await match()).toBeNull()
		expect(request).not.toHaveBeenCalled()
		recipes.remember(sources, prior, plan)
		expect(await match()).toEqual({ instruction: prior, plan })
		expect(fetchMock.mock.calls[0][1]?.body).not.toContain('年费')
	})

	it('abstains on weak matches, none and provider failures without retrying', async () => {
		recipes.remember(sources, 'How much is the monthly fee?', plan)
		fetchMock
			.mockResolvedValueOnce(answer(0.92))
			.mockResolvedValueOnce(answer(0.02, 'none'))
			.mockRejectedValueOnce(new Error('provider details'))
		for (let i = 0; i < 3; i++) expect(await match('monthly cost')).toBeNull()
		expect(request).toHaveBeenCalledTimes(3)
		expect(fetchMock).toHaveBeenCalledTimes(3)
		expect((await match('monthly cost'))?.plan).toEqual(plan)
	})
	it('reports a provider failure separately from a low score without forwarding private details', async () => {
		recipes.remember(sources, prior, plan)
		const problem = vi.fn()
		fetchMock
			.mockResolvedValueOnce(answer(0.85))
			.mockResolvedValueOnce(new Response('private', { status: 401 }))
		for (let i = 0; i < 2; i++)
			expect(await recipes.match(sources, goal, key, cancel.signal, request, problem)).toBeNull()
		expect(problem.mock.calls).toEqual([['authentication']])
	})

	it('evicts after sixteen entries and expires thirty minutes after learning', async () => {
		vi.useFakeTimers()
		const tabs = (i: number) => [source('https://private.test/site/' + i)]
		for (let i = 0; i <= 16; i++) recipes.remember(tabs(i), prior, plan)
		expect(await match(goal, tabs(0))).toBeNull()
		vi.advanceTimersByTime(30 * 60 * 1000 - 1)
		expect((await match(goal, tabs(1)))?.plan).toEqual(plan)
		vi.advanceTimersByTime(1)
		expect(await match(goal, tabs(1))).toBeNull()
		expect(request).toHaveBeenCalledOnce()
	})
	it('discards late matches after clear and forget', async () => {
		recipes.remember(sources, prior, plan)
		const running = match()
		recipes.clear()
		expect(await running).toBeNull()
		expect(await match()).toBeNull()
		recipes.remember(sources, prior, plan)
		recipes.forget(sources, prior)
		expect(await match()).toBeNull()
		expect(request).toHaveBeenCalledOnce()
	})
	it('propagates cancellation before and during inference without leaking caller reasons', async () => {
		recipes.remember(sources, prior, plan)
		const pending = match()
		cancel.abort('private data')
		await expect(pending).rejects.toMatchObject({
			name: 'AbortError',
			message: 'Workflow matching cancelled.',
		})
		await expect(match()).rejects.toMatchObject({ name: 'AbortError' })
		expect(request).toHaveBeenCalledOnce()
	})
})
