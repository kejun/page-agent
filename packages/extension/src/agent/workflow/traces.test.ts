import { afterEach, describe, expect, it, vi } from 'vitest'

import { type Observation, Traces } from './traces'
import type { Plan, Step } from './types'

const instruction = (target: string) => `帮我查查「${target}」的价格`
const original = instruction('Pro')
const similar = instruction('Team')
const open: Step = { action: 'open', target: 'Pricing' }
const plan = (target = 'Pro'): Plan => ({ steps: [{ ...open }, { action: 'read', target }] })
const url = 'https://source.test/docs'
const hint = { label: 'Plans', role: 'link', href: 'https://source.test/pricing' }
const observation: Observation = { url, step: open, hint }

afterEach(() => vi.useRealTimers())

describe('workflow traces', () => {
	it('isolates both exact and variable plans by unordered distinct source URLs', () => {
		const traces = new Traces()
		const other = 'https://other.test/catalog'
		const inputs = [other, url, other]
		traces.learn(original, plan(), [], inputs)
		expect(inputs).toEqual([other, url, other])
		expect(traces.plan(original, [url, other])).toEqual(plan())
		expect(traces.plan(similar, [other, url])).toEqual(plan('Team'))
		for (const sources of [
			undefined,
			[url],
			[url, other + '/other'],
			[url, other, 'https://third.test/'],
		]) {
			expect(traces.plan(original, sources)).toBeUndefined()
			expect(traces.plan(similar, sources)).toBeUndefined()
		}
		traces.learn(original, plan(), [], [url])
		traces.forget(original, [url, other])
		expect(traces.plan(original, inputs)).toBeUndefined()
		expect(traces.plan(similar, inputs)).toBeUndefined()
		expect(traces.plan(original, [url])).toEqual(plan())
		expect(traces.plan(similar, [url])).toEqual(plan('Team'))
	})

	it('skips a whole source set with a sensitive URL without falling back to a broader plan', () => {
		const traces = new Traces()
		for (const sources of [
			[url, url + '?token=private'],
			[url + '#private'],
			['https://user:pass@source.test/'],
			[],
		]) {
			traces.learn(original, plan(), [], sources)
			expect(traces.plan(original, sources)).toBeUndefined()
			expect(traces.plan(similar, sources)).toBeUndefined()
			expect(traces.plan(original, [url])).toBeUndefined()
			expect(traces.plan(original)).toBeUndefined()
		}
		traces.learn(original, plan(), [])
		expect(traces.plan(similar, [url])).toBeUndefined()
		expect(traces.plan(original, [url + '?token=private'])).toBeUndefined()
	})

	it('reuses only the verified prefix and substitutes a single quoted final search term', () => {
		const traces = new Traces()
		traces.learn(original, plan(), [observation])
		expect(traces.plan(similar)).toEqual(plan('Team'))
		expect(traces.plan(instruction('团队版'))).toEqual(plan('团队版'))
		expect(traces.plan('帮我查查「Team」的条款')).toBeUndefined()
		expect(traces.plan('帮我查查“Team”的价格')).toBeUndefined()
		expect(traces.plan('帮我查查Team的价格')).toBeUndefined()
		expect(traces.plan('帮我查查「Team」和「Pro」的价格')).toBeUndefined()
		expect(traces.plan(original)).toEqual(plan())
		traces.learn('Get the price of "Pro".', plan(), [])
		expect(traces.plan('Get the price of "Team Plus".')).toEqual(plan('Team Plus'))
	})

	it('retains no captured text, element IDs or provider fields and copies the plan on write and read', () => {
		const traces = new Traces()
		const captured = {
			steps: [
				{ ...open, id: 'transient' },
				{ action: 'read' as const, target: 'Pro', text: 'stale price' },
			],
			apiKey: 'secret',
		}
		const control = { ...hint, id: 'transient', text: 'stale excerpt' }
		traces.learn(original, captured, [{ url, step: open, hint: control }])
		captured.steps[0].target = 'Changed'
		control.label = 'Changed'
		traces.plan(original)!.steps[0].target = 'Other'
		traces.plan(similar)!.steps[1].target = 'Other'
		traces.hint(url, open)!.label = 'Other'
		expect(traces.plan(original)).toEqual(plan())
		expect(traces.plan(similar)).toEqual(plan('Team'))
		expect(traces.hint(url, open)).toEqual(hint)
	})

	it('does not infer a slot for a substring, a control or a plan affected by the literal', () => {
		const traces = new Traces()
		for (const exact of [
			plan('Pro subscription'),
			plan('pro'),
			{ steps: [{ action: 'find' as const, target: 'Pro' }] },
			{
				steps: [
					{ action: 'open' as const, target: 'Pro details' },
					{ action: 'read' as const, target: 'Pro' },
				],
			},
		]) {
			traces.clear()
			traces.learn(original, exact, [])
			expect(traces.plan(original)).toEqual(exact)
			expect(traces.plan(similar)).toBeUndefined()
		}
	})

	it('keeps exact hits but stops generalizing after contradictory successful observations', () => {
		const traces = new Traces()
		traces.learn(original, plan(), [])
		const other = plan('Team')
		other.steps[0].target = 'Business pricing'
		traces.learn(similar, other, [])
		expect(traces.plan(instruction('Basic'))).toBeUndefined()
		expect(traces.plan(original)).toEqual(plan())
		expect(traces.plan(similar)).toEqual(other)
	})

	it('rejects unsafe replacements and site-dependent frames', () => {
		const traces = new Traces()
		traces.learn(original, plan(), [])
		for (const unsafe of [
			'',
			'x'.repeat(81),
			'https://site.test',
			'example.com',
			'//evil',
			'A\nB',
			'A\u200bB',
			'Team」再打开「Home',
			'Team and submit',
			'删除账户',
			' Team',
		]) {
			expect(traces.plan(instruction(unsafe))).toBeUndefined()
		}
		for (const text of [
			'Read "Pro" from this website',
			'Find "Pro" on https://source.test',
			'Find "Pro" on source.test',
			'在「Pro」标签页查价格',
			'Find "Pro" and "Q"',
		]) {
			traces.learn(text, plan(), [])
			expect(traces.plan(text.replace('Pro', 'Team'))).toBeUndefined()
		}
	})

	it('isolates link hints by exact page and step and skips sensitive addresses', () => {
		const traces = new Traces()
		traces.learn(original, plan(), [observation])
		expect(traces.hint(url + '/child', open)).toBeUndefined()
		expect(traces.hint(url, { ...open, action: 'find' })).toBeUndefined()
		expect(traces.hint(url, { ...open, target: 'Billing' })).toBeUndefined()
		traces.forgetHint(url, open)
		traces.learn(original, plan(), [{ ...observation, hint: { ...hint, label: url + '#private' } }])
		expect(traces.hint(url, open)).toBeUndefined()
		for (const address of [
			url + '?token=private',
			url + '#private',
			'https://user:password@source.test/',
		]) {
			traces.learn(original, plan(), [
				{ ...observation, url: address },
				{ ...observation, hint: { ...hint, href: address } },
			])
			expect(traces.hint(address, open)).toBeUndefined()
			expect(traces.hint(url, open)).toBeUndefined()
		}
	})

	it('does not extend the 30 minute lifetime by reading or templating', () => {
		vi.useFakeTimers()
		const traces = new Traces()
		traces.learn(original, plan(), [observation])
		vi.advanceTimersByTime(30 * 60_000 - 1)
		expect(traces.plan(similar)).toEqual(plan('Team'))
		expect(traces.hint(url, open)).toEqual(hint)
		vi.advanceTimersByTime(1)
		expect(traces.plan(similar)).toBeUndefined()
		expect(traces.plan(original)).toBeUndefined()
		expect(traces.hint(url, open)).toBeUndefined()
	})

	it('invalidates the shared prefix after a failed variant and clears all learned traces', () => {
		const traces = new Traces()
		traces.learn(original, plan(), [observation])
		traces.forget(similar)
		expect(traces.plan(instruction('Basic'))).toBeUndefined()
		expect(traces.plan(original)).toEqual(plan())
		traces.learn(original, plan(), [observation])
		traces.forget(original)
		expect(traces.plan(original)).toBeUndefined()
		expect(traces.plan(similar)).toBeUndefined()
		traces.learn(original, plan(), [observation])
		traces.track(123, url)
		traces.clear()
		expect(traces.plan(original)).toBeUndefined()
		expect(traces.plan(similar)).toBeUndefined()
		expect(traces.hint(url, open)).toBeUndefined()
		// Excluding generated outputs from the next run remains necessary after clearing hints.
		expect(traces.generated.get(123)).toBe(url)
	})
})
