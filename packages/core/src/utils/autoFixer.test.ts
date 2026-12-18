import { InvokeErrorTypes } from '@page-agent/llms'
import { describe, expect, it } from 'vitest'

import { tools } from '../tools'
import { normalizeResponse } from './autoFixer'

const enabled = new Map(tools)
enabled.delete('execute_javascript')

const input = { index: 2 }
const click = { click_element_by_index: input }
const wait = { wait: { seconds: 1 } }

function call(args: unknown, name = 'AgentOutput') {
	return { function: { name, arguments: JSON.stringify(args) } }
}

function normalize(message: unknown) {
	const response = { choices: [{ message }] }
	const normalized = normalizeResponse(response, enabled)
	return JSON.parse(normalized.choices[0].message.tool_calls[0].function.arguments)
}

describe('AgentOutput normalization', () => {
	it.each([
		{ tool_calls: [call({})] },
		{ tool_calls: [call({ next_goal: 'click the button' })] },
		{ tool_calls: [call({ action: null })] },
		{ tool_calls: [call({ action: {} })] },
		{ content: JSON.stringify({ memory: 'waiting for content' }) },
	])('rejects missing actions without inventing a wait for %j', (message) => {
		expect(() => normalize(message)).toThrow(
			expect.objectContaining({ type: InvokeErrorTypes.INVALID_TOOL_ARGS, retryable: true })
		)
	})

	it.each([
		{ tool_calls: [call(click)] },
		{ tool_calls: [call(input, 'click_element_by_index')] },
		{ content: JSON.stringify(click) },
	])('recovers a single registered action from %j', (message) => {
		expect(normalize(message)).toEqual({ action: click })
	})

	it.each([
		{ tool_calls: [call({ ...click, ...wait })] },
		{ tool_calls: [call({ ...click, next_goal: 'click' })] },
		{ content: 'An example only: ' + JSON.stringify(click) },
		{ tool_calls: [call({ action: { ...click, ...wait } })] },
		{ tool_calls: [call({ action: click }), call({ action: wait })] },
		{ tool_calls: [call({ action: wait, ...click })] },
		{ tool_calls: [call({ ...input, ...wait }, 'click_element_by_index')] },
		{ tool_calls: [call({ click_element_by_index: { index: -1 } })] },
		{ tool_calls: [call({ click_element_by_index: 2 })] },
		{ tool_calls: [call(click, 'not_a_tool')] },
		{ tool_calls: [call({ execute_javascript: { script: '1' } })] },
		{ tool_calls: [call({ memory: JSON.stringify(click) })] },
	])('rejects ambiguous, unregistered or unvalidated actions for %j', (message) => {
		expect(() => normalize(message)).toThrow(
			expect.objectContaining({ type: InvokeErrorTypes.INVALID_TOOL_ARGS })
		)
	})

	it('preserves nested AgentOutput in fenced JSON content', () => {
		const wrapper = { type: 'function', ...call({ action: click }) }
		const content = '```json\n' + JSON.stringify(wrapper) + '\n```'
		expect(normalize({ content })).toEqual({ action: click })
	})

	it('keeps genuine waits, standard reflections and the original provider response', () => {
		const args = { next_goal: 'check progress', action: wait }
		const message = { tool_calls: [call(args)] }
		expect(normalize(message)).toEqual(args)
		expect(message.tool_calls[0]).toEqual(call(args))
	})

	it('preserves double-encoded AgentOutput and standard single-field shorthand', () => {
		const args = { action: { click_element_by_index: 2 } }
		expect(normalize({ tool_calls: [call(JSON.stringify(args))] })).toEqual({ action: click })
	})
})

describe('Click index compatibility', () => {
	it.each(['0', '2', String(Number.MAX_SAFE_INTEGER)])(
		'accepts a canonical click index %s',
		(index) => {
			const args = { action: { click_element_by_index: { index } } }
			const message = { tool_calls: [call(args)] }
			expect(normalize(message).action).toEqual({
				click_element_by_index: { index: Number(index) },
			})
			expect(message.tool_calls[0]).toEqual(call(args))
		}
	)

	it.each(['', ' 2', '02', '+2', '-0', '-2', '2.0', '2e0', '2px', '0x2', '9007199254740992'])(
		'rejects a noncanonical or unsafe click index %j',
		(index) => {
			const action = { click_element_by_index: { index } }
			expect(() => normalize({ tool_calls: [call({ action })] })).toThrow(
				expect.objectContaining({ type: InvokeErrorTypes.INVALID_TOOL_ARGS })
			)
		}
	)

	it.each([
		{ click_element_by_index: '2' },
		{ click_element_by_index: { index: '2', extra: true } },
		{ input_text: { index: '2', text: 'example' } },
		{ wait: { seconds: '2' } },
	])('does not coerce unrelated inputs %j', (action) => {
		expect(() => normalize({ tool_calls: [call({ action })] })).toThrow(
			expect.objectContaining({ type: InvokeErrorTypes.INVALID_TOOL_ARGS })
		)
	})

	it('does not change the contract of a custom tool that overrides click', () => {
		const overridden = new Map(enabled)
		const name = 'click_element_by_index'
		overridden.set(name, { ...enabled.get(name)!, description: 'Custom click' })
		const message = { tool_calls: [call({ action: { [name]: { index: '2' } } })] }
		expect(() => normalizeResponse({ choices: [{ message }] }, overridden)).toThrow(
			expect.objectContaining({ type: InvokeErrorTypes.INVALID_TOOL_ARGS })
		)
	})

	it('rejects broken JSON without guessing an index or including the payload in the error', () => {
		const malformed = '{"action":{"click_element_by_index":"index":2},"memory":"redacted"}'
		const message = { tool_calls: [{ function: { name: 'AgentOutput', arguments: malformed } }] }
		expect(() => normalize(message)).toThrow(
			expect.objectContaining({
				type: InvokeErrorTypes.INVALID_TOOL_ARGS,
				message: expect.stringMatching(/^Invalid JSON(?!.*redacted)/),
			})
		)
	})
})

describe('Previous step reflection compatibility', () => {
	it('normalizes a legacy reflection without changing the original response', () => {
		const args = { evaluation_previous_step: 'The menu opened', memory: 'ready', action: wait }
		const message = { tool_calls: [call(args)] }
		expect(normalize(message)).toEqual({
			evaluation_previous_goal: args.evaluation_previous_step,
			memory: args.memory,
			action: wait,
		})
		expect(message.tool_calls[0]).toEqual(call(args))
	})

	it('preserves the canonical field when both names are present', () => {
		const args = { evaluation_previous_goal: 'canonical', action: click }
		expect(
			normalize({ content: JSON.stringify({ ...args, evaluation_previous_step: 'other' }) })
		).toEqual(args)
	})

	it('does not promote structured reflections or execute an action inside a reflection', () => {
		expect(
			normalize({ tool_calls: [call({ evaluation_previous_step: click, action: wait })] })
		).toEqual({ action: wait })
		expect(() =>
			normalize({ tool_calls: [call({ evaluation_previous_step: JSON.stringify(click) })] })
		).toThrow(expect.objectContaining({ type: InvokeErrorTypes.INVALID_TOOL_ARGS }))
	})
})
