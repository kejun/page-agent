import {
	ArrowDownToLine,
	ArrowLeft,
	CheckCircle2,
	CircleAlert,
	CircleStop,
	History,
	RotateCcw,
	Trash2,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { type SessionRecord, clearSessions, deleteSession, listSessions } from '@/lib/db'
import { downloadHistoryExport } from '@/lib/history-export'
import { useLocale } from '@/lib/locale'

function timeAgo(ts: number, zh: boolean): string {
	const seconds = Math.floor((Date.now() - ts) / 1000)
	if (seconds < 60) return zh ? '刚刚' : 'just now'
	const minutes = Math.floor(seconds / 60)
	if (minutes < 60) return zh ? `${minutes} 分钟前` : `${minutes}m ago`
	const hours = Math.floor(minutes / 60)
	if (hours < 24) return zh ? `${hours} 小时前` : `${hours}h ago`
	const days = Math.floor(hours / 24)
	return zh ? `${days} 天前` : `${days}d ago`
}

export function HistoryList({
	onSelect,
	onBack,
	onRerun,
}: {
	onSelect: (id: string) => void
	onBack: () => void
	onRerun: (task: string) => void
}) {
	const { zh, t } = useLocale()
	const [sessions, setSessions] = useState<SessionRecord[]>([])
	const [loading, setLoading] = useState(true)
	const [error, setError] = useState(false)

	useEffect(() => {
		let mounted = true
		listSessions()
			.then((items) => {
				if (mounted) setSessions(items)
			})
			.catch(() => {
				if (mounted) setError(true)
			})
			.finally(() => {
				if (mounted) setLoading(false)
			})
		return () => {
			mounted = false
		}
	}, [])

	const handleDelete = async (id?: string) => {
		try {
			if (id !== undefined) await deleteSession(id)
			else await clearSessions()
			setSessions((prev) => (id !== undefined ? prev.filter((s) => s.id !== id) : []))
			setError(false)
		} catch {
			setError(true)
		}
	}

	return (
		<div className="flex flex-col h-dvh bg-background text-foreground">
			<header className="flex items-center gap-2 border-b px-3 py-2.5">
				<Button
					variant="ghost"
					size="icon-sm"
					onClick={onBack}
					className="cursor-pointer"
					aria-label={t('Back', '返回')}
					title={t('Back', '返回')}
				>
					<ArrowLeft className="size-4" />
				</Button>
				<h2 className="text-sm font-semibold flex-1">{t('History', '历史记录')}</h2>
				{sessions.length > 0 && (
					<Button
						variant="ghost"
						size="sm"
						onClick={() => handleDelete()}
						className="text-xs text-muted-foreground hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
					>
						<Trash2 className="size-3.5" />
						{t('Clear All', '清空记录')}
					</Button>
				)}
			</header>

			<div className="flex-1 overflow-y-auto px-3 py-1">
				{loading && (
					<div
						className="flex flex-col"
						aria-label={t('Loading history', '正在加载历史记录')}
						aria-busy="true"
					>
						{Array.from({ length: 4 }, (_, i) => (
							<div key={i} className="space-y-2 py-4 pl-2">
								<div className="h-3 bg-muted motion-safe:animate-pulse rounded w-3/4" />
								<div className="h-2.5 bg-muted motion-safe:animate-pulse rounded w-1/3" />
							</div>
						))}
					</div>
				)}
				{error && (
					<p role="alert" className="p-2 text-sm text-red-700 dark:text-red-300">
						{t('Could not access your local history.', '无法访问本地历史记录。')}
					</p>
				)}
				{!loading && !error && sessions.length === 0 && (
					<div className="flex flex-col items-center justify-center h-2/3 gap-3 text-muted-foreground">
						<History className="size-7 text-brand dark:text-brand-400" />
						<p className="text-sm font-medium">{t('No history yet', '暂无历史记录')}</p>
					</div>
				)}

				{sessions.map((session) => {
					const last = session.history.at(-1)
					const failed =
						session.status === 'error' ||
						(last?.type === 'step' &&
							last.action.name === 'done' &&
							last.action.input?.success === false)
					const review =
						last?.type === 'step' && last.action.name === 'done'
							? last.action.input?.verification
							: undefined
					const stopped = session.status === 'stopped'
					const status = stopped
						? t('Stopped', '已停止')
						: failed
							? review === 'copy'
								? t('Clipboard not verified', '剪贴板未核实')
								: review === 'summary'
									? t('Model summary', '模型摘要')
									: review === 'missing'
										? t('Unverified result', '结果未核实')
										: t('Not completed', '未完成')
							: t('Completed', '已完成')
					return (
						<div
							key={session.id}
							className="relative flex items-start gap-2 border-b last:border-0 p-2 py-3.5 hover:bg-muted/40 transition-colors"
						>
							{stopped ? (
								<CircleStop className="size-4 shrink-0 mt-0.5 text-muted-foreground" />
							) : failed ? (
								<CircleAlert className="size-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
							) : (
								<CheckCircle2 className="size-4 shrink-0 mt-0.5 text-brand dark:text-brand-400" />
							)}
							<div className="flex-1 min-w-0">
								<button
									type="button"
									onClick={() => onSelect(session.id)}
									title={session.task}
									className="block w-full text-left text-message font-medium leading-5 hover:text-brand dark:hover:text-brand-400 cursor-pointer after:absolute after:inset-0"
								>
									<span className="line-clamp-2 wrap-anywhere" dir="auto">
										{session.task}
									</span>
								</button>
								<div className="flex flex-wrap items-center gap-x-2 mt-0.5">
									<span className="text-xs text-muted-foreground">
										{status} · {timeAgo(session.createdAt, zh)}
									</span>
									<div className="relative flex items-center ml-auto text-muted-foreground">
										<Button
											variant="ghost"
											size="icon-sm"
											onClick={() => onRerun(session.task)}
											className="size-7 cursor-pointer hover:text-brand dark:hover:text-brand-400"
											title={t('Run task again', '再次执行')}
											aria-label={t(
												`Run history task again: ${session.task}`,
												`再次执行「${session.task}」`
											)}
										>
											<RotateCcw className="size-3.5" />
										</Button>
										<Button
											variant="ghost"
											size="icon-sm"
											onClick={() =>
												downloadHistoryExport(session.task, session.createdAt, session.history)
											}
											className="size-7 cursor-pointer"
											title={t('Export history JSON', '导出 JSON')}
											aria-label={t(
												`Export history for ${session.task}`,
												`导出「${session.task}」的记录`
											)}
										>
											<ArrowDownToLine className="size-3.5" />
										</Button>
										<Button
											variant="ghost"
											size="icon-sm"
											onClick={() => handleDelete(session.id)}
											className="size-7 cursor-pointer hover:text-red-600 dark:hover:text-red-400"
											title={t('Delete history', '删除记录')}
											aria-label={t(
												`Delete history for ${session.task}`,
												`删除「${session.task}」的记录`
											)}
										>
											<Trash2 className="size-3.5" />
										</Button>
									</div>
								</div>
							</div>
						</div>
					)
				})}
			</div>
		</div>
	)
}
