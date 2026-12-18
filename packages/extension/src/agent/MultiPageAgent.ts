import { type AgentConfig, PageAgentCore } from '@page-agent/core'
import * as z from 'zod/v4'

import { RemotePageController } from './RemotePageController'
import { TabsController } from './TabsController'
import { repeatWarning, staleIndex } from './actionGuard'
import { ObservedPages, completionTool } from './completion'
import { createReadTabsTool, supportsParallelReads } from './parallel/readTabs'
import SYSTEM_PROMPT from './system_prompt.md?raw'
import { createTabTools } from './tabTools'

/** Detect user language from browser settings */
function detectLanguage(): 'en-US' | 'zh-CN' {
	const lang = navigator.language || navigator.languages?.[0] || 'en-US'
	return lang.startsWith('zh') ? 'zh-CN' : 'en-US'
}

interface MultiPageAgentConfig extends AgentConfig {
	includeInitialTab?: boolean
	experimentalIncludeAllTabs?: boolean
	/** Shorten pointer animation and use a bounded wait for local updates. */
	fastClicks?: boolean
	/** Allow side-panel chat to request short excerpts from tracked tabs. Off by default. */
	parallelReads?: boolean
}

/**
 * MultiPageAgent
 * - use with extension
 * - can be used from a side panel or a content script
 */
export class MultiPageAgent extends PageAgentCore {
	constructor(config: MultiPageAgentConfig) {
		// multi page controller
		const tabsController = new TabsController()
		const pages = new ObservedPages()
		let stepNumber = 1
		const pageController = new RemotePageController(
			tabsController,
			config.fastClicks === true,
			(id, state, hint) => {
				pages.observe(id, state, stepNumber)
				if (hint) this.pushObservation(hint)
			}
		)
		const customTools = createTabTools(tabsController)
		customTools.done = completionTool
		customTools.hover_element_by_index = {
			description:
				'Hover over an indexed control to reveal its menu or details. Does not press or click. Check the next observation.',
			inputSchema: z.object({ index: z.int().min(0) }),
			async execute(input, { signal }) {
				signal.throwIfAborted()
				const { index } = input as { index: number }
				return (await pageController.hoverElement(index)).message
			},
		}
		if (
			config.parallelReads === true &&
			supportsParallelReads(config.baseURL) &&
			location.href === chrome.runtime.getURL('sidepanel.html')
		) {
			customTools.read_tabs = createReadTabsTool(tabsController)
		}

		// system prompt - auto-detect language if not specified
		const language = config.language ?? detectLanguage()
		const targetLanguage = language === 'zh-CN' ? '中文' : 'English'
		const systemPrompt = SYSTEM_PROMPT.replace(
			/Default working language: \*\*.*?\*\*/,
			`Default working language: **${targetLanguage}**`
		)

		const includeInitialTab = config.includeInitialTab ?? true
		const experimentalIncludeAllTabs = config.experimentalIncludeAllTabs ?? false

		/**
		 * Project agent status into chrome.storage. The content script watches
		 * `isAgentRunning` + `agentHeartbeat` (eventually consistent by design).
		 *
		 * When the agent is in side-panel and user closed the side-panel.
		 * There is no chance for isAgentRunning to be set false.
		 * (unload event doesn't work well in side panel.)
		 * (I'm trying not to use long-lived connection because the lifecycle of a sw is hard to predict.)
		 * This heartbeat mechanism acts as a backup.
		 */
		let heartBeatInterval: number | null = null

		super({
			...config,
			// Disabled: AbortSignal cannot cross contexts
			experimentalScriptExecutionTool: false,
			maxUnchangedWaits: 3,
			reviewCompletion: (proposal, agent) =>
				pages.review(proposal, agent.task, pageController.copyRequestedAt, language === 'zh-CN'),
			onAfterStep: (agent) => {
				const last = agent.history.at(-1)
				if (last?.type !== 'step' || last.action.name === 'done') return
				const { name, output } = last.action
				// A rejected proposal never reached the page. Keep the last
				// dispatched action as the baseline for verifying its outcome.
				if (output !== repeatWarning && output !== staleIndex) pages.action(name, output)
			},
			pageController: pageController as any,
			customTools: customTools,
			customSystemPrompt: systemPrompt,

			onBeforeTask: async (agent) => {
				pages.clear()
				pageController.resetTask()
				await tabsController.init(agent.task, { includeInitialTab, experimentalIncludeAllTabs })
			},

			onBeforeStep: async (agent, step) => {
				stepNumber = step + 1
				// pull latest tab state so that tabs changes can be observed
				await tabsController.syncTabs()
				if (!tabsController.currentTabId) return
				// make sure the current tab is loaded before the step starts
				await tabsController.waitUntilTabLoaded(tabsController.currentTabId)
			},

			onDispose: () => {
				if (heartBeatInterval) {
					clearInterval(heartBeatInterval)
					heartBeatInterval = null
				}
				chrome.storage.local.set({ isAgentRunning: false }).catch(console.error)

				tabsController.dispose()
			},
		})

		this.addEventListener('statuschange', () => {
			const running = this.status === 'running'
			if (!running) {
				tabsController.endTask()
				pages.clear()
				pageController.resetTask()
			}

			if (running && !heartBeatInterval) {
				heartBeatInterval = window.setInterval(() => {
					void chrome.storage.local.set({ agentHeartbeat: Date.now() })
				}, 1_000)
			} else if (!running && heartBeatInterval) {
				clearInterval(heartBeatInterval)
				heartBeatInterval = null
			}

			const update = running
				? chrome.storage.local.set({
						isAgentRunning: true,
						agentHeartbeat: Date.now(),
						currentTabId: null,
					})
				: chrome.storage.local.set({ isAgentRunning: false })
			update.catch(console.error)
		})
	}
}
