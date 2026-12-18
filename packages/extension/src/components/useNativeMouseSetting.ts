import { useEffect, useState } from 'react'

interface Snapshot {
	enabled: boolean
	ready: boolean
	error?: boolean
	draft?: boolean
}

// Keep this browser preference entirely separate from agent and provider configuration.
export function useNativeMouseSetting() {
	const [state, setState] = useState<Snapshot>({ enabled: false, ready: false })
	useEffect(() => {
		let pending = true
		const update = (value: unknown) => {
			pending = false
			setState({ enabled: value === undefined || value === true, ready: true })
		}
		const changed: Parameters<typeof chrome.storage.onChanged.addListener>[0] = (changes, area) => {
			if (area === 'local' && changes.nativeMouseEnabled)
				update(changes.nativeMouseEnabled.newValue)
		}
		chrome.storage.onChanged.addListener(changed)
		void chrome.storage.local.get('nativeMouseEnabled').then(
			(data) => {
				if (pending) update(data.nativeMouseEnabled)
			},
			() => {
				if (pending) setState({ enabled: false, ready: false, error: true })
			}
		)
		return () => {
			pending = false
			chrome.storage.onChanged.removeListener(changed)
		}
	}, [])
	return {
		ready: state.ready,
		error: state.error,
		enabled: state.draft ?? state.enabled,
		change: (value: boolean) => {
			setState((current) => (current.ready ? { ...current, draft: value } : current))
		},
		async save() {
			if (state.draft !== undefined && state.draft !== state.enabled)
				await chrome.storage.local.set({ nativeMouseEnabled: state.draft })
		},
	}
}
