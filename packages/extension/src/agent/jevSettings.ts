import { useCallback, useEffect, useRef, useState } from 'react'

export interface JevSettings {
	enabled: boolean
	apiKey: string
	matchTasks: boolean
}

const defaults: JevSettings = { enabled: true, apiKey: '', matchTasks: false }
const keyPattern = /^[!-~]{1,512}$/

export function getJevKey(settings: JevSettings): string {
	const key = settings.apiKey.trim()
	return settings.enabled && keyPattern.test(key) ? key : ''
}

/** Keep the TypeSafe credential out of both chat configuration and agent history. */
export function normalizeJevSettings(value: unknown): JevSettings {
	if (value === undefined) return { ...defaults }
	const record = value as Partial<JevSettings> | null
	if (
		typeof record?.enabled !== 'boolean' ||
		typeof record.apiKey !== 'string' ||
		(record.matchTasks !== undefined && typeof record.matchTasks !== 'boolean')
	)
		throw new Error('Invalid Jev settings.')
	const apiKey = record.apiKey.trim()
	if (apiKey && !keyPattern.test(apiKey)) throw new Error('Invalid Jev API key format.')
	return { enabled: record.enabled, apiKey, matchTasks: !!apiKey && record.matchTasks === true }
}

export async function saveJevSettings(next: JevSettings): Promise<JevSettings> {
	const settings = normalizeJevSettings(next)
	try {
		await chrome.storage.local.set({ jevSettings: settings })
	} catch {
		throw new Error('Could not save Jev settings on this device.')
	}
	return settings
}

interface Snapshot {
	settings: JevSettings
	ready: boolean
	error?: string
}

const unavailable: Snapshot = {
	settings: { ...defaults, enabled: false },
	ready: true,
	error: 'Could not load Jev settings. Jev is off until you save again.',
}

function readSnapshot(value: unknown): Snapshot {
	try {
		return { settings: normalizeJevSettings(value), ready: true }
	} catch {
		return unavailable
	}
}

export function useJevSettings(): Snapshot & { save: (next: JevSettings) => Promise<void> } {
	const [state, setState] = useState<Snapshot>({ settings: defaults, ready: false })
	const revisionRef = useRef(0)
	useEffect(() => {
		// Subscribe before reading. A late read must never restore a removed key.
		const initial = ++revisionRef.current
		let mounted = true
		const changed: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
			if (area !== 'local' || !changes.jevSettings) return
			revisionRef.current++
			setState(readSnapshot(changes.jevSettings.newValue))
		}
		chrome.storage.onChanged.addListener(changed)
		async function load() {
			let snapshot: Snapshot
			try {
				const result = await chrome.storage.local.get('jevSettings')
				snapshot = readSnapshot(result.jevSettings)
			} catch {
				snapshot = unavailable
			}
			if (mounted && initial === revisionRef.current) setState(snapshot)
		}
		void load()
		return () => {
			mounted = false
			chrome.storage.onChanged.removeListener(changed)
		}
	}, [])

	const save = useCallback(async (next: JevSettings) => {
		const current = revisionRef.current
		const settings = await saveJevSettings(next)
		if (revisionRef.current === current) {
			revisionRef.current++
			setState({ settings, ready: true })
		}
	}, [])
	return { ...state, save }
}
