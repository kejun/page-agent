import { InvokeError, InvokeErrorTypes } from '@page-agent/llms'
import chalk from 'chalk'
import * as z from 'zod/v4'

import { type PageAgentTool, tools as builtInTools } from '../tools'

const log = console.log.bind(console, chalk.yellow('[autoFixer]'))

/**
 * Normalize LLM response and fix common format issues.
 *
 * Handles:
 * - No tool_calls but JSON in message.content (fallback)
 * - Model returns action name as tool call instead of AgentOutput
 * - Arguments wrapped as double JSON string
 * - Nested function call format
 * - A single registered action returned without the action wrapper
 * - Primitive action input for single-field tools (e.g. `{"click_element_by_index": 2}`)
 *
 * Never infer an action from reflection text or substitute a wait for a malformed response.
 */
export function normalizeResponse(response: any, tools?: Map<string, PageAgentTool>): any {
	const invalid = (reason: string) =>
		new InvokeError(InvokeErrorTypes.INVALID_TOOL_ARGS, reason, undefined, response)
	const choice = (response as { choices?: Choice[] }).choices?.[0]
	if (!choice) throw new Error('No choices in response')

	const message = choice.message
	if (!message) throw new Error('No message in choice')
	if (message.tool_calls && message.tool_calls.length > 1) {
		throw invalid('Expected exactly one tool call. The model returned multiple calls.')
	}

	const toolCall = message.tool_calls?.[0]
	const name = toolCall?.function?.name
	let args: any
	if (toolCall) {
		args = safeJsonParse(toolCall.function?.arguments)
	} else {
		// Some providers return the call as JSON content, optionally in a Markdown fence.
		// Do not execute examples embedded in prose or reflection text.
		const content = typeof message.content === 'string' ? message.content.trim() : ''
		const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(content)
		args = safeJsonParse(fenced?.[1] ?? content)
		if (
			args?.name === 'AgentOutput' &&
			Object.keys(args).every((key) => key === 'name' || key === 'arguments')
		) {
			args = safeJsonParse(args.arguments)
		}
		if (
			args?.type === 'function' &&
			(!args.function?.name || args.function.name === 'AgentOutput') &&
			Object.keys(args).every((key) => ['id', 'type', 'function'].includes(key))
		) {
			args = safeJsonParse(args.function?.arguments)
		}
	}

	// Preserve support for double-encoded arguments.
	args = safeJsonParse(args)
	if (typeof args === 'string')
		throw invalid('Invalid JSON in model arguments. Expected a complete AgentOutput object.')
	if (!isRecord(args)) throw invalid('Expected a JSON object with one AgentOutput.action.')

	const direct = name && name !== 'AgentOutput' ? name : undefined
	const recovered = !!direct || !Object.hasOwn(args, 'action')
	let action: unknown
	if (direct) {
		action = { [direct]: args }
	} else if (recovered) {
		action = args
	} else {
		if (Object.keys(args).some((key) => key !== 'action' && tools?.has(key))) {
			throw invalid('Ambiguous AgentOutput. Return only one action.')
		}
		action = safeJsonParse(args.action)
	}

	if (!isRecord(action) || Object.keys(action).length !== 1) {
		throw invalid('Missing or ambiguous AgentOutput.action. Return exactly one action.')
	}
	if (recovered && !tools?.has(Object.keys(action)[0])) {
		throw invalid('Missing AgentOutput.action. Check that the chat model supports tool calls.')
	}
	const resolvedArguments: Record<string, unknown> = {
		...(recovered ? {} : args),
		action: tools ? validateAction(action, tools, recovered) : action,
	}
	// Some providers use "step" for the top-level reflection. Apply the
	// alias only after action validation, never inside a tool's arguments.
	const previousStep = resolvedArguments.evaluation_previous_step
	if (
		resolvedArguments.evaluation_previous_goal === undefined &&
		typeof previousStep === 'string'
	) {
		resolvedArguments.evaluation_previous_goal = previousStep
	}
	delete resolvedArguments.evaluation_previous_step

	// pack back to standard format
	return {
		...response,
		choices: [
			{
				...choice,
				message: {
					...message,
					tool_calls: [
						{
							...(toolCall || {}),
							function: {
								...(toolCall?.function || {}),
								name: 'AgentOutput',
								arguments: JSON.stringify(resolvedArguments),
							},
						},
					],
				},
			},
		],
	}
}

/**
 * Validate action against tool schemas. Provides clear error messages
 * instead of letting the union schema produce unreadable errors.
 *
 * Also coerces primitive inputs for single-field tools:
 * e.g. `{"click_element_by_index": 2}` → `{"click_element_by_index": {"index": 2}}`
 */
function validateAction(
	action: Record<string, unknown>,
	tools: Map<string, PageAgentTool>,
	recovered: boolean
): unknown {
	const toolName = Object.keys(action)[0]

	const tool = tools.get(toolName)
	if (!tool) {
		const available = Array.from(tools.keys()).join(', ')
		throw new InvokeError(
			InvokeErrorTypes.INVALID_TOOL_ARGS,
			`Unknown action "${toolName}". Available: ${available}`
		)
	}

	let value = action[toolName]
	const schema = tool.inputSchema

	// Recovery requires a complete object. Reject extra keys that Zod would otherwise strip.
	if (
		recovered &&
		(!isRecord(value) ||
			(schema instanceof z.ZodObject &&
				Object.keys(value).some((key) => !Object.hasOwn(schema.shape, key))))
	) {
		throw new InvokeError(
			InvokeErrorTypes.INVALID_TOOL_ARGS,
			`Expected explicit arguments matching the "${toolName}" action schema.`
		)
	}

	// Some providers quote the built-in click index. Require an exact decimal round trip
	// before normal validation. Leave primitive shorthand and custom tools unchanged.
	if (
		toolName === 'click_element_by_index' &&
		tool === builtInTools.get(toolName) &&
		isRecord(value) &&
		Object.keys(value).length === 1 &&
		typeof value.index === 'string'
	) {
		const index = Number(value.index)
		if (Number.isSafeInteger(index) && index >= 0 && String(index) === value.index) {
			value = { index }
		}
	}

	// coerce primitive input for single-field tools
	if (schema instanceof z.ZodObject && value !== null && typeof value !== 'object') {
		const requiredKey = Object.keys(schema.shape).find(
			(k) => !(schema.shape as Record<string, z.ZodType>)[k].safeParse(undefined).success
		)
		if (requiredKey) {
			log(`coercing primitive action input for "${toolName}"`)
			value = { [requiredKey]: value }
		}
	}

	const result = schema.safeParse(value)
	if (!result.success) {
		throw new InvokeError(
			InvokeErrorTypes.INVALID_TOOL_ARGS,
			`Invalid input for action "${toolName}": ${z.prettifyError(result.error)}`
		)
	}

	return { [toolName]: result.data }
}

/**
 * Safely parse JSON, return original input if not json.
 */
function safeJsonParse(input: any): any {
	if (typeof input === 'string') {
		try {
			return JSON.parse(input.trim())
		} catch {
			return input
		}
	}
	return input
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface Choice {
	message?: {
		role?: 'assistant'
		content?: string
		tool_calls?: {
			id?: string
			type?: 'function'
			function?: {
				name?: string
				arguments?: string
			}
		}[]
	}
	index?: 0
	finish_reason?: 'tool_calls'
}
