import type { AgentStatus } from '@page-agent/core'
import { Motion } from 'ai-motion'
import { ArrowUpLeft, MousePointer2, PanelsTopLeft, ScanText } from 'lucide-react'
import { useEffect, useRef } from 'react'

import { useLocale } from '@/lib/locale'
import { cn } from '@/lib/utils'

// Status dot indicator
export function StatusDot({ status }: { status: AgentStatus }) {
	const colorClass = {
		idle: 'bg-muted-foreground',
		running: 'bg-blue-500',
		completed: 'bg-green-500',
		error: 'bg-destructive',
		stopped: 'bg-muted-foreground',
	}[status]

	const label = {
		idle: 'Ready',
		running: 'Running',
		completed: 'Done',
		error: 'Error',
		stopped: 'Stopped',
	}[status]

	return (
		<div className="flex items-center gap-1.5 mr-2">
			<span
				className={cn('size-2 rounded-full', colorClass, status === 'running' && 'animate-pulse')}
			/>
			<span className="text-xs text-muted-foreground">{label}</span>
		</div>
	)
}
export function Logo({ className }: { className?: string }) {
	return <img src="/assets/page-agent-256.webp" alt="Page Agent" className={cn('', className)} />
}

// Full-screen ai-motion glow overlay, shown only while running
export function MotionOverlay({ active }: { active: boolean }) {
	const containerRef = useRef<HTMLDivElement>(null)
	const motionRef = useRef<Motion | null>(null)

	useEffect(() => {
		try {
			const mode = document.documentElement.classList.contains('dark') ? 'dark' : 'light'
			const motion = new Motion({
				mode,
				colors: ['rgb(13, 108, 242)', 'rgb(86, 169, 255)', 'rgb(13, 108, 242)', 'rgb(8, 89, 203)'],
				borderWidth: 4,
				borderRadius: 14,
				glowWidth: mode === 'dark' ? 120 : 60,
				styles: { position: 'absolute', inset: '0' },
			})
			motionRef.current = motion
			containerRef.current!.appendChild(motion.element)
			motion.autoResize(containerRef.current!)
		} catch (e) {
			console.warn('[MotionOverlay] Motion unavailable:', e)
		}

		return () => {
			motionRef.current?.dispose()
			motionRef.current = null
		}
	}, [])

	useEffect(() => {
		const motion = motionRef.current
		if (!motion) return

		let disposed = false
		if (active) {
			motion.start()
			motion.fadeIn()
		} else {
			motion.fadeOut().then(() => !disposed && motion.pause())
		}
		return () => {
			disposed = true
		}
	}, [active])

	return (
		<div
			ref={containerRef}
			className="pointer-events-none absolute inset-0 z-10 opacity-60 overflow-hidden"
			style={{ display: active ? undefined : 'none' }}
		/>
	)
}

/** A compact illustration of a browser action, sized for narrow side panels. */
function PageMark() {
	return (
		<svg viewBox="0 0 152 102" width="144" height="96" aria-hidden="true" className="mx-auto">
			<defs>
				<linearGradient id="tabs" x1="0" x2="1" y1="0" y2="1">
					<stop stopColor="var(--color-brand-300)" />
					<stop offset="1" stopColor="var(--color-brand)" />
				</linearGradient>
				<linearGradient id="cursor" x1="0" x2="0.8" y1="0" y2="1">
					<stop stopColor="#369dff" />
					<stop offset="1" stopColor="var(--color-brand-700)" />
				</linearGradient>
			</defs>
			<g transform="rotate(10 77 49)">
				<rect x="46" y="15" width="78" height="56" rx="9" fill="url(#tabs)" />
				<path d="M54 24h24" stroke="var(--color-brand-100)" strokeWidth="3" strokeLinecap="round" />
			</g>
			<g transform="rotate(-6 66 50)" className="drop-shadow-[0_4px_8px_rgba(13,90,180,0.09)]">
				<rect
					x="24"
					y="22"
					width="84"
					height="60"
					rx="9"
					fill="var(--card)"
					stroke="var(--color-brand-300)"
					strokeWidth="1.5"
				/>
				<path d="M25 37h82" stroke="var(--color-brand-200)" />
				{[33, 39, 45].map((x) => (
					<circle key={x} cx={x} cy="30" r="1.6" fill="var(--color-brand-400)" />
				))}
				<path d="M36 48h34M36 56h50" stroke="#91b7e2" strokeWidth="3.5" strokeLinecap="round" />
				<rect x="34" y="64" width="26" height="9" fill="var(--color-brand)" rx="3" />
			</g>
			<g fill="none" stroke="var(--color-brand)" strokeWidth="2" strokeLinecap="round">
				<path d="M22 12v6m-3-3h6m104 48v7m-3.5-3.5h7M83 62l-4-4m12 1v-5m-11 16h-6" />
			</g>
			<path
				d="M88 64l30 13-12 4 8 12-6 4-9-12-7 9z"
				fill="url(#cursor)"
				stroke="var(--background)"
				strokeWidth="2.6"
				strokeLinejoin="round"
			/>
		</svg>
	)
}

export function EmptyState({
	onDraft,
	selected,
}: {
	onDraft: (task: string) => void
	selected: number
}) {
	const { t } = useLocale()
	const suggestions = selected
		? [
				{
					icon: ScanText,
					label: t('Read the main text', '读取页面正文'),
					prompt: t('Read page', '读取正文'),
				},
				{
					icon: PanelsTopLeft,
					label: t('Find pricing', '查找价格入口'),
					prompt: t('Find “Pricing”', '查找「价格」'),
				},
				{
					icon: MousePointer2,
					label: t('Open the docs and read about setup', '打开文档，读取安装说明'),
					prompt: t('Open “Docs”, then read “Installation”', '打开「文档」，然后读取「安装」'),
				},
			]
		: [
				{
					icon: ScanText,
					label: t('Summarize this page', '总结当前页面'),
					prompt: t('Summarize this page in three key points.', '用三句话总结当前页面的主要内容。'),
				},
				{
					icon: MousePointer2,
					label: t('Open an item from a menu', '打开菜单里的详情弹窗'),
					prompt: t(
						'Open the “More” menu, click “Details” and tell me the dialog title. Leave the dialog open.',
						'打开「更多」菜单，点击「详情」，告诉我弹窗标题，保持弹窗打开。'
					),
				},
				{
					icon: PanelsTopLeft,
					label: t('Find pricing across tabs', '在多个标签页查找价格'),
					prompt: t('Across all tabs find “Pricing”', '在所有标签页查找「价格」'),
				},
			]
	return (
		<div className="flex min-h-full flex-col justify-center items-center px-5 py-3">
			<div className="task-welcome w-full max-w-[320px] pb-[4vh]">
				<PageMark />
				<h1 className="mt-4 text-center text-[21px] font-semibold tracking-tight text-balance">
					{t('What would you like to do?', '想让我帮你做什么？')}
				</h1>
				<p className="mx-auto mt-2 max-w-[265px] text-center text-[13px] leading-relaxed text-muted-foreground text-balance">
					{selected
						? t(
								`Search, read or open links on ${selected} selected ${selected === 1 ? 'tab' : 'tabs'}.`,
								`已选 ${selected} 个标签页，可以查找内容、读取正文或打开链接。`
							)
						: t(
								'Describe a task on this page or across several tabs.',
								'可以操作当前页面，也能同时处理多个标签页。'
							)}
				</p>
				<div className="mt-6 grid gap-2.5">
					{suggestions.map(({ icon: Icon, label, prompt }) => (
						<button
							key={label}
							type="button"
							title={prompt}
							onClick={() => onDraft(prompt)}
							className="group flex items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left text-[13px] font-medium transition-colors hover:border-brand-300 hover:bg-brand-50/50 dark:hover:bg-brand-950/40"
						>
							<Icon
								aria-hidden="true"
								className="size-[17px] shrink-0 text-brand dark:text-brand-300"
								strokeWidth={1.8}
							/>
							{label}
							<ArrowUpLeft
								aria-hidden="true"
								className="ml-auto size-3.5 text-muted-foreground/65 group-hover:text-brand"
							/>
						</button>
					))}
				</div>
			</div>
		</div>
	)
}
