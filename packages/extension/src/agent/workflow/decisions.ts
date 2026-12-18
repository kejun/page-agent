import { rankPages } from '../parallel/jev'
import type { Candidate } from '../parallel/targets'

const WINDOW_MS = 8
const MAX_LANES = 4

interface Lane {
	candidates: Candidate[]
	resolve: (id: string | null) => void
	reject: (error: Error) => void
}

interface Group {
	lanes: Lane[]
	timer: ReturnType<typeof setTimeout>
}

function cancelled(): DOMException {
	return new DOMException('Jev decision cancelled.', 'AbortError')
}

/** Give each run a private set of batches. Only identical goals may share Jev's state. */
export function createDecider(
	apiKey: string,
	signal: AbortSignal,
	onRequest: (pages: number) => void
): (goal: string, candidates: Candidate[]) => Promise<string | null> {
	const pending = new Map<string, Group>()

	function cancelPending(): void {
		for (const group of pending.values()) {
			clearTimeout(group.timer)
			for (const lane of group.lanes) lane.reject(cancelled())
		}
		pending.clear()
	}

	async function flush(goal: string): Promise<void> {
		const group = pending.get(goal)
		if (!group) return
		// Release the slot before awaiting I/O. A slow request cannot block later arrivals.
		clearTimeout(group.timer)
		pending.delete(goal)
		if (!pending.size) signal.removeEventListener('abort', cancelPending)
		const { lanes } = group
		try {
			onRequest(lanes.length)
			// rankPages handles in-flight cancellation, the 5 s deadline and score validation.
			const pages = lanes.map(({ candidates }) => ({ candidates }))
			const answers = await rankPages({ apiKey, signal, goal, pages })
			signal.throwIfAborted()
			for (const [index, lane] of lanes.entries()) {
				const match = answers[index]
				lane.resolve(
					match && lane.candidates.some((item) => item.id === match.id) ? match.id : null
				)
			}
		} catch (error) {
			const timedOut = error instanceof Error && error.message === 'Jev request timed out.'
			for (const lane of lanes) {
				lane.reject(
					signal.aborted
						? cancelled()
						: new Error(timedOut ? 'Jev decision timed out.' : 'Jev decision failed.')
				)
			}
		}
	}

	return async (goal, candidates) => {
		if (signal.aborted) throw cancelled()
		if (!candidates.length) return null
		// Reject bad lanes before enqueueing. The bounds also keep four fully escaped
		// pages below rankPages' 48 KiB request ceiling.
		if (
			typeof apiKey !== 'string' ||
			!/^[!-~]{1,512}$/.test(apiKey) ||
			typeof goal !== 'string' ||
			!goal.trim() ||
			goal.length > 500
		) {
			throw new Error('Invalid Jev key or decision goal.')
		}
		if (candidates.length > 16) throw new Error('Too many Jev candidates.')
		const ids = new Set<string>()
		const snapshot: Candidate[] = []
		for (const item of candidates) {
			const { id, label } = item ?? {}
			if (
				typeof id !== 'string' ||
				!id.trim() ||
				id.length > 256 ||
				ids.has(id) ||
				typeof label !== 'string' ||
				!label.trim() ||
				label.length > 80
			)
				throw new Error('Invalid Jev candidates.')
			ids.add(id)
			snapshot.push({ id, label })
		}

		return new Promise((resolve, reject) => {
			let group = pending.get(goal)
			if (!group) {
				if (!pending.size) signal.addEventListener('abort', cancelPending, { once: true })
				group = { lanes: [], timer: setTimeout(() => void flush(goal), WINDOW_MS) }
				pending.set(goal, group)
			}
			group.lanes.push({ candidates: snapshot, resolve, reject })
			if (group.lanes.length === MAX_LANES) void flush(goal)
		})
	}
}
