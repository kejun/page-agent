import type { PageControl } from './RemotePageController.background'
import { navigable } from './parallel/targets'

interface Grant {
	tabId: number
	windowId: number
	url: string
	action: 'click_element' | 'hover_element' | 'input_text'
	snapshotId: string
	used: boolean
}
interface NativeResult {
	ok: boolean
	disabled?: boolean
	uncertain?: boolean
	error?: string
}
interface Point {
	x: number
	y: number
}

// The only entry point is the existing side-panel command. Other callers
// still get the normal DOM path, never access to the debugger.
const grants = new Map<string, Grant>()
const busy = new Set<number>()

export function grantNativeMouse(message: PageControl, sender: chrome.runtime.MessageSender) {
	const { targetTabId, action, snapshotId, expectedUrl, expectedWindowId, payload } = message
	if (
		message.type !== 'PAGE_CONTROL' ||
		(action !== 'click_element' && action !== 'hover_element' && action !== 'input_text') ||
		!sender.id ||
		!sender.url ||
		sender.id !== chrome.runtime.id ||
		sender.url !== chrome.runtime.getURL('sidepanel.html') ||
		(sender.frameId !== undefined && sender.frameId !== 0) ||
		(sender.tab && sender.tab.url !== sender.url) ||
		'nativeToken' in message ||
		'token' in message ||
		!Array.isArray(payload) ||
		(action === 'input_text'
			? payload.length !== 2 || typeof payload[1] !== 'string'
			: payload.length !== 1) ||
		!Number.isSafeInteger(payload[0]) ||
		payload[0] < 0 ||
		!Number.isSafeInteger(targetTabId) ||
		targetTabId < 0 ||
		typeof snapshotId !== 'string' ||
		!snapshotId.trim() ||
		typeof expectedWindowId !== 'number' ||
		!Number.isSafeInteger(expectedWindowId) ||
		expectedWindowId < 0 ||
		typeof expectedUrl !== 'string' ||
		!navigable(expectedUrl)
	)
		return

	const token = crypto.randomUUID()
	grants.set(token, {
		tabId: targetTabId,
		windowId: expectedWindowId,
		url: expectedUrl,
		snapshotId,
		action,
		used: false,
	})
	return { token, revoke: () => grants.delete(token) }
}

const denied = { ok: false, error: 'Native mouse request denied.' }
const changed = 'The active page, focus or pointer target changed. No press was sent.'

async function checkPoint(
	tabId: number,
	documentId: string,
	token: string,
	stage: 'move' | 'press'
): Promise<Point> {
	// A disappearing or unresponsive document must not keep a debugger attached.
	let timer: ReturnType<typeof setTimeout> | undefined
	try {
		const point = await Promise.race([
			chrome.tabs.sendMessage(tabId, { type: 'NATIVE_MOUSE_CHECK', token, stage }, { documentId }),
			new Promise<undefined>((resolve) => {
				timer = setTimeout(() => resolve(undefined), 2500)
			}),
		])
		if (
			point?.ok !== true ||
			!Number.isFinite(point.x) ||
			!Number.isFinite(point.y) ||
			point.x < 0 ||
			point.y < 0
		)
			throw new Error(changed)
		return { x: point.x, y: point.y }
	} finally {
		clearTimeout(timer)
	}
}

async function perform(token: string, grant: Grant, documentId: string): Promise<NativeResult> {
	const { tabId, windowId, url, action } = grant
	const target = { tabId }
	let invalid = false
	let attached = false
	let pressed = false
	const focused = (id: number) => {
		if (id !== windowId) invalid = true
	}
	const activated = (info: { windowId: number; tabId: number }) => {
		if (info.windowId === windowId && info.tabId !== tabId) invalid = true
	}
	const updated = (id: number, info: { url?: string; status?: string }) => {
		if (id === tabId && (info.status === 'loading' || (info.url !== undefined && info.url !== url)))
			invalid = true
	}
	const checkGrant = () => {
		if (invalid || grants.get(token) !== grant) throw new Error(changed)
	}
	const checkActive = async () => {
		const [tab, win] = await Promise.all([chrome.tabs.get(tabId), chrome.windows.get(windowId)])
		checkGrant()
		if (
			!win.focused ||
			win.id !== windowId ||
			tab.id !== tabId ||
			tab.windowId !== windowId ||
			tab.url !== url ||
			!tab.active ||
			tab.pendingUrl ||
			tab.status !== 'complete' ||
			tab.discarded ||
			tab.frozen
		)
			throw new Error(changed)
	}
	// Subscribe only for the short native transaction. A focus round trip
	// between two point checks must still invalidate this attempt.
	busy.add(tabId)
	try {
		chrome.windows.onFocusChanged.addListener(focused)
		chrome.tabs.onActivated.addListener(activated)
		chrome.tabs.onUpdated.addListener(updated)
		const { nativeMouseEnabled } = await chrome.storage.local.get('nativeMouseEnabled')
		if (nativeMouseEnabled !== undefined && nativeMouseEnabled !== true)
			return { ok: false, disabled: true, error: 'Native mouse is disabled.' }
		await checkActive()
		await chrome.debugger.attach(target, '1.3')
		attached = true
		try {
			// Read the DOM last. Do not await anything between hit testing and dispatch.
			await checkActive()
			const move = await checkPoint(tabId, documentId, token, 'move')
			checkGrant()
			await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
				type: 'mouseMoved',
				...move,
			})
			await checkActive()
			const press = await checkPoint(tabId, documentId, token, 'press')
			checkGrant()
			if (press.x !== move.x || press.y !== move.y) throw new Error(changed)
			// For input_text only the initial focus click is native. Text never
			// enters the grant or debugger protocol.
			if (action === 'click_element' || action === 'input_text') {
				const click = { ...press, button: 'left', clickCount: 1 }
				pressed = true
				try {
					await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
						type: 'mousePressed',
						...click,
						buttons: 1,
					})
				} finally {
					// A lost acknowledgement does not establish that the button is up.
					await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
						type: 'mouseReleased',
						...click,
						buttons: 0,
					})
				}
			}
		} finally {
			// A failed attach must never detach a conflicting debugger.
			await chrome.debugger.detach(target)
		}
		return { ok: true }
	} catch {
		if (pressed)
			return { ok: false, uncertain: true, error: 'Mouse press outcome unknown. Do not retry.' }
		return {
			ok: false,
			error: attached ? changed : 'Native mouse unavailable. Check the active window and debugger.',
		}
	} finally {
		busy.delete(tabId)
		chrome.windows.onFocusChanged.removeListener(focused)
		chrome.tabs.onActivated.removeListener(activated)
		chrome.tabs.onUpdated.removeListener(updated)
	}
}

async function consume(
	message: unknown,
	sender: chrome.runtime.MessageSender
): Promise<NativeResult> {
	if (
		!message ||
		typeof message !== 'object' ||
		!('token' in message) ||
		typeof message.token !== 'string'
	)
		return denied
	const token = message.token
	const grant = grants.get(token)
	if (!grant || grant.used) return denied
	// Claim before any await, including validation failures. No retries.
	grant.used = true
	if (
		!('type' in message) ||
		message.type !== 'NATIVE_MOUSE' ||
		!('failures' in message) ||
		message.failures !== 3 ||
		Object.keys(message).length !== 3 ||
		!sender.id ||
		!sender.url ||
		sender.id !== chrome.runtime.id ||
		sender.frameId !== 0 ||
		!sender.documentId?.trim() ||
		sender.url !== grant.url ||
		(sender.documentLifecycle !== undefined && sender.documentLifecycle !== 'active') ||
		sender.tab?.id !== grant.tabId ||
		sender.tab.windowId !== grant.windowId ||
		sender.tab.url !== grant.url ||
		!sender.tab.active ||
		busy.has(grant.tabId)
	)
		return denied
	return perform(token, grant, sender.documentId)
}

export function handleNativeMouseMessage(
	message: unknown,
	sender: chrome.runtime.MessageSender,
	sendResponse: (reply: NativeResult) => void
): true {
	consume(message, sender).then(sendResponse, () => sendResponse(denied))
	return true
}
