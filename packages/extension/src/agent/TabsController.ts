import { isContentScriptAllowed } from './RemotePageController'
import type { SourceTab } from './parallel/batch'
import { navigable } from './parallel/targets'

const PREFIX = '[TabsController]'

const debug = console.debug.bind(console, `\x1b[90m${PREFIX}\x1b[0m`)

function sendMessage(message: {
	type: 'TAB_CONTROL'
	action: TabAction
	payload?: any
}): Promise<any> {
	return chrome.runtime.sendMessage(message).catch((error) => {
		console.error(PREFIX, message.action, error)
		return null
	})
}

/**
 * Resolve the window hosting this script's own context, when knowable.
 *
 * Extension pages (side panel, hub tab) have `chrome.windows` access and can
 * identify their own window directly via `getCurrent()`.
 * Content scripts have no `chrome.windows` access; they resolve `undefined`
 * here and the background script falls back to `sender.tab` instead.
 */
async function getOwnWindowId(): Promise<number | undefined> {
	if (typeof chrome.windows === 'undefined') return undefined
	const win = await chrome.windows.getCurrent()
	return win.id
}

/**
 * Controller for managing browser tabs.
 * - live in the agent env (extension page or content script)
 * - no chrome apis. call sw for tab operations
 * - store tabs states, pull tabs info and detect changes
 */
export class TabsController {
	currentTabId: number | null = null

	private disposed = false

	/* tracked window */
	private windowId: number | null = null
	/* tracked tabs */
	private tabs: TabMeta[] = []
	private initialTabId: number | null = null
	private tabGroupId: number | null = null
	private experimentalIncludeAllTabs = false
	private task: string = ''
	private readonly createdTabs = new Set<number>()
	private stopWatching?: () => void

	endTask() {
		this.stopWatching?.()
		this.stopWatching = undefined
		this.createdTabs.clear()
	}

	async init(task: string, options: TabsInitOptions = {}) {
		const { includeInitialTab = true, experimentalIncludeAllTabs = false } = options
		debug('init', task, options)

		if (this.disposed) {
			throw new Error('TabsController already disposed')
		}

		this.endTask()
		await this.updateCurrentTabId(null)

		this.windowId = null
		this.tabs = []
		this.tabGroupId = null
		this.initialTabId = null
		this.experimentalIncludeAllTabs = experimentalIncludeAllTabs
		this.task = task

		const activeTabResult = await sendMessage({
			type: 'TAB_CONTROL',
			action: 'get_active_tab',
			payload: { windowId: await getOwnWindowId() },
		})

		this.initialTabId = activeTabResult.tab?.id
		this.windowId = activeTabResult.tab?.windowId

		if (!this.initialTabId || !this.windowId) {
			if (activeTabResult.error) {
				throw new Error(activeTabResult.error)
			} else {
				throw new Error('Failed to get active tab')
			}
		}

		let candidates: chrome.tabs.Tab[] = []
		if (experimentalIncludeAllTabs) {
			const allTabs = await sendMessage({
				type: 'TAB_CONTROL',
				action: 'get_window_tabs',
				payload: { windowId: this.windowId },
			})
			candidates = allTabs.tabs
		} else if (includeInitialTab) {
			const info = await sendMessage({
				type: 'TAB_CONTROL',
				action: 'get_tab_info',
				payload: { tabId: this.initialTabId },
			})
			candidates = [info]
		}

		for (const tab of candidates) {
			if (!tab?.id || tab.windowId !== this.windowId || !isContentScriptAllowed(tab.url)) continue
			const isInitial = tab.id === this.initialTabId
			if (isInitial ? !includeInitialTab : !experimentalIncludeAllTabs) continue
			// A pinned web page is in scope only when it started this task.
			// Grouping a pin can unpin it or fail, so keep it out of the task group.
			if (tab.pinned && (!isInitial || !navigable(tab.url ?? ''))) continue
			this.addTab({
				id: tab.id,
				isInitial,
				url: tab.url,
				title: tab.title,
				status: tab.status,
			})
			if (isInitial) {
				this.currentTabId = tab.id
				if (!tab.pinned) await this.createTabGroup([tab.id])
			}
		}

		// An opener or group alone can match an old, unrelated tab. Only consider
		// tabs created during this task; resolve their live metadata at the next sync.
		const created = chrome.tabs?.onCreated
		if (!experimentalIncludeAllTabs && created && !this.disposed) {
			const onCreated = (tab: chrome.tabs.Tab) => {
				if (tab.id == null || tab.pinned || tab.windowId !== this.windowId) return
				if (
					this.tabs.some((tracked) => tracked.id === tab.openerTabId) ||
					(this.tabGroupId != null && tab.groupId === this.tabGroupId)
				)
					this.createdTabs.add(tab.id)
			}
			created.addListener(onCreated)
			this.stopWatching = () => created.removeListener(onCreated)
		}
		await this.updateCurrentTabId(this.currentTabId)
	}

	async openNewTab(url: string, options: { signal?: AbortSignal } = {}): Promise<string> {
		debug('openNewTab', url)

		const result = await sendMessage({
			type: 'TAB_CONTROL',
			action: 'open_new_tab',
			payload: { url, windowId: this.windowId },
		})

		if (!result.success) {
			throw new Error(`Failed to open new tab: ${result.error}`)
		}

		const tabId = result.tabId as number

		this.addTab({
			id: tabId,
			isInitial: false,
		})

		await this.switchToTab(tabId)

		if (!this.tabGroupId) {
			await this.createTabGroup([tabId])
		} else {
			await sendMessage({
				type: 'TAB_CONTROL',
				action: 'add_tab_to_group',
				payload: { tabId: result.tabId, groupId: this.tabGroupId },
			})
		}

		await this.waitUntilTabLoaded(tabId, options)

		return `✅ Opened new tab ID ${tabId} with URL ${url}`
	}

	async switchToTab(tabId: number): Promise<string> {
		debug('switchToTab', tabId)

		const targetTab = this.tabs.find((t) => t.id === tabId)
		if (!targetTab) {
			throw new Error(`Tab ID ${tabId} not found in tab list.`)
		}

		await this.updateCurrentTabId(tabId)

		return `✅ Switched to tab ID ${tabId}.`
	}

	async closeTab(tabId: number): Promise<string> {
		debug('closeTab', tabId)

		const targetTab = this.tabs.find((t) => t.id === tabId)
		if (!targetTab) {
			throw new Error(`Tab ID ${tabId} not found in tab list.`)
		}
		if (targetTab.isInitial) {
			throw new Error(`Cannot close the initial tab ID ${tabId}.`)
		}

		const result = await sendMessage({
			type: 'TAB_CONTROL',
			action: 'close_tab',
			payload: { tabId },
		})

		if (result.success) {
			this.tabs = this.tabs.filter((t) => t.id !== tabId)
			if (this.currentTabId === tabId) {
				const newCurrentTab = this.tabs[this.tabs.length - 1] || null
				if (newCurrentTab) {
					await this.switchToTab(newCurrentTab.id)
				} else {
					await this.updateCurrentTabId(null)
				}
			}

			return `✅ Closed tab ID ${tabId}.`
		} else {
			throw new Error(`Failed to close tab ID ${tabId}: ${result.error}`)
		}
	}

	private async createTabGroup(tabIds: number[]) {
		const result = await sendMessage({
			type: 'TAB_CONTROL',
			action: 'create_tab_group',
			payload: { tabIds, windowId: this.windowId },
		})

		if (!result?.success) {
			throw new Error(`Failed to create tab group: ${result?.error}`)
		}

		this.tabGroupId = result.groupId as number

		await sendMessage({
			type: 'TAB_CONTROL',
			action: 'update_tab_group',
			payload: {
				groupId: this.tabGroupId,
				properties: {
					title: `PageAgent(${this.task})`,
					color: randomColor(),
					collapsed: false,
				},
			},
		})
	}

	private addTab(meta: TabMeta) {
		if (this.tabs.find((t) => t.id === meta.id)) return
		this.tabs.push(meta)
	}

	async updateCurrentTabId(tabId: number | null) {
		debug('updateCurrentTabId', tabId)

		this.currentTabId = tabId
		await chrome.storage.local.set({ currentTabId: tabId })
	}

	/** Return a snapshot from the current task only, with no implicit lookup of other tabs. */
	getTrackedTab(tabId: number): SourceTab | undefined {
		const tab = this.tabs.find((entry) => entry.id === tabId)
		if (this.disposed || this.windowId === null || !tab?.url || tab.status !== 'complete') return
		return { id: tab.id, windowId: this.windowId, url: tab.url, title: tab.title ?? '' }
	}

	// Top-frame observations can be newer than tabs.get after pushState or
	// replaceState. Reconcile only an already tracked current tab. Other
	// origins must first be confirmed by Chrome, never adopted from a reply.
	reconcilePage(tabId: number, expected: string, page: { title: string; url: string }): boolean {
		if (tabId !== this.currentTabId) return false
		if (
			page.url !== expected &&
			(!navigable(expected) ||
				!navigable(page.url) ||
				new URL(expected).origin !== new URL(page.url).origin)
		)
			return false
		const tab = this.tabs.find((entry) => entry.id === tabId)
		if (!tab) return page.url === expected
		if (tab.url !== expected && tab.url !== page.url) return false
		tab.url = page.url
		tab.title = page.title
		return true
	}

	async getTabInfo(tabId: number): Promise<{ title: string; url: string }> {
		// use cached tab info if available
		const tabMeta = this.tabs.find((t) => t.id === tabId)
		if (tabMeta?.url && tabMeta.title !== undefined) {
			return { title: tabMeta.title, url: tabMeta.url }
		}

		// otherwise, pull the latest tab info from the background script
		debug('getTabInfo: pulling from background script', tabId)
		const result = await sendMessage({
			type: 'TAB_CONTROL',
			action: 'get_tab_info',
			payload: { tabId },
		})

		if (tabMeta) {
			tabMeta.url = result.url
			tabMeta.title = result.title
		}

		return result
	}

	async summarizeTabs(): Promise<string> {
		const summaries = [
			`| Tab ID | URL | Title | Status | Current |`,
			`|-----|-----|-----|-----|-----|`,
		]
		for (const tab of this.tabs) {
			const { title, url } = await this.getTabInfo(tab.id)
			summaries.push(
				`| ${tab.id} | ${url} | ${title} | ${tab.status ?? '-'} | ${this.currentTabId === tab.id ? '✅' : ''} |`
			)
		}
		if (!this.tabs.length) {
			summaries.push('\nNo tabs available. Open a tab if needed.')
		}

		return summaries.join('\n')
	}

	async waitUntilTabLoaded(tabId: number, options: { signal?: AbortSignal } = {}): Promise<void> {
		const tab = this.tabs.find((t) => t.id === tabId)
		if (!tab) throw new Error(`Tab ID ${tabId} not found in tab list.`)
		if (tab.status === 'complete') return

		// When a tracked tab is closed or untracked.
		// The tab object will be removed from the tab list.
		// Finding the latest tab object is the only way to know if it's closed.

		debug('waitUntilTabLoaded', tabId)
		await waitUntil(
			async () => {
				await this.syncTabs()
				const latest = this.tabs.find((t) => t.id === tabId)
				return !latest || latest.status !== 'loading'
			},
			4_000,
			false,
			options.signal
		)

		const latest = this.tabs.find((t) => t.id === tabId)
		if (latest?.status === 'unloaded') throw new Error(`Tab ID ${tabId} is unloaded.`)
	}

	/**
	 * Pull the window's tabs from the background.
	 * Pulling is better than pushing. Long-lived ports are stateful troublemakers.
	 */
	async syncTabs(): Promise<void> {
		if (this.disposed || this.windowId == null) return

		const created = [...this.createdTabs]
		const result = await sendMessage({
			type: 'TAB_CONTROL',
			action: this.experimentalIncludeAllTabs ? 'get_window_tabs' : 'get_task_tabs',
			payload: this.experimentalIncludeAllTabs
				? { windowId: this.windowId }
				: {
						windowId: this.windowId,
						tabIds: [...new Set([...this.tabs.map((tab) => tab.id), ...created])],
						// Content scripts cannot observe tabs.onCreated. Only query their task group.
						groupId: this.stopWatching ? null : this.tabGroupId,
					},
		})
		// sendMessage already logged the failure; keep the stale mirror
		if (!result?.success || this.disposed) return

		const liveTabs = (result.tabs as chrome.tabs.Tab[]).filter(
			(t) => t.id != null && t.windowId === this.windowId
		)
		const liveIds = new Set(liveTabs.map((t) => t.id!))

		const closedIds = this.tabs.filter((t) => !liveIds.has(t.id)).map((t) => t.id)
		if (closedIds.length) {
			debug('syncTabs: tabs closed', closedIds)
			this.tabs = this.tabs.filter((t) => liveIds.has(t.id))
		}

		const newTabs: TabMeta[] = []
		for (const live of liveTabs) {
			const tracked = this.tabs.find((t) => t.id === live.id)
			if (tracked) {
				tracked.url = live.url
				tracked.title = live.title
				tracked.status = live.status as TabMeta['status']
			} else if (this.shouldTrack(live)) {
				debug('syncTabs: new tab', live.id, live.url)
				const meta: TabMeta = {
					id: live.id!,
					isInitial: false,
					url: live.url,
					title: live.title,
					status: live.status,
				}
				this.addTab(meta)
				newTabs.push(meta)
			}
		}

		for (const id of created) {
			if (!liveIds.has(id) || this.tabs.some((tab) => tab.id === id)) this.createdTabs.delete(id)
		}

		// Follow the page like a user would: focus the newest tab it opened.
		// If the current tab is gone, fall back to the last tracked one.
		if (newTabs.length) {
			await this.switchToTab(newTabs[newTabs.length - 1].id)
		} else if (this.currentTabId != null && !this.tabs.find((t) => t.id === this.currentTabId)) {
			const fallback = this.tabs[this.tabs.length - 1]
			if (fallback) {
				await this.switchToTab(fallback.id)
			} else {
				debug('syncTabs: no fallback tab found, updating current tab to null')
				await this.updateCurrentTabId(null)
			}
		}
	}

	private shouldTrack(tab: chrome.tabs.Tab): boolean {
		// Sync only discovers new tabs. It must not undo an initial exclusion.
		if (tab.id === this.initialTabId || tab.pinned) return false
		if (tab.id != null && this.createdTabs.has(tab.id)) return isContentScriptAllowed(tab.url)
		if (!this.stopWatching && this.tabGroupId != null && tab.groupId === this.tabGroupId)
			return true
		return (
			this.experimentalIncludeAllTabs &&
			tab.windowId === this.windowId &&
			isContentScriptAllowed(tab.url)
		)
	}

	dispose() {
		debug('dispose')
		this.endTask()
		this.disposed = true
	}
}

export interface TabsInitOptions {
	includeInitialTab?: boolean
	experimentalIncludeAllTabs?: boolean
}

export type TabAction =
	| 'get_active_tab'
	| 'get_tab_info'
	| 'open_new_tab'
	| 'create_tab_group'
	| 'update_tab_group'
	| 'add_tab_to_group'
	| 'close_tab'
	| 'get_tab_title'
	| 'get_task_tabs'
	| 'get_window_tabs'

interface TabMeta {
	id: number
	isInitial: boolean
	url?: string
	title?: string
	status?: 'loading' | 'unloaded' | 'complete'
}

const TAB_GROUP_COLORS = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan'] as const

type TabGroupColor = (typeof TAB_GROUP_COLORS)[number]

function randomColor(): TabGroupColor {
	return TAB_GROUP_COLORS[Math.floor(Math.random() * TAB_GROUP_COLORS.length)]
}

/**
 * Wait until condition becomes true
 * @returns Returns when condition becomes true, false if timeout
 * @param timeoutMS Timeout in milliseconds, default 1 minutes
 * @param throwIfTimeout Reject on timeout instead of resolving with `false`
 * @param signal Abort the wait early; rejects with the signal's reason (an `AbortError`).
 *   Observed once per poll iteration, not during an in-flight `check()`.
 */
async function waitUntil(
	check: () => boolean | Promise<boolean>,
	timeoutMS = 60_000,
	throwIfTimeout = false,
	signal?: AbortSignal
): Promise<boolean> {
	const start = Date.now()
	while (true) {
		signal?.throwIfAborted()
		if (await check()) return true
		signal?.throwIfAborted()
		if (Date.now() - start > timeoutMS) {
			if (throwIfTimeout) throw new Error(`waitUntil timed out after ${timeoutMS}ms`)
			return false
		}
		await new Promise((resolve) => setTimeout(resolve, 100))
	}
}
