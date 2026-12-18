// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

import { useNativeMouseSetting } from './useNativeMouseSetting'

afterEach(() => vi.unstubAllGlobals())

async function mount(load: () => Promise<Record<string, unknown>>) {
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	const get = vi.fn(load)
	const set = vi.fn()
	type Listener = Parameters<typeof chrome.storage.onChanged.addListener>[0]
	const addListener = vi.fn<(listener: Listener) => void>()
	const removeListener = vi.fn()
	vi.stubGlobal('chrome', {
		storage: { local: { get, set }, onChanged: { addListener, removeListener } },
	})
	const root = createRoot(document.createElement('div'))
	let state!: ReturnType<typeof useNativeMouseSetting>
	function Form() {
		state = useNativeMouseSetting()
		return null
	}
	await act(async () => root.render(createElement(Form)))
	const listener = addListener.mock.calls[0][0]
	expect(get).toHaveBeenCalledWith('nativeMouseEnabled')
	return {
		state: () => state,
		set,
		change: (value: boolean) => act(async () => state.change(value)),
		external: (value: boolean) =>
			act(async () => listener({ nativeMouseEnabled: { newValue: value } }, 'local')),
		unmount: async () => {
			await act(async () => root.unmount())
			expect(removeListener).toHaveBeenCalledWith(listener)
		},
	}
}

it('defaults on and only stores explicit edits when the form is saved', async () => {
	const form = await mount(async () => ({}))
	expect(form.state()).toMatchObject({ enabled: true, ready: true })
	await form.state().save()
	await form.change(false)
	expect(form.state().enabled).toBe(false)
	expect(form.set).not.toHaveBeenCalled()
	await form.state().save()
	expect(form.set.mock.calls).toEqual([[{ nativeMouseEnabled: false }]])
	await form.unmount()
})

it('keeps an existing opt-out through unrelated saves and cancelled edits', async () => {
	const form = await mount(async () => ({ nativeMouseEnabled: false }))
	expect(form.state().enabled).toBe(false)
	await form.state().save()
	await form.change(true)
	await form.unmount()
	expect(form.set).not.toHaveBeenCalled()
})

it('gives a newer setting from another window priority over a late read and a stale edit', async () => {
	const pending = Promise.withResolvers<Record<string, unknown>>()
	const form = await mount(() => pending.promise)
	expect(form.state().ready).toBe(false)
	await form.external(false)
	await act(async () => pending.resolve({ nativeMouseEnabled: true }))
	expect(form.state().enabled).toBe(false)
	await form.change(true)
	await form.external(false)
	await form.state().save()
	expect(form.state().enabled).toBe(false)
	expect(form.set).not.toHaveBeenCalled()
	await form.unmount()
})

it('cannot overwrite a setting that failed to load', async () => {
	const form = await mount(async () => {
		throw Error('unavailable')
	})
	expect(form.state()).toMatchObject({ error: true, ready: false })
	await form.change(true)
	await form.state().save()
	expect(form.set).not.toHaveBeenCalled()
	await form.unmount()
})

it('matches the debugger guard on malformed preferences and supports explicit re-enabling', async () => {
	const form = await mount(async () => ({ nativeMouseEnabled: 'false' }))
	expect(form.state().enabled).toBe(false)
	await form.change(true)
	await form.state().save()
	expect(form.set.mock.calls).toEqual([[{ nativeMouseEnabled: true }]])
	await form.unmount()
})
