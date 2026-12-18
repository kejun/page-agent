import type { AgentActivity, AgentStepEvent, HistoricalEvent } from '@page-agent/core'
import {
	Check,
	CheckCircle2,
	ChevronRight,
	CircleAlert,
	Copy,
	Hand,
	Loader2,
	RefreshCw,
} from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import type { ReviewedAnswer } from '@/agent/completion'
import { MessageMarkdown } from '@/components/MessageMarkdown'
import { useLocale } from '@/lib/locale'
import { nativeMouseUsed, taskMessage } from '@/lib/taskMessage'
import { cn } from '@/lib/utils'

const actions: Record<string, [string, string]> = {
	hover_element_by_index: ['Hover', '悬停控件'],
	click_element_by_index: ['Click', '点击控件'],
	input_text: ['Enter text', '输入文字'],
	scroll: ['Scroll', '滚动页面'],
	scroll_horizontally: ['Scroll horizontally', '横向滚动'],
	select_dropdown_option: ['Select an option', '选择下拉项'],
	open_new_tab: ['Open a tab', '打开标签页'],
	switch_to_tab: ['Switch tabs', '切换标签页'],
	close_tab: ['Close a tab', '关闭标签页'],
	read_tabs: ['Read pages', '读取页面'],
	wait: ['Wait for the page', '等待页面更新'],
	ask_user: ['Ask for input', '请求补充信息'],
	execute_javascript: ['Run script', '执行脚本'],
	done: ['Prepare the answer', '整理结果'],
}

function useActionName(name: string) {
	const { t } = useLocale()
	return Object.hasOwn(actions, name) ? t(...actions[name]) : name.replaceAll('_', ' ')
}

function CopyButton({ text, label }: { text: string; label: string }) {
	const { t } = useLocale()
	const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
	useEffect(() => {
		if (state === 'idle') return
		const timer = window.setTimeout(() => setState('idle'), 1800)
		return () => window.clearTimeout(timer)
	}, [state])
	return (
		<button
			type="button"
			className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs text-muted-foreground hover:text-brand dark:hover:text-brand-400 hover:bg-muted cursor-pointer"
			onClick={async () => {
				try {
					await navigator.clipboard.writeText(text)
					setState('copied')
				} catch {
					setState('failed')
				}
			}}
			aria-live="polite"
		>
			{state === 'copied' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
			{state === 'copied'
				? t('Copied', '已复制')
				: state === 'failed'
					? t('Copy failed', '复制失败')
					: label}
		</button>
	)
}

function extractPrompt(rawRequest: unknown, role: 'system' | 'user'): string | null {
	const messages = (rawRequest as { messages?: { role: string; content?: unknown }[] })?.messages
	if (!Array.isArray(messages)) return null
	const msg =
		role === 'system'
			? messages.find((m) => m.role === role)
			: messages.findLast((m) => m.role === role)
	if (!msg?.content) return null
	return typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content, null, 2)
}

function RawSection({ rawRequest, rawResponse }: { rawRequest?: unknown; rawResponse?: unknown }) {
	const { t } = useLocale()
	const [tab, setTab] = useState<'request' | 'response' | null>(null)
	if (rawRequest == null && rawResponse == null) return null
	const value = tab === 'request' ? rawRequest : tab === 'response' ? rawResponse : null
	const content = value != null ? JSON.stringify(value, null, 2) : null
	const system = tab === 'request' ? extractPrompt(rawRequest, 'system') : null
	const user = tab === 'request' ? extractPrompt(rawRequest, 'user') : null

	return (
		<div className="space-y-1.5">
			<div className="flex flex-wrap gap-3">
				{(['request', 'response'] as const).map((key) => {
					if ((key === 'request' ? rawRequest : rawResponse) == null) return null
					return (
						<button
							type="button"
							key={key}
							aria-expanded={tab === key}
							onClick={() => setTab(tab === key ? null : key)}
							className="text-xs text-muted-foreground cursor-pointer hover:underline aria-expanded:text-brand dark:aria-expanded:text-brand-400"
						>
							{key === 'request' ? t('Raw Request', '请求原文') : t('Raw Response', '响应原文')}
						</button>
					)
				})}
			</div>
			{content && (
				<div className="rounded-lg bg-muted/70 p-2">
					<div className="mb-1 flex gap-1 flex-wrap justify-end">
						{system && <CopyButton text={system} label={t('Copy System', '复制系统提示')} />}
						{user && <CopyButton text={user} label={t('Copy User', '复制用户提示')} />}
						<CopyButton text={content} label={t('Copy', '复制')} />
					</div>
					<pre
						dir="ltr"
						className="max-h-60 max-w-full overflow-y-auto whitespace-pre-wrap wrap-anywhere text-foreground/80"
					>
						{content}
					</pre>
				</div>
			)}
		</div>
	)
}

function Disclosure({ label, children }: { label: ReactNode; children: ReactNode }) {
	return (
		<details className="min-w-0 [&[open]>summary>svg]:rotate-90">
			<summary className="flex cursor-pointer list-none items-center gap-1.5 min-h-7 rounded-md text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
				<ChevronRight className="size-3.5 shrink-0 transition-transform" />
				<span className="truncate">{label}</span>
			</summary>
			<div className="mt-1 ml-1.5 space-y-2 border-l pl-3 whitespace-pre-wrap wrap-anywhere">
				{children}
			</div>
		</details>
	)
}

function StepCard({ event }: { event: AgentStepEvent }) {
	const { t, zh } = useLocale()
	const { action, reflection, rawRequest, rawResponse } = event
	const label = useActionName(action.name)
	const final = action.name === 'done'
	const answer = action.input as Partial<ReviewedAnswer> | undefined
	const success = answer?.success ?? true
	const text = answer?.text || action.output || ''
	const index = event.stepIndex + 1
	const nativeMouse = nativeMouseUsed(action.output)
	const details = (
		<Disclosure
			label={
				final
					? t('Answer details', '回答详情')
					: t(`Step ${index} · ${label}`, `第 ${index} 步 · ${label}`) +
						(nativeMouse ? t(' · Native mouse', ' · 原生鼠标') : '')
			}
		>
			{!final && (
				<>
					<code dir="ltr" className="block text-muted-foreground">
						{action.name} {JSON.stringify(action.input)}
					</code>
					{action.output && !action.output.startsWith('❌') && (
						<p dir="auto">{nativeMouse ? taskMessage(action.output, zh) : action.output}</p>
					)}
				</>
			)}
			{reflection?.evaluation_previous_goal && <p>{reflection.evaluation_previous_goal}</p>}
			{reflection?.memory && <p>{reflection.memory}</p>}
			{reflection?.next_goal && <p>{reflection.next_goal}</p>}
			<RawSection rawRequest={rawRequest} rawResponse={rawResponse} />
		</Disclosure>
	)
	if (!final) {
		if (!action.output?.startsWith('❌')) return details
		return (
			<div className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 dark:bg-amber-950/30">
				<p className="leading-5 wrap-anywhere text-amber-900 dark:text-amber-200">
					{taskMessage(action.output.slice('❌'.length).trim(), zh)}
				</p>
				{details}
			</div>
		)
	}
	return (
		<article className="space-y-2 py-1.5">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div
					className={cn(
						'flex items-center gap-1.5 font-medium',
						success
							? 'text-brand dark:text-brand-400'
							: answer?.verification
								? 'text-amber-800 dark:text-amber-200'
								: 'text-red-700 dark:text-red-400'
					)}
				>
					{success ? <CheckCircle2 className="size-4" /> : <CircleAlert className="size-4" />}
					{answer?.verification === 'summary'
						? t('Model summary · not verified', '模型摘要 · 未逐字核实')
						: answer?.verification === 'copy'
							? t('Review locally', '待本地核对')
							: answer?.verification === 'missing'
								? t('Unverified result', '结果未核实')
								: success
									? t('Completed', '已完成')
									: t('Not completed', '未完成')}
				</div>
				{text && answer?.verification !== 'missing' && answer?.verification !== 'copy' && (
					<CopyButton key={text} text={text} label={t('Copy answer', '复制回答')} />
				)}
			</div>
			<MessageMarkdown text={text} />
			{answer?.sources?.length ? (
				<p className="text-xs text-muted-foreground">
					{t('Text matched on page at step', '页面原文见步骤')} {answer.sources.join(', ')}
				</p>
			) : null}
			{answer?.quotes?.map((quote, i) => (
				<blockquote
					key={i}
					dir="auto"
					className="border-l-2 pl-2 text-muted-foreground whitespace-pre-wrap wrap-anywhere"
				>
					{quote}
				</blockquote>
			))}
			{(reflection?.evaluation_previous_goal ||
				reflection?.memory ||
				reflection?.next_goal ||
				rawRequest != null ||
				rawResponse != null) &&
				details}
		</article>
	)
}

export function EventCard({ event }: { event: HistoricalEvent }) {
	const { t, zh } = useLocale()
	switch (event.type) {
		case 'step':
			return <StepCard event={event} />
		case 'observation':
			return (
				<Disclosure label={t('Page details', '页面信息')}>
					<p dir="auto">{event.content}</p>
				</Disclosure>
			)
		case 'user_takeover':
			return (
				<p className="flex items-center gap-2 text-muted-foreground">
					<Hand className="size-3.5" />
					{t('You took over', '已由你接管')}
				</p>
			)
		case 'retry':
			return (
				<div className="flex items-start gap-2 leading-relaxed text-amber-800 dark:text-amber-300">
					<RefreshCw className="size-3.5 shrink-0 mt-0.5" />
					<span className="wrap-anywhere">
						{t('Retrying', '正在重试')} ({event.attempt}/{event.maxAttempts}) · {event.message}
					</span>
				</div>
			)
		case 'error':
			return (
				<div role="alert" className="rounded-lg bg-red-50 dark:bg-red-950/30 p-3 space-y-2">
					<div className="flex gap-2 items-start text-red-700 dark:text-red-300">
						<CircleAlert className="size-4 shrink-0 mt-0.5" />
						<span className="leading-5 wrap-anywhere">
							{event.message === 'Task aborted'
								? t('Task stopped', '任务已停止')
								: taskMessage(event.message, zh)}
						</span>
					</div>
					<RawSection rawResponse={event.rawResponse} />
				</div>
			)
	}
}

function compact(event: HistoricalEvent) {
	return (
		event.type === 'observation' ||
		(event.type === 'step' &&
			event.action.name !== 'done' &&
			!event.action.output?.startsWith('❌'))
	)
}

function StepGroup({ events }: { events: HistoricalEvent[] }) {
	const { t } = useLocale()
	const steps = events.filter((event) => event.type === 'step')
	const lastName = steps.at(-1)?.action.name ?? ''
	const lastAction = useActionName(lastName)
	const count = steps.length
	if (events.length === 1) return <EventCard event={events[0]} />
	const action = steps.some((step) => step.action.name !== lastName)
		? t(`Last action · ${lastAction}`, `最后一步为${lastAction}`)
		: lastAction
	const label = count
		? t(`${count} ${count === 1 ? 'step' : 'steps'} · ${action}`, `${count} 步 · ${action}`)
		: t('Page details', '页面信息')
	return (
		<Disclosure label={label}>
			{events.map((event, i) => (
				<EventCard key={i} event={event} />
			))}
		</Disclosure>
	)
}

// Only group adjacent routine events. Keep errors, retries, handoffs and the answer in order.
export function TaskEvents({ history }: { history: HistoricalEvent[] }) {
	const items: ReactNode[] = []
	let start = 0
	for (let i = 0; i <= history.length; i++) {
		const event = history[i]
		if (event && compact(event)) continue
		if (i > start) items.push(<StepGroup key={'group' + start} events={history.slice(start, i)} />)
		if (event) items.push(<EventCard key={i} event={event} />)
		start = i + 1
	}
	return <>{items}</>
}

export function ActivityCard({ activity }: { activity: AgentActivity }) {
	const { t } = useLocale()
	const action = useActionName('tool' in activity ? activity.tool : '')
	const label = () => {
		switch (activity.type) {
			case 'thinking':
				return t('Planning the next step…', '正在规划下一步…')
			case 'executing':
				return t(`${action}…`, `正在${action}…`)
			case 'executed':
				return t(`Finished · ${action}`, `步骤结束 · ${action}`)
			case 'retrying':
				return t(
					`Retrying (${activity.attempt}/${activity.maxAttempts})…`,
					`正在重试（${activity.attempt}/${activity.maxAttempts}）…`
				)
			case 'error':
				return activity.message
		}
	}
	const Icon =
		activity.type === 'error' ? CircleAlert : activity.type === 'executed' ? Check : Loader2
	return (
		<div
			role="status"
			className={cn(
				'flex items-center gap-2 py-1 text-brand dark:text-brand-400',
				activity.type === 'error' && 'text-red-700 dark:text-red-300'
			)}
		>
			<Icon className={cn('size-4 shrink-0', Icon === Loader2 && 'motion-safe:animate-spin')} />
			<span className="wrap-anywhere">{label()}</span>
		</div>
	)
}
