import { type TargetHint, navigable } from '../parallel/targets'
import type { Plan, Step } from './types'

const ttl = 30 * 60 * 1000
const limit = 64

interface Entry<T> {
	value: T
	expires: number
}

function lookup<T>(map: Map<string, Entry<T>>, key: string): T | undefined {
	const entry = map.get(key)
	if (!entry) return
	if (entry.expires <= Date.now()) {
		map.delete(key)
		return
	}
	return structuredClone(entry.value)
}
function remember<T>(map: Map<string, Entry<T>>, key: string, value: T): void {
	map.delete(key)
	if (map.size >= limit) map.delete(map.keys().next().value!)
	map.set(key, { value: structuredClone(value), expires: Date.now() + ttl })
}

// A literal can vary only inside the terminal read step. Preserve both quote
// marks in the frame key so punctuation and every other character must match.
const opening = ['「', '『', '“', '‘', '"', "'"]
const closing = ['」', '』', '”', '’', '"', "'"]

function readSlot(instruction: string): { frame: string; literal: string } | undefined {
	if (
		instruction.length > 2000 ||
		/[\p{Cc}\p{Cf}/@]|[\p{L}\p{N}]\.[\p{L}\p{N}]|\b(?:url|websites?|sites?|domains?|hosts?|tabs?)\b|网址|网站|标签页|站点|域名/iu.test(
			instruction
		)
	)
		return
	const marks = [...instruction.matchAll(/[「」『』“”‘’"']/gu)]
	if (marks.length !== 2) return
	const [start, end] = marks
	if (closing[opening.indexOf(start[0])] !== end[0]) return
	const literal = instruction.slice(start.index + 1, end.index)
	if (
		!literal ||
		literal.length > 80 ||
		literal.trim() !== literal ||
		!/^\p{L}[\p{L}\p{M}\p{N} -]*$/u.test(literal) ||
		/\b(?:open|visit|click|submit|delete|buy|pay|send|download|upload|then|and|or|instead)\b|打开|点击|提交|删除|支付|转账|发送|下载|上传|然后|改为/iu.test(
			literal
		)
	)
		return
	return {
		frame: JSON.stringify([instruction.slice(0, start.index + 1), instruction.slice(end.index)]),
		literal,
	}
}

// Never strip queries and fragments to force a match. Two such pages can represent
// different users or records. An absent URL list is a separate, unscoped namespace.
function planKeys(instruction: string, sourceURLs?: string[]) {
	if (
		sourceURLs &&
		(!sourceURLs.length || sourceURLs.some((url) => !navigable(url) || /[?#]/.test(url)))
	)
		return
	const sources = sourceURLs ? [...new Set(sourceURLs)].sort() : null
	const text = instruction.trim()
	const slot = readSlot(text)
	return {
		exact: JSON.stringify([sources, text]),
		slot: slot && { frame: JSON.stringify([sources, slot.frame]), literal: slot.literal },
	}
}

export interface Observation {
	url: string
	step: Step
	hint: TargetHint
}

/** Private to the side panel. No content excerpts, browser element IDs or provider keys. */
export class Traces {
	private plans = new Map<string, Entry<Plan>>()
	// null marks a frame whose successful plans disagreed on the preceding steps.
	private prefixes = new Map<string, Entry<Step[] | null>>()
	private hints = new Map<string, Entry<TargetHint>>()
	readonly generated = new Map<number, string>()

	plan(instruction: string, sourceURLs?: string[]): Plan | undefined {
		const keys = planKeys(instruction, sourceURLs)
		if (!keys) return
		const exact = lookup(this.plans, keys.exact)
		if (exact) return exact
		const { slot } = keys
		if (!slot) return
		const prefix = lookup(this.prefixes, slot.frame)
		if (!prefix) return
		return { steps: [...prefix, { action: 'read', target: slot.literal }] }
	}
	hint(url: string, step: Step): TargetHint | undefined {
		return lookup(this.hints, JSON.stringify([url, step.action, step.target]))
	}
	learn(instruction: string, plan: Plan, steps: Observation[], sourceURLs?: string[]): void {
		const keys = planKeys(instruction, sourceURLs)
		if (!keys) return
		const actions = plan.steps.map(({ action, target }) => ({ action, target }))
		remember(this.plans, keys.exact, { steps: actions })
		const { slot } = keys
		if (slot) {
			const last = actions.at(-1)
			const prefix = actions.slice(0, -1)
			const previous = lookup(this.prefixes, slot.frame)
			const compatible =
				last?.action === 'read' &&
				last.target === slot.literal &&
				!prefix.some((step) => step.target.toLowerCase().includes(slot.literal.toLowerCase())) &&
				(previous === undefined || JSON.stringify(previous) === JSON.stringify(prefix))
			remember(this.prefixes, slot.frame, compatible ? prefix : null)
		}
		for (const { url, step, hint } of steps) {
			// The replay key is scoped to a complete URL. Keep query strings and fragments
			// out of the reusable record, even in memory.
			if (
				[step.target, hint.label].some((value) => /(?:https?:\/\/|www\.)\S*[?#]/iu.test(value)) ||
				!navigable(url) ||
				/[?#]/.test(url) ||
				(hint.href && (!navigable(hint.href) || /[?#]/.test(hint.href)))
			)
				continue
			const { label, role, href } = hint
			remember(this.hints, JSON.stringify([url, step.action, step.target]), { label, role, href })
		}
	}
	forget(instruction: string, sourceURLs?: string[]): void {
		const keys = planKeys(instruction, sourceURLs)
		if (!keys) return
		this.plans.delete(keys.exact)
		const { slot } = keys
		if (slot) this.prefixes.delete(slot.frame)
	}
	forgetHint(url: string, step: Step): void {
		this.hints.delete(JSON.stringify([url, step.action, step.target]))
	}
	track(tabId: number, url: string): void {
		this.generated.set(tabId, url)
		if (this.generated.size > 256) this.generated.delete(this.generated.keys().next().value!)
	}
	clear(): void {
		this.plans.clear()
		this.prefixes.clear()
		this.hints.clear()
	}
}
