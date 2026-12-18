import {
	ArrowUpRight,
	CheckCircle2,
	ChevronDown,
	Circle,
	CircleAlert,
	Loader2,
	PauseCircle,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { type JevSettings, getJevKey } from '@/agent/jevSettings'
import { type Result, type SourceTab, openReviewed } from '@/agent/parallel/batch'
import type { ExtConfig } from '@/agent/useAgent'
import { Recipes } from '@/agent/workflow/recipes'
import { runWorkflow } from '@/agent/workflow/run'
import { type Scope, routeWorkflow } from '@/agent/workflow/scope'
import { Traces } from '@/agent/workflow/traces'
import type { Plan, Progress } from '@/agent/workflow/types'
import { Button } from '@/components/ui/button'
import { useLocale } from '@/lib/locale'
import { taskMessage } from '@/lib/taskMessage'

export function useWorkflow(config: ExtConfig | null, jev: JevSettings) {
	const [traces] = useState(() => new Traces())
	const key = getJevKey(jev)
	// A changed key or opt-out must not carry earlier phrases into a new session.
	const recipes = useMemo(
		() => (key && jev.matchTasks ? new Recipes() : undefined),
		[key, jev.matchTasks]
	)
	const [progress, setProgress] = useState<Progress>()
	const [active, setActive] = useState(false)
	const controllerRef = useRef<AbortController | null>(null)
	// Revoke an in-flight run when consent or the active credential changes in another window.
	useEffect(() => () => controllerRef.current?.abort(), [key, jev.matchTasks])
	function start(task: string, scope: Scope | null = routeWorkflow(task)) {
		if (controllerRef.current) return true
		if (!scope) {
			setProgress(undefined)
			return false
		}
		const controller = new AbortController()
		controllerRef.current = controller
		setActive(true)
		void runWorkflow({
			task,
			scope,
			traces,
			jevKey: key,
			recipes,
			provider: config ?? undefined,
			signal: controller.signal,
			onProgress: setProgress,
		}).finally(() => {
			controllerRef.current = null
			setActive(false)
		})
		return true
	}
	async function review(approved: Result[]) {
		if (!approved.length || controllerRef.current) return
		const controller = new AbortController()
		controllerRef.current = controller
		setActive(true)
		try {
			const results = await openReviewed(approved, controller.signal)
			setProgress(
				(current) =>
					current && {
						...current,
						lanes: current.lanes.map((lane) => {
							const reply = results.find((r) => r.tab.id === lane.preview?.tab.id)
							return reply ? { ...lane, preview: reply } : lane
						}),
					}
			)
		} finally {
			controllerRef.current = null
			setActive(false)
		}
	}
	return {
		progress,
		active,
		start,
		review,
		stop: () => controllerRef.current?.abort(),
		reset: () => setProgress(undefined),
		clear: () => {
			recipes?.clear()
			traces.clear()
		},
	}
}

/** An explicit tab choice never delegates to an unrestricted agent. */
export function chosenScope(task: string, tabs: SourceTab[]): Scope | null {
	const natural = routeWorkflow(task)
	if (!tabs.length) {
		if (natural?.kind === 'all' || natural?.kind === 'named') throw new Error('selection-required')
		return natural
	}
	if (natural?.kind === 'sites') throw new Error('conflict')
	if (natural?.kind === 'named') {
		// Only resolve names among the manually selected pages. The text cannot
		// widen scope, and differently ordered per-tab goals retain their targets.
		const names = natural.names ?? []
		const ordered = names.map((name) => {
			const value = name.trim().toLowerCase()
			const matches = tabs.filter(
				(tab) =>
					tab.title.toLowerCase() === value || new URL(tab.url).hostname.toLowerCase() === value
			)
			if (matches.length !== 1) throw new Error('conflict')
			return matches[0]
		})
		if (ordered.length !== tabs.length || new Set(ordered).size !== tabs.length)
			throw new Error('conflict')
		return { ...natural, kind: 'selected', tabs: ordered }
	}
	return { kind: 'selected', tabs, instruction: natural?.instruction ?? task }
}

function Excerpt({ text, query }: { text: string; query?: string }) {
	const [expanded, setExpanded] = useState(false)
	const { t } = useLocale()
	const term = query?.replace(/\s+/g, ' ').trim() ?? ''
	const at = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1
	const start = expanded ? 0 : Math.max(0, at - 56)
	const end = expanded ? text.length : Math.max(240, at + term.length + 128)
	return (
		<div className="space-y-1">
			<p dir="auto" className="wrap-anywhere leading-relaxed max-h-44 overflow-y-auto">
				{start > 0 && '…'}
				{at < 0 ? (
					text.slice(start, end)
				) : (
					<>
						{text.slice(start, at)}
						<mark className="rounded-sm bg-amber-200 text-amber-950">
							{text.slice(at, at + term.length)}
						</mark>
						{text.slice(at + term.length, end)}
					</>
				)}
				{end < text.length && '…'}
			</p>
			{(expanded || start > 0 || end < text.length) && (
				<button
					type="button"
					className="text-xs underline underline-offset-2"
					aria-expanded={expanded}
					onClick={() => setExpanded(!expanded)}
				>
					{expanded ? t('Show less', '收起') : t('Show more', '展开摘录')}
				</button>
			)}
		</div>
	)
}

function Steps({ plan }: { plan: Plan }) {
	const { t } = useLocale()
	const labels = {
		open: t('Open', '打开'),
		read: t('Read', '读取'),
		find: t('Find', '查找'),
		expand: t('Expand', '展开'),
	}
	return (
		<div className="wrap-anywhere leading-relaxed">
			{plan.steps
				.map((step) => labels[step.action] + ' ' + (step.target || t('page', '正文')))
				.join(' → ')}
		</div>
	)
}

export function WorkflowResults({
	progress: p,
	active,
	review,
	onSettings,
}: {
	progress: Progress
	active: boolean
	review: (selected: Result[]) => Promise<void>
	onSettings: () => void
}) {
	const { zh, t } = useLocale()
	const [issue, setIssue] = useState('')
	const [checked, setChecked] = useState<number[]>([])
	const { metrics, lanes, phase } = p
	const total = lanes.length
	const count = lanes.filter((lane) => lane.status === 'completed').length
	const pending = phase === 'planning' || phase === 'running'
	const previews = lanes.flatMap((lane) =>
		lane.preview?.target?.href && !lane.preview.opened ? [lane.preview] : []
	)
	const approved = previews.filter((r) => checked.includes(r.tab.id))
	const status = {
		completed: t(
			total === 1 ? 'Done' : `Completed on ${total} tabs`,
			total === 1 ? '已完成' : `已完成 ${total} 个标签页`
		),
		partial: t(`${count} of ${total} tabs completed`, `已完成 ${count} / ${total} 个标签页`),
		failed: t('Could not finish this task', '未能完成任务'),
		planning: t('Preparing…', '正在准备…'),
		running: t(
			`Working on ${total === 1 ? 'this page' : total + ' tabs'}…`,
			total === 1 ? '正在处理当前页面…' : `正在处理 ${total} 个标签页…`
		),
		stopped: t('Stopped', '已停止'),
	}
	const routes = {
		semantic: t('Jev plan match', 'Jev 匹配了相似任务'),
		mixed: t('Local + saved plans', '本地拆解并复用已有步骤'),
		trace: t('Saved plan', '复用了已有步骤'),
		local: t('Local plan', '本地拆解'),
		planner: t('Model planner', '由聊天模型规划'),
	}
	const showProblem = phase === 'failed' && !lanes.some((row) => row.current > 0)
	const icon = {
		pending: <Circle className="size-4 text-muted-foreground/50" />,
		running: <Loader2 className="size-4 animate-spin text-brand" />,
		completed: <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />,
		stopped: <PauseCircle className="size-4 text-muted-foreground" />,
		failed: <CircleAlert className="size-4 text-amber-600 dark:text-amber-400" />,
	}
	return (
		<section aria-label={t('Task results', '任务结果')} data-phase={phase} className="space-y-3">
			<div role="status" className="flex items-center gap-2 font-medium">
				{pending ? icon.running : phase === 'partial' ? icon.failed : icon[phase]}
				{status[phase]}
			</div>
			{showProblem ? (
				<div className="space-y-2 rounded-xl border bg-muted/40 p-3">
					<p>{taskMessage(p.message, zh)}</p>
					{/provider|planner|model|chat|non-demo/i.test(p.message) && (
						<Button size="sm" variant="outline" onClick={onSettings}>
							{t('Model settings', '模型设置')}
						</Button>
					)}
				</div>
			) : (
				lanes.map((lane, i) => {
					const preview = lane.preview
					const link = preview?.target?.href
					const plan = lane.plan ?? p.plan
					return (
						<article key={i} className="rounded-xl border bg-card p-3.5 space-y-2">
							<div className="flex gap-2 items-center">
								{(total > 1 || pending) && <span className="shrink-0">{icon[lane.status]}</span>}
								<span className="min-w-0 flex-1 truncate font-medium" title={lane.title}>
									{lane.title}
								</span>
								{pending && plan && (
									<span className="text-muted-foreground tabular-nums">
										{lane.current}/{plan.steps.length}
									</span>
								)}
								{lane.url && (
									<button
										type="button"
										title={t('View page', '查看页面')}
										aria-label={t('View ', '查看 ') + lane.title}
										className="-m-1 rounded-md p-1 text-muted-foreground hover:text-brand"
										onClick={async () => {
											try {
												const tab = await chrome.tabs.get(lane.tabId)
												if (tab.url !== lane.url || tab.pendingUrl) throw new Error()
												await chrome.tabs.update(lane.tabId, { active: true })
												setIssue('')
											} catch {
												setIssue(
													t(
														'This tab moved or closed. Run the task again.',
														'标签页已变更或关闭，请重新执行。'
													)
												)
											}
										}}
									>
										<ArrowUpRight className="size-4" />
									</button>
								)}
							</div>
							{lane.text ? (
								<Excerpt text={lane.text} query={plan?.steps.at(-1)?.target} />
							) : (
								<p className="wrap-anywhere text-muted-foreground">
									{taskMessage(preview?.message ?? lane.message, zh)}
								</p>
							)}
							{link && !preview?.opened && (
								<label className="flex cursor-pointer items-start gap-2 wrap-anywhere leading-relaxed">
									<input
										className="mt-0.5 size-3.5 shrink-0"
										type="checkbox"
										disabled={active}
										checked={checked.includes(lane.tabId)}
										onChange={() =>
											setChecked((prev) =>
												prev.includes(lane.tabId)
													? prev.filter((id) => id !== lane.tabId)
													: [...prev, lane.tabId]
											)
										}
									/>
									<bdi dir="ltr" className="min-w-0">
										{link}
									</bdi>
								</label>
							)}
						</article>
					)
				})
			)}
			{previews.length > 0 && (
				<div className="flex flex-wrap items-center justify-between gap-2">
					<p className="text-muted-foreground">
						{t('Select links to open within 60s.', '请在 60 秒内勾选要打开的链接。')}
					</p>
					<Button
						size="sm"
						className="text-xs"
						disabled={active || !approved.length}
						onClick={async () => {
							try {
								setIssue('')
								await review(approved)
							} catch {
								setIssue(t('Check the tabs before retrying.', '请先检查标签页，再决定是否重试。'))
							} finally {
								setChecked([])
							}
						}}
					>
						{t(`Open selected (${approved.length})`, `打开所选链接 (${approved.length})`)}
					</Button>
				</div>
			)}
			{issue && <p role="alert">{issue}</p>}
			{p.lookupProblem && (
				<p className="text-muted-foreground">
					{t(
						'Jev task matching failed. Check your settings.',
						'Jev 未能匹配历史任务，请检查设置。'
					)}
				</p>
			)}
			<details className="group wrap-anywhere text-muted-foreground">
				<summary className="flex items-center gap-1.5 rounded-md py-1.5 list-none hover:text-foreground">
					{t('Run details', '执行详情')} <ChevronDown className="size-3.5 group-open:rotate-180" />
				</summary>
				<div className="mt-1 space-y-2 rounded-xl bg-muted/60 p-3">
					<div className="flex flex-wrap justify-between gap-1">
						<span>{p.route && routes[p.route]}</span>
						<span>{p.ms} ms</span>
					</div>
					<div className="flex flex-wrap gap-x-4 gap-y-1 font-medium tabular-nums text-foreground">
						<span>
							{t('LLM', '大模型')} {metrics.planner}
						</span>
						<span>Jev {metrics.jev}</span>
						<span title={t('Reused control hints', '复用控件定位线索的次数')}>
							{t('Reused', '复用控件')} {metrics.reused}
						</span>
					</div>
					{p.plan && <Steps plan={p.plan} />}
					{lanes.map(
						(lane, i) =>
							lane.plan && (
								<div key={i}>
									<p className="font-medium">{lane.title}</p>
									<Steps plan={lane.plan} />
								</div>
							)
					)}
				</div>
			</details>
		</section>
	)
}
