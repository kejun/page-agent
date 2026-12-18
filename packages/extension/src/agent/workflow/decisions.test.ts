import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDecider } from './decisions'

const fetchMock = vi.fn<typeof fetch>()
const onRequest = vi.fn<(pages: number) => void>()
const goal = 'Cost'
const candidate = (id: string) => ({ id, label: 'Pricing' })

function respond(...selected: boolean[]): Response {
	const entries = selected.map((accept, i) => {
		const key = `page${i}_item0`
		return [
			`page${i}`,
			{
				type: 'choice',
				confidence: 1,
				choice: accept ? key : 'none',
				probabilities: { [key]: accept ? 1 : 0, none: accept ? 0 : 1 },
			},
		]
	})
	return Response.json({ model: 'jev-1.16.0', answers: Object.fromEntries(entries.reverse()) })
}

beforeEach(() => {
	vi.useFakeTimers()
	onRequest.mockClear()
	vi.stubGlobal('fetch', fetchMock.mockReset())
})

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('workflow decisions', () => {
	it('coalesces equal goals within a fixed window, preserving per-page IDs and abstentions', async () => {
		fetchMock.mockResolvedValueOnce(respond(true, false, true))
		const decide = createDecider('key', new AbortController().signal, onRequest)
		const first = candidate('private-a')
		const a = decide(goal, [first])
		first.id = 'private-modified'
		await vi.advanceTimersByTimeAsync(7)
		const b = decide(goal, [candidate('private-b')])
		const c = decide(goal, [candidate('private-c')])
		expect(onRequest).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(1)
		await expect(Promise.all([a, b, c])).resolves.toEqual(['private-a', null, 'private-c'])
		expect(onRequest.mock.calls).toEqual([[3]])
		expect(fetchMock).toHaveBeenCalledOnce()
		expect(fetchMock.mock.calls[0][1]?.body).not.toContain('private')
	})

	it('flushes at four immediately and lets later lanes finish ahead of a slow batch', async () => {
		const slow = Promise.withResolvers<Response>()
		fetchMock.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(respond(true))
		const decide = createDecider('key', new AbortController().signal, onRequest)
		const early = ['a', 'b', 'c', 'd'].map((id) => decide(goal, [candidate(id)]))
		expect(fetchMock).toHaveBeenCalledOnce()
		const late = decide(goal, [candidate('late')])
		await vi.advanceTimersByTimeAsync(8)
		await expect(late).resolves.toBe('late')
		slow.resolve(respond(true, true, true, true))
		await expect(Promise.all(early)).resolves.toEqual(['a', 'b', 'c', 'd'])
		expect(onRequest.mock.calls).toEqual([[4], [1]])
		expect(vi.getTimerCount()).toBe(0)
	})

	it('isolates distinct goals and independent runs, sanitizing failures without retries', async () => {
		fetchMock
			.mockRejectedValueOnce(new Error('private'))
			.mockResolvedValueOnce(respond(true))
			.mockResolvedValueOnce(respond(true))
		const ac = new AbortController()
		const decide = createDecider('private', ac.signal, onRequest)
		const other = createDecider('private', ac.signal, onRequest)
		const bad = expect(decide(goal, [candidate('one')])).rejects.toThrow(/^Jev decision failed\.$/)
		const second = decide('Contact', [candidate('two')])
		const third = other(goal, [candidate('three')])
		await vi.advanceTimersByTimeAsync(8)
		await bad
		await expect(Promise.all([second, third])).resolves.toEqual(['two', 'three'])
		expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init!.body as string).state)).toEqual([
			goal,
			'Contact',
			goal,
		])
		expect(onRequest.mock.calls).toEqual([[1], [1], [1]])
	})

	it('refuses malformed lanes locally without poisoning peers or counting a request', async () => {
		const signal = new AbortController().signal
		const decide = createDecider('key', signal, onRequest)
		const page = [candidate('a')]
		fetchMock.mockResolvedValueOnce(respond(true))
		const ok = decide(goal, page)
		await expect(decide(goal, [])).resolves.toBeNull()
		await expect(decide(' ', page)).rejects.toThrow(/goal/)
		await expect(
			decide(
				goal,
				Array.from({ length: 17 }, (_, i) => candidate(String(i)))
			)
		).rejects.toThrow(/candidates/)
		await expect(decide(goal, [...page, ...page])).rejects.toThrow(/candidates/)
		await expect(decide(goal, [{ id: 'b', label: 'x'.repeat(81) }])).rejects.toThrow(/candidates/)
		await expect(createDecider('bad\nsecret', signal, onRequest)(goal, page)).rejects.toThrow(/key/)
		expect(onRequest).not.toHaveBeenCalled()
		await vi.advanceTimersByTimeAsync(8)
		await expect(ok).resolves.toBe('a')
		expect(onRequest.mock.calls).toEqual([[1]])
		expect(fetchMock).toHaveBeenCalledOnce()
	})

	it('cancels pending and in-flight decisions without propagating a private abort reason', async () => {
		const ac = new AbortController()
		const decide = createDecider('key', ac.signal, onRequest)
		const response = Promise.withResolvers<Response>()
		fetchMock.mockReturnValueOnce(response.promise)
		const first = decide(goal, [candidate('a')])
		await vi.advanceTimersByTimeAsync(8)
		const queued = decide(goal, [candidate('b')])
		ac.abort('private')
		response.resolve(respond(true))
		for (const result of await Promise.allSettled([
			first,
			queued,
			decide(goal, [candidate('c')]),
		])) {
			expect(result).toMatchObject({
				status: 'rejected',
				reason: { name: 'AbortError', message: 'Jev decision cancelled.' },
			})
		}
		expect(vi.getTimerCount()).toBe(0)
		expect(onRequest.mock.calls).toEqual([[1]])
	})

	it('uses the adapter deadline and counts only one attempt on timeout', async () => {
		fetchMock.mockImplementation(
			(_, init) =>
				new Promise((_, reject) => {
					init!.signal!.addEventListener('abort', () => reject(new Error('private')))
				})
		)
		const ac = new AbortController()
		const decide = createDecider('key', ac.signal, onRequest)
		const failure = expect(decide(goal, [candidate('a')])).rejects.toThrow(/timed out/)
		await vi.advanceTimersByTimeAsync(5008)
		await failure
		expect(fetchMock).toHaveBeenCalledOnce()
		expect(onRequest.mock.calls).toEqual([[1]])
		expect(ac.signal.aborted).toBe(false)
	})
})
