import type { PageAgentTool } from '@page-agent/core'
import type { BrowserState } from '@page-agent/page-controller'
import * as z from 'zod/v4'

const completion = z.object({
	text: z.string(),
	success: z.boolean().default(false),
	evidence: z.array(z.string().min(1).max(8192)).max(16).optional(),
})
type Proposal = z.input<typeof completion>
export interface ReviewedAnswer {
	text: string
	success: boolean
	verification?: 'matched' | 'missing' | 'copy' | 'summary'
	sources?: number[]
	quotes?: string[]
	requestedAt?: number
}

export const completionTool: PageAgentTool<unknown> = {
	description:
		'Finish. For a factual result use the exact visible value or confirmation as text. For multiple results put one exact value per line. Optional evidence is a list of exact visible quotes, checked locally. Use success=false if missing.',
	inputSchema: completion,
	async execute() {
		return 'Answer submitted for source checking.'
	},
}

// Use only observed text. Never search the user request, memory, raw messages,
// HTML attributes, action descriptions, debug output or clipboard.
function normalize(value: string): string {
	return value.replace(/\s+/gu, ' ').trim()
}
function visibleLines(content: string): string[] {
	return content
		.slice(0, 128_000)
		.split('\n')
		.map((line) => normalize(line.replace(/^\s*\*?\[\d+\]<[^>]*>/u, '').replace(/\s+\/>\s*$/u, '')))
		.filter(Boolean)
}

// Do not match a fragment inside a longer identifier, number or address.
function contains(line: string, value: string): boolean {
	if (line === value) return true
	const token = /[a-zA-Z0-9_@./%+-]/
	for (let i = line.indexOf(value); i >= 0; i = line.indexOf(value, i + 1)) {
		const before = line[i - 1] ?? ''
		const after = line[i + value.length] ?? ''
		if (token.test(value[0]) && token.test(before)) continue
		if (token.test(value.at(-1)!) && token.test(after)) continue
		return true
	}
	return false
}

// A newly revealed ID can be returned without its field label. Never strip a
// free-form prefix (e.g. "Not saved: ...") or take part of a longer value.
const labeledId =
	/^(?:(?:订单|记录|任务|工单|项目|用户)?编号|(?:(?:order|record|task|ticket|item|user) )?id) ?[:：] ?([a-z0-9][a-z0-9_.-]*)$/iu

// Only imperative clauses imply a change. "Read the Save error" and
// "查看保存失败的原因" are requests for facts, including negative facts.
const changes: [RegExp, RegExp][] = [
	[/^(?:保存|save\b)/iu, /^(?:已保存(?:草稿)?|保存成功|saved|save successful)$/iu],
	[/^(?:提交|submit\b)/iu, /^(?:已提交|提交成功|submitted|submission successful)$/iu],
	[/^(?:发送|send\b)/iu, /^(?:已发送|发送成功|sent)$/iu],
	[
		/^(?:删除|移除|(?:delete|remove)\b)/iu,
		/^(?:已删除|删除成功|已移除|移除成功|deleted|removed)$/iu,
	],
	[/^(?:创建|新建|create\b)/iu, /^(?:已创建|创建成功|新建成功|created)$/iu],
	[/^(?:发布|publish\b)/iu, /^(?:已发布|发布成功|published)$/iu],
	[
		/^(?:更新|修改|(?:update|modify)\b)/iu,
		/^(?:已更新|更新成功|已修改|修改成功|updated|modified)$/iu,
	],
]
function requestedChange(task: string): RegExp | undefined {
	for (const clause of normalize(task)
		.split(/然后|后(?=点)|并且?|再|[，,；;]|\b(?:and|then)\b/iu)
		.reverse()) {
		const command = clause
			.trim()
			.replace(/^(?:请|能否?|可以|麻烦)?(?:帮我|帮忙)?(?:在当前(?:标签页|页面)(?:上|中)?)?\s*/u, '')
			.replace(/^(?:(?:can|could|would) you )?(?:please )?/iu, '')
			.replace(/^(?:点击?|click (?:the )?)\s*[「“"']?/iu, '')
			.replace(/^(?:把|将).{1,48}?(?=保存|提交|发送|删除|移除|发布|更新|修改)/u, '')
		if (/^(?:.{2}(?:失败|错误)(?:的?原因|怎么|如何)|\w+ failed\b)/iu.test(command)) continue
		const change = changes.find(([verb]) => verb.test(command))
		if (change) return change[1]
	}
}

function confirmation(line: string): string {
	return line
		.replace(/[。！.!]$/u, '')
		.replace(/^(?:草稿|表单|消息|记录|订单|更改|设置|文件|邮件)/u, '')
		.replace(/^已?成功/u, '已')
		.replace(
			/^(?:(?:your|the|all) )?(?:draft|form|message|record|changes|settings|file|email)(?: (?:has|have) been)? /iu,
			''
		)
		.replace(/^successfully | successfully$/iu, '')
}

const conflictingStatus =
	/失败|出错|未(?:能|成功|完成|保存|提交|发送|删除|创建|发布|更新|修改)|(?:处理|保存|提交|发送|删除|创建|发布|更新|修改)(?:中|错误)|\b(?:failed|not (?:saved|submitted|sent|deleted|created|published|updated)|pending|unsuccessful(?:ly)?|denied|cancelled|saving|submitting|sending|deleting|creating|publishing|updating)\b|^(?:错误|error)(?:[:：.!]|$)/iu

// Accept formatting around literal values without dropping other words,
// link targets or punctuation from the claim. Code fence contents stay literal.
function answerLines(text: string): string[] {
	const lines: string[] = []
	let inCode = false
	for (const input of text.split('\n')) {
		const line = normalize(input)
		if (!line) continue
		if (inCode) {
			if (line === '```') inCode = false
			else lines.push(line)
			continue
		}
		if (/^```[\w+-]*$/.test(line)) {
			inCode = true
			continue
		}
		const content = line.replace(/^(?:[-*+]|\d{1,9}\.|#{1,6}|>) /, '')
		const wrapped = /^(\*\*|__|\*|`)(.+)\1$/u.exec(content)
		lines.push(wrapped ? wrapped[2] : content)
	}
	return inCode ? [] : lines
}

interface Source {
	tabId: number
	step: number
	lines: string[]
	url?: string
	title?: string
}
const copyRequest = (task: string) =>
	/(?:复制|複製|拷贝|コピー|\b(?:copy|copier|copiar|kopieren)\b)/iu.test(task) &&
	!/(?:不要|勿|别|不必|无需|禁止|do not|don't|never|without)\s*(?:点击|尝试|click(?:ing)?)?\s*[「“"]?\s*(?:复制|複製|拷贝|copy)/iu.test(
		task
	)

/** A bounded, per-run index of the latest observation for each tab. */
export class ObservedPages {
	private pages = new Map<number, Source>()
	private step = 0
	private failed = false
	private previous?: Source
	private current?: Source
	private excerpt?: Source

	clear(): void {
		this.pages.clear()
		this.step = 0
		this.failed = false
		this.previous = this.current = this.excerpt = undefined
	}

	private put(id: number, source: Source): void {
		this.pages.delete(id)
		this.pages.set(id, source)
		if (this.pages.size > 16) this.pages.delete(this.pages.keys().next().value!)
	}

	observe(id: number, state: BrowserState, step = this.step + 1): void {
		if (
			this.excerpt &&
			(this.excerpt.tabId !== id ||
				this.excerpt.url !== state.url ||
				this.excerpt.step + 1 !== step)
		)
			this.excerpt = undefined
		this.step = step
		const source = {
			step,
			tabId: id,
			lines: visibleLines(state.content),
			title: state.title,
			url: state.url,
		}
		this.current = source
		this.put(id, source)
	}

	action(name: string, output: string): void {
		this.excerpt = undefined
		if (name === 'wait') return
		if (name === 'read_tabs') {
			try {
				const rows: unknown = JSON.parse(output)
				if (Array.isArray(rows))
					for (const row of rows) {
						if (!Number.isSafeInteger(row?.tab_id)) continue
						this.pages.delete(row.tab_id)
						if (typeof row.untrusted_text !== 'string') continue
						const excerpt = {
							tabId: row.tab_id,
							step: this.step,
							lines: [normalize(row.untrusted_text)],
						}
						// A normal snapshot may omit off-screen text just returned by
						// read_tabs. Keep it only through the immediately following review.
						if (row.tab_id === this.current?.tabId)
							this.excerpt = { ...excerpt, url: this.current?.url }
						this.put(row.tab_id, excerpt)
					}
			} catch {
				/* A tool error is never an observation. */
			}
			return
		}
		// A dispatched click alone cannot confirm a result. In particular
		// an unchanged "Save" control is not a confirmation of a successful save.
		if (['click_element_by_index', 'input_text', 'select_dropdown_option'].includes(name)) {
			this.previous = this.current
			this.failed = false
		}
		if (
			/^(?:❌|Action outcome unknown|Active tab changed|Operation not allowed|RemotePageController not initialized)/i.test(
				output
			)
		) {
			this.failed = true
			this.previous = this.current
			this.pages.clear()
		}
	}

	review(proposal: Proposal, task = '', copyAt?: number, zh = true): ReviewedAnswer {
		if (copyAt && copyRequest(task)) {
			return {
				success: false,
				verification: 'copy',
				requestedAt: copyAt,
				text: zh
					? '已点击复制控件，尚未确认剪贴板是否更新。'
					: 'The copy control was clicked. Clipboard contents have not been verified.',
			}
		}
		if (!proposal.success) return { success: false, text: proposal.text }
		const missing: ReviewedAnswer = {
			success: false,
			verification: 'missing',
			text: zh
				? '没有在本次任务的页面中核实完整结果。请检查当前页面或展开相关内容后再试。'
				: 'The full result could not be matched to this task’s pages. Check the page or reveal the relevant content and retry.',
		}
		const expected = requestedChange(task)
		const quotes = proposal.evidence?.map(normalize) ?? []
		if (proposal.text.length > 32_768) return missing
		const lines = answerLines(proposal.text)
		if (!lines.length || lines.length > 100) return missing

		let sources = [...this.pages.values()].reverse()
		if (this.excerpt) sources.push(this.excerpt)
		if (expected) {
			missing.text = zh
				? '未能在操作所在的标签页核实变更已成功。请先检查页面状态，避免重复提交。'
				: 'The change could not be verified in the tab where it was attempted. Check the page before submitting again.'
			// Only a fresh, direct observation of the affected tab can confirm a write.
			if (!this.previous || this.failed) return missing
			const changed = this.pages.get(this.previous.tabId)
			if (changed?.url === undefined || changed.step <= this.previous.step) return missing
			const prior = new Set(this.previous.lines)
			const fresh = changed.lines.filter((line) => !prior.has(line))
			if (fresh.some((line) => conflictingStatus.test(line))) return missing
			if (
				![...lines, ...quotes].some(
					(line) => expected.test(confirmation(line)) && fresh.includes(line)
				)
			)
				return missing
			sources = [changed]
		}
		const find = (value: string): Source | undefined => {
			if (!value) return
			const allowId = !expected && !this.failed && /\d/.test(value)
			const matches = (s: Source, exact = false) =>
				s.url === value ||
				s.title === value ||
				s.lines.some((line) =>
					exact
						? line === value || (allowId && labeledId.exec(line)?.[1] === value)
						: contains(line, value)
				)
			return sources.find((source) => {
				// Keep independent tab excerpts usable. On the altered page
				// require fresh evidence after a press, including uncertain ones.
				if (this.previous && this.previous.tabId === source.tabId && matches(this.previous))
					return false
				// A fragment of a negative confirmation (e.g. "not saved")
				// cannot establish a positive outcome after a press.
				return matches(source, this.failed || this.previous?.tabId === source.tabId)
			})
		}
		const proof = quotes.map(find)
		if (proof.some((source) => !source)) return missing
		const hits = lines.map(find)
		if (hits.every(Boolean)) {
			return {
				success: true,
				verification: 'matched',
				text: proposal.text,
				sources: [...new Set(hits.map((hit) => hit!.step))],
			}
		}
		// A paraphrase may be useful but never present it as independently verified.
		if (
			!this.failed &&
			quotes.length &&
			/总结|归纳|概括|对比|比较|分析|解释|翻译|摘要|表格|排版|\b(?:summari[sz]e|compare|explain|translate|analy[sz]e|summary|markdown|format|table)\b/iu.test(
				task
			)
		) {
			return {
				success: false,
				verification: 'summary',
				text: proposal.text,
				quotes,
				sources: [...new Set(proof.map((hit) => hit!.step))],
			}
		}
		return missing
	}
}
