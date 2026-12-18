import { rankPages } from './jev'
import { runTabJobs } from './queue'
import {
	type Candidate,
	type PageCommand,
	type PageReply,
	type Preview,
	navigable,
} from './targets'

export const MAX_TABS = 4
const PAGE_MS = 2000

export interface SourceTab {
	id: number
	windowId: number
	url: string
	title: string
}

export interface Result {
	tab: SourceTab
	message: string
	target?: Preview
	ms: number
	opened?: boolean
}

export async function listTabs(): Promise<SourceTab[]> {
	const tabs = await chrome.tabs.query({ currentWindow: true })
	return tabs.flatMap((tab) =>
		tab.id !== undefined &&
		tab.url &&
		navigable(tab.url) &&
		tab.status === 'complete' &&
		!tab.pinned &&
		!tab.pendingUrl &&
		!tab.discarded &&
		!tab.frozen
			? [
					{
						id: tab.id,
						windowId: tab.windowId,
						url: tab.url,
						title: tab.title || new URL(tab.url).hostname,
					},
				]
			: []
	)
}

// An IPC timeout does not retract a delivered message. The receiver also checks
// the absolute deadline. No navigation happens inside this channel.
export async function send(
	tab: SourceTab,
	command: PageCommand,
	signal: AbortSignal
): Promise<PageReply> {
	signal.throwIfAborted()
	const expiresAt = Date.now() + PAGE_MS
	const deadline = AbortSignal.any([signal, AbortSignal.timeout(PAGE_MS)])
	return new Promise<PageReply>((resolve, reject) => {
		const stop = () =>
			reject(new Error(signal.aborted ? 'Stopped.' : 'Tab did not respond in time.'))
		deadline.addEventListener('abort', stop, { once: true })
		chrome.tabs
			.sendMessage(
				tab.id,
				{ type: 'PAGE_AGENT_PARALLEL', url: tab.url, expiresAt, ...command },
				{ frameId: 0 }
			)
			.then(
				(reply: PageReply | undefined) => {
					if (deadline.aborted || Date.now() >= expiresAt) stop()
					else if (reply) resolve(reply)
					else reject(new Error('Refresh this tab and retry.'))
				},
				() => reject(new Error('Tab unavailable. Reload it or check site access.'))
			)
			.finally(() => deadline.removeEventListener('abort', stop))
	})
}

function checkTabs(tabs: SourceTab[]) {
	if (
		!tabs.length ||
		tabs.length > MAX_TABS ||
		new Set(tabs.map((t) => t.id)).size !== tabs.length ||
		tabs.some((t) => !navigable(t.url) || t.windowId !== tabs[0].windowId)
	) {
		throw new Error('Choose up to four distinct web tabs from one window.')
	}
}

function asError(error: unknown) {
	return error instanceof Error ? error.message : 'Could not inspect this tab.'
}

export async function findInTabs(
	tabs: SourceTab[],
	goal: string,
	apiKey: string | undefined,
	signal: AbortSignal,
	onResult?: (row: Result) => void
): Promise<Result[]> {
	checkTabs(tabs)
	if (!goal.trim() || goal.length > 500) throw new Error('Enter a goal of up to 500 characters.')
	const start = performance.now()
	const done = new Map<number, Result>()
	const finish = (tab: SourceTab, message: string, target?: Preview) => {
		const row = { tab, message, target, ms: Math.round(performance.now() - start) }
		done.set(tab.id, row)
		if (!signal.aborted) onResult?.(row)
	}
	const opts = { concurrency: MAX_TABS, signal }
	const found = await runTabJobs(tabs, {
		...opts,
		tabId: (t) => t.id,
		run: async (tab) => {
			const reply = await send(
				tab,
				{ action: 'find', goal: goal.trim(), semantic: !!apiKey },
				signal
			)
			if (reply.kind === 'choices' && apiKey) return reply.candidates
			if (reply.kind === 'preview') finish(tab, 'Local', reply.target)
			else finish(tab, reply.kind === 'error' ? reply.message : 'No matching control.')
		},
	})
	signal.throwIfAborted()
	const pending: { tab: SourceTab; candidates: Candidate[] }[] = []
	for (const [i, outcome] of found.entries()) {
		if (outcome.status === 'rejected') finish(tabs[i], asError(outcome.reason))
		else if (outcome.value) pending.push({ tab: tabs[i], candidates: outcome.value })
	}
	if (pending.length && apiKey) {
		try {
			const choices = await rankPages({ apiKey, goal, pages: pending, signal })
			signal.throwIfAborted()
			const matches = pending.map(({ tab }, i) => ({ tab, choice: choices[i] }))
			const revealed = await runTabJobs(matches, {
				...opts,
				tabId: (job) => job.tab.id,
				run: async ({ tab, choice }) => {
					if (!choice) return finish(tab, 'Jev · No confident match.')
					const reply = await send(tab, { action: 'reveal', id: choice.id }, signal)
					if (reply.kind === 'preview' && reply.target.id === choice.id)
						finish(tab, `Jev · ${Math.round(100 * choice.probability)}%`, reply.target)
					else finish(tab, reply.kind === 'error' ? reply.message : 'Target unavailable.')
				},
			})
			signal.throwIfAborted()
			for (const [i, outcome] of revealed.entries()) {
				if (outcome.status === 'rejected') finish(matches[i].tab, asError(outcome.reason))
			}
		} catch (error) {
			signal.throwIfAborted()
			for (const { tab } of pending) finish(tab, asError(error))
		}
	}
	return tabs.map((tab) => done.get(tab.id)!)
}

/** Only call from an explicit user action on checked, visible URL previews. */
export async function openReviewed(rows: Result[], signal: AbortSignal): Promise<Result[]> {
	checkTabs(rows.map((row) => row.tab))
	const opened = await runTabJobs(rows, {
		concurrency: MAX_TABS,
		signal,
		tabId: (row) => row.tab.id,
		run: async ({ tab, target }) => {
			if (!target?.href || !navigable(target.href)) throw new Error('No navigable link.')
			const reply = await send(tab, { action: 'verify', id: target.id }, signal)
			const current = await chrome.tabs.get(tab.id)
			if (
				current.windowId !== tab.windowId ||
				current.url !== tab.url ||
				current.pendingUrl ||
				reply.kind !== 'verified' ||
				reply.href !== target.href
			)
				throw new Error('Page changed or link expired. Find again.')
			signal.throwIfAborted()
			// The reviewed URL, never a redirect or a fresh page-supplied value, is the input.
			await chrome.tabs.create({ url: target.href, windowId: tab.windowId, active: false })
		},
	})
	return rows.map((row, i) =>
		opened[i].status === 'fulfilled'
			? { ...row, opened: true, message: 'Opened in a background tab.' }
			: { ...row, target: undefined, message: 'Not confirmed. Check the tab before retrying.' }
	)
}
