import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'

import { installMocks } from '../bench-extension/mock.mjs'

export const planner = 'https://planner.example.test/v1'
export const plannerKey = 'synthetic-planner-only'
export const jevKey = 'synthetic-choice-only'
export const originalGoal = '帮我查查月费到底是多少'
export const newGoal = '每月收费多少'
const jev = 'https://api.typesafe.ai/v1/systemone'
const app = 'https://panel.example.test'
const tabs = ['Alpha', 'Beta', 'Gamma'].map((title, index) => ({
	id: index + 1,
	index,
	windowId: 1,
	title,
	url: `https://${title.toLowerCase()}.example.test/home`,
	active: index === 0,
	pinned: false,
	frozen: false,
	discarded: false,
	status: 'complete',
	incognito: false,
}))

// Keep created tabs in the window. Each creation returns a loading tab, then
// delivers a separate complete event once the real Chromium page has loaded.
function dynamicTabs(initial) {
	const all = new Map(initial.map((tab) => [tab.id, tab]))
	const api = chrome.tabs
	let id = 10
	api.get = async (id) => structuredClone(all.get(id))
	api.query = async (query) =>
		structuredClone(
			[...all.values()].filter((tab) =>
				Object.entries(query).every(([key, value]) => key === 'currentWindow' || tab[key] === value)
			)
		)
	api.create = async (details) => {
		const tab = {
			...details,
			index: all.size,
			id: ++id,
			status: 'loading',
			pinned: false,
			discarded: false,
		}
		all.set(id, tab)
		window.relay({ create: tab }).then(() => {
			tab.status = 'complete'
			for (const listener of api.onUpdated.listeners)
				listener(tab.id, { status: 'complete' }, structuredClone(tab))
		})
		return structuredClone(tab)
	}
}

const types = {
	'.html': 'text/html',
	'.css': 'text/css',
	'.js': 'text/javascript',
	'.png': 'image/png',
	'.webp': 'image/webp',
}

export async function makeFixture(context, output) {
	const manifest = JSON.parse(readFileSync(resolve(output, 'manifest.json')))
	const inject = manifest.content_scripts[0].js
		.map((path) => `<script src="/${path}"></script>`)
		.join('')
	const pages = new Map()
	const errors = []
	const panel = await context.newPage()
	let run

	function price(tab) {
		return 'Monthly $' + (100 * run.round + tab.id)
	}

	function destination(tab) {
		const path = tab.id === 3 && run.alias === 'Rates' ? '/rates' : '/plans'
		return new URL(path, tab.url).href
	}

	async function serve(route) {
		const request = route.request()
		const url = new URL(request.url())
		const tab = tabs.find((t) => new URL(t.url).origin === url.origin)
		if (url.origin === app || tab) {
			if (tab && (url.href === tab.url || url.href === destination(tab))) {
				const body =
					url.href === tab.url
						? `<p>private-source-${tab.id}</p><a href="${destination(tab)}">${tab.id === 3 ? run.alias : 'Pricing'}</a> <a href="/help">Help</a>`
						: `<details><summary>FAQ</summary><p>${price(tab)}</p></details>`
				return route.fulfill({
					contentType: 'text/html; charset=utf-8',
					body: `<!doctype html><title>${tab.title}</title><body>${body}${inject}</body>`,
				})
			}
			if (!/^\/(?:sidepanel\.html|(?:content-scripts|chunks|assets)\/[\w.-]+)$/.test(url.pathname))
				return route.fulfill({ status: 404 })
			return route.fulfill({
				path: resolve(output, url.pathname.slice(1)),
				contentType: types[extname(url.pathname)],
			})
		}
		const isJev = url.href === jev
		assert.ok(isJev || url.href === planner + '/chat/completions', 'Unexpected outbound request')
		const headers = {
			'Access-Control-Allow-Origin': app,
			'Access-Control-Allow-Headers': 'authorization, content-type',
			'Access-Control-Allow-Methods': 'POST',
		}
		if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
		assert.equal(request.method(), 'POST')
		assert.equal(request.headers().authorization, 'Bearer ' + (isJev ? jevKey : plannerKey))
		const body = request.postDataJSON()
		assert.doesNotMatch(
			JSON.stringify(body),
			/private-source|example\.test|Monthly \$|synthetic-(?:choice|planner)-only/
		)
		if (isJev) {
			run.jev++
			assert.equal(Object.keys(body.questions).length, 1)
			const [[name, question]] = Object.entries(body.questions)
			const options = Object.keys(question.criteria)
			const semantic = body.state === newGoal
			const label = semantic ? originalGoal : run.alias
			const choice = options.find((key) => question.criteria[key] === label)
			assert.ok(choice)
			if (semantic) assert.deepEqual(new Set(options), new Set([choice, 'none']))
			else assert.notEqual(label, 'Pricing', 'Exact Pricing links need no model resolution')
			const confidence = semantic ? 0.96 : 0.95
			const probabilities = semantic
				? { [choice]: confidence, none: 0.04 }
				: Object.fromEntries(
						options.map((key) => [key, key === choice ? confidence : 0.05 / (options.length - 1)])
					)
			return route.fulfill({
				headers,
				json: {
					model: body.model,
					answers: { [name]: { type: 'choice', choice, probabilities, confidence } },
				},
			})
		}
		run.llm++
		assert.match(JSON.stringify(body.messages), /月费/)
		const steps = [
			{ action: 'open', target: 'Pricing' },
			{ action: 'expand', target: 'FAQ' },
			{ action: 'read', target: 'Monthly' },
		]
		return route.fulfill({
			headers,
			json: {
				choices: [
					{
						finish_reason: 'stop',
						message: { role: 'assistant', content: JSON.stringify({ steps }) },
					},
				],
			},
		})
	}

	async function relay({ page }, { create, tabId, message, options }) {
		assert.equal(page, panel)
		if (create) {
			assert.equal(create.active, false)
			assert.equal(create.windowId, 1)
			const source = tabs.find((t) => destination(t) === create.url)
			assert.ok(source, 'Only links from the current fixture may open')
			assert.ok(!run.created.has(source.id), 'Repeated navigation')
			run.created.set(source.id, create.id)
			// A serial implementation cannot pass this barrier.
			if (run.created.size === tabs.length) run.gate.resolve()
			await run.gate.promise
			const child = await context.newPage()
			pages.set(create.id, child)
			await child.goto(create.url)
			return
		}
		assert.ok(tabId <= 3 || [...run.created.values()].includes(tabId), 'Reused an old destination')
		assert.equal(message.type, 'PAGE_AGENT_PARALLEL')
		assert.equal(options.frameId, 0)
		assert.doesNotMatch(JSON.stringify(message), /synthetic-(?:choice|planner)-only/)
		const target = pages.get(tabId)
		assert.equal(target.url(), message.url)
		if (message.action === 'read')
			assert.ok(await target.locator('details').evaluate((el) => el.open))
		const reply = await target.evaluate((message) => window.mock.dispatch(message), message)
		run.actions.push({ tabId, action: message.action, viaHint: reply.viaHint })
		return reply
	}

	context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)))
	panel.on('pageerror', (e) => errors.push(e.message))
	await context.route('**/*', (route) =>
		serve(route).catch((error) => {
			errors.push(error.message)
			return route.abort()
		})
	)
	await context.exposeBinding('relay', (...args) =>
		relay(...args).catch((error) => {
			errors.push(error.message)
			throw error
		})
	)
	await context.addInitScript(installMocks, { tabs, extensionId: 'a'.repeat(32) })
	await panel.goto(app + '/' + manifest.side_panel.default_path)
	await panel.getByRole('button', { name: 'Settings' }).waitFor()
	await panel.evaluate(dynamicTabs, tabs)
	run = { round: 1, alias: 'Costs' }
	for (const tab of tabs) {
		const page = await context.newPage()
		pages.set(tab.id, page)
		await page.goto(tab.url)
	}

	async function begin(round, alias) {
		run = {
			round,
			alias,
			created: new Map(),
			actions: [],
			llm: 0,
			jev: 0,
			gate: Promise.withResolvers(),
		}
		const gamma = tabs[2]
		await pages
			.get(gamma.id)
			.locator('a')
			.first()
			.evaluate(
				(link, { label, url }) => {
					link.innerText = label
					link.href = url
				},
				{ label: alias, url: destination(gamma) }
			)
	}

	async function verify(results) {
		assert.deepEqual(errors, [])
		assert.equal(run.created.size, 3)
		const cards = await results.locator('article').allInnerTexts()
		assert.equal(cards.length, tabs.length)
		for (const tab of tabs) {
			assert.equal(pages.get(tab.id).url(), tab.url)
			const id = run.created.get(tab.id)
			assert.equal(pages.get(id).url(), destination(tab))
			const card = cards[tab.index]
			assert.ok(card.includes(tab.title), 'Unexpected source order')
			assert.ok(card.includes(price(tab)), 'Missing fresh excerpt ' + price(tab))
			const operations = run.actions.filter((m) => m.tabId === id).map((m) => m.action)
			assert.deepEqual(operations, ['find', 'expand', 'read'])
		}
		// Only the dedicated extension setting may persist the TypeSafe credential.
		const stored = await panel.evaluate((key) => {
			const { jevSettings, ...otherSettings } = window.mock.storage
			const { apiKey, ...preferences } = jevSettings ?? {}
			return {
				enabled: preferences.enabled,
				saved: apiKey === key,
				leaked: JSON.stringify([otherSettings, preferences, localStorage, sessionStorage]).includes(
					key
				),
			}
		}, jevKey)
		assert.deepEqual(stored, { enabled: true, saved: true, leaked: false })
		return {
			llm: run.llm,
			jev: run.jev,
			reused: run.actions.filter((action) => action.viaHint).length,
		}
	}

	return { panel, begin, verify, errors }
}
