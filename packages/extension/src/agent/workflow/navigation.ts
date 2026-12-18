import type { SourceTab } from '../parallel/batch'
import { navigable } from '../parallel/targets'
import { isSeedLauncher } from './scope'

const RPC_MS = 3_000
const LOAD_MS = 15_000

/** Browser calls can't be revoked. A late result must never advance a cancelled lane. */
async function bounded<T>(signal: AbortSignal, ms: number, work: () => Promise<T>): Promise<T> {
	signal.throwIfAborted()
	let timeout: ReturnType<typeof setTimeout> | undefined
	let abort!: () => void
	const interrupted = new Promise<never>((_, reject) => {
		abort = () => reject(new DOMException('Navigation cancelled.', 'AbortError'))
		signal.addEventListener('abort', abort, { once: true })
		timeout = setTimeout(
			() => reject(new Error('Tab operation timed out. Check the browser before retrying.')),
			ms
		)
	})
	try {
		const result = await Promise.race([work(), interrupted])
		signal.throwIfAborted()
		return result
	} finally {
		clearTimeout(timeout)
		signal.removeEventListener('abort', abort)
	}
}

function available(tab: chrome.tabs.Tab, id: number, windowId: number): boolean {
	return tab.id === id && tab.windowId === windowId && !tab.frozen && !tab.discarded && !tab.pinned
}

async function inspect(id: number): Promise<chrome.tabs.Tab> {
	try {
		return await chrome.tabs.get(id)
	} catch {
		throw new Error('Tab closed or inaccessible.')
	}
}

export async function checkSource(
	tab: SourceTab,
	signal: AbortSignal,
	allowLauncher = false
): Promise<void> {
	const live = await bounded(signal, RPC_MS, () => inspect(tab.id))
	if (
		!available(live, tab.id, tab.windowId) ||
		live.status !== 'complete' ||
		live.pendingUrl ||
		live.url !== tab.url ||
		(!navigable(tab.url) && !(allowLauncher && isSeedLauncher(tab.url)))
	)
		throw new Error('Source tab changed or is not ready.')
}

function outside(url: string | undefined, origin: string): boolean {
	return !!url && url !== 'about:blank' && (!navigable(url) || new URL(url).origin !== origin)
}

async function waitForPage(
	id: number,
	windowId: number,
	origin: string,
	signal: AbortSignal
): Promise<SourceTab> {
	let updated!: (changedId: number, info: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => void
	let removed!: (closedId: number) => void
	const observe = () =>
		new Promise<SourceTab>((resolve, reject) => {
			let revision = 0
			const verify = async () => {
				const snapshot = ++revision
				const tab = await inspect(id)
				if (
					!available(tab, id, windowId) ||
					outside(tab.url, origin) ||
					outside(tab.pendingUrl, origin)
				) {
					throw new Error('Destination changed or left the requested origin.')
				}
				// A stale lookup can disqualify the tab, but only the latest one can authorize it.
				if (revision !== snapshot) return
				if (tab.status === 'complete' && !tab.pendingUrl && tab.url && navigable(tab.url)) {
					resolve({ id, windowId, url: tab.url, title: tab.title || new URL(tab.url).hostname })
				}
			}
			updated = (changedId, info, tab) => {
				if (changedId !== id) return
				if (
					outside(info.url, origin) ||
					outside(tab?.url, origin) ||
					outside(tab?.pendingUrl, origin)
				) {
					reject(new Error('Destination left the requested origin.'))
					return
				}
				if (info.url || info.status || info.frozen || info.pinned || info.discarded)
					verify().catch(reject)
			}
			removed = (closedId) => {
				if (closedId === id) reject(new Error('Destination tab closed.'))
			}
			chrome.tabs.onUpdated.addListener(updated)
			chrome.tabs.onRemoved.addListener(removed)
			// Subscribe first, then reconcile any events missed before tabs.create returned.
			verify().catch(reject)
		})
	try {
		return await bounded(signal, LOAD_MS, observe)
	} finally {
		if (updated) chrome.tabs.onUpdated.removeListener(updated)
		if (removed) chrome.tabs.onRemoved.removeListener(removed)
	}
}

/** The caller authorizes the seed or link. Every later hop stays on its requested origin. */
export async function openPage(
	source: SourceTab,
	url: string,
	signal: AbortSignal
): Promise<SourceTab> {
	signal.throwIfAborted()
	if (!navigable(url)) throw new Error('Choose an HTTP(S) destination without credentials.')
	const destination = new URL(url)
	await checkSource(source, signal, true)
	const { windowId } = source
	const created = await bounded(signal, RPC_MS, async () => {
		try {
			return await chrome.tabs.create({ url: destination.href, windowId, active: false })
		} catch {
			throw new Error('Tab creation was not confirmed. Check the browser before retrying.')
		}
	})
	const id = created?.id
	if (
		id === undefined ||
		id < 0 ||
		id === source.id ||
		(created.windowId !== undefined && created.windowId !== windowId) ||
		outside(created.url, destination.origin) ||
		outside(created.pendingUrl, destination.origin)
	) {
		throw new Error('Could not confirm the destination tab.')
	}
	return waitForPage(id, windowId, destination.origin, signal)
}
