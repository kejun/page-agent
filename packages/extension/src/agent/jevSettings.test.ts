// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { getJevKey, normalizeJevSettings, saveJevSettings, useJevSettings } from './jevSettings'

const saved = { enabled: true, apiKey: 'fixture-key', matchTasks: true }

afterEach(() => vi.unstubAllGlobals())

describe('Jev settings', () => {
	it('defaults to enabled without sending any requests or sharing previous tasks', () => {
		const settings = normalizeJevSettings(undefined)
		expect(settings).toEqual({ enabled: true, apiKey: '', matchTasks: false })
		expect(getJevKey(settings)).toBe('')
		expect(normalizeJevSettings({ enabled: true, apiKey: 'stored' }).matchTasks).toBe(false)
	})

	it('disabling keeps the local key available for editing but never exposes an active key', () => {
		const settings = normalizeJevSettings({ ...saved, enabled: false })
		expect(settings.apiKey).toBe(saved.apiKey)
		expect(getJevKey(settings)).toBe('')
	})

	it('stores only the trimmed Jev configuration and clears task matching with the key', async () => {
		const set = vi.fn()
		vi.stubGlobal('chrome', { storage: { local: { set } } })
		const next = { ...saved, apiKey: ' fixture-key\n', model: 'chat-only' }
		expect(getJevKey(await saveJevSettings(next))).toBe('fixture-key')
		expect(set.mock.calls).toEqual([[{ jevSettings: saved }]])
		const cleared = await saveJevSettings({ ...saved, apiKey: ' ' })
		expect(cleared).toEqual({ enabled: true, apiKey: '', matchTasks: false })
		expect(getJevKey(cleared)).toBe('')
		expect(set).toHaveBeenLastCalledWith({ jevSettings: cleared })
	})

	it.each(['not a key', 'a\nb', 'π', 'x'.repeat(513)])(
		'rejects malformed keys (%#)',
		async (apiKey) => {
			const set = vi.fn()
			vi.stubGlobal('chrome', { storage: { local: { set } } })
			await expect(saveJevSettings({ ...saved, apiKey })).rejects.toThrow(
				'Invalid Jev API key format.'
			)
			expect(set).not.toHaveBeenCalled()
		}
	)

	it('redacts storage write errors', async () => {
		const set = vi.fn().mockRejectedValue(new Error(saved.apiKey))
		vi.stubGlobal('chrome', { storage: { local: { set } } })
		await expect(saveJevSettings(saved)).rejects.toThrow(
			/^Could not save Jev settings on this device\.$/
		)
	})
})

async function mount(get: () => Promise<Record<string, unknown>>) {
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	const set = vi.fn()
	type Listener = Parameters<typeof chrome.storage.onChanged.addListener>[0]
	const addListener = vi.fn<(listener: Listener) => void>()
	const removeListener = vi.fn()
	vi.stubGlobal('chrome', {
		storage: { local: { get, set }, onChanged: { addListener, removeListener } },
	})
	let state!: ReturnType<typeof useJevSettings>
	function Panel() {
		state = useJevSettings()
		return null
	}
	const root = createRoot(document.createElement('div'))
	await act(async () => root.render(createElement(Panel)))
	const listener = addListener.mock.calls[0][0]
	return {
		read: () => state,
		set,
		listener,
		unmount: async () => {
			await act(async () => root.unmount())
			expect(removeListener).toHaveBeenCalledWith(listener)
		},
	}
}

describe('side panel Jev storage', () => {
	it('fails closed without overwriting stored credentials and accepts an explicit subsequent save', async () => {
		const panel = await mount(vi.fn().mockRejectedValue(new Error(saved.apiKey)))
		expect(panel.read()).toMatchObject({ ready: true, settings: { enabled: false, apiKey: '' } })
		expect(panel.read().error).toMatch(/Jev is off/)
		expect(panel.read().error).not.toContain(saved.apiKey)
		expect(panel.set).not.toHaveBeenCalled()
		await act(async () => panel.read().save(saved))
		expect(panel.read().error).toBeUndefined()
		expect(panel.read().settings).toEqual(saved)
		await panel.unmount()
	})

	it('never treats a malformed stored enable flag as permission to use an existing key', async () => {
		const panel = await mount(async () => ({ jevSettings: { ...saved, enabled: 'false' } }))
		expect(getJevKey(panel.read().settings)).toBe('')
		expect(panel.read().error).toMatch(/Jev is off/)
		expect(panel.set).not.toHaveBeenCalled()
		await panel.unmount()
	})

	it('ignores unrelated writes and stale reads after another window clears the key', async () => {
		const pending = Promise.withResolvers<Record<string, unknown>>()
		const panel = await mount(() => pending.promise)
		expect(panel.read().ready).toBe(false)
		await act(async () => panel.listener({ jevSettings: { newValue: saved } }, 'local'))
		expect(panel.read().settings).toEqual(saved)
		await act(async () => panel.listener({ jevSettings: { oldValue: saved } }, 'local'))
		await act(async () => panel.listener({ jevSettings: { newValue: saved } }, 'sync'))
		await act(async () => pending.resolve({ jevSettings: saved }))
		expect(panel.read().settings).toEqual(normalizeJevSettings(undefined))
		expect(panel.set).not.toHaveBeenCalled()
		await panel.unmount()
	})
})
