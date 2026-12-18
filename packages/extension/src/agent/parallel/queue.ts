/**
 * Within a batch, run jobs in FIFO order per tab and return results in input order.
 * Cancellation stops new starts. In-flight jobs receive the signal and settle normally.
 */
export async function runTabJobs<T, R>(
	jobs: readonly T[],
	options: {
		concurrency: number
		signal: AbortSignal
		tabId: (job: T) => number
		run: (job: T, signal: AbortSignal) => Promise<R>
	}
): Promise<PromiseSettledResult<R>[]> {
	const { concurrency, signal, tabId, run } = options
	if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
		throw new RangeError('concurrency must be a positive safe integer')
	}

	const results = new Array<PromiseSettledResult<R>>(jobs.length)
	const ready: number[] = []
	const lastByTab = new Map<number, number>()
	const nextInTab: (number | undefined)[] = []

	// Only the head of each tab's queue is runnable. A busy tab never occupies a waiting worker.
	for (let i = 0; i < jobs.length && !signal.aborted; i++) {
		try {
			const id = tabId(jobs[i])
			const previous = lastByTab.get(id)
			if (previous === undefined) ready.push(i)
			else nextInTab[previous] = i
			lastByTab.set(id, i)
		} catch (reason) {
			results[i] = { status: 'rejected', reason }
		}
	}

	let cursor = 0
	async function worker(): Promise<void> {
		while (!signal.aborted && cursor < ready.length) {
			const index = ready[cursor++]
			try {
				const value = await run(jobs[index], signal)
				results[index] = { status: 'fulfilled', value }
			} catch (reason) {
				results[index] = { status: 'rejected', reason }
			}
			const next = nextInTab[index]
			if (next !== undefined) ready.push(next)
		}
	}

	await Promise.all(Array.from({ length: Math.min(concurrency, ready.length) }, worker))
	if (signal.aborted) {
		for (let i = 0; i < results.length; i++) {
			results[i] ??= { status: 'rejected', reason: signal.reason }
		}
	}
	return results
}
