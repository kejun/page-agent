import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname, resolve } from 'node:path'

import { installMocks } from './mock.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const output = resolve(process.argv[2] ?? '../../packages/extension/.output/chrome-mv3')
const manifest = JSON.parse(readFileSync(output + '/manifest.json'))
const scripts = manifest.content_scripts[0].js
	.map((s) => '<script src="/' + s + '"></script>')
	.join('')
const fixtures = [
	{ id: 11, title: 'Team Alpha', link: 'Pricing' },
	{ id: 22, title: 'Team Beta', link: 'Costs' },
	{ id: 33, title: 'Team Gamma', link: 'Ignored' },
]
const types = {
	'.html': 'text/html',
	'.js': 'text/javascript',
	'.css': 'text/css',
	'.png': 'image/png',
	'.webp': 'image/webp',
}
const server = createServer((req, res) => {
	const path = new URL(req.url, 'http://127.0.0.1').pathname
	const page = fixtures.find((f) => '/tab/' + f.id === path)
	if (page) {
		res.setHeader('Content-Type', 'text/html; charset=utf-8')
		return res.end(`<!doctype html><html lang="en"><title>${page.title}</title>
      <h1>Overview</h1><p>private-marker-${page.id}</p>
      <a href="/target/${page.id}">${page.link}</a>
      <a href="/help/${page.id}">Help</a>
      ${scripts}</html>`)
	}
	if (/^\/target\/\d+$/.test(path)) {
		res.setHeader('Content-Type', 'text/html')
		return res.end('<!doctype html><title>Opened</title><h1>' + path + '</h1>')
	}
	if (!/^\/(?:sidepanel\.html|(?:assets|chunks|content-scripts)\/[\w.-]+)$/.test(path)) {
		return res.writeHead(404).end()
	}
	try {
		const content = readFileSync(output + path)
		res.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream')
		return res.end(content)
	} catch {
		return res.writeHead(404).end()
	}
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const tabs = fixtures.map(({ id, title }, index) => ({
	id,
	title,
	url: base + '/tab/' + id,
	active: index === 0,
	pinned: false,
	windowId: 1,
	index,
	status: 'complete',
	discarded: false,
	incognito: false,
}))
const pages = new Map()
const opened = []
const calls = []
const jev = []
const errors = []
const dummyKey = 'mock-value-only'
async function relay({ page }, { tabId, message, options, create }) {
	assert.equal(page, panel)
	if (create) {
		assert.equal(create.active, false)
		assert.equal(create.windowId, 1)
		assert.ok([base + '/target/11', base + '/target/22'].includes(create.url))
		calls.push({ create })
		const dest = await page.context().newPage()
		opened.push(dest)
		await dest.goto(create.url)
		return { id: 50 + opened.length, ...create }
	}
	const target = pages.get(tabId)
	assert.ok(target)
	assert.notEqual(tabId, 33, 'Unchecked tab accessed')
	assert.equal(message.type, 'PAGE_AGENT_PARALLEL')
	assert.ok(!JSON.stringify(message).includes(dummyKey))
	assert.equal(options?.frameId, 0)
	calls.push({ tabId, action: message.action })
	return target.evaluate((message) => window.mock.dispatch(message), message)
}

async function restrictNetwork(route) {
	const request = route.request()
	if (request.url().startsWith(base + '/')) return route.continue()
	if (request.url() !== 'https://api.typesafe.ai/v1/systemone') {
		errors.push('Unexpected external request')
		return route.abort()
	}
	const headers = {
		'Access-Control-Allow-Origin': base,
		'Access-Control-Allow-Headers': 'authorization, content-type',
		'Access-Control-Allow-Methods': 'POST',
	}
	if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
	const body = request.postDataJSON()
	jev.push({ body, auth: request.headers().authorization === 'Bearer ' + dummyKey })
	const answers = {}
	for (const [page, question] of Object.entries(body.questions)) {
		const opts = Object.keys(question.criteria)
		const choice = opts.find((key) => question.criteria[key] === 'Costs') ?? 'none'
		const probabilities = Object.fromEntries(
			opts.map((key) => [key, key === choice ? 0.95 : 0.05 / (opts.length - 1)])
		)
		answers[page] = { type: 'choice', choice, probabilities, confidence: 0.95 }
	}
	return route.fulfill({ status: 200, headers, json: { model: body.model, answers } })
}

let browser
let panel
try {
	browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
	})
	const context = await browser.newContext({
		serviceWorkers: 'block',
		locale: 'en-US',
		viewport: { width: 400, height: 850 },
	})
	context.setDefaultTimeout(4500)
	context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)))
	await context.route('**/*', restrictNetwork)
	await context.exposeBinding('relay', async (...args) => {
		try {
			return await relay(...args)
		} catch (error) {
			errors.push(error.message)
			throw error
		}
	})
	await context.addInitScript(installMocks, { tabs, extensionId: 'a'.repeat(32) })
	for (const tab of tabs) {
		const page = await context.newPage()
		pages.set(tab.id, page)
		await page.goto(tab.url)
		const count = await page.evaluate(() => chrome.runtime.onMessage.listeners.size)
		assert.ok(count > 0, 'Missing content script listener')
	}
	const { testContent } = await import('./test-content.mjs')
	await testContent(pages.get(11))
	panel = await context.newPage()
	await panel.goto(base + '/' + manifest.side_panel.default_path)
	await panel.getByRole('button', { name: 'Settings' }).waitFor()
	if (process.env.PREPARE) {
		console.log(await panel.locator('body').ariaSnapshot())
		console.log('Sidepanel loaded. Three content scripts registered.')
	} else {
		const { testPanel } = await import('./test-panel.mjs')
		await testPanel(panel, dummyKey)
		assert.equal(jev.length, 0)
		assert.equal(calls.length, 0)
		const { testParallel } = await import('./test-parallel.mjs')
		await testParallel({ panel, pages, tabs, base, calls, jev, dummyKey, opened })
		const { testFast } = await import('./test-fast.mjs')
		await testFast(panel, pages.get(11))
	}
	assert.deepEqual(errors, [])
} catch (error) {
	console.error({ errors, calls })
	if (panel)
		console.error((await panel.locator('body').ariaSnapshot()).replaceAll(dummyKey, '[mock]'))
	throw error
} finally {
	await browser?.close()
	server.close()
}
