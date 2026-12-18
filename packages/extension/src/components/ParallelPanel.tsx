import { ArrowLeft, ArrowUpRight, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
	MAX_TABS,
	type Result,
	type SourceTab,
	findInTabs,
	listTabs,
	openReviewed,
} from '@/agent/parallel/batch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

function toggle(ids: number[], id: number) {
	return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]
}

export function ParallelPanel({ onBack }: { onBack: () => void }) {
	const [tabs, setTabs] = useState<SourceTab[]>([])
	const [selected, setSelected] = useState<number[]>([])
	const [approved, setApproved] = useState<number[]>([])
	const [goal, setGoal] = useState('')
	const [semantic, setSemantic] = useState(false)
	const [key, setKey] = useState('')
	const [rows, setRows] = useState<Result[]>([])
	const [busy, setBusy] = useState<'finding' | 'opening' | 'refreshing' | null>(null)
	const [notice, setNotice] = useState('')
	const controllerRef = useRef<AbortController | null>(null)
	const sources = tabs.filter((tab) => selected.includes(tab.id))

	const reset = useCallback(() => {
		setApproved([])
		setRows([])
		setNotice('')
	}, [])
	const refresh = useCallback(async () => {
		reset()
		setSelected([])
		setBusy('refreshing')
		try {
			const available = await listTabs()
			setTabs(available)
			if (!available.length) setNotice('Open a web page and refresh the list.')
		} catch {
			setTabs([])
			setNotice('Cannot read the current window.')
		} finally {
			setBusy(null)
		}
	}, [reset])
	useEffect(() => {
		void refresh()
		return () => controllerRef.current?.abort()
	}, [refresh])

	async function run(open: boolean) {
		if (busy || controllerRef.current) return
		const current = new AbortController()
		controllerRef.current = current
		const start = performance.now()
		setBusy(open ? 'opening' : 'finding')
		try {
			if (open) {
				const results = await openReviewed(
					rows.filter((row) => approved.includes(row.tab.id)),
					current.signal
				)
				setRows(rows.map((row) => results.find((updated) => updated.tab.id === row.tab.id) ?? row))
				setApproved([])
				setNotice(
					`Opened ${results.filter((row) => row.opened).length} of ${results.length} links. Page loads may still be in progress.`
				)
			} else {
				reset()
				const results = await findInTabs(
					sources,
					goal,
					semantic ? key.trim() : undefined,
					current.signal,
					(row) => setRows((prev) => [...prev, row])
				)
				setRows(results)
				setNotice(
					`${results.filter((row) => row.target).length} of ${sources.length} matched in ${Math.round(performance.now() - start)} ms.`
				)
			}
		} catch {
			reset()
			setNotice(
				current.signal.aborted
					? 'Stopped. Already dispatched actions may finish.'
					: 'Could not complete the batch. Refresh and retry.'
			)
		} finally {
			controllerRef.current = null
			setBusy(null)
		}
	}

	return (
		<div className="flex h-screen flex-col bg-background text-sm">
			<header className="flex items-center gap-2 border-b px-3 py-2">
				<Button variant="ghost" size="icon-sm" onClick={onBack} disabled={!!busy} aria-label="Back">
					<ArrowLeft className="size-4" />
				</Button>
				<span className="font-medium">Parallel</span>
			</header>
			<main className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
				<form
					onSubmit={(e) => {
						e.preventDefault()
						void run(false)
					}}
					className="space-y-3"
				>
					<div className="flex items-center justify-between">
						<span className="text-xs font-medium">
							Choose up to {MAX_TABS} tabs · {selected.length} selected
						</span>
						<Button
							size="icon-sm"
							variant="ghost"
							type="button"
							onClick={refresh}
							disabled={!!busy}
							aria-label="Refresh tabs"
							title="Refresh tabs"
						>
							<RefreshCw className="size-3.5" />
						</Button>
					</div>
					<div className="max-h-44 overflow-auto divide-y rounded-md border">
						{tabs.map((tab) => (
							<label key={tab.id} className="flex items-center gap-3 px-3 py-2 hover:bg-muted/50">
								<input
									type="checkbox"
									checked={selected.includes(tab.id)}
									disabled={!!busy || (!selected.includes(tab.id) && selected.length >= MAX_TABS)}
									onChange={() => {
										reset()
										setSelected(toggle(selected, tab.id))
									}}
								/>
								<span className="min-w-0">
									<span className="block truncate text-xs font-medium" title={tab.title}>
										{tab.title}
									</span>
									<span className="block truncate text-xs text-muted-foreground" dir="ltr">
										{new URL(tab.url).origin}
									</span>
								</span>
							</label>
						))}
					</div>
					<label className="block space-y-1.5">
						<span className="font-medium text-xs">Goal</span>
						<Input
							value={goal}
							required
							maxLength={500}
							disabled={!!busy}
							placeholder="Pricing"
							onChange={(e) => {
								reset()
								setGoal(e.target.value)
							}}
						/>
					</label>
					<p className="text-muted-foreground text-xs">
						Find and scroll to a unique link, button, tab or heading by label. Exact matches stay
						local.
					</p>
					<label className="flex items-center gap-2 text-xs font-medium">
						<input
							type="checkbox"
							checked={semantic}
							disabled={!!busy}
							onChange={(e) => {
								reset()
								setKey('')
								setSemantic(e.target.checked)
							}}
						/>
						Use Jev for semantic matching
					</label>
					{semantic && (
						<div className="space-y-2">
							<p className="text-xs text-muted-foreground">
								For unresolved tabs, your goal and up to 16 labels per page go to TypeSafe in one
								request. Labels may contain private data. Use only on pages you can share.
							</p>
							<Input
								type="password"
								required
								aria-label="Jev API key"
								placeholder="Jev API key"
								autoComplete="off"
								spellCheck={false}
								value={key}
								onChange={(e) => setKey(e.target.value)}
								disabled={!!busy}
							/>
							<p className="text-xs text-muted-foreground">
								Key kept in memory until you leave this panel.
							</p>
						</div>
					)}
					{busy && busy !== 'refreshing' ? (
						<Button
							variant="destructive"
							type="button"
							className="w-full"
							onClick={() => controllerRef.current?.abort()}
						>
							Stop
						</Button>
					) : (
						<Button
							type="submit"
							className="w-full"
							disabled={!!busy || !sources.length || !goal.trim() || (semantic && !key.trim())}
						>
							Find in tabs
						</Button>
					)}
				</form>
				<p className="text-xs text-muted-foreground" role="status">
					{busy === 'finding'
						? `Checked ${rows.length} of ${sources.length} tabs…`
						: busy === 'opening'
							? 'Opening reviewed links…'
							: notice}
				</p>
				{rows.map((row) => (
					<section key={row.tab.id} className="rounded-lg border p-3 space-y-2">
						<button
							className="flex items-center gap-1 text-xs font-medium max-w-full hover:underline"
							onClick={() =>
								chrome.tabs
									.update(row.tab.id, { active: true })
									.catch(() => setNotice('Tab closed. Refresh the list.'))
							}
						>
							<span className="truncate">{row.tab.title}</span>
							<ArrowUpRight className="size-3 shrink-0" />
						</button>
						<p className="text-xs text-muted-foreground">
							{row.message} · {row.ms} ms
						</p>
						{row.target && (
							<p className="break-words">
								{row.target.label}{' '}
								<span className="text-xs text-muted-foreground">({row.target.role})</span>
							</p>
						)}
						{row.target?.href && !row.opened && (
							<label className="flex gap-2 items-start">
								<input
									type="checkbox"
									disabled={!!busy}
									checked={approved.includes(row.tab.id)}
									onChange={() => setApproved(toggle(approved, row.tab.id))}
								/>
								<bdi dir="ltr" className="break-all font-mono text-xs">
									{row.target.href}
								</bdi>
							</label>
						)}
					</section>
				))}
			</main>
			{rows.some((row) => row.target?.href && !row.opened) && (
				<footer className="border-t p-3 space-y-2">
					<p className="text-xs text-muted-foreground">
						Check destinations to open in new background tabs. Previews expire after 60 seconds.
					</p>
					<Button
						className="w-full"
						disabled={!!busy || !approved.length}
						onClick={() => run(true)}
					>
						Open selected ({approved.length})
					</Button>
				</footer>
			)}
		</div>
	)
}
