const KEYS = ['agentHeartbeat', 'isAgentRunning', 'currentTabId'] as const
const TTL_MS = 2_000

type MaskState = Partial<Record<(typeof KEYS)[number], unknown>>

/** Only the owning document needs a timer, in case the side panel disappears. */
export function watchMaskState(
	tabId: Promise<number | null>,
	transition: (visible: boolean, stopped: boolean) => void
): void {
	let state: MaskState | null = null
	let myTabId: number | null = null
	let visible = false
	let expiry: number | undefined

	function sync(stopped = false): void {
		if (expiry !== undefined) window.clearTimeout(expiry)
		expiry = undefined
		const heartbeat = state?.agentHeartbeat
		const age = typeof heartbeat === 'number' ? Date.now() - heartbeat : Infinity
		const show =
			typeof myTabId === 'number' &&
			state?.currentTabId === myTabId &&
			state.isAgentRunning === true &&
			age >= 0 &&
			age < TTL_MS
		if (show) expiry = window.setTimeout(sync, TTL_MS - age)
		if (show === visible && !stopped) return
		visible = show
		transition(visible, stopped)
	}

	chrome.storage.onChanged.addListener((changes, area) => {
		if (area !== 'local' || !state) return
		let changed = false
		for (const key of KEYS) {
			if (!changes[key]) continue
			state[key] = changes[key].newValue
			changed = true
		}
		if (changed) sync('isAgentRunning' in changes && state.isAgentRunning !== true)
	})

	function start(): void {
		// Merge per key. Changes (including removals) received while awaiting the
		// initial snapshot supersede it. An earlier document visit may still resolve.
		const pending: MaskState = {}
		state = pending
		window.addEventListener(
			'pagehide',
			(event) => {
				state = null
				myTabId = null
				sync(!event.persisted)
				if (event.persisted) window.addEventListener('pageshow', start, { once: true })
			},
			{ once: true }
		)

		const initial = chrome.storage.local.get([...KEYS]).catch((error) => {
			console.error('[RemotePageController] Failed to read initial mask state', error)
			// A complete later storage change can still restore ownership.
			return {}
		})
		Promise.all([tabId, initial])
			.then(([id, snapshot]) => {
				if (state !== pending) return
				myTabId = id
				state = { ...snapshot, ...pending }
				sync()
			})
			.catch(console.error)
	}

	start()
}
