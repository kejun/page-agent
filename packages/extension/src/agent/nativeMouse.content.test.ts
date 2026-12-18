// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { nativeMouseStatus } from '../lib/nativeMouseMessages'
import { NativeMouseBridge } from './nativeMouse.content'

function setup() {
	const bridge = new NativeMouseBridge()
	const current = vi.fn(() => true)
	const check = vi.fn(async () => ({ x: 12, y: 9 }))
	const send = vi.fn()
	vi.stubGlobal('chrome', { runtime: { sendMessage: send } })
	const run = (failures = 3) =>
		bridge.run('abc', current, async (recovery) => {
			try {
				await recovery.activate(failures, check)
				return { success: true, message: 'Clicked' }
			} catch {
				return { success: false, message: 'Failure' }
			}
		})
	return { bridge, current, check, send, run }
}
afterEach(() => vi.unstubAllGlobals())
describe('isolated native handshake', () => {
	it('requires a fresh ordered handshake and consumes the grant', async () => {
		const { bridge, run, send, check } = setup()
		send.mockImplementation(async (message) => {
			expect(message).toEqual({ type: 'NATIVE_MOUSE', token: 'abc', failures: 3 })
			expect(await bridge.verify('abc', 'press')).toEqual({ ok: false })
			expect(await bridge.verify('other', 'move')).toEqual({ ok: false })
			for (const stage of ['move', 'press']) {
				expect(await bridge.verify('abc', stage)).toEqual({ ok: true, x: 12, y: 9 })
				expect(await bridge.verify('abc', stage)).toEqual({ ok: false })
			}
			return { ok: true }
		})
		expect(await run()).toMatchObject({
			success: true,
			nativeMouse: true,
			failures: 3,
			message: 'Clicked ' + nativeMouseStatus.used,
		})
		expect(check).toHaveBeenCalledTimes(2)
		expect(await bridge.verify('abc', 'press')).toEqual({ ok: false })
	})
	it.each([0, 1, 2, 4])('does not escalate after %i failures', async (count) => {
		const { run, send } = setup()
		expect((await run(count)).success).toBe(false)
		expect(send).not.toHaveBeenCalled()
	})
	it('distinguishes a disabled setting from a failed debugger session', async () => {
		const { run, send } = setup()
		send.mockResolvedValue({ ok: false, disabled: true })
		expect(await run()).toMatchObject({
			success: false,
			nativeMouse: false,
			failures: 3,
			uncertain: false,
			message: '❌ ' + nativeMouseStatus.disabled,
		})
	})
	it('invalidates the point on a new observation while the pointer moves', async () => {
		const { bridge, run, send, current, check } = setup()
		send.mockImplementation(async () => {
			const next = bridge.verify('abc', 'move')
			current.mockReturnValue(false)
			expect(await next).toEqual({ ok: false })
			return { ok: false }
		})
		expect(await run()).toMatchObject({
			success: false,
			uncertain: false,
			message: '❌ ' + nativeMouseStatus.stopped,
		})
		expect(check).toHaveBeenCalledOnce()
	})
	it.each([undefined, { ok: true }, { ok: false, uncertain: true }])(
		'marks an unverified reply as uncertain %#',
		async (reply) => {
			const { run, send } = setup()
			send.mockResolvedValue(reply)
			expect(await run()).toMatchObject({
				success: false,
				uncertain: true,
				message: '❌ ' + nativeMouseStatus.uncertain,
			})
			expect(send).toHaveBeenCalledOnce()
		}
	)
})
