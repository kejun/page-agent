import { ArrowUpRight, CheckCircle2, ChevronDown, GitFork, Loader2, XCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import type { ExtConfig } from '@/agent/useAgent'
import { Recipes } from '@/agent/workflow/recipes'
import { runWorkflow } from '@/agent/workflow/run'
import { routeWorkflow } from '@/agent/workflow/scope'
import { Traces } from '@/agent/workflow/traces'
import type { Progress } from '@/agent/workflow/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function useWorkflow(config: ExtConfig | null) {
	const [traces] = useState(() => new Traces())
	const [recipes] = useState(() => new Recipes())
	const [useRecipes, setUseRecipes] = useState(false)
	const [progress, setProgress] = useState<Progress>()
	const [jevKey, setJevKey] = useState('')
	const [active, setActive] = useState(false)
	const controllerRef = useRef<AbortController | null>(null)
	useEffect(() => () => controllerRef.current?.abort(), [])
	function start(task: string) {
		if (controllerRef.current) return true
		const scope = routeWorkflow(task)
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
			jevKey: jevKey.trim(),
			recipes: useRecipes ? recipes : undefined,
			provider: config ?? undefined,
			signal: controller.signal,
			onProgress: setProgress,
		}).finally(() => {
			controllerRef.current = null
			setActive(false)
		})
		return true
	}
	return {
		progress,
		active,
		start,
		stop: () => controllerRef.current?.abort(),
		jevKey,
		setJevKey: (next: string) => {
			if (next !== jevKey) {
				setUseRecipes(false)
				recipes.clear()
			}
			setJevKey(next)
		},
		useRecipes,
		setUseRecipes: (next: boolean) => {
			setUseRecipes(next)
			if (!next) recipes.clear()
		},
		clear: () => {
			recipes.clear()
			traces.clear()
			setProgress(undefined)
		},
	}
}

export function WorkflowOptions({
	workflow,
	disabled,
}: {
	workflow: ReturnType<typeof useWorkflow>
	disabled: boolean
}) {
	const [show, setShow] = useState(false)
	return (
		<div className="mb-2">
			<div className="flex items-center justify-between gap-2 text-xs">
				<button
					className="flex gap-1.5 items-center font-medium"
					type="button"
					aria-expanded={show}
					onClick={() => setShow(!show)}
				>
					<GitFork className="size-3.5" /> Workflows{' '}
					<ChevronDown className={show ? 'size-3 rotate-180' : 'size-3'} />
				</button>
				<span className="text-xs text-muted-foreground">
					{workflow.jevKey.trim() ? 'Jev enabled' : 'Local first'} · 1–4 tabs
				</span>
			</div>
			{show && (
				<div className="mt-2 mb-3 max-h-[48vh] overflow-y-auto space-y-2 rounded-lg border p-3 text-xs">
					<p>
						Try “Across all tabs open Pricing, expand FAQ, then read Monthly”. All tabs means
						unpinned web pages in this window, excluding unchanged tabs opened by this session.
					</p>
					<p>
						Links open automatically in new tabs on the same site. The planner can send an
						unfamiliar instruction to your configured chat provider once.
					</p>
					<p className="text-muted-foreground">
						Optional Jev matching sends unresolved step goals and candidate labels to TypeSafe. Use
						only on pages you can share. This key stays in memory while the side panel is open.
					</p>
					<Input
						disabled={disabled}
						aria-label="Workflow Jev key"
						type="password"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						placeholder="Optional TypeSafe API key"
						value={workflow.jevKey}
						onChange={(e) => workflow.setJevKey(e.target.value)}
					/>
					{workflow.jevKey.trim() && (
						<>
							<label className="flex gap-2 items-center font-medium">
								<input
									type="checkbox"
									disabled={disabled}
									checked={workflow.useRecipes}
									onChange={(e) => workflow.setUseRecipes(e.target.checked)}
								/>
								Match saved tasks with Jev
							</label>
							<p className="text-muted-foreground">
								Allow TypeSafe to compare a new request with prior successful instructions for the
								same pages and reuse a matching read-only plan. A miss can still go to your planner.
							</p>
						</>
					)}
					<div className="flex gap-2">
						<Button
							type="button"
							size="sm"
							variant="outline"
							disabled={disabled}
							onClick={workflow.clear}
						>
							Clear traces
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							disabled={disabled || !workflow.jevKey}
							onClick={() => workflow.setJevKey('')}
						>
							Clear key
						</Button>
					</div>
				</div>
			)}
		</div>
	)
}

function Excerpt({ text, query }: { text: string; query?: string }) {
	const [expanded, setExpanded] = useState(false)
	const term = query?.replace(/\s+/g, ' ').trim() ?? ''
	const at = term ? text.toLowerCase().indexOf(term.toLowerCase()) : -1
	const start = expanded ? 0 : Math.max(0, at - 56)
	const end = expanded ? text.length : Math.max(240, at + term.length + 128)
	return (
		<div className="space-y-1">
			<p dir="auto" className="break-words leading-relaxed max-h-44 overflow-auto text-xs">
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
					{expanded ? 'Show less' : 'Show more'}
				</button>
			)}
		</div>
	)
}

const routes = {
	semantic: 'Jev plan match',
	mixed: 'Local + saved plans',
	trace: 'Saved plan',
	local: 'Local plan',
	planner: 'Model planner',
}
export function WorkflowResults({ progress: p }: { progress: Progress }) {
	const [issue, setIssue] = useState('')
	const { metrics } = p
	return (
		<section aria-label="Workflow results" data-phase={p.phase} className="space-y-4 text-sm">
			<p className="rounded-xl bg-muted p-3 break-words">{p.task}</p>
			<div>
				<div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
					<span>{p.route ? routes[p.route] : 'Workflow'}</span>
					<span className="tabular-nums">{p.ms} ms</span>
				</div>
				<div role="status" className="font-medium mt-1 break-words">
					{p.message}
				</div>
				{p.lookupProblem && (
					<p className="mt-1 text-xs text-muted-foreground">
						Could not match saved tasks with Jev ({p.lookupProblem}).
					</p>
				)}
				<div className="mt-2 grid grid-cols-3 rounded-lg border py-2 text-center divide-x text-xs font-medium tabular-nums">
					<span>LLM {metrics.planner}</span>
					<span title={`${metrics.questions} candidate sets`}>Jev {metrics.jev}</span>
					<span title="Reused target hints">Reused {metrics.reused}</span>
				</div>
			</div>
			{p.plan && (
				<ol className="border-l ml-2 pl-3 space-y-1.5">
					{p.plan.steps.map((step, i) => (
						<li key={i} className="text-xs break-words">
							<span className="text-muted-foreground mr-2 capitalize">
								{i + 1}. {step.action}
							</span>
							{step.target || 'Page text'}
						</li>
					))}
				</ol>
			)}
			{p.lanes.map((lane, i) => (
				<article key={i} className="space-y-2 rounded-xl border p-3">
					<div className="flex gap-2 items-center">
						{lane.status === 'completed' ? (
							<CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
						) : lane.status === 'running' ? (
							<Loader2 className="size-4 animate-spin shrink-0" />
						) : lane.status !== 'pending' ? (
							<XCircle className="size-4 shrink-0 text-destructive" />
						) : null}
						<span className="font-medium truncate" title={lane.title}>
							{lane.title}
						</span>
						<span className="text-muted-foreground ml-auto text-xs">
							{lane.current}/{(lane.plan ?? p.plan)?.steps.length ?? '–'}
						</span>
						{lane.url && (
							<button
								className="cursor-pointer"
								aria-label={'View ' + lane.title}
								onClick={async () => {
									try {
										if ((await chrome.tabs.get(lane.tabId)).url !== lane.url) throw new Error()
										await chrome.tabs.update(lane.tabId, { active: true })
										setIssue('')
									} catch {
										setIssue('Tab moved or closed. Run the task again.')
									}
								}}
							>
								<ArrowUpRight className="size-4" />
							</button>
						)}
					</div>
					{lane.plan && (
						<p className="text-xs text-muted-foreground break-words">
							{lane.plan.steps
								.map((step) => step.action + ' ' + (step.target || 'page'))
								.join(' → ')}
						</p>
					)}
					{lane.text && (
						<Excerpt text={lane.text} query={(lane.plan ?? p.plan)?.steps.at(-1)?.target} />
					)}
					<p className="break-words text-xs text-muted-foreground">{lane.message}</p>
				</article>
			))}
			{issue && (
				<p role="alert" className="text-xs">
					{issue}
				</p>
			)}
		</section>
	)
}
