import { Check, ChevronDown, Layers2, Loader2, PanelTop, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { MAX_TABS, type SourceTab, listTabs } from '@/agent/parallel/batch'
import { Button } from '@/components/ui/button'
import { useLocale } from '@/lib/locale'

export function TabPicker({
	tabs,
	change,
	disabled,
}: {
	tabs: SourceTab[]
	change: (value: SourceTab[]) => void
	disabled: boolean
}) {
	const { t } = useLocale()
	const [open, setOpen] = useState(false)
	const [items, setItems] = useState<SourceTab[]>()
	const [error, setError] = useState(false)
	const regionRef = useRef<HTMLDivElement>(null)
	const triggerRef = useRef<HTMLButtonElement>(null)
	useEffect(() => {
		if (!open) return
		let live = true
		const outside = (event: PointerEvent) => {
			if (!regionRef.current?.contains(event.target as Node)) setOpen(false)
		}
		const escape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				setOpen(false)
				triggerRef.current?.focus()
			}
		}
		document.addEventListener('pointerdown', outside)
		document.addEventListener('keydown', escape)
		void listTabs().then(
			(result) => {
				if (live) setItems(result)
			},
			() => {
				if (live) setError(true)
			}
		)
		return () => {
			live = false
			document.removeEventListener('pointerdown', outside)
			document.removeEventListener('keydown', escape)
		}
	}, [open])
	const selected = tabs.length > 0
	const title = t('Choose tabs', '选择标签页')
	const current = t('Current tab', '当前标签页')
	return (
		<div ref={regionRef} className="min-w-0">
			<div
				className={
					'flex items-center gap-0.5 rounded-lg p-0.5 ' +
					(selected
						? 'bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-200'
						: 'text-muted-foreground hover:bg-muted')
				}
			>
				<button
					ref={triggerRef}
					type="button"
					aria-label={selected ? title : current}
					aria-expanded={open}
					disabled={disabled}
					title={selected ? tabs.map((tab) => tab.title).join('\n') : title}
					className="flex items-center min-w-0 gap-1.5 rounded-md px-2 py-1 text-xs disabled:opacity-60"
					onClick={() => {
						setItems(undefined)
						setError(false)
						setOpen(!open)
					}}
				>
					{selected ? (
						<Layers2 className="size-4 shrink-0" />
					) : (
						<PanelTop className="size-4 shrink-0" />
					)}
					<span className="truncate">
						{selected
							? tabs.length === 1
								? tabs[0].title
								: t(`${tabs.length} tabs`, `${tabs.length} 个标签页`)
							: current}
					</span>
					<ChevronDown
						aria-hidden="true"
						className={'size-3.5 shrink-0 ' + (open ? 'rotate-180' : '')}
					/>
				</button>
				{selected && (
					<button
						type="button"
						disabled={disabled}
						onClick={() => change([])}
						className="rounded-md p-1"
						aria-label={t('Clear selected tabs', '清除所选标签页')}
					>
						<X className="size-3.5" />
					</button>
				)}
			</div>
			{open && (
				<div
					className="absolute inset-x-0 z-20 bottom-[calc(100%+8px)] flex max-h-[clamp(205px,calc(100dvh-100%-76px),420px)] flex-col overflow-hidden rounded-2xl border bg-card shadow-[0_8px_32px_rgba(15,47,93,.13)]"
					role="group"
					aria-label={title}
				>
					<div className="flex items-center justify-between gap-2 px-4 pt-3.5 text-[13px] font-semibold">
						{title}
						<span className="text-xs font-normal tabular-nums text-muted-foreground">
							{tabs.length} / {MAX_TABS}
						</span>
					</div>
					<p className="px-4 pb-3 pt-1 text-xs leading-relaxed text-muted-foreground">
						{t(
							'Select pages for this request only. Leave the selection empty to use the current tab.',
							'仅对本次任务生效。留空时使用当前标签页。'
						)}
					</p>
					<div className="min-h-0 overflow-y-auto border-y px-2 py-1.5">
						{!items || !items.length ? (
							<div className="px-2 py-4 text-xs text-muted-foreground">
								{error ? (
									t(
										'Could not load tabs. Close and reopen the list.',
										'无法读取标签页，请重新打开列表。'
									)
								) : !items ? (
									<Loader2 className="mx-auto size-4 animate-spin" />
								) : (
									t(
										'Open an unpinned web page in this window first.',
										'请先在当前窗口打开一个未固定的普通网页。'
									)
								)}
							</div>
						) : (
							items.map((tab) => {
								const chosen = tabs.find((i) => i.id === tab.id)
								const blocked = !chosen && tabs.length >= MAX_TABS
								return (
									<label
										key={tab.id}
										className={
											'flex items-center gap-3 rounded-lg px-2 py-2 ' +
											(blocked ? 'opacity-50' : 'cursor-pointer hover:bg-muted')
										}
									>
										<input
											type="checkbox"
											className="size-4 shrink-0"
											checked={!!chosen}
											disabled={blocked}
											onChange={() =>
												change(chosen ? tabs.filter((i) => i.id !== tab.id) : [...tabs, tab])
											}
										/>
										<span className="min-w-0">
											<span className="block truncate text-[13px] font-medium">{tab.title}</span>
											<span dir="ltr" className="block truncate text-xs text-muted-foreground">
												{new URL(tab.url).host}
											</span>
										</span>
									</label>
								)
							})
						)}
					</div>
					<div className="flex items-center justify-between px-3 py-2">
						<Button
							type="button"
							variant="ghost"
							size="sm"
							className="text-xs"
							disabled={!selected}
							onClick={() => change([])}
						>
							{t('Use current tab', '恢复当前标签页')}
						</Button>
						<Button
							type="button"
							size="sm"
							className="gap-1 text-xs"
							onClick={() => {
								setOpen(false)
								triggerRef.current?.focus()
							}}
						>
							<Check className="size-3.5" />
							{t('Done', '完成')}
						</Button>
					</div>
				</div>
			)}
		</div>
	)
}
