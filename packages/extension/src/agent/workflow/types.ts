import type { Result, SourceTab } from '../parallel/batch'

export interface Step {
	action: 'open' | 'find' | 'expand' | 'read'
	target: string
}
export interface Plan {
	steps: Step[]
}

export interface Source {
	tab: SourceTab
	seed?: string
}

export interface Metrics {
	planner: number
	jev: number
	questions: number
	reused: number
}

export interface Lane {
	/** Ephemeral terminal find result, for explicit review in the side panel only. */
	preview?: Result
	plan?: Plan
	title: string
	tabId: number
	current: number
	status: 'pending' | 'running' | 'completed' | 'failed' | 'stopped'
	message: string
	text?: string
	truncated?: boolean
	url?: string
}

export interface Progress {
	lookupProblem?: 'authentication' | 'timeout' | 'unavailable'
	task: string
	phase: 'planning' | 'running' | 'completed' | 'partial' | 'failed' | 'stopped'
	plan?: Plan
	route?: 'local' | 'trace' | 'planner' | 'mixed' | 'semantic'
	metrics: Metrics
	lanes: Lane[]
	message: string
	ms: number
}
