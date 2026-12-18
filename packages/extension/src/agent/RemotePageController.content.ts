/**
 * content script for RemotePageController
 */
import { PageController } from '@page-agent/page-controller'

import { withClickSettlement } from './clickSettlement'
import { watchMaskState } from './maskState'

export function initPageController() {
	let pageController: PageController | null = null

	const myTabIdPromise = chrome.runtime
		.sendMessage({ type: 'PAGE_CONTROL', action: 'get_my_tab_id' })
		.then((response) => {
			return (response as { tabId: number | null }).tabId
		})
		.catch((error) => {
			console.error('[RemotePageController.ContentScript]: Failed to get my tab id', error)
			return null
		})

	function getPC(): PageController {
		if (!pageController) {
			pageController = new PageController({
				enableMask: false,
				viewportExpansion: 400,
				includeAttributes: ['aria-busy', 'aria-disabled', 'aria-invalid'],
			})
		}
		return pageController
	}

	// Mask creation loads code asynchronously. Serialize transitions so a late
	// show cannot outlive a tab switch or disposal. Only a stop drops the index.
	let maskWork = Promise.resolve()
	watchMaskState(myTabIdPromise, (visible, stopped) => {
		const pc = visible ? getPC() : pageController
		if (!pc) return
		if (stopped) pageController = null
		maskWork = maskWork
			.then(async () => {
				if (stopped) {
					pc.dispose()
				} else if (visible) {
					pc.initMask()
					await pc.showMask()
				} else {
					await pc.hideMask()
					await pc.cleanUpHighlights()
				}
			})
			.catch(console.error)
	})

	chrome.runtime.onMessage.addListener((message, sender, sendResponse): true | undefined => {
		if (message.type !== 'PAGE_CONTROL') {
			// sendResponse({
			// 	success: false,
			// 	error: `[RemotePageController.ContentScript]: Invalid message type: ${message.type}`,
			// })
			return
		}

		const { action, payload } = message
		const pc = getPC()
		const fastClicks = message.fastClicks === true
		let result: Promise<unknown>

		switch (action) {
			case 'click_element': {
				// Use the same indexed controller for both modes. Do not mutate its
				// config or let extra positional payload arguments opt in.
				const click = () => pc.clickElement(payload?.[0], fastClicks)
				result = withClickSettlement(click, fastClicks)
				break
			}
			case 'hover_element':
				result = pc.hoverElement(payload?.[0])
				break
			case 'input_text':
				result = pc.inputText(payload?.[0], payload?.[1], fastClicks)
				break
			case 'get_last_update_time':
			case 'get_browser_state':
			case 'update_tree':
			case 'clean_up_highlights':
			case 'select_option':
			case 'scroll':
			case 'scroll_horizontally':
			case 'execute_javascript':
				result = (pc as any)[getMethodName(action)](...(payload || []))
				break

			default:
				sendResponse({
					success: false,
					error: `Unknown PAGE_CONTROL action: ${action}`,
				})
				return true
		}

		result.then(sendResponse).catch((error: unknown) =>
			sendResponse({
				success: false,
				error: error instanceof Error ? error.message : String(error),
			})
		)
		return true
	})
}

function getMethodName(action: string): string {
	switch (action) {
		case 'get_last_update_time':
			return 'getLastUpdateTime' as const
		case 'get_browser_state':
			return 'getBrowserState' as const
		case 'update_tree':
			return 'updateTree' as const
		case 'clean_up_highlights':
			return 'cleanUpHighlights' as const

		// DOM actions

		case 'select_option':
			return 'selectOption' as const
		case 'scroll':
			return 'scroll' as const
		case 'scroll_horizontally':
			return 'scrollHorizontally' as const
		case 'execute_javascript':
			return 'executeJavascript' as const

		default:
			return action
	}
}
