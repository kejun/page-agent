import { MAX_TABS, type SourceTab } from '../parallel/batch'
import { navigable } from '../parallel/targets'
import { parseLocal, requiresInteraction } from './planner'
import type { Source } from './types'

export interface Scope {
	kind: 'all' | 'active' | 'sites' | 'named' | 'selected'
	instruction: string
	names?: string[]
	goals?: string[]
	urls?: string[]
	tabs?: SourceTab[]
}

const allTabs =
	/^(?:(?:请|请帮我|帮我)\s*)?(?:在|对|从)?(?:当前窗口(?:中|里)?的?)?(?:已?打开的)?(?:所有|全部|各个|每个|每一个|这些|这几个)(?:已?打开的|的)?\s*(?:标签页?|页面|tabs?)\s*(?:中|里|上)?|^(?:please\s+)?(?:across|in|on) (?:all|each|every|these)(?: open)? tabs?\b/iu
const currentTab =
	/^(?:(?:请帮我|请|帮我)\s*)?(?:在|对|从)\s*(?:当前|本)(?:标签页?|页(?:面)?)\s*(?:中|里|上)?|^(?:on|in) (?:this|the current) tab\b/iu
// Conflicting instructions must not turn an explicit multi-page task into unrestricted chat.
const hasOtherScope =
	/https?:\/\/|标签页|(?:所有|全部|各个|每个|每一个|这些|这几个)(?:已?打开的|的)?页面|\btabs?\b/iu
const textTask =
	/^(?:总结|概括|归纳|翻译|解释|改写|润色|(?:summari[sz]e|translate|rewrite|paraphrase|explain)\b)/iu
const named =
	/^(?:(?:请帮我|请|帮我)\s*)?(?:在|对|从)\s*((?:「[^」]+」\s*(?:(?:和|与|、)\s*)?){1,4})(?:这[两三四个]*|的)?标签页(?:里|中|上)?/u
const urls =
	/^((?:(?:请|帮我)?(?:分别|依次|同时|并行)?(?:打开|访问)|(?:open|visit)\s+)?\s*https?:\/\/[^\s，、；。]+(?:(?:\s*(?:、|，|,|与|和|and|以及)\s*|\s+)https?:\/\/[^\s，、；。]+)+)/iu
const trim = (value: string) =>
	value
		.trim()
		.replace(/^[\s，,。:：;；]+/u, '')
		.replace(/^(?:再|然后|各自|并行|并|then\b|and\b)\s*/iu, '')
		.trim()

/** Routing is decided entirely from the user message. Page text cannot enlarge the scope. */
export function routeWorkflow(task: string): Scope | null {
	const text = task.trim()
	// Split only when a fresh, explicitly named tab scope follows the separator.
	const parts = text.split(/[;；，,]\s*(?=(?:(?:请帮我|请|帮我)\s*)?(?:在|对|从)\s*「[^」]+」)/u)
	if (parts.length > 1 && parts.every((part) => named.test(part))) {
		const segments = parts.map((part) => named.exec(part)!)
		const byPart = segments.map((group) =>
			Array.from(group[1].matchAll(/「([^」]+)」/gu), (m) => m[1])
		)
		const names = byPart.flat()
		const goals = parts.flatMap((part, i) =>
			byPart[i].map(() => trim(part.slice(segments[i][0].length)))
		)
		return { kind: 'named', names, goals, instruction: goals.join('；') }
	}
	const group = named.exec(text)
	if (group)
		return {
			kind: 'named',
			names: Array.from(group[1].matchAll(/「([^」]+)」/gu), (m) => m[1]),
			instruction: trim(text.slice(group[0].length)),
		}
	for (const [kind, pattern] of [
		['all', allTabs],
		['active', currentTab],
	] as const) {
		const match = text.match(pattern)
		if (match) {
			const instruction = trim(text.slice(match[0].length))
			if (
				kind === 'active' &&
				!hasOtherScope.test(instruction) &&
				(textTask.test(instruction) || requiresInteraction(instruction))
			)
				return null
			return { kind, instruction }
		}
	}
	const end = /\s+(?:across|in|on) (?:all|these|each|every)(?: open)? tabs?[.!]?$/iu.exec(text)
	if (end) return { kind: 'all', instruction: text.slice(0, end.index).trim() }
	const normalized = text.replace(/(?:,|和|与|以及)(?=https?:\/\/)/giu, '，')
	const sites = urls.exec(normalized)
	if (sites) {
		const addresses = sites[0].match(/https?:\/\/[^\s，、；。]+/giu)!
		return {
			kind: 'sites',
			urls: addresses.map((a) => a.replace(/[,;]$/, '')),
			instruction: trim(normalized.slice(sites[0].length)) || 'read page',
		}
	}
	// Keep bare single-step requests in chat unless a literal target is explicit.
	const local = parseLocal(text)
	if (local && !requiresInteraction(text)) {
		const [first] = local.steps
		if (local.steps.length > 1 || (first.action !== 'open' && /[「『“‘"']/.test(text)))
			return { kind: 'active', instruction: text }
	}
	return null
}

export function safeAddress(address: string, label = ''): boolean {
	if (!navigable(address) || address.length > 2048) return false
	const url = new URL(address)
	let parts = [url.pathname, url.search, url.hash, label].join(' ')
	try {
		parts = decodeURIComponent(parts)
		if (/%[0-9a-f]{2}/i.test(parts)) return false
		parts = parts.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_+.-]/g, ' ')
	} catch {
		return false
	}
	return !/(?:\b(?:delete|remove|logout|log out|signout|sign out|purchase|order now|pay|payment|checkout|subscribe|unsubscribe|cancel|confirm|approve|reject|download|submit|reset|revoke|token|password|secret|activate|deactivate|destroy|grant|redeem|transfer|send)\b|删除|退出登录|注销|提交|付款|支付|确认|购买|下单|下载|转账|退订|授权|同意|拒绝)/iu.test(
		parts
	)
}

/** Chrome's new-tab pages can supply a window for explicit URLs, never a document to read. */
export function isSeedLauncher(url: string): boolean {
	return url === 'chrome://newtab/' || url === 'chrome://new-tab-page/'
}

export async function sourcesFor(
	scope: Scope,
	generated: ReadonlyMap<number, string>
): Promise<Source[]> {
	if (
		scope.goals &&
		(scope.names?.length !== scope.goals.length || scope.goals.some((goal) => !goal))
	)
		throw new Error('Give each named tab exactly one task.')
	const activeOnly = scope.kind === 'active' || scope.kind === 'sites'
	const windowTabs = await chrome.tabs.query(
		activeOnly ? { currentWindow: true, active: true } : { currentWindow: true }
	)
	if (activeOnly && windowTabs.filter((tab) => tab.active).length > 1)
		throw new Error('Cannot identify a single active tab in this window.')
	const available = windowTabs.filter(
		(t) =>
			typeof t.id === 'number' &&
			t.url &&
			!t.pinned &&
			(navigable(t.url) || (scope.kind === 'sites' && isSeedLauncher(t.url)))
	)
	const source = (t: chrome.tabs.Tab): SourceTab => ({
		id: t.id!,
		windowId: t.windowId,
		url: t.url!,
		title: t.title || new URL(t.url!).hostname,
	})
	// A manual selection binds exact sources, not titles or whichever tabs are open later.
	if (scope.kind === 'selected') {
		const tabs = scope.tabs ?? []
		if (
			!tabs.length ||
			tabs.length > MAX_TABS ||
			new Set(tabs.map((t) => t.id)).size !== tabs.length
		)
			throw new Error('Choose 1–4 distinct web tabs.')
		return tabs.map((tab) => {
			const live = available.find((t) => t.id === tab.id)
			if (
				!live ||
				live.windowId !== tab.windowId ||
				tab.windowId !== tabs[0].windowId ||
				live.url !== tab.url ||
				live.status !== 'complete' ||
				live.pendingUrl ||
				live.discarded ||
				live.frozen
			)
				throw new Error('A selected tab changed or is unavailable. Choose the tabs again.')
			return { tab: source(live) }
		})
	}
	const active = available.find((t) => t.active)
	if (scope.kind === 'active' || scope.kind === 'sites') {
		if (!active)
			throw new Error(
				scope.kind === 'sites'
					? 'Start from an unpinned web tab or Chrome new tab.'
					: 'Start from an unpinned web tab.'
			)
		if (scope.kind === 'active') return [{ tab: source(active) }]
		const links = scope.urls ?? []
		if (links.length < 2 || links.length > MAX_TABS || links.some((a) => !safeAddress(a)))
			throw new Error(
				'Use two to four separate HTTP(S) site addresses without credentials or sensitive actions.'
			)
		const seeds = links.map((a) => new URL(a).href)
		if (new Set(seeds).size !== seeds.length) throw new Error('Use distinct site addresses.')
		return seeds.map((seed) => ({ tab: source(active), seed }))
	}
	const original = (t: chrome.tabs.Tab) => generated.get(t.id!) !== t.url
	const chosen =
		scope.kind === 'named'
			? (scope.names ?? []).map((name) => {
					const value = name.trim().toLowerCase()
					const matches = available.filter(
						(t) =>
							t.title?.toLowerCase() === value || new URL(t.url!).hostname.toLowerCase() === value
					)
					// Keep deliberate references to a single result. Disambiguate a rerun
					// when the previous task opened other tabs on the same host.
					const candidates = matches.length > 1 ? matches.filter(original) : matches
					if (candidates.length !== 1)
						throw new Error('Use a unique exact tab title or hostname inside 「」.')
					return candidates[0]
				})
			: available.filter(original)
	if (
		!chosen.length ||
		chosen.length > MAX_TABS ||
		new Set(chosen.map((t) => t.id)).size !== chosen.length
	)
		throw new Error(
			'Choose 1–4 distinct, unpinned web tabs. Name them explicitly or use a dedicated window.'
		)
	return chosen.map((t) => ({ tab: source(t) }))
}
