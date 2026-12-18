import { afterEach, describe, expect, it, vi } from 'vitest'

import { TabsController } from './TabsController'
import { handleTabControlMessage } from './TabsController.background'

describe('TabsController initial tab', () => {
	afterEach(() => vi.unstubAllGlobals())

	function setup(pinned = true, url = 'https://app.test/') {
		const active = { id: 1, windowId: 5, title: 'App', url, status: 'complete', pinned }
		const tabs = [
			active,
			{ ...active, id: 2, title: 'Private', pinned: true },
			{ ...active, id: 3, title: 'Other', pinned: false },
		]
		const sendMessage = vi.fn(async ({ action }: { action: string }) => {
			if (action === 'get_active_tab') return { tab: active }
			if (action === 'get_tab_info') return active
			if (action === 'get_window_tabs' || action === 'get_task_tabs') return { success: true, tabs }
			return { success: true, groupId: 42 }
		})
		vi.stubGlobal('chrome', {
			windows: { getCurrent: async () => ({ id: active.windowId }) },
			runtime: { sendMessage },
			storage: { local: { set: vi.fn() } },
		})
		return { controller: new TabsController(), sendMessage }
	}

	it.each([false, true])(
		'binds only the initial pin without grouping or closing it (all tabs: %s)',
		async (experimentalIncludeAllTabs) => {
			const { controller, sendMessage } = setup()
			await controller.init('Click Details', { experimentalIncludeAllTabs })
			await controller.syncTabs()
			expect(controller.currentTabId).toBe(1)
			expect(controller.getTrackedTab(1)?.url).toBe('https://app.test/')
			expect(controller.getTrackedTab(2)).toBeUndefined()
			expect(!!controller.getTrackedTab(3)).toBe(experimentalIncludeAllTabs)
			await expect(controller.closeTab(1)).rejects.toThrow('Cannot close the initial tab')
			expect(sendMessage.mock.calls.map(([message]) => message.action)).not.toContain(
				'create_tab_group'
			)
		}
	)

	it.each([false, true])(
		'respects includeInitialTab=false even after sync (pinned: %s)',
		async (pinned) => {
			const { controller } = setup(pinned)
			await controller.init('Start elsewhere', {
				includeInitialTab: false,
				experimentalIncludeAllTabs: true,
			})
			await controller.syncTabs()
			expect(controller.currentTabId).toBeNull()
			expect(controller.getTrackedTab(1)).toBeUndefined()
			expect(controller.getTrackedTab(2)).toBeUndefined()
			expect(controller.getTrackedTab(3)).toBeDefined()
		}
	)

	it('does not bind a pinned extension page', async () => {
		const { controller } = setup(true, 'chrome-extension://id/hub.html')
		await controller.init('Open a page')
		expect(controller.currentTabId).toBeNull()
	})

	it('still groups the initial unpinned page', async () => {
		const { controller, sendMessage } = setup(false)
		await controller.init('Click Details')
		expect(controller.currentTabId).toBe(1)
		expect(sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'create_tab_group',
				payload: { tabIds: [1], windowId: 5 },
			})
		)
	})

	it('uses the top-frame route and title for the tracked tab only, even when Chrome lags', async () => {
		const { controller } = setup(false, 'https://app.test/list')
		await controller.init('View details', { experimentalIncludeAllTabs: true })
		const page = { title: 'Details', url: 'https://app.test/details?a=1#panel' }
		expect(controller.reconcilePage(3, 'https://app.test/list', page)).toBe(false)
		expect(controller.reconcilePage(1, 'https://app.test/list', page)).toBe(true)
		expect(await controller.summarizeTabs()).toContain('| 1 | ' + page.url + ' | Details |')
		expect(controller.getTrackedTab(1)).toMatchObject(page)
		expect(controller.getTrackedTab(3)?.url).toBe('https://app.test/list')
		for (const url of [
			'https://other.test/',
			'https://user@app.test/',
			'http://app.test/',
			'chrome://settings/',
		]) {
			expect(controller.reconcilePage(1, page.url, { ...page, url })).toBe(false)
		}
		expect(controller.getTrackedTab(1)).toMatchObject(page)
	})
})

describe('TabsController task boundaries', () => {
	afterEach(() => vi.unstubAllGlobals())

	function setup(pinned = false) {
		const tab = (id: number, fields: Partial<chrome.tabs.Tab> = {}) =>
			({
				id,
				windowId: 5,
				title: 'Page ' + id,
				url: 'https://app.test/' + id,
				status: 'complete',
				pinned: false,
				...fields,
			}) as chrome.tabs.Tab
		const tabs = new Map([
			[1, tab(1, { pinned, active: true })],
			[2, tab(2, { openerTabId: 1 })],
			[3, tab(3, { groupId: 42 })],
		])
		const listeners = new Set<(created: chrome.tabs.Tab) => void>()
		const create = (id: number, fields: Partial<chrome.tabs.Tab>) => {
			const item = tab(id, fields)
			tabs.set(id, item)
			for (const listener of listeners) listener(item)
			return item
		}
		const get = vi.fn(async (id: number) => {
			const row = tabs.get(id)
			if (!row) throw new Error('Closed')
			return row
		})
		const query = vi.fn(async (filter: chrome.tabs.QueryInfo) =>
			Array.from(tabs.values()).filter((item) =>
				Object.entries(filter).every(([k, v]) => item[k as keyof chrome.tabs.Tab] === v)
			)
		)
		const api = {
			get,
			query,
			create: async () => create(9, {}),
			group: async () => 42,
			onCreated: {
				addListener: (listener: (created: chrome.tabs.Tab) => void) => listeners.add(listener),
				removeListener: (listener: (created: chrome.tabs.Tab) => void) =>
					listeners.delete(listener),
			},
		}
		vi.stubGlobal('chrome', {
			windows: { getCurrent: async () => ({ id: 5 }) },
			runtime: {
				sendMessage: (message: Parameters<typeof handleTabControlMessage>[0]) =>
					new Promise((resolve) => handleTabControlMessage(message, {}, resolve)),
			},
			tabs: api,
			tabGroups: { update: async () => {} },
			storage: { local: { set: vi.fn() } },
		})
		return { controller: new TabsController(), query, get, create, tabs, listeners }
	}

	it.each([true, false])('tracks only this task’s new children (pinned: %s)', async (pinned) => {
		const { controller, create, query, get, listeners } = setup(pinned)
		await controller.init('Inspect this tab')
		create(4, { active: true })
		create(5, { openerTabId: 2 })
		create(6, { openerTabId: 1, windowId: 8 })
		create(7, { openerTabId: 1, pinned: true })
		await controller.syncTabs()
		expect(controller.currentTabId).toBe(1)
		expect(query).toHaveBeenCalledExactlyOnceWith({ active: true, windowId: 5 })
		expect(get.mock.calls.every(([id]) => id === 1)).toBe(true)
		await expect(controller.switchToTab(2)).rejects.toThrow()
		await expect(controller.closeTab(3)).rejects.toThrow()
		create(8, { openerTabId: 1 })
		await controller.syncTabs()
		expect(controller.currentTabId).toBe(8)
		expect(await controller.summarizeTabs()).not.toContain('Page 2')
		controller.endTask()
		expect(listeners.size).toBe(0)
	})
	it('keeps explicitly opened tabs, follows group popups and drops moved or closed tabs', async () => {
		const { controller, create, tabs, listeners } = setup()
		await controller.init('Open a site')
		await controller.openNewTab('https://app.test/9')
		expect(controller.currentTabId).toBe(9)
		create(10, { groupId: 42 })
		await controller.syncTabs()
		expect(controller.currentTabId).toBe(10)
		tabs.delete(9)
		tabs.get(10)!.windowId = 6
		await controller.syncTabs()
		expect(controller.currentTabId).toBe(1)
		expect(controller.getTrackedTab(9)).toBeUndefined()
		expect(controller.getTrackedTab(10)).toBeUndefined()
		controller.dispose()
		expect(listeners.size).toBe(0)
	})
})

describe('TabsController.waitUntilTabLoaded', () => {
	interface TabRow {
		id: number
		isInitial: boolean
		status?: 'loading' | 'unloaded' | 'complete'
	}

	// White-box helper: build a controller with a known tab list and a stubbed `syncTabs`
	// (the only chrome-backed dependency the wait touches), so tab-status transitions can be
	// driven deterministically without the background service worker.
	function makeController(
		tabs: TabRow[],
		onSync: () => void = () => {}
	): { controller: TabsController; syncCount: () => number } {
		const controller = new TabsController()
		;(controller as unknown as { tabs: TabRow[] }).tabs = tabs
		let syncs = 0
		;(controller as unknown as { syncTabs: () => Promise<void> }).syncTabs = async () => {
			syncs += 1
			onSync()
		}
		return { controller, syncCount: () => syncs }
	}

	it('throws for an unknown tab id', async () => {
		const { controller } = makeController([{ id: 1, isInitial: false, status: 'complete' }])
		await expect(controller.waitUntilTabLoaded(999)).rejects.toThrow('not found')
	})

	it('resolves once a loading tab transitions to complete during the wait', async () => {
		const tabs: TabRow[] = [{ id: 1, isInitial: false, status: 'loading' }]
		const { controller, syncCount } = makeController(tabs, () => {
			// The background reports the tab finished loading after a couple of polls.
			if (syncCount() >= 2) tabs[0].status = 'complete'
		})

		await expect(controller.waitUntilTabLoaded(1)).resolves.toBeUndefined()
		expect(syncCount()).toBeGreaterThanOrEqual(2)
	})

	it('throws when the tab ends up unloaded', async () => {
		const tabs: TabRow[] = [{ id: 1, isInitial: false, status: 'loading' }]
		const { controller } = makeController(tabs, () => {
			tabs[0].status = 'unloaded'
		})

		await expect(controller.waitUntilTabLoaded(1)).rejects.toThrow('unloaded')
	})

	it('rejects with an AbortError when aborted while the tab is still loading', async () => {
		// syncTabs never leaves the tab in `loading`, so only the signal can end the wait.
		const tabs: TabRow[] = [{ id: 1, isInitial: false, status: 'loading' }]
		const { controller } = makeController(tabs)
		const ac = new AbortController()

		const promise = controller.waitUntilTabLoaded(1, { signal: ac.signal })
		setTimeout(() => ac.abort(), 20)

		await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
	})

	it('rejects immediately without polling when the signal is already aborted', async () => {
		const tabs: TabRow[] = [{ id: 1, isInitial: false, status: 'loading' }]
		const { controller, syncCount } = makeController(tabs)
		const ac = new AbortController()
		ac.abort()

		await expect(controller.waitUntilTabLoaded(1, { signal: ac.signal })).rejects.toMatchObject({
			name: 'AbortError',
		})
		// The already-aborted signal must short-circuit before the wait polls (no syncTabs).
		expect(syncCount()).toBe(0)
	})
})
