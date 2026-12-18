import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEMO_BASE_URL } from '../constants'
import { parseLocal, parsePlan, requestPlan, requestPlans } from './planner'

const open = { action: 'open', target: 'Pricing' }
const expand = { action: 'expand', target: 'FAQ' }
const read = { action: 'read', target: 'Monthly' }
const sample = { steps: [open, expand, read] }

describe('local planning', () => {
	it.each([
		'依次打开「Pricing」，再展开「FAQ」，然后读取「Monthly」',
		'先打开「Pricing」后展开「FAQ」，再读取「Monthly」',
		'打开「Pricing」后，再展开「FAQ」并读取「Monthly」',
		'打开「Pricing」，再展开「FAQ」，然后读取「Monthly」',
		'请分别打开『Pricing』，展开『FAQ』并提取『Monthly』附近的文字。',
		'open “Pricing”, expand “FAQ”, then read “Monthly”',
		'Open Pricing then expand FAQ and extract the text around Monthly.',
	])('decomposes %s without changing the labels', (instruction) => {
		expect(parseLocal(instruction)).toEqual(sample)
	})

	it('supports ordinary navigation, page labels and empty final reads', () => {
		expect(parseLocal('打开首页')).toEqual({ steps: [{ action: 'open', target: '首页' }] })
		expect(parseLocal('分别进入定价页，再读取价格')).toEqual({
			steps: [
				{ action: 'open', target: '定价' },
				{ action: 'read', target: '价格' },
			],
		})
		expect(parseLocal('open Pricing then open Team then read Monthly')).toEqual({
			steps: [open, { action: 'open', target: 'Team' }, read],
		})
		expect(parseLocal('展开「FAQ」然后读取「Refund」')).toEqual({
			steps: [expand, { action: 'read', target: 'Refund' }],
		})
		expect(parseLocal('open "Plans" then read "Team"')).toEqual({
			steps: [
				{ action: 'open', target: 'Plans' },
				{ action: 'read', target: 'Team' },
			],
		})
		expect(parseLocal('打开「定价页」，再读取页面内容')).toEqual({
			steps: [
				{ action: 'open', target: '定价页' },
				{ action: 'read', target: '' },
			],
		})
	})

	it('preserves quoted punctuation and conjunctions', () => {
		expect(parseLocal('find “Then and Now, Vol. 2” then read "Terms and Conditions"')).toEqual({
			steps: [
				{ action: 'find', target: 'Then and Now, Vol. 2' },
				{ action: 'read', target: 'Terms and Conditions' },
			],
		})
		expect(parseLocal('定位「重试，然后再看」')).toEqual({
			steps: [{ action: 'find', target: '重试，然后再看' }],
		})
	})

	it.each([
		'帮我查查月费到底是多少',
		'publish this report',
		'read Monthly and open Pricing',
		'open Pricing then submit Changes',
		'打开「Pricing」，然后删除账户',
		'open',
		'open "Pricing" if available',
		'open 「Pricing',
		'open "a" "b"',
		'open \uE0000\uE000',
		'open "Delete account"',
		'find A; find B; find C; find D; find E; find F; read G',
	])('declines the entire instruction %s', (instruction) =>
		expect(parseLocal(instruction)).toBeNull()
	)
})

describe('shared plan validation', () => {
	it('normalizes boundary whitespace and copies the supplied trajectory', () => {
		const input = {
			steps: [
				{ action: 'find', target: '  FAQ  ' },
				{ action: 'read', target: '' },
			],
		}
		const plan = parsePlan(input)
		input.steps[0].target = 'Changed'
		expect(plan.steps[0].target).toBe('FAQ')
	})
	it.each([
		{ steps: [] },
		{ steps: Array(7).fill(open) },
		{ steps: [read, open] },
		{ steps: [read, read] },
		{ steps: [open, { action: 'click', target: 'Submit' }] },
		{ steps: [{ ...open, target: '  ' }] },
		{ steps: [{ ...read, target: 'x'.repeat(81) }] },
		{ steps: [{ ...open, target: 'https://other.test' }] },
		{ steps: [{ ...open, target: 'javascript:alert(1)' }] },
		{ steps: [{ ...open, href: '/x' }] },
		{ steps: [open], code: 'alert(1)' },
	])('rejects malformed or ambiguous plans %#', (value) => expect(() => parsePlan(value)).toThrow())
})

const config = { baseURL: 'https://model.test/v1/', apiKey: 'dummy-test-key', model: 'planner' }
const instruction = '帮我查查月费到底是多少'
const send = vi.fn<typeof fetch>()
const started = vi.fn()
const signal = new AbortController().signal
const answer = { finish_reason: 'stop', message: { content: JSON.stringify(sample) } }

beforeEach(() => {
	started.mockClear()
	vi.stubGlobal('fetch', send.mockReset())
})
afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('single request planning', () => {
	it('makes one request with only the task, static planning rules and model settings', async () => {
		send.mockResolvedValue(Response.json({ choices: [answer] }))
		const settings = {
			...config,
			tabs: [{ url: 'https://sensitive.test', title: 'confidential' }],
			jevKey: 'private',
		}
		await expect(requestPlan(instruction, settings, signal, started)).resolves.toEqual(sample)
		expect(send).toHaveBeenCalledOnce()
		expect(started).toHaveBeenCalledOnce()
		const [url, init] = send.mock.calls[0]
		expect(url).toBe('https://model.test/v1/chat/completions')
		expect(init).toMatchObject({
			method: 'POST',
			credentials: 'omit',
			redirect: 'error',
			headers: { Authorization: 'Bearer dummy-test-key' },
		})
		expect(init!.body).not.toMatch(/confidential|sensitive|private|dummy-test-key/)
		const body = JSON.parse(init!.body as string)
		expect(body.messages).toEqual([
			{ role: 'system', content: expect.any(String) },
			{ role: 'user', content: instruction },
		])
	})
	it('starts no requests for invalid input, demo providers, unsafe configuration or prior cancellation', async () => {
		for (const baseURL of [
			DEMO_BASE_URL,
			DEMO_BASE_URL.toUpperCase() + '/v1',
			'file:///tmp/',
			'https://user:secret@example.test/v1',
			'https://model.test?key=secret',
		]) {
			await expect(
				requestPlan(instruction, { ...config, baseURL }, signal, started)
			).rejects.toThrow()
		}
		await expect(requestPlan('Delete an account', config, signal, started)).rejects.toThrow()
		await expect(
			requestPlan(instruction, config, AbortSignal.abort('private'), started)
		).rejects.toMatchObject({ name: 'AbortError' })
		expect(send).not.toHaveBeenCalled()
		expect(started).not.toHaveBeenCalled()
	})
	it('never turns a refusal, malformed or truncated answer into a partial plan', async () => {
		for (const choices of [
			[answer, answer],
			[{ ...answer, finish_reason: 'length' }],
			[{ ...answer, message: { ...answer.message, refusal: 'declined' } }],
			[{ ...answer, message: { content: 'private' } }],
			[{ ...answer, message: { content: '{"steps":[]}' } }],
			[{ ...answer, message: { content: '{"steps":[{"action":"delete","target":"private"}]}' } }],
		]) {
			send.mockResolvedValueOnce(Response.json({ choices }))
			await expect(requestPlan(instruction, config, signal)).rejects.toThrow(/Planner|workflow/)
		}
		expect(send).toHaveBeenCalledTimes(6)
	})
	it('sanitizes provider and transport errors without retrying', async () => {
		send
			.mockResolvedValueOnce(new Response('secret', { status: 429 }))
			.mockRejectedValueOnce(new Error('secret'))
		await expect(requestPlan(instruction, config, signal)).rejects.toThrow(
			/^Planner request failed \(HTTP 429\)\.$/
		)
		await expect(requestPlan(instruction, config, signal)).rejects.toThrow(
			/^Planner request failed or returned invalid JSON\.$/
		)
		expect(send).toHaveBeenCalledTimes(2)
	})
	it('aborts stalled requests at the deadline and discards late results', async () => {
		vi.useFakeTimers()
		send.mockImplementationOnce(
			(_, init) =>
				new Promise((_, reject) => {
					init!.signal!.addEventListener('abort', () => reject(new Error('secret')))
				})
		)
		const pending = requestPlan(instruction, config, signal)
		vi.advanceTimersByTime(15000)
		await expect(pending).rejects.toThrow('timed out')
		const owner = new AbortController()
		send.mockResolvedValueOnce(Response.json({ choices: [answer] }))
		const late = requestPlan(instruction, config, owner.signal)
		owner.abort('secret')
		await expect(late).rejects.toMatchObject({ name: 'AbortError' })
		expect(send).toHaveBeenCalledTimes(2)
	})
})

describe('distinct subgoals', () => {
	const instructions = ['看看安装指南的要求', instruction]
	const docs = {
		steps: [
			{ action: 'open', target: 'Guide' },
			{ action: 'read', target: 'Install' },
		],
	}
	function respond(value: unknown) {
		send.mockResolvedValueOnce(
			Response.json({
				choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
			})
		)
	}

	it('batches instructions once while keeping tab identity local and preserving order', async () => {
		const settings = {
			...config,
			tabs: [{ url: 'https://confidential.test', title: 'secret title' }],
		}
		respond({ plans: [docs, sample] })
		await expect(requestPlans(instructions, settings, signal, started)).resolves.toEqual([
			docs,
			sample,
		])
		expect(started).toHaveBeenCalledOnce()
		expect(send).toHaveBeenCalledOnce()
		const body = send.mock.calls[0][1]!.body as string
		expect(body).not.toMatch(/confidential|secret title|dummy-test-key/)
		expect(JSON.parse(JSON.parse(body).messages[1].content)).toEqual(instructions)
	})

	it('keeps the single-task protocol when other plans have been resolved locally', async () => {
		respond(sample)
		await expect(requestPlans([instruction], config, signal)).resolves.toEqual([sample])
		expect(JSON.parse(send.mock.calls[0][1]!.body as string).messages[1].content).toBe(instruction)
	})

	it('rejects the whole batch if any input is invalid before sending', async () => {
		for (const batch of [
			[],
			Array(5).fill('item'),
			[instruction, '  '],
			[instruction, 'submit form'],
			[instruction, 'open https://private.test'],
		]) {
			await expect(requestPlans(batch, config, signal, started)).rejects.toThrow()
		}
		expect(started).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
	})
	it('never accepts missing, extra, malformed or partly unsupported plans', async () => {
		for (const batch of [
			sample,
			{ plans: [sample] },
			{ plans: [sample, docs, sample] },
			{ plans: [docs, sample], label: 'secret' },
			{ plans: [docs, { steps: [] }] },
			{ plans: [sample, { steps: [read, open] }] },
		]) {
			respond(batch)
			await expect(requestPlans(instructions, config, signal)).rejects.toThrow()
		}
		expect(send).toHaveBeenCalledTimes(6)
	})
})
