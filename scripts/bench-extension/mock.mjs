// This runs only in isolated test pages. It is not an extension installation shim.
export function installMocks({ tabs, extensionId }) {
	const self = tabs.find((t) => t.url === location.href)
	const event = () => {
		const listeners = new Set()
		return {
			addListener: (f) => listeners.add(f),
			removeListener: (f) => listeners.delete(f),
			hasListener: (f) => listeners.has(f),
			listeners,
		}
	}
	const runtime = {
		id: extensionId,
		getURL: (path) => new URL(path, 'chrome-extension://' + extensionId + '/').href,
		getManifest: () => ({ manifest_version: 3, version: '1.12.4' }),
		onMessage: event(),
		sendMessage: async (message) => {
			if (message.type === 'PAGE_CONTROL' && message.action === 'get_my_tab_id') {
				return { tabId: self?.id ?? null }
			}
			throw Error('Unexpected runtime message ' + JSON.stringify(message))
		},
	}
	const dispatch = (message) =>
		new Promise((resolve, reject) => {
			const sender = { id: runtime.id, url: runtime.getURL('sidepanel.html') }
			const timer = setTimeout(() => reject(Error('No response to ' + message.type)), 3000)
			const reply = (value) => {
				clearTimeout(timer)
				resolve(value)
			}
			for (const listener of runtime.onMessage.listeners) {
				const result = listener(message, sender, reply)
				if (result?.then) result.then(reply, reject)
			}
		})
	const storage = {}
	const tabById = (id) => {
		const tab = tabs.find((t) => t.id === id)
		if (!tab) throw Error('Unknown tab ' + id)
		return structuredClone(tab)
	}
	const tabAPI = {
		query: async (query) =>
			structuredClone(
				tabs.filter((tab) =>
					Object.entries(query).every(
						([key, value]) =>
							key === 'currentWindow' || key === 'lastFocusedWindow' || tab[key] === value
					)
				)
			),
		sendMessage: (tabId, message, options) => window.relay({ tabId, message, options }),
		get: async (id) => tabById(id),
		create: (details) => window.relay({ create: details }),
		onUpdated: event(),
		onRemoved: event(),
		onActivated: event(),
	}
	Object.assign((window.chrome ??= {}), {
		runtime,
		tabs: tabAPI,
		windows: { getCurrent: async () => ({ id: 1 }) },
		storage: {
			onChanged: event(),
			local: {
				get: async () => structuredClone(storage),
				set: async (values) => Object.assign(storage, values),
				remove: async (key) => {
					delete storage[key]
				},
			},
		},
	})
	window.mock = { dispatch, storage }
}
