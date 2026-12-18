/**
 * content script for RemotePageController
 */
import { PageController } from '@page-agent/page-controller'

import { withClickSettlement } from './clickSettlement'
import { watchMaskState } from './maskState'
import { NativeMouseBridge } from './nativeMouse.content'

export function initPageController() {
	const nativeMouse = new NativeMouseBridge()
	let generation = 0
	let pageController: PageController | null = null
	let snapshot: { id: string; url: string } | undefined
	window.addEventListener('pagehide', () => {
		snapshot = undefined
	})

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
		if (stopped) {
			snapshot = undefined
			pageController = null
		}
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
		if (message.type === 'NATIVE_MOUSE_CHECK') {
			if (sender.id !== chrome.runtime.id || sender.tab) return
			nativeMouse.verify(message.token, message.stage).then(sendResponse)
			return true
		}
		if (message.type !== 'PAGE_CONTROL') {
			// sendResponse({
			// 	success: false,
			// 	error: `[RemotePageController.ContentScript]: Invalid message type: ${message.type}`,
			// })
			return
		}

		const { action, payload } = message
		// A new document, a different SPA route or a second observer can
		// invalidate the index while the model is deciding. Never rebind here.
		if (
			message.snapshotId !== undefined &&
			(!snapshot || snapshot.id !== message.snapshotId || snapshot.url !== window.location.href)
		) {
			sendResponse({ success: false, staleSnapshot: true })
			return
		}
		const pc = getPC()
		const fastClicks = message.fastClicks === true
		const seq = ++generation
		const token =
			sender.id === chrome.runtime.id &&
			!sender.tab &&
			message.snapshotId &&
			typeof message.nativeToken === 'string'
				? message.nativeToken
				: undefined
		const current = () =>
			seq === generation &&
			!!snapshot &&
			snapshot.id === message.snapshotId &&
			snapshot.url === location.href
		let result: Promise<unknown>

		switch (action) {
			case 'get_browser_state': {
				// One token per selector map, kept out of model messages and history.
				// crypto.randomUUID is unavailable on insecure HTTP pages.
				const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
				snapshot = { id, url: window.location.href }
				result = pc.getBrowserState().then(async (state) => ({
					...state,
					snapshotId: id,
					indexes: await pc.getIndexedControls(),
				}))
				break
			}
			case 'update_tree':
				snapshot = undefined
				result = pc.updateTree()
				break
			case 'click_element': {
				// Use the same indexed controller for both modes. Do not mutate its
				// config or let extra positional payload arguments opt in.
				const click = () =>
					token
						? nativeMouse.run(token, current, (recovery) =>
								pc.clickElement(payload?.[0], fastClicks, recovery)
							)
						: pc.clickElement(payload?.[0], fastClicks)
				result = withClickSettlement(click, fastClicks)
				break
			}
			case 'hover_element':
				result = token
					? nativeMouse.run(token, current, (recovery) => pc.hoverElement(payload?.[0], recovery))
					: pc.hoverElement(payload?.[0])
				break
			case 'input_text':
				result = token
					? nativeMouse.run(token, current, (recovery) =>
							pc.inputText(payload?.[0], payload?.[1], fastClicks, recovery)
						)
					: pc.inputText(payload?.[0], payload?.[1], fastClicks)
				break
			case 'get_last_update_time':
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
