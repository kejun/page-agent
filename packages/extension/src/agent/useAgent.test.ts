// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { resolveMessageFontSize, useAgent } from './useAgent'

const created = vi.fn()
vi.mock('./MultiPageAgent', () => ({
	MultiPageAgent: class extends EventTarget {
		constructor(config: unknown) {
			super()
			created(config)
		}
		dispose() {}
	},
}))

afterEach(() => {
	created.mockClear()
	vi.unstubAllGlobals()
})

async function mount(storage: Record<string, unknown>) {
	vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
	vi.stubGlobal('chrome', {
		storage: {
			local: {
				get: async (keys: string[]) => Object.fromEntries(keys.map((key) => [key, storage[key]])),
				set: async (next: Record<string, unknown>) => Object.assign(storage, next),
				remove: async (key: string) => {
					delete storage[key]
				},
			},
		},
	})
	let agent!: ReturnType<typeof useAgent>
	function Panel() {
		agent = useAgent()
		return null
	}
	const root = createRoot(document.createElement('div'))
	await act(async () => root.render(createElement(Panel)))
	return { read: () => agent, close: () => act(async () => root.unmount()) }
}

describe('side panel preferences', () => {
	it.each([12, 14, 16, 18])('supports %i px messages', (size) => {
		expect(resolveMessageFontSize(size)).toBe(size)
	})

	it.each([undefined, null, 0, '12px', 1000, {}])(
		'falls back to 14 px for invalid data (%#)',
		(value) => {
			expect(resolveMessageFontSize(value)).toBe(14)
		}
	)

	it('persists the selected size without sending display settings to the model', async () => {
		const storage: Record<string, unknown> = {}
		const panel = await mount(storage)
		expect(panel.read().config?.messageFontSize).toBe(14)
		await act(async () => panel.read().configure({ ...panel.read().config!, messageFontSize: 18 }))
		expect(panel.read().config?.messageFontSize).toBe(18)
		expect(storage.messageFontSize).toBe(18)
		expect(storage.llmConfig).not.toHaveProperty('messageFontSize')
		expect(storage.advancedConfig).not.toHaveProperty('messageFontSize')
		await panel.close()
		const reopened = await mount(storage)
		expect(reopened.read().config?.messageFontSize).toBe(18)
		for (const [options] of created.mock.calls)
			expect(options).not.toHaveProperty('messageFontSize')
		await reopened.close()
	})

	it('overrides the legacy all-tabs option on load and after a settings change', async () => {
		const panel = await mount({
			advancedConfig: { experimentalIncludeAllTabs: true, fastClicks: true },
		})
		await act(async () => panel.read().configure({ ...panel.read().config!, language: 'zh-CN' }))
		expect(created).toHaveBeenCalledTimes(2)
		for (const [options] of created.mock.calls) {
			expect(options).toMatchObject({
				experimentalIncludeAllTabs: false,
				includeInitialTab: true,
				fastClicks: true,
			})
		}
		await panel.close()
	})
})
