import type { MouseRecovery } from '@page-agent/page-controller'

import { nativeMouseStatus } from '../lib/nativeMouseMessages'

type Check = Parameters<MouseRecovery['activate']>[1]
interface Response {
	ok: boolean
	uncertain?: boolean
	disabled?: boolean
}
interface ActionResult {
	success: boolean
	message: string
}

// The service worker owns the token. Its only route to a point is this live,
// one-shot check inside the isolated world that captured the original target.
export class NativeMouseBridge {
	private pending?: {
		token: string
		check: Check
		stage: 'move' | 'press' | 'checking' | 'verified'
		current: () => boolean
	}

	async verify(
		token: unknown,
		stage: unknown
	): Promise<{ ok: false } | { ok: true; x: number; y: number }> {
		const p = this.pending
		if (
			!p ||
			p.token !== token ||
			(stage !== 'move' && stage !== 'press') ||
			p.stage !== stage ||
			!p.current()
		)
			return { ok: false }
		p.stage = 'checking'
		try {
			const point = await p.check(stage)
			if (this.pending !== p || !p.current()) return { ok: false }
			p.stage = stage === 'move' ? 'press' : 'verified'
			return { ok: true, ...point }
		} catch {
			return { ok: false }
		}
	}

	async run(
		token: string,
		current: () => boolean,
		action: (recovery: MouseRecovery) => Promise<ActionResult>
	) {
		let attempted = false
		let uncertain = false
		let disabled = false
		let delivered = false
		const recovery: MouseRecovery = {
			isCurrent: current,
			activate: async (failures, check) => {
				if (failures !== 3 || !current() || attempted || this.pending)
					throw Error('Native mouse unavailable. Observe the page again.')
				attempted = true
				this.pending = {
					token,
					current: () => current() && document.visibilityState !== 'hidden',
					check,
					stage: 'move',
				}
				try {
					uncertain = true
					const reply: Response | undefined = await chrome.runtime.sendMessage({
						type: 'NATIVE_MOUSE',
						token,
						failures,
					})
					if (reply?.ok !== true || this.pending?.stage !== 'verified') {
						uncertain = reply?.ok !== false || reply.uncertain === true
						disabled = !uncertain && reply?.disabled === true
						throw Error('Native mouse unavailable. Observe the page again.')
					}
					delivered = true
					uncertain = false
				} finally {
					this.pending = undefined
				}
			},
		}
		const result = await action(recovery)
		if (!attempted) return result
		// A focus click can succeed before the input disappears or is covered.
		// Never replay that press to recover the missing text write.
		if (delivered && !result.success) uncertain = true
		if (!result.success && disabled)
			return {
				...result,
				nativeMouse: false,
				failures: 3,
				uncertain: false,
				message: '❌ ' + nativeMouseStatus.disabled,
			}
		if (!result.success)
			return {
				...result,
				nativeMouse: true,
				failures: 3,
				uncertain,
				message: '❌ ' + (uncertain ? nativeMouseStatus.uncertain : nativeMouseStatus.stopped),
			}
		return {
			...result,
			nativeMouse: true,
			failures: 3,
			message: result.message + ' ' + nativeMouseStatus.used,
		}
	}
}
