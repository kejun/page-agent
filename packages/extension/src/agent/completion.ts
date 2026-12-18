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
		const sources = [...this.pages.values()].reverse()
		if (this.excerpt) sources.push(this.excerpt)
		const find = (value: string): Source | undefined => {
			if (!value) return
			const matches = (s: Source, exact = false) =>
				s.url === value ||
				s.title === value ||
				s.lines.some((line) => (exact ? line === value : contains(line, value)))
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
		const quotes = proposal.evidence?.map(normalize) ?? []
		const proof = quotes.map(find)
		if (proof.some((source) => !source)) return missing
		if (proposal.text.length > 32_768) return missing
		const lines = answerLines(proposal.text)
		if (!lines.length || lines.length > 100) return missing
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
