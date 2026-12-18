import { describe, expect, it, vi } from 'vitest'

import { runTabJobs } from './queue'

describe('runTabJobs', () => {
	it('lets other tabs advance while one is busy, within the concurrency limit', async () => {
		const jobs = ['a1', 'a2', 'b1', 'c1'] as const
		const started: string[] = []
		const a = Promise.withResolvers<undefined>()
		const b = Promise.withResolvers<undefined>()
		const cStarted = Promise.withResolvers<undefined>()
		const batch = runTabJobs(jobs, {
			concurrency: 2,
			signal: new AbortController().signal,
			tabId: (job) => job.charCodeAt(0),
			run: async (job) => {
				started.push(job)
				if (job === 'a1') await a.promise
				if (job === 'b1') await b.promise
				if (job === 'c1') cStarted.resolve(undefined)
				return job
			},
		})

		expect(started).toEqual(['a1', 'b1'])
		b.resolve(undefined)
		await cStarted.promise
		expect(started).toEqual(['a1', 'b1', 'c1'])
		a.resolve(undefined)
		expect(await batch).toEqual(jobs.map((value) => ({ status: 'fulfilled', value })))
	})

	it('isolates lookup and execution failures and releases the tab after each failure', async () => {
		const missing = new Error('Unknown tab')
		const closed = new Error('Tab closed')
		const stale = new Error('Stale document')
		const results = await runTabJobs([0, 1, 2, 3], {
			concurrency: 8,
			signal: new AbortController().signal,
			tabId: (job) => {
				if (job === 1) throw missing
				return 7
			},
			run: (job) => {
				if (job === 0) throw closed
				if (job === 2) return Promise.reject(stale)
				return Promise.resolve(job)
			},
		})

		expect(results).toEqual([
			{ status: 'rejected', reason: closed },
			{ status: 'rejected', reason: missing },
			{ status: 'rejected', reason: stale },
			{ status: 'fulfilled', value: 3 },
		])
	})

	it('stops dispatching on abort and preserves the outcome of work already in flight', async () => {
		const controller = new AbortController()
		const inFlight = Promise.withResolvers<string>()
		const interrupted = new DOMException('Read cancelled', 'AbortError')
		const run = vi.fn((id: number, signal: AbortSignal) => {
			if (id === 1) return inFlight.promise
			return new Promise<string>((_, reject) => {
				signal.addEventListener('abort', () => reject(interrupted), { once: true })
			})
		})
		const batch = runTabJobs([1, 1, 2, 3], {
			concurrency: 2,
			signal: controller.signal,
			tabId: (id) => id,
			run,
		})

		const reason = new Error('Stopped by the user')
		controller.abort(reason)
		inFlight.resolve('done')
		expect(await batch).toEqual([
			{ status: 'fulfilled', value: 'done' },
			{ status: 'rejected', reason },
			{ status: 'rejected', reason: interrupted },
			{ status: 'rejected', reason },
		])
		expect(run.mock.calls.map(([id]) => id)).toEqual([1, 2])
	})

	it('rejects every unstarted job if the signal is already aborted', async () => {
		const signal = AbortSignal.abort()
		const run = vi.fn(async () => 1)
		const options = { concurrency: 1, signal, tabId: (id: number) => id, run }
		expect(await runTabJobs([], options)).toEqual([])
		expect(await runTabJobs([1, 2], options)).toEqual([
			{ status: 'rejected', reason: signal.reason },
			{ status: 'rejected', reason: signal.reason },
		])
		expect(run).not.toHaveBeenCalled()
	})

	it.each([0, -1, 1.5, NaN, Infinity])(
		'rejects invalid concurrency %s before starting',
		async (n) => {
			const run = vi.fn(async () => 1)
			const options = { concurrency: n, signal: new AbortController().signal, tabId: () => 1, run }
			await expect(runTabJobs([1], options)).rejects.toThrow(RangeError)
			expect(run).not.toHaveBeenCalled()
		}
	)
})
