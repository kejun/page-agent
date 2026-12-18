import * as z from 'zod/v4'

import { MAX_TABS } from '../parallel/batch'
import { supportsParallelReads } from '../parallel/readTabs'
import type { Plan, Step } from './types'

const MAX_STEPS = 6
const MAX_INSTRUCTION = 2000
const TIMEOUT_MS = 15_000

const unsafeLink =
	/(?:付款|支付|下单|转账|删除|注销|退出登录|提交|\b(?:checkout|purchase|delete|remove|submit|logout|log out|sign out)\b)/i

const step = z.strictObject({
	action: z.enum(['open', 'find', 'expand', 'read']),
	target: z.string().max(80).trim(),
})
const schema = z.strictObject({ steps: z.array(step).min(1).max(MAX_STEPS) })

/** Local instructions, stored trajectories and model responses share one contract. */
export function parsePlan(value: unknown): Plan {
	const result = schema.safeParse(value)
	if (!result.success) throw new Error('Expected a workflow with 1–6 supported steps.')
	const { steps } = result.data
	for (const [index, { action, target }] of steps.entries()) {
		if (action === 'open' && unsafeLink.test(target))
			throw new Error('This link requires manual review.')
		if (action === 'read' && index !== steps.length - 1) {
			throw new Error('Reading an excerpt must be the final step.')
		}
		if (
			(!target && action !== 'read') ||
			/\p{Cc}|^(?:[a-z][\w+.-]*:\/\/|javascript:|data:|file:|\/\/)/iu.test(target)
		) {
			throw new Error('Use a short text label as the workflow target.')
		}
	}
	return result.data
}

const verbs: [Step['action'], RegExp][] = [
	['open', /^(?:打开|进入|前往|转到|(?:open|visit|follow|go to)\b)/i],
	['find', /^(?:找到|查找|定位到?|(?:find|locate)\b)/i],
	['expand', /^(?:展开|expand\b)/i],
	['read', /^(?:读取|提取|摘取|(?:read|extract)\b)/i],
]

const quotes = /『[^』]*』|「[^」]*」|“[^”]*”|‘[^’]*’|"[^"]*"|'[^']*'/gu
const separator =
	/(?:之?后)?[,，、;；。]\s*(?:然后再?|再|随后|接着|并且?|最后|(?:and then|then|and)\b)?|(?:之?后)?(?:然后再?|再|随后|接着|并且?|最后)|之?后(?=\s*(?:打开|进入|找到|展开|读取|提取))|\s+(?:and then|then|and)\b/i
const unsupported =
	/(?:提交|填写|发送|购买|下单|付款|支付|转账|删除|移除|保存|确认|下载|上传|注销|退出登录|点击|修改|编辑|输入|\b(?:submit|fill|send|purchase|buy|pay|transfer|delete|remove|save|confirm|download|upload|logout|sign out|click|modify|edit|type)\b)/i

// Quoted words are labels, so finding "Click here" is still a local read-only task.
export function requiresInteraction(instruction: string): boolean {
	const actions = instruction.replace(quotes, ' ')
	return (
		unsupported.test(actions) ||
		/(?:点开|点选|双击|单击|右击|(?:^|请|帮我|再|然后|，|,|\s)点\s|选择|选中|勾选|切换|按下|按回车|弹窗|对话框|下拉菜单|\b(?:choose|select|press|toggle|hover|modal|dialog|dropdown|pop-?up)\b)/iu.test(
			actions
		)
	)
}

function parseClause(clause: string, labels: string[]): Step | null {
	const text = clause
		.trim()
		.replace(
			/^(?:请(?:帮我)?|帮我|please\s+)?\s*(?:分别|各自)?\s*(?:依次|首先|先|first\s+)?\s*/i,
			''
		)
	const verb = verbs.find(([, pattern]) => pattern.test(text))
	if (!verb) return null
	const [action, pattern] = verb
	let target = text.replace(pattern, '').trim()
	if (action === 'read') {
		target = target
			.replace(/^(?:the\s+)?(?:text|content|excerpt)\s+(?:around|near)\s+/i, '')
			.replace(/(?:附近|周围)(?:的)?(?:文字|文本|内容|信息)?$/, '')
			.trim()
		if (/^(?:正文|页面内容|本页内容|全文|(?:the )?page(?: text| content)?)$/i.test(target))
			target = ''
	}
	if (action === 'open') {
		target = target
			.replace(/(?:的?链接|(?<=.{2})页|页面)$/u, '')
			.replace(/\s+(?:link|page)$/i, '')
			.trim()
	}
	target = target.replace(/^the\s+/i, '')
	const quoted = /^\uE000(\d+)\uE000$/.exec(target)
	if (quoted) return { action, target: labels[Number(quoted[1])] }
	if (
		/[\uE000『』「」“”‘’"']|(?:\s|^)(?:then|and|or|if|unless)\b|否则|之后|接下来|或者|如果|不要/i.test(
			target
		) ||
		unsupported.test(target)
	)
		return null
	return { action, target }
}

/** Parse the whole instruction or abstain. Quoted punctuation belongs to the label. */
export function parseLocal(instruction: string): Plan | null {
	if (
		!instruction.trim() ||
		instruction.length > MAX_INSTRUCTION ||
		/[\p{Cc}\uE000]/u.test(instruction)
	)
		return null
	// Substitute private delimiters before splitting on commas or conjunctions.
	const labels: string[] = []
	const text = instruction
		.trim()
		.replace(/[。.!！]$/, '')
		.replace(quotes, (token) => {
			const index = labels.push(token.slice(1, -1)) - 1
			return '\uE000' + index + '\uE000'
		})
	const clauses = text.split(separator)
	if (clauses.length > MAX_STEPS) return null
	const steps = clauses.map((clause) => parseClause(clause, labels))
	try {
		return parsePlan({ steps })
	} catch {
		return null
	}
}

interface PlannerConfig {
	baseURL: string
	apiKey?: string
	model: string
}

const answer = z.object({
	finish_reason: z.literal('stop'),
	message: z.object({
		content: z.string().max(4096 * MAX_TABS),
		refusal: z.null().optional(),
		tool_calls: z.null().optional(),
		function_call: z.null().optional(),
	}),
})
const completion = z.object({ choices: z.tuple([answer]) })

const planRules = `Choose 1–6 ordered steps for each plan, in this form: {"steps":[{"action":"expand","target":"Warranty"},{"action":"read","target":"Repairs"}]}.
The only actions are open (follow an existing link by label), find (reveal a labeled element), expand (open native details by summary) and read (take a text excerpt around a literal phrase). Use read at most once, at the end. If a specific excerpt phrase is unknown, use read with "" for the beginning of the page. Never invent a literal phrase.
Preserve the language and exact spelling of requested labels, up to 80 characters each. No URLs, code, selectors, other fields, conditions, inferred mutations or extra work. If a request is ambiguous or any part cannot be performed with these actions return {"steps":[]} for that plan. Never silently omit an unsupported action.`

function promptFor(count: number): string {
	const task =
		count === 1
			? "Plan the user's request for one page. The same plan runs independently on each chosen page. Return one JSON plan."
			: `The user supplies a JSON array of ${count} independent instructions. Return only a JSON object {"plans":[...]} with exactly ${count} plans in the same order as the instructions. Each plan applies to one page. Never combine, omit or reorder instructions.`
	return task + '\n' + planRules
}

function cancelled(): DOMException {
	return new DOMException('Workflow planning cancelled.', 'AbortError')
}

/** A single attempt for all pages. The planner sees the instruction alone. */
export async function requestPlan(
	instruction: string,
	config: PlannerConfig,
	signal: AbortSignal,
	onRequest?: () => void
): Promise<Plan> {
	const [plan] = await requestPlans([instruction], config, signal, onRequest)
	return plan
}

/** One network request. Caller retains tab bindings and assigns the results in input order. */
export async function requestPlans(
	instructions: string[],
	config: PlannerConfig,
	signal: AbortSignal,
	onRequest?: () => void
): Promise<Plan[]> {
	if (signal.aborted) throw cancelled()
	const count = instructions.length
	if (count < 1 || count > MAX_TABS) throw new Error('Choose 1–4 workflow instructions.')
	for (const instruction of instructions) {
		if (
			typeof instruction !== 'string' ||
			!instruction.trim() ||
			instruction.length > MAX_INSTRUCTION ||
			/https?:\/\//i.test(instruction) ||
			unsupported.test(instruction.replace(quotes, ''))
		) {
			throw new Error('Use short read-only workflow instructions without URLs.')
		}
	}
	const content = count === 1 ? instructions[0] : JSON.stringify([...instructions])
	if (!supportsParallelReads(config.baseURL) || !config.model.trim())
		throw new Error('Configure a non-demo chat provider for workflow planning.')
	const endpoint = new URL(config.baseURL)
	if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
		throw new Error('Use a chat base URL without credentials, query or fragment.')
	endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/chat/completions'
	const deadline = new AbortController()
	const combined = AbortSignal.any([signal, deadline.signal])
	const timer = setTimeout(() => deadline.abort(), TIMEOUT_MS)
	let response: Response
	let data: unknown
	try {
		onRequest?.()
		response = await fetch(endpoint.href, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				...(config.apiKey && { Authorization: 'Bearer ' + config.apiKey }),
			},
			credentials: 'omit',
			cache: 'no-store',
			redirect: 'error',
			referrerPolicy: 'no-referrer',
			signal: combined,
			body: JSON.stringify({
				model: config.model,
				response_format: { type: 'json_object' },
				messages: [
					{ role: 'system', content: promptFor(count) },
					{ role: 'user', content },
				],
			}),
		})
		if (response.ok) data = await response.json()
		combined.throwIfAborted()
	} catch {
		if (signal.aborted) throw cancelled()
		if (deadline.signal.aborted) throw new Error('Workflow planning timed out.')
		throw new Error('Planner request failed or returned invalid JSON.')
	} finally {
		clearTimeout(timer)
	}
	if (!response.ok) throw new Error(`Planner request failed (HTTP ${response.status}).`)
	const reply = completion.safeParse(data)
	if (!reply.success || reply.data.choices[0].message.content.length > count * 4096)
		throw new Error('Planner did not return one complete answer.')
	let plan: unknown
	try {
		plan = JSON.parse(reply.data.choices[0].message.content)
	} catch {
		throw new Error('Planner did not return a JSON workflow.')
	}
	if (count === 1) return [parsePlan(plan)]
	const batch = z.strictObject({ plans: z.array(z.unknown()).length(count) }).safeParse(plan)
	if (!batch.success) throw new Error('Planner must return one plan per instruction.')
	return batch.data.plans.map(parsePlan)
}
