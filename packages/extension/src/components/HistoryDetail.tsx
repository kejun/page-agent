import { ArrowLeft, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { type SessionRecord, deleteSession, getSession } from '@/lib/db'
import { useLocale } from '@/lib/locale'

import { MessageMarkdown } from './MessageMarkdown'
import { TaskEvents } from './cards'

export function HistoryDetail({
	sessionId,
	onBack,
	onRerun,
}: {
	sessionId: string
	onBack: () => void
	onRerun: (task: string) => void
}) {
	const { t } = useLocale()
	const [session, setSession] = useState<SessionRecord | null>(null)
	const [error, setError] = useState(false)

	useEffect(() => {
		let mounted = true
		getSession(sessionId)
			.then((s) => {
				if (!mounted) return
				if (s) setSession(s)
				else setError(true)
			})
			.catch(() => {
				if (mounted) setError(true)
			})
		return () => {
			mounted = false
		}
	}, [sessionId])

	const remove = async () => {
		try {
			await deleteSession(sessionId)
			onBack()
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
				<h2 className="text-sm font-semibold flex-1 truncate">{t('History', '历史记录')}</h2>
				{session && (
					<>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => onRerun(session.task)}
							className="text-xs text-brand hover:text-brand-700 dark:text-brand-400 dark:hover:text-brand-300 cursor-pointer"
						>
							<RotateCcw className="size-3.5" />
							{t('Run again', '再次执行')}
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t('Delete', '删除')}
							title={t('Delete', '删除')}
							onClick={remove}
							className="text-muted-foreground hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
						>
							<Trash2 className="size-3.5" />
						</Button>
					</>
				)}
			</header>
			<div className="flex-1 overflow-y-auto p-4 space-y-3 text-message wrap-anywhere">
				{error && (
					<p role="alert" className="text-sm text-red-700 dark:text-red-300">
						{t('Could not access this local history entry.', '无法访问这条本地历史记录。')}
					</p>
				)}
				{!error && !session && (
					<p role="status" className="text-sm text-muted-foreground">
						{t('Loading…', '加载中…')}
					</p>
				)}
				{session && (
					<>
						<div
							dir="auto"
							className="ml-auto w-fit max-w-[92%] rounded-2xl rounded-br-md bg-muted px-3.5 py-2.5 wrap-anywhere"
						>
							<MessageMarkdown text={session.task} />
						</div>
						<TaskEvents history={session.history} />
					</>
				)}
			</div>
		</div>
	)
}
