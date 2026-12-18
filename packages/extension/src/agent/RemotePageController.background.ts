import { grantNativeMouse } from './nativeMouse.background'
import { navigable } from './parallel/targets'

export interface PageControl {
	type: 'PAGE_CONTROL'
	action: string
	payload?: unknown
	targetTabId: number
	fastClicks?: boolean
	snapshotId?: string
	expectedUrl?: string
	expectedWindowId?: number
}

// Static content scripts are not retroactively installed in already open documents.
// Only a side-panel observation may restore the bundled receiver. An action might
// already have taken effect by the time its response port closes; never replay it.
async function forward(message: PageControl, sender: chrome.runtime.MessageSender) {
	const { action, payload, targetTabId, expectedUrl, expectedWindowId } = message
	const grant = grantNativeMouse(message, sender)
	const command = {
		type: 'PAGE_CONTROL',
		action,
		payload,
		...(grant && { nativeToken: grant.token }),
		...(message.snapshotId !== undefined && { snapshotId: message.snapshotId }),
		...(message.fastClicks === true && { fastClicks: true }),
	}
	try {
		return await chrome.tabs.sendMessage(targetTabId, command, { frameId: 0 })
	} catch (error) {
		if (
			action !== 'get_browser_state' ||
			!String(error).includes('Receiving end does not exist') ||
			sender.id !== chrome.runtime.id ||
			sender.url !== chrome.runtime.getURL('sidepanel.html') ||
			!expectedUrl ||
			!navigable(expectedUrl) ||
			!Number.isInteger(expectedWindowId) ||
			!chrome.scripting?.executeScript
		)
			throw error
	} finally {
		grant?.revoke()
	}

	const checkTarget = async () => {
		const tab = await chrome.tabs.get(targetTabId)
		if (
			tab.id !== targetTabId ||
			tab.windowId !== expectedWindowId ||
			!tab.active ||
			tab.url !== expectedUrl ||
			tab.pendingUrl ||
			tab.status !== 'complete' ||
			tab.discarded ||
			tab.frozen
		)
			throw new Error('Current tab changed during reconnection.')
	}
	await checkTarget()
	const [frame] = await chrome.scripting.executeScript({
		target: { tabId: targetTabId, frameIds: [0] },
		files: ['content-scripts/content.js'],
	})
	if (frame?.frameId !== 0 || !frame.documentId)
		throw new Error('Cannot identify the connected document.')
	await checkTarget()
	return chrome.tabs.sendMessage(targetTabId, command, { documentId: frame.documentId })
}

export function handlePageControlMessage(
	message: PageControl,
	sender: chrome.runtime.MessageSender,
	sendResponse: (response: unknown) => void
): true | undefined {
	if (message.action === 'get_my_tab_id') {
		sendResponse({ tabId: sender.tab?.id ?? null })
		return
	}
	forward(message, sender).then(sendResponse, (error: unknown) => {
		sendResponse({ success: false, error: error instanceof Error ? error.message : String(error) })
	})
	return true
}
