import { expect, it } from 'vitest'

import { rankPages } from './jev'

// One opt-in, billable request with synthetic data only. Never use actual browsing state here.
const apiKey = process.env.TYPESAFE_API_KEY
it.skipIf(!apiKey)(
	'ranks two pages and abstains on an irrelevant third page',
	async () => {
		const labels = [
			['Documentation', 'Plans and pricing', 'Log in'],
			['费用与套餐', '联系客服', '服务状态'],
			['News', 'Return home', 'Privacy policy'],
		]
		const start = performance.now()
		const results = await rankPages({
			apiKey: apiKey!,
			signal: new AbortController().signal,
			goal: 'Find how much a subscription costs',
			pages: labels.map((page) => ({
				candidates: page.map((label, i) => ({ label, id: String(i) })),
			})),
		})
		console.info('Synthetic Jev batch duration (ms)', Math.round(performance.now() - start))
		expect(results.map((choice) => choice?.id ?? null)).toEqual(['1', '0', null])
	},
	8000
)
