import type { BrowserState } from '@page-agent/page-controller'

import type { TabsController } from './TabsController'
import { ActionGuard } from './actionGuard'

const connectionError =
	'Cannot read the current page. Refresh the tab, check extension site access and try again.'

interface IndexedSnapshot extends BrowserState {
	snapshotId: string
	indexes: number[]
}

function isSnapshot(reply: unknown): reply is IndexedSnapshot {
	if (
		!reply ||
		typeof reply !== 'object' ||
		'error' in reply ||
		('success' in reply && !reply.success)
	)
		return false
	const value = reply as Partial<IndexedSnapshot>
	return (
		typeof value.snapshotId === 'string' &&
		value.snapshotId.length > 0 &&
		Array.isArray(value.indexes) &&
		value.indexes.every((key) => Number.isSafeInteger(key) && key >= 0) &&
		typeof value.url === 'string' &&
		typeof value.title === 'string' &&
		typeof value.header === 'string' &&
		typeof value.content === 'string' &&
		typeof value.footer === 'string'
	)
}

const PREFIX = '[RemotePageController]'

function sendMessage(message: {
	type: 'PAGE_CONTROL'
	action: string
	targetTabId: number
	payload?: any
	fastClicks?: boolean
	snapshotId?: string
	expectedUrl?: string
	expectedWindowId?: number
}): Promise<any> {
	return chrome.runtime.sendMessage(message).catch((error) => {
		console.error(PREFIX, message.action, error)
		return null
	})
}

/**
 * Agent side page controller.
 * - live in the agent env (extension page or content script)
 * - communicates with remote PageController via sw
 */
export class RemotePageController {
	tabsController: TabsController

	constructor(
		tabsController: TabsController,
		private readonly fastClicks = false,
		private readonly observe?: (id: number, state: BrowserState, hint?: string) => void
	) {
		this.tabsController = tabsController
	}

	get currentTabId(): number | null {
		return this.tabsController.currentTabId
	}

	private async getCurrentUrl(): Promise<string> {
		if (!this.currentTabId) return ''
		const { url } = await this.tabsController.getTabInfo(this.currentTabId)
		return url || ''
	}

	// Each successful observation rebuilds the DOM index. Time waiting from
	// receipt of that observation, without an extra round-trip to a stale script.
	private observedAt = 0
	private lastCopy?: { at: number; id: number; url: string }

	private guard = new ActionGuard()
	private snapshotId?: string

	resetTask(): void {
		this.guard = new ActionGuard()
		this.snapshotId = undefined
		this.resetCopy()
	}

	private resetCopy(): void {
		this.lastCopy = undefined
	}

	get copyRequestedAt(): number | undefined {
		const copy = this.lastCopy
		if (copy && copy.id === this.currentTabId && Date.now() - copy.at < 60_000) return copy.at
	}

	async getLastUpdateTime(): Promise<number> {
		return this.observedAt || Date.now()
	}

	async getBrowserState(): Promise<BrowserState> {
		const id = this.currentTabId
		const info = id ? await this.tabsController.getTabInfo(id) : undefined
		if (id !== this.currentTabId) throw new Error(connectionError)
		const url = info?.url ?? ''
		let snapshot: BrowserState
		let keys: number[] | undefined
		this.snapshotId = undefined
		if (!id || !isContentScriptAllowed(url)) {
			// Keep open_new_tab available when started on a Chrome new tab or from the Hub.
			snapshot = {
				url,
				title: info?.title ?? '',
				header: '',
				content:
					'No readable tab. Open a web page if requested. Waiting will not make a restricted page accessible.',
				footer: '',
			}
		} else {
			const reply: unknown = await sendMessage({
				type: 'PAGE_CONTROL',
				action: 'get_browser_state',
				targetTabId: id,
				expectedUrl: url,
				expectedWindowId: this.tabsController.getTrackedTab(id)?.windowId,
			})
			if (!isSnapshot(reply) || !this.tabsController.reconcilePage(id, url, reply)) {
				throw new Error(connectionError)
			}
			const { snapshotId, indexes, ...page } = reply
			this.snapshotId = snapshotId
			keys = indexes
			snapshot = page
		}
		if (this.lastCopy && (this.lastCopy.id !== id || this.lastCopy.url !== snapshot.url))
			this.resetCopy()
		this.observedAt = Date.now()
		const sum = await this.tabsController.summarizeTabs()
		if (id !== this.currentTabId) throw new Error(connectionError)
		if (id && keys) {
			const hint = this.guard.observe(id, snapshot, keys)
			this.observe?.(id, snapshot, hint)
		}
		return {
			...snapshot,
			header: sum + '\n\n' + (keys ? this.guard.recoveryHint : '') + snapshot.header,
		}
	}

	async updateTree(): Promise<void> {
		if (!this.currentTabId || !isContentScriptAllowed(await this.getCurrentUrl())) {
			return
		}

		await sendMessage({
			type: 'PAGE_CONTROL',
			action: 'update_tree',
			targetTabId: this.currentTabId,
		})
	}

	async cleanUpHighlights(): Promise<void> {
		if (!this.currentTabId || !isContentScriptAllowed(await this.getCurrentUrl())) {
			return
		}

		await sendMessage({
			type: 'PAGE_CONTROL',
			action: 'clean_up_highlights',
			targetTabId: this.currentTabId,
		})
	}

	async hoverElement(index: number): Promise<DomActionReturn> {
		return this.remoteCallDomAction('hover_element', [index])
	}

	async clickElement(...args: any[]): Promise<DomActionReturn> {
		const res = await this.remoteCallDomAction('click_element', args)
		// In fast mode the content script waits locally. The next step still syncs tabs
		// and waits for the current tab to finish navigating.
		if (res.success && !this.fastClicks) await new Promise((resolve) => setTimeout(resolve, 1000))
		return res
	}

	async inputText(...args: any[]): Promise<DomActionReturn> {
		return this.remoteCallDomAction('input_text', args)
	}

	async selectOption(...args: any[]): Promise<DomActionReturn> {
		return this.remoteCallDomAction('select_option', args)
	}

	async scroll(...args: any[]): Promise<DomActionReturn> {
		return this.remoteCallDomAction('scroll', args)
	}

	async scrollHorizontally(...args: any[]): Promise<DomActionReturn> {
		return this.remoteCallDomAction('scroll_horizontally', args)
	}

	// `execute_javascript` is intentionally not implemented: AbortSignal cannot cross context

	/** @note Managed by content script via storage polling. */
	async showMask(): Promise<void> {}
	/** @note Managed by content script via storage polling. */
	async hideMask(): Promise<void> {}
	/** @note Managed by content script via storage polling. */
	dispose(): void {}

	private async remoteCallDomAction(action: string, payload: any[]): Promise<DomActionReturn> {
		const targetTabId = this.currentTabId
		if (!targetTabId) {
			return { success: false, message: 'RemotePageController not initialized.' }
		}

		const url = await this.getCurrentUrl()
		if (this.currentTabId !== targetTabId) {
			return { success: false, message: this.guard.rejectPageChange() }
		}
		if (!isContentScriptAllowed(url)) {
			return {
				success: false,
				message:
					'Operation not allowed on this page. Use open_new_tab to navigate to a web page first.',
			}
		}

		const warning = this.guard.before(targetTabId, url, action, payload)
		if (warning) return { success: false, message: warning }
		this.resetCopy()
		const fast = this.fastClicks && (action === 'click_element' || action === 'input_text')
		const result = await sendMessage({
			type: 'PAGE_CONTROL',
			action,
			targetTabId,
			payload,
			snapshotId: this.snapshotId,
			...((action === 'click_element' || action === 'hover_element' || action === 'input_text') &&
				this.snapshotId && {
					expectedUrl: url,
					expectedWindowId: this.tabsController.getTrackedTab(targetTabId)?.windowId,
				}),
			...(fast && { fastClicks: true }),
		})
		if (result?.staleSnapshot === true) {
			return { success: false, message: this.guard.rejectPageChange() }
		}
		this.guard.after(result?.uncertain ? undefined : result?.message)
		// A navigation can close the response port after an action was dispatched.
		if (typeof result?.message !== 'string') {
			return {
				success: false,
				uncertain: true,
				message: `Action outcome unknown (${result?.error ?? 'no response'}). Check the page before retrying.`,
			}
		}
		if (
			action === 'click_element' &&
			result.success === true &&
			result.copyControl === true &&
			this.currentTabId === targetTabId
		) {
			this.lastCopy = { at: Date.now(), id: targetTabId, url }
		}
		return result
	}
}

interface DomActionReturn {
	success: boolean
	uncertain?: boolean
	message: string
}

/**
 * Check if a URL can run content scripts.
 */
export function isContentScriptAllowed(url: string | undefined): boolean {
	if (!url) return false

	const restrictedPatterns = [
		/^chrome:\/\//,
		/^chrome-extension:\/\//,
		/^about:/,
		/^edge:\/\//,
		/^brave:\/\//,
		/^opera:\/\//,
		/^vivaldi:\/\//,
		/^file:\/\//,
		/^view-source:/,
		/^devtools:\/\//,
	]

	return !restrictedPatterns.some((pattern) => pattern.test(url))
}
