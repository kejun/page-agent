import { type Result, type SourceTab, send } from '../parallel/batch'
import { runTabJobs } from '../parallel/queue'
import type { Preview } from '../parallel/targets'
import { createDecider } from './decisions'
import { checkSource, openPage } from './navigation'
import { parseLocal, parsePlan, requestPlan, requestPlans } from './planner'
import type { Recipes } from './recipes'
import { type Scope, safeAddress, sourcesFor } from './scope'
import { type Observation, Traces } from './traces'
import type { Plan, Progress, Step } from './types'

interface Options {
	task: string
	scope: Scope
	traces: Traces
	recipes?: Recipes
	provider?: { baseURL: string; model: string; apiKey?: string }
	jevKey?: string
	signal: AbortSignal
	onProgress?: (next: Progress) => void
}

const actionName = { open: 'Open', expand: 'Expand', read: 'Read', find: 'Find' }

async function select(
	tab: SourceTab,
	step: Step,
	options: Options,
	decide: ReturnType<typeof createDecider>,
	metrics: Progress['metrics']
): Promise<Preview> {
	const { traces, jevKey, signal } = options
	if (step.action === 'read') throw new Error('Unexpected control request.')
	const hint = traces.hint(tab.url, step)
	const reply = await send(
		tab,
		{ action: 'find', mode: step.action, goal: step.target, semantic: !!jevKey, hint },
		signal
	)
	if (hint && !(reply.kind === 'preview' && reply.viaHint)) traces.forgetHint(tab.url, step)
	if (reply.kind === 'error') throw new Error(reply.message)
	if (reply.kind === 'preview') {
		if (reply.viaHint) metrics.reused++
		return reply.target
	}
	if (reply.kind !== 'choices' || !jevKey) throw new Error('No unique control available.')
	const id = await decide(step.target, reply.candidates)
	if (!id) throw new Error('Jev abstained. Use the exact page label.')
	await checkSource(tab, signal)
	const resolved = await send(tab, { action: 'reveal', id }, signal)
	if (resolved.kind !== 'preview' || resolved.target.id !== id)
		throw new Error('Selected target changed.')
	return resolved.target
}

async function follow(tab: SourceTab, target: Preview, signal: AbortSignal): Promise<SourceTab> {
	const url = target.href
	if (
		!url ||
		target.role !== 'link' ||
		!safeAddress(url, target.label) ||
		new URL(tab.url).origin !== new URL(url).origin
	)
		throw new Error('Only ordinary same-origin navigation is allowed. Review this link manually.')
	const verified = await send(tab, { action: 'verify', id: target.id }, signal)
	if (verified.kind !== 'verified' || verified.href !== url)
		throw new Error('Link changed. Inspect the source tab.')
	return openPage(tab, url, signal)
}

/** A single plan fans out into independent chains. There is no inter-step barrier. */
export async function runWorkflow(options: Options): Promise<Progress> {
	const { task, scope, signal, traces, provider } = options
	const start = performance.now()
	const metrics = { planner: 0, jev: 0, questions: 0, reused: 0 }
	const state: Progress = {
		task,
		phase: 'planning',
		metrics,
		lanes: [],
		message: 'Checking tabs…',
		ms: 0,
	}
	const emit = () => {
		state.ms = Math.round(performance.now() - start)
		options.onProgress?.(structuredClone(state))
	}
	const decide = createDecider(options.jevKey ?? '', signal, (pages) => {
		metrics.jev++
		metrics.questions += pages
		emit()
	})
	emit()
	try {
		signal.throwIfAborted()
		const { instruction } = scope
		if (!instruction || instruction.length > 2000)
			throw new Error('Describe a workflow in 1–2,000 characters.')
		const sources = await sourcesFor(scope, traces.generated)
		signal.throwIfAborted()
		state.lanes = sources.map(({ tab, seed }) => ({
			title: seed ? seed.split(/[?#]/, 1)[0].replace(/^https?:\/\//, '') : tab.title,
			tabId: tab.id,
			current: 0,
			status: 'pending',
			message: 'Waiting for plan',
		}))
		const goals = scope.goals ?? sources.map(() => instruction)
		const unique = [...new Set(goals)]
		// Bind each goal to just the pages it will actually run on, including explicit seeds.
		const scopeByGoal = new Map<string, string[]>()
		for (const [index, { seed, tab }] of sources.entries()) {
			const goal = goals[index]
			const urls = scopeByGoal.get(goal) ?? []
			urls.push(seed ?? tab.url)
			scopeByGoal.set(goal, urls)
		}
		const plans = new Map<string, Plan>()
		const pending: string[] = []
		const replayed = new Set<string>()
		for (const goal of unique) {
			const cached = traces.plan(goal, scopeByGoal.get(goal))
			if (cached) replayed.add(goal)
			const known = cached ? parsePlan(cached) : parseLocal(goal)
			if (known) plans.set(goal, known)
			else pending.push(goal)
		}
		// Paraphrase reuse is opt-in and restricted to a shared goal and the same source set.
		const recipes = unique.length === 1 && options.jevKey ? options.recipes : undefined
		const matched =
			recipes && pending.length === 1
				? await recipes.match(
						sources,
						pending[0],
						options.jevKey!,
						signal,
						() => {
							metrics.jev++
							metrics.questions++
							state.message = 'Checking saved tasks…'
							emit()
						},
						(problem) => {
							state.lookupProblem = problem
						}
					)
				: null
		if (matched) plans.set(pending.pop()!, parsePlan(matched.plan))
		state.route = matched
			? 'semantic'
			: pending.length
				? 'planner'
				: replayed.size === unique.length
					? 'trace'
					: replayed.size
						? 'mixed'
						: 'local'
		if (pending.length) {
			if (!provider) throw new Error('Set up a chat provider for this request or use exact steps.')
			const count = () => {
				metrics.planner++
				state.message = 'Planning once for all tabs…'
				emit()
			}
			const remote =
				pending.length === 1
					? [await requestPlan(pending[0], provider, signal, count)]
					: await requestPlans(pending, provider, signal, count)
			for (const [i, goal] of pending.entries()) plans.set(goal, parsePlan(remote[i]))
		}
		signal.throwIfAborted()
		if (unique.length === 1) state.plan = plans.get(unique[0])
		else for (const [i, row] of state.lanes.entries()) row.plan = plans.get(goals[i])
		state.phase = 'running'
		state.message = 'Running in parallel'
		emit()
		const jobs = sources.map((source, index) => ({ ...source, index }))
		const result = await runTabJobs(jobs, {
			signal,
			concurrency: 4,
			// Each explicit seed creates its own tab. The shared launcher is read-only.
			tabId: (job) => (job.seed ? -(job.index + 1) : job.tab.id),
			run: async (job) => {
				const row = state.lanes[job.index]
				const plan = plans.get(goals[job.index])!
				const seen: Observation[] = []
				let page = job.tab
				let preview: Result | undefined
				let excerpt: { text: string; truncated: boolean } | undefined
				function arrived(next: SourceTab) {
					page = next
					row.tabId = next.id
					traces.track(next.id, next.url)
					if (!safeAddress(next.url))
						throw new Error('Check the redirected destination before proceeding.')
				}
				try {
					row.status = 'running'
					if (job.seed) {
						row.message = 'Loading source…'
						emit()
						arrived(await openPage(page, job.seed, signal))
					}
					for (const [i, step] of plan.steps.entries()) {
						signal.throwIfAborted()
						row.current = i + 1
						row.message = actionName[step.action] + ' ' + (step.target || 'page')
						emit()
						await checkSource(page, signal)
						if (step.action === 'read') {
							const reply = await send(
								page,
								{ action: 'read', query: step.target, waitForText: true },
								signal
							)
							if (reply.kind !== 'text' || !reply.text.trim())
								throw new Error(
									reply.kind === 'error' ? reply.message : 'Could not verify the requested text.'
								)
							excerpt = { text: reply.text, truncated: reply.truncated }
						} else {
							const target = await select(page, step, options, decide, metrics)
							const { label, role, href } = target
							seen.push({ url: page.url, step, hint: { label, role, href } })
							row.message = actionName[step.action] + ' ' + label
							if (step.action === 'find' && i === plan.steps.length - 1) {
								preview = {
									tab: page,
									target,
									message: row.message,
									ms: Math.round(performance.now() - start),
								}
							}
							if (step.action === 'open') arrived(await follow(page, target, signal))
							if (step.action === 'expand') {
								const reply = await send(page, { action: 'expand', id: target.id }, signal)
								if (reply.kind !== 'expanded') throw new Error('Could not confirm expansion.')
							}
						}
					}
					await checkSource(page, signal)
					if (excerpt) Object.assign(row, excerpt)
					row.status = 'completed'
					row.url = page.url
					row.message = row.text ? (row.truncated ? 'Excerpt · truncated' : 'Excerpt') : row.message
					return { goal: goals[job.index], seen, index: job.index, preview }
				} catch (error) {
					row.status = signal.aborted ? 'stopped' : 'failed'
					row.message = signal.aborted ? 'Stopped' : explain(error)
					delete row.text
					if (row.current) traces.forgetHint(page.url, plan.steps[row.current - 1])
					throw error
				} finally {
					emit()
				}
			},
		})
		signal.throwIfAborted()
		const successes = result.filter((r) => r.status === 'fulfilled')
		const complete = successes.length === sources.length
		state.phase = complete ? 'completed' : successes.length ? 'partial' : 'failed'
		state.message = `${successes.length} of ${sources.length} workflows completed`
		// Do not train on a partially completed run or any failed operation.
		if (complete && !matched) {
			// A model-selected paraphrase cannot silently become an unconditional replay.
			if (recipes && pending.length === 1)
				recipes.remember(sources, pending[0], plans.get(pending[0])!)
			for (const { value } of successes)
				traces.learn(value.goal, plans.get(value.goal)!, value.seen, scopeByGoal.get(value.goal))
		} else if (!complete) {
			if (recipes) recipes.forget(sources, matched?.instruction ?? instruction)
			for (const [index, lane] of state.lanes.entries()) {
				if (lane.status !== 'completed' && replayed.has(goals[index]))
					traces.forget(goals[index], scopeByGoal.get(goals[index]))
			}
		}
		// Never publish a review token during a run that can still be cancelled.
		for (const { value } of successes) {
			if (value.preview) state.lanes[value.index].preview = value.preview
		}
	} catch (error) {
		state.phase = signal.aborted ? 'stopped' : 'failed'
		state.message = signal.aborted
			? 'Stopped. Already opened tabs remain available.'
			: explain(error)
		for (const row of state.lanes) {
			if (row.status === 'running' || row.status === 'pending') {
				row.status = state.phase
				row.message = 'Not completed'
			}
		}
	}
	emit()
	return state
}
function explain(error: unknown): string {
	return error instanceof Error ? error.message : 'Workflow stopped. Check the source page.'
}
