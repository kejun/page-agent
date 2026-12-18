import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { rankPages } from './jev'

const fetchMock = vi.fn<typeof fetch>()
const input = {
	apiKey: 'test-only-secret',
	goal: 'Find the annual report',
	pages: [{ candidates: [{ id: 'private-id', label: 'Annual report' }] }],
	signal: new AbortController().signal,
}
const answer = {
	type: 'choice',
	choice: 'page0_item0',
	confidence: 0.8,
	probabilities: { page0_item0: 0.875, none: 0.125 },
}

function respond(answers: unknown, model = 'jev-1.16.0') {
	fetchMock.mockResolvedValue(Response.json({ model, answers }))
}

beforeEach(() => {
	vi.stubGlobal('fetch', fetchMock.mockReset())
})

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('rankPages', () => {
	it('batches independent choices without exposing IDs, and maps out-of-order answers back to pages', async () => {
		const otherPage = {
			url: 'https://private.invalid/',
			candidates: [
				{ id: 'private-id', label: 'Quarterly report' },
				{ id: '__proto__', label: 'Annual summary' },
			],
		}
		respond({
			page2: {
				...answer,
				choice: 'page2_item1',
				probabilities: { page2_item0: 0.0625, page2_item1: 0.8125, none: 0.125 },
			},
			page0: answer,
		})
		const result = await rankPages({
			...input,
			pages: [input.pages[0], { candidates: [] }, otherPage],
		})
		expect(result).toEqual([
			{ id: 'private-id', probability: 0.875, margin: 0.75 },
			null,
			{ id: '__proto__', probability: 0.8125, margin: 0.6875 },
		])
		expect(fetchMock).toHaveBeenCalledOnce()
		const [url, init] = fetchMock.mock.calls[0]
		expect(url).toBe('https://api.typesafe.ai/v1/systemone')
		expect(init).toMatchObject({
			method: 'POST',
			credentials: 'omit',
			redirect: 'error',
			headers: { Authorization: 'Bearer test-only-secret', 'Content-Type': 'application/json' },
		})
		const body = init!.body as string
		expect(body).not.toMatch(/private|__proto__|test-only-secret/)
		const payload = JSON.parse(body)
		expect(payload.state).toBe(input.goal)
		expect(payload.model).toBe('jev-1.16.0')
		expect(Object.keys(payload.questions)).toEqual(['page0', 'page2'])
		expect(payload.questions.page0.criteria).toEqual({
			page0_item0: 'Annual report',
			none: expect.any(String),
		})
		expect(JSON.stringify(payload.questions.page2)).not.toContain('Annual report')
	})

	it('abstains independently on weak confidence, ambiguous choices and explicit rejection', async () => {
		respond({
			page0: { ...answer, confidence: 0.1 },
			page1: { ...answer, choice: 'page1_item0', probabilities: { page1_item0: 0.51, none: 0.49 } },
			page2: { ...answer, choice: 'none', probabilities: { page2_item0: 0.03, none: 0.97 } },
		})
		await expect(rankPages({ ...input, pages: Array(3).fill(input.pages[0]) })).resolves.toEqual([
			null,
			null,
			null,
		])
	})

	it.each([
		{ choice: 'constructor' },
		{ choice: 'page1_item0', probabilities: { page1_item0: 0.95, none: 0.05 } },
		{ choice: 'private-id' },
		{ type: 'score' },
		{ probabilities: { page0_item0: 1 } },
		{ probabilities: { page0_item0: 0.99, none: 0.99 } },
		{ probabilities: { page0_item0: 1.1, none: -0.1 } },
		{ probabilities: { page0_item0: 0.1, none: 0.9 } },
		{ confidence: '1' },
	])('rejects invalid or mismatched answers %j', async (invalid) => {
		respond({ page0: { ...answer, ...invalid } })
		await expect(rankPages(input)).rejects.toThrow(/Jev/)
	})

	it('requires the pinned model and exact question set', async () => {
		respond({ page0: answer }, 'jev-1.14.0')
		await expect(rankPages(input)).rejects.toThrow(/model/)
		respond({ page1: answer })
		await expect(rankPages(input)).rejects.toThrow(/answer/)
	})

	it('skips empty pages and rejects oversized or ambiguous input before transmission', async () => {
		await expect(rankPages({ ...input, pages: [{ candidates: [] }] })).resolves.toEqual([null])
		const duplicate = input.pages[0].candidates[0]
		const largePage = {
			candidates: Array.from({ length: 32 }, (_, i) => ({ id: String(i), label: '界'.repeat(96) })),
		}
		await expect(rankPages({ ...input, apiKey: 'bad\r\nkey' })).rejects.toThrow(/key/)
		await expect(rankPages({ ...input, goal: 'x'.repeat(2001) })).rejects.toThrow(/goal/)
		await expect(
			rankPages({ ...input, pages: [{ candidates: [duplicate, duplicate] }] })
		).rejects.toThrow(/Duplicate/)
		await expect(rankPages({ ...input, pages: Array(8).fill(largePage) })).rejects.toThrow(/48 KiB/)
		expect(fetchMock).not.toHaveBeenCalled()
	})

	it('keeps error bodies, invalid JSON and network diagnostics out of caller-visible errors', async () => {
		const sensitive = input.apiKey + input.pages[0].candidates[0].label
		fetchMock.mockResolvedValueOnce(new Response(sensitive, { status: 401 }))
		await expect(rankPages(input)).rejects.toThrow(/^Jev request failed \(HTTP 401\)\.$/)
		fetchMock.mockResolvedValueOnce(new Response(sensitive))
		await expect(rankPages(input)).rejects.toThrow(
			/^Jev request failed or returned invalid JSON\.$/
		)
		fetchMock.mockRejectedValueOnce(new Error(sensitive))
		await expect(rankPages(input)).rejects.toThrow(
			/^Jev request failed or returned invalid JSON\.$/
		)
	})

	it('does not start an aborted batch or accept a late result after cancellation', async () => {
		const controller = new AbortController()
		const cancelled = { ...input, signal: controller.signal }
		respond({ page0: answer })
		const pending = rankPages(cancelled)
		controller.abort(input.apiKey)
		await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
		await expect(rankPages(cancelled)).rejects.toMatchObject({ name: 'AbortError' })
		expect(fetchMock).toHaveBeenCalledOnce()
	})

	it('aborts a stalled request without cancelling the caller or retrying', async () => {
		vi.useFakeTimers()
		fetchMock.mockImplementation(
			(_, init) =>
				new Promise((_, reject) => {
					init!.signal!.addEventListener('abort', () => reject(new Error('Aborted')))
				})
		)
		const pending = rankPages(input)
		vi.advanceTimersByTime(5000)
		await expect(pending).rejects.toThrow(/timed out/)
		expect(input.signal.aborted).toBe(false)
		expect(fetchMock).toHaveBeenCalledOnce()
	})
})
