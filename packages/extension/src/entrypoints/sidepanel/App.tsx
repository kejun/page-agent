import { ArrowUp, History, Pencil, RotateCcw, Settings, Square, SquarePen } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'

import { useJevSettings } from '@/agent/jevSettings'
import type { SourceTab } from '@/agent/parallel/batch'
import { useAgent } from '@/agent/useAgent'
import { ConfigPanel } from '@/components/ConfigPanel'
import { HistoryDetail } from '@/components/HistoryDetail'
import { HistoryList } from '@/components/HistoryList'
import { LocalCopyReview } from '@/components/LocalCopyReview'
import { MessageMarkdown } from '@/components/MessageMarkdown'
import { TabPicker } from '@/components/TabPicker'
import { WorkflowResults, chosenScope, useWorkflow } from '@/components/Workflow'
import { ActivityCard, TaskEvents } from '@/components/cards'
import { EmptyState, MotionOverlay } from '@/components/misc'
import { Button } from '@/components/ui/button'
import { saveSession } from '@/lib/db'
import { LocaleProvider, useLocale } from '@/lib/locale'

type View = { name: 'chat' | 'config' | 'history' } | { name: 'history-detail'; sessionId: string }
interface TaskRequest {
	task: string
	tabs: SourceTab[]
}

export default function App() {
	const agent = useAgent()
	return (
		<LocaleProvider language={agent.config?.language}>
			<div
				className="task-panel"
				style={{ '--text-message': `${agent.config?.messageFontSize ?? 14}px` } as CSSProperties}
			>
				<Panel agent={agent} />
			</div>
		</LocaleProvider>
	)
}

function Panel({ agent }: { agent: ReturnType<typeof useAgent> }) {
	const { t } = useLocale()
	const [view, setView] = useState<View>({ name: 'chat' })
	const [draft, setDraft] = useState('')
	const [tabs, setTabs] = useState<SourceTab[]>([])
	const [last, setLast] = useState<TaskRequest>()
	const [serial, setSerial] = useState(0)
	const [warning, setWarning] = useState('')
	const [starting, setStarting] = useState(false)
	const historyRef = useRef<HTMLDivElement>(null)
	const textareaRef = useRef<HTMLTextAreaElement>(null)
	const { status, history, activity, currentTask, config, execute, stop, configure } = agent
	const jev = useJevSettings()
	const workflow = useWorkflow(config, jev.settings)
	const latest = history.at(-1)
	const reviewAt =
		latest?.type === 'step' &&
		latest.action.name === 'done' &&
		latest.action.input?.verification === 'copy'
			? latest.action.input.requestedAt
			: undefined
	const running = starting || status === 'running' || workflow.active
	const ready = !!config && jev.ready
	const busy = running || !ready
	const prevStatusRef = useRef(status)
	useEffect(() => {
		const prev = prevStatusRef.current
		prevStatusRef.current = status
		if (
			prev === 'running' &&
			(status === 'completed' || status === 'error' || status === 'stopped') &&
			history.length &&
			currentTask
		) {
			saveSession({ task: currentTask, history, status }).catch(() =>
				console.error('[SidePanel] Could not save session')
			)
		}
	}, [status, history, currentTask])
	useEffect(() => {
		const el = historyRef.current
		if (el && !workflow.progress) el.scrollTop = el.scrollHeight
	}, [activity, history, workflow.progress])
	useEffect(() => {
		const el = textareaRef.current
		if (!el) return
		el.style.height = 'auto'
		el.style.height = Math.min(152, Math.max(52, el.scrollHeight)) + 'px'
	}, [draft, view])
	useEffect(() => {
		if (view.name === 'chat' && !last) textareaRef.current?.focus()
	}, [view, last])
	function focus() {
		requestAnimationFrame(() => textareaRef.current?.focus())
	}
	function compose(task: string, selected: SourceTab[] = []) {
		setWarning('')
		setDraft(task)
		setTabs(selected)
		focus()
	}
	function run(task: string, selected: SourceTab[] = []) {
		task = task.trim()
		if (!task || busy) return
		let scope
		try {
			scope = chosenScope(task, selected)
		} catch {
			setWarning(
				selected.length
					? t(
							'The requested pages and selected tabs differ. Check the selection or edit your request.',
							'指令范围与所选标签页不一致，请核对选择或修改指令。'
						)
					: t(
							'To use more open tabs, select them under “Current tab” first.',
							'要操作其他已打开的页面，请先点击左下角「当前标签页」选择。'
						)
			)
			return
		}
		setWarning('')
		setLast({ task, tabs: selected })
		setSerial((s) => s + 1)
		setDraft('')
		setTabs([])
		setView({ name: 'chat' })
		if (workflow.start(task, scope)) return
		setStarting(true)
		void execute(task)
			.catch(() => {
				setWarning(t('Unable to run. Check your model settings.', '任务未能执行，请检查模型设置。'))
			})
			.finally(() => setStarting(false))
	}
	const back = () => setView({ name: 'chat' })
	const settings = () => setView({ name: 'config' })
	const rerun = (task: string) => run(task)
	if (view.name === 'config' && config)
		return (
			<ConfigPanel
				config={config}
				jev={jev.settings}
				jevError={jev.error}
				onSave={async (next, acceleration) => {
					await jev.save(acceleration)
					await configure(next)
					back()
				}}
				onClose={back}
				onClear={workflow.clear}
			/>
		)
	if (view.name === 'history')
		return (
			<HistoryList
				onSelect={(sessionId) => setView({ name: 'history-detail', sessionId })}
				onBack={back}
				onRerun={rerun}
			/>
		)
	if (view.name === 'history-detail')
		return (
			<HistoryDetail
				sessionId={view.sessionId}
				onBack={() => setView({ name: 'history' })}
				onRerun={rerun}
			/>
		)

	return (
		<div className="relative flex h-dvh flex-col">
			<MotionOverlay active={status === 'running'} />
			<nav
				aria-label={t('Task controls', '任务工具')}
				className="absolute top-2.5 right-3 z-10 flex gap-0.5 rounded-full bg-background/90 p-0.5 text-muted-foreground backdrop-blur-sm [&_button]:rounded-full [&_svg]:size-[17px]"
			>
				{last && (
					<Button
						variant="ghost"
						size="icon-sm"
						disabled={busy}
						title={t('New task', '新任务')}
						aria-label={t('New task', '新任务')}
						onClick={() => {
							workflow.reset()
							setLast(undefined)
							compose('')
						}}
					>
						<SquarePen />
					</Button>
				)}
				<Button
					variant="ghost"
					size="icon-sm"
					disabled={busy}
					onClick={() => setView({ name: 'history' })}
					aria-label={t('History', '历史记录')}
					title={t('History', '历史记录')}
				>
					<History />
				</Button>
				<Button
					variant="ghost"
					size="icon-sm"
					disabled={busy}
					onClick={settings}
					aria-label={t('Settings', '设置')}
					title={t('Settings', '设置')}
				>
					<Settings />
				</Button>
			</nav>
			<main ref={historyRef} key={serial} className="mt-12 min-h-0 flex-1 overflow-y-auto">
				{!last ? (
					<EmptyState selected={tabs.length} onDraft={(task) => compose(task, tabs)} />
				) : (
					<div className="mx-auto max-w-xl space-y-5 px-4 pt-3 pb-5 text-message wrap-anywhere">
						<div
							dir="auto"
							className="ml-auto w-fit max-w-[93%] rounded-2xl rounded-tr-sm bg-brand-50 px-3.5 py-2.5 text-brand-950 dark:bg-brand-950 dark:text-brand-100"
						>
							{last.tabs.length > 0 && (
								<div
									title={last.tabs.map((tab) => tab.title).join(' · ')}
									className="mb-1 font-medium text-brand dark:text-brand-300 truncate"
								>
									{last.tabs.length === 1
										? last.tabs[0].title
										: t(`${last.tabs.length} selected tabs`, `已选 ${last.tabs.length} 个标签页`)}
								</div>
							)}
							<MessageMarkdown text={last.task} />
						</div>
						{workflow.progress ? (
							<WorkflowResults
								progress={workflow.progress}
								review={workflow.review}
								active={workflow.active}
								onSettings={settings}
							/>
						) : (
							<div className="space-y-3">
								<TaskEvents history={history} />
								{!running && status === 'completed' && typeof reviewAt === 'number' && (
									<LocalCopyReview requestedAt={reviewAt} />
								)}
								{activity && <ActivityCard activity={activity} />}
								{running && !activity && (
									<p role="status" className="flex gap-2 items-center text-muted-foreground">
										<span className="size-2 rounded-full bg-brand animate-pulse" />
										{t('Working…', '正在执行…')}
									</p>
								)}
							</div>
						)}
						{!running && !draft && !tabs.length && (
							<div className="flex flex-wrap items-center gap-2">
								{workflow.progress && (
									<Button
										variant="outline"
										size="sm"
										className="gap-1.5 rounded-lg text-xs"
										onClick={() => run(last.task, last.tabs)}
									>
										<RotateCcw className="size-3.5" />
										{t('Run again', '再执行一次')}
									</Button>
								)}
								<Button
									variant="ghost"
									size="sm"
									className="gap-1.5 rounded-lg text-xs text-muted-foreground"
									onClick={() => compose(last.task, last.tabs)}
								>
									<Pencil className="size-3.5" />
									{t('Edit request', '修改指令')}
								</Button>
							</div>
						)}
					</div>
				)}
			</main>
			<footer className="relative mx-auto w-full max-w-xl shrink-0 px-3.5 pb-3.5 pt-2">
				{warning && (
					<p role="alert" className="mb-2 text-message text-amber-700 dark:text-amber-300">
						{warning}
					</p>
				)}
				<form
					className="relative rounded-[18px] border border-input bg-card p-2.5 shadow-[0_3px_14px_rgba(15,63,111,0.06)] focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/10"
					onSubmit={(e) => {
						e.preventDefault()
						run(draft, tabs)
					}}
				>
					<textarea
						ref={textareaRef}
						rows={2}
						value={draft}
						aria-label={t('Task', '任务指令')}
						placeholder={
							tabs.length
								? t(
										'Find, open or read something on these tabs…',
										'在所选页面查找、打开链接或读取内容…'
									)
								: t('What should I do in your browser?', '说说你想在网页上做什么…')
						}
						onChange={(e) => {
							setDraft(e.target.value)
							setWarning('')
						}}
						onKeyDown={(e) => {
							if (
								e.key === 'Enter' &&
								!e.shiftKey &&
								!e.nativeEvent.isComposing &&
								e.keyCode !== 229
							) {
								e.preventDefault()
								run(draft, tabs)
							}
						}}
						className="block max-h-[min(152px,32dvh)] w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-relaxed outline-none"
					/>
					<div className="mt-1 flex min-w-0 items-center justify-between gap-2">
						<TabPicker
							key={busy ? 'busy' : 'ready'}
							tabs={running && last ? last.tabs : tabs}
							change={(value) => {
								setTabs(value)
								setWarning('')
							}}
							disabled={busy}
						/>
						{running ? (
							<Button
								type="button"
								size="icon"
								variant="destructive"
								className="rounded-full"
								onClick={() => (workflow.active ? workflow.stop() : stop())}
								aria-label={t('Stop task', '停止任务')}
								title={t('Stop task', '停止任务')}
							>
								<Square className="size-3.5 fill-current" />
							</Button>
						) : (
							<Button
								type="submit"
								size="icon"
								disabled={!ready || !draft.trim()}
								aria-label={t('Send', '发送')}
								title={t('Send · Enter', '发送 · Enter')}
								className="rounded-full bg-brand text-white disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 hover:bg-brand-700"
							>
								<ArrowUp className="size-5" />
							</Button>
						)}
					</div>
				</form>
			</footer>
		</div>
	)
}
