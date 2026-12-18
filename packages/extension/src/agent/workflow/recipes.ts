import { rankPages } from '../parallel/jev'
import { navigable } from '../parallel/targets'
import { parsePlan } from './planner'
import type { Plan, Progress, Source } from './types'

const ttl = 30 * 60 * 1000
const limit = 16

interface Recipe {
	instruction: string
	plan: Plan
}
interface RecordEntry extends Recipe {
	scope: string
	expires: number
}

// Semantic lookup shares goal phrases with the provider. Use a closed vocabulary
// of public information requests so arbitrary user text never becomes a candidate.
const publicTerms =
	/价格|价钱|定价|月费|年费|月租|费用|收费|资费|套餐|订阅费|运费|期限|时长|有效期|政策|条款|文档|说明|指南|帮助|示例|限制|上限|用量|容量|功能|特性|支持|服务|版本|区别|常见问题|营业时间|\b(?:pricing|prices?|costs?|fees?|charges?|plans?|subscriptions?|shipping|duration|period|polic(?:y|ies)|terms|documentation|docs|guides?|examples?|limits?|usage|capacity|features?|support|services?|versions?|differences?|faqs?|hours)\b/giu
const publicWords =
	/请问|请|能否|帮我|给我|告诉我|我想|查询|查找|查|看看|看|了解|知道|想|找到|找|比较|对比|到底|大概|详细|具体|包括|提供|如何|哪些|多少|什么|怎样|多久|哪里|每月|每年|按月|按年|月度|年度|免费|基础|高级|个人|团队|企业|标准|普通|专业|试用|的|要|有|是|吗|呢|和|与|\b(?:what|when|where|how|which|much|long|many|please|could|can|you|tell|me|show|check|compare|look|up|find|about|on|a|an|the|is|are|it|do|does|for|per|and|of|in|included|monthly|annually|annual|yearly|month|year|free|basic|standard|premium|individual|team|enterprise|professional|pro|trial|business)\b/giu

function eligible(text: string): boolean {
	if (!text || text.length > 80 || !/^[\p{Script=Han}a-z ]+[?？。]?$/iu.test(text)) return false
	const words = text.replace(/[?？。]$/u, '')
	const remainder = words.replace(publicTerms, ' ')
	return remainder !== words && !remainder.replace(publicWords, '').trim()
}

// One constraint we can cheaply verify before asking for a paraphrase match.
function billingPeriod(text: string): number {
	const month = /月|\b(?:month|monthly)\b/iu.test(text)
	const year = /年|\b(?:year|yearly|annual|annually)\b/iu.test(text)
	return Number(month) + 2 * Number(year)
}

function sourceKey(sources: Source[]): string | undefined {
	if (!sources.length || sources.length > 4) return
	const urls = sources.map(({ seed, tab }) => seed ?? tab.url)
	if (urls.some((url) => url.length > 2048 || /[?#]/.test(url) || !navigable(url))) return
	return JSON.stringify(urls.sort())
}

function check(signal: AbortSignal): void {
	if (signal.aborted) throw new DOMException('Workflow matching cancelled.', 'AbortError')
}

/** Optional, in-memory paraphrase lookup. Never save excerpts, element IDs or keys. */
export class Recipes {
	private entries: RecordEntry[] = []

	clear(): void {
		this.entries = []
	}

	forget(sources: Source[], instruction: string): void {
		const scope = sourceKey(sources)
		this.entries = this.entries.filter(
			(entry) =>
				entry.expires > Date.now() && (entry.scope !== scope || entry.instruction !== instruction)
		)
	}

	remember(sources: Source[], instruction: string, plan: Plan): void {
		this.forget(sources, instruction)
		const scope = sourceKey(sources)
		if (!scope || !eligible(instruction)) return
		let copy: Plan
		try {
			copy = parsePlan(plan)
		} catch {
			return
		}
		const last = copy.steps.at(-1)!
		if (last.action !== 'read' || !last.target) return
		this.entries.unshift({ scope, instruction, plan: copy, expires: Date.now() + ttl })
		this.entries.length = Math.min(this.entries.length, limit)
	}

	async match(
		sources: Source[],
		instruction: string,
		apiKey: string,
		signal: AbortSignal,
		onRequest: () => void,
		onProblem?: (problem: NonNullable<Progress['lookupProblem']>) => void
	): Promise<Recipe | null> {
		check(signal)
		const scope = sourceKey(sources)
		if (!scope || !eligible(instruction) || !/^[!-~]{1,512}$/.test(apiKey)) return null
		this.entries = this.entries.filter((entry) => entry.expires > Date.now())
		const period = billingPeriod(instruction)
		const entries = this.entries.filter(
			(entry) =>
				entry.scope === scope &&
				entry.instruction !== instruction &&
				billingPeriod(entry.instruction) === period
		)
		if (!entries.length) return null
		const candidates = entries.map((entry, i) => ({ id: String(i), label: entry.instruction }))
		onRequest()
		const choice = await rankPages({
			purpose: 'workflow',
			apiKey,
			signal,
			goal: instruction,
			pages: [{ candidates }],
		}).catch((error: unknown) => {
			check(signal)
			const message = error instanceof Error ? error.message : ''
			onProblem?.(
				/HTTP (401|403)\)/.test(message)
					? 'authentication'
					: message === 'Jev request timed out.'
						? 'timeout'
						: 'unavailable'
			)
			return []
		})
		check(signal)
		const [match] = choice
		// Experimental cutoffs. Only a verified read is eligible for promotion.
		if (!match || match.probability < 0.93 || match.margin < 0.8) return null
		const recipe = entries[Number(match.id)]
		// Clear, eviction, replacement and expiry during inference invalidate the reply.
		if (!recipe || !this.entries.includes(recipe) || recipe.expires <= Date.now()) return null
		return { instruction: recipe.instruction, plan: structuredClone(recipe.plan) }
	}
}
