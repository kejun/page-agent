// Run the compiled panel, background and content code in separate Chromium documents.
// Only the extension APIs and model are simulated. No real network or user profile.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { installMocks } from './mock.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const modes = [
	'normal',
	'pinned',
	'missing',
	'reconnect',
	'wait',
	'noaction',
	'numeric',
	'malformed',
]
const selected = process.argv[2] ?? 'all'
assert.ok(selected === 'all' || modes.includes(selected), 'Use all or ' + modes.join(', '))
const root = process.argv[3]
	? resolve(process.argv[3])
	: fileURLToPath(new URL('../../packages/extension/.output/chrome-mv3/', import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'))
const content = manifest.content_scripts[0].js
const id = 'a'.repeat(32)
const panelURL = 'https://panel.test/' + manifest.side_panel.default_path
const workerURL = 'https://panel.test/background.html'
const answer = '收到更新。'

// Chrome delivers one response from each message, possibly asynchronously.
function deliver({ message, sender }) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(Error('No response to ' + message.action)), 6000)
		function reply(data) {
			clearTimeout(timer)
			resolve(data)
		}
		for (const cb of chrome.runtime.onMessage.listeners) {
			const result = cb(message, sender, reply)
			if (result?.then) result.then(reply, reject)
		}
	})
}

function modelReply(mode, prompt, round) {
	const hit = prompt.match(/\[(\d+)\]\s*<button\b/i)
	let action
	if (mode === 'noaction') action = undefined
	else if (mode === 'wait' || !hit) action = { wait: { seconds: 1 } }
	else if (prompt.includes('RESULT_93CZ')) action = { done: { text: answer, success: true } }
	else action = { click_element_by_index: { index: mode === 'numeric' ? hit[1] : Number(hit[1]) } }
	const args = { evaluation_previous_goal: '测试', memory: '测试', next_goal: '下一步', action }
	const call = {
		id: 'call_' + round,
		type: 'function',
		function: {
			name: 'AgentOutput',
			arguments:
				mode === 'malformed' && round === 1
					? '{"action":{"click_element_by_index":"index":2},"memory":"fixture-private-marker"}'
					: JSON.stringify(args),
		},
	}
	return {
		choices: [
			{
				index: 0,
				finish_reason: 'tool_calls',
				message: { role: 'assistant', content: null, tool_calls: [call] },
			},
		],
		usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 },
	}
}

async function run(browser, mode) {
	const ctx = await browser.newContext({
		locale: 'zh-CN',
		viewport: { width: 400, height: 760 },
		serviceWorkers: 'block',
	})
	const current = {
		id: 81,
		windowId: 12,
		title: 'Task source',
		active: true,
		pinned: mode === 'pinned',
		status: 'complete',
		url: 'https://app.test/start',
	}
	const tabs = [
		{ ...current, id: 50, windowId: 7, title: 'Other window', url: 'https://decoy.test/' },
		{ ...current, id: 66, active: false, title: 'Never touch', url: 'https://inactive.test/' },
		current,
	]
	const settings = {
		PageAgentExtUserAuthToken: 'fake-only',
		llmConfig: { baseURL: 'https://llm.test/v1', model: 'fake' },
		advancedConfig: { maxSteps: 11 },
	}
	const errors = [],
		calls = [],
		relays = [],
		injections = [],
		reads = [],
		groups = []
	let connected = mode !== 'missing' && mode !== 'reconnect'
	const [bg, main, ui] = await Promise.all([ctx.newPage(), ctx.newPage(), ctx.newPage()])
	const pages = [bg, main, ui]
	const runContent = async () => {
		for (const file of content) await main.addScriptTag({ path: resolve(root, file) })
		connected = true
	}
	try {
		ctx.setDefaultTimeout(12000)
		for (const page of pages) page.on('pageerror', (e) => errors.push(String(e)))
		await ctx.route('**/*', (route) => {
			const req = route.request(),
				url = new URL(req.url())
			if (url.href === current.url)
				return route.fulfill({
					contentType: 'text/html; charset=UTF-8',
					body: `<!doctype html><meta charset=utf-8><title>Task source</title>
     <p>UNIQUE_ACTIVE_8Z</p><button onclick="window.hits=(window.hits||0)+1;document.querySelector('output').textContent='RESULT_93CZ'">测试按钮</button><output>初始</output>`,
				})
			if (url.href === workerURL)
				return route.fulfill({ contentType: 'text/html', body: '<title>Background host</title>' })
			if (
				url.origin === 'https://panel.test' &&
				/^\/(?:sidepanel\.html|(?:assets|chunks)\/[\w.-]+)$/.test(url.pathname)
			)
				return route.fulfill({ path: resolve(root, url.pathname.slice(1)) })
			if (url.href !== 'https://llm.test/v1/chat/completions') {
				errors.push('Blocked unexpected request: ' + url.host)
				return route.abort()
			}
			const headers = {
				'Access-Control-Allow-Origin': '*',
				'Access-Control-Allow-Headers': '*',
				'Access-Control-Allow-Methods': 'POST,OPTIONS',
			}
			if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 })
			const prompt = req.postDataJSON().messages.at(-1).content
			calls.push(prompt)
			return route.fulfill({ headers, json: modelReply(mode, prompt, calls.length) })
		})
		await ctx.exposeBinding('runtimeDispatch', async ({ page }, message) => {
			const sender =
				page === ui
					? { id, url: 'chrome-extension://' + id + '/' + manifest.side_panel.default_path }
					: { id, tab: current, url: current.url, frameId: 0, documentId: 'abc' }
			const reply = await bg.evaluate(deliver, { message, sender })
			if (message.action === 'get_browser_state') reads.push({ message, reply })
			return reply
		})
		await ctx.exposeBinding('relay', async ({ page }, { tabId, message, options }) => {
			relays.push({ viaBackground: page === bg, tabId, message, options })
			if (!connected) throw Error('Could not establish connection. Receiving end does not exist.')
			return main.evaluate(deliver, {
				message,
				sender: { id, url: 'chrome-extension://' + id + '/' + manifest.background.service_worker },
			})
		})
		await ctx.exposeBinding('inject', async ({ page }, request) => {
			injections.push({ viaBackground: page === bg, request })
			if (mode !== 'reconnect' || connected) throw Error('Unexpected injection')
			// Never run arbitrary supplied code or paths. Load only the manifest content bundle.
			await runContent()
			return [{ frameId: 0, documentId: 'abc' }]
		})
		await ctx.exposeBinding('groupTabs', (_, args) => {
			groups.push(args)
			return 23
		})
		await ctx.exposeBinding('localRead', (_, keys) => {
			if (keys == null) return settings
			return Object.fromEntries(
				(Array.isArray(keys) ? keys : [keys])
					.filter((k) => k in settings)
					.map((k) => [k, settings[k]])
			)
		})
		await ctx.exposeBinding('localWrite', async (_, values) => {
			const changes = {}
			for (const [k, v] of Object.entries(values)) {
				if (settings[k] !== v) changes[k] = { oldValue: settings[k], newValue: v }
				settings[k] = v
			}
			if (Object.keys(changes).length)
				await Promise.all(
					pages
						.filter((p) => p.url() !== 'about:blank')
						.map((p) =>
							p.evaluate((diff) => {
								for (const f of chrome.storage.onChanged.listeners) f(diff, 'local')
							}, changes)
						)
				)
		})
		// Install synchronously in a single script. Playwright does not order separate init scripts.
		const configure = ({ windowId, manifest, injectable }) => {
			const noop = async () => {}
			chrome.windows.getCurrent = async () => ({ id: windowId })
			chrome.tabs.group = (args) => window.groupTabs(args)
			chrome.tabGroups = { update: noop }
			chrome.sidePanel = { setPanelBehavior: noop }
			chrome.runtime.getManifest = () => manifest
			chrome.runtime.onMessageExternal = { addListener() {} }
			chrome.runtime.sendMessage = (msg) => window.runtimeDispatch(msg)
			chrome.storage.local.get = (keys) => window.localRead(keys)
			chrome.storage.local.set = (values) => window.localWrite(values)
			if (injectable) chrome.scripting = { executeScript: (request) => window.inject(request) }
		}
		await ctx.addInitScript({
			content: `(${installMocks})(${JSON.stringify({ tabs, extensionId: id })});(${configure})(${JSON.stringify({ windowId: current.windowId, manifest, injectable: mode !== 'missing' })})`,
		})
		await bg.goto(workerURL)
		await bg.addScriptTag({ path: resolve(root, manifest.background.service_worker) })
		await main.goto(current.url)
		if (connected) await runContent()
		await ui.goto(panelURL)
		const button = (name) => ui.getByRole('button', { name, exact: true })
		await button('设置').waitFor()
		await ui.locator('textarea').fill('请在当前标签页点击「测试按钮」，告诉我结果')
		await button('发送').click()
		await button('修改指令').waitFor({ timeout: 30000 })
		const clicks = relays.filter((r) => r.message.action === 'click_element')
		const hits = await main.evaluate(() => window.hits ?? 0)
		const stateReads = relays.filter((r) => r.message.action === 'get_browser_state')
		const transcript = await ui.locator('main').innerText()
		assert.deepEqual(errors, [])
		assert.ok(relays.every((r) => r.viaBackground && r.tabId === current.id))
		assert.ok(
			calls.every(
				(t) =>
					t.includes('UNIQUE_ACTIVE_8Z') &&
					t.includes(current.url) &&
					!t.includes('decoy.test') &&
					!t.includes('inactive.test') &&
					!t.includes('NaN seconds')
			)
		)
		assert.equal(injections.length, mode === 'reconnect' ? 1 : 0)
		if (mode === 'reconnect') {
			assert.deepEqual(injections[0], {
				viaBackground: true,
				request: { target: { tabId: current.id, frameIds: [0] }, files: content },
			})
			assert.equal(reads[0].message.expectedWindowId, current.windowId)
			assert.equal(reads[0].message.expectedUrl, current.url)
			assert.deepEqual(stateReads[0].options, { frameId: 0 })
			assert.deepEqual(stateReads[1].options, { documentId: 'abc' })
			assert.equal(stateReads.length, 3)
		}
		if (mode === 'pinned') assert.equal(groups.length, 0)
		assert.ok(!relays.some((r) => r.message.action === 'get_last_update_time'))
		if (['normal', 'pinned', 'reconnect', 'numeric', 'malformed'].includes(mode)) {
			assert.equal(calls.length, mode === 'malformed' ? 3 : 2)
			if (mode === 'malformed') {
				assert.equal(calls[0], calls[1])
				assert.ok(
					!transcript.includes('fixture-private-marker') && !transcript.includes('TypeError')
				)
				assert.ok(transcript.includes('JSON'))
			}
			assert.equal(reads.length, 2)
			assert.ok(!calls[0].includes('RESULT_93CZ') && calls.at(-1).includes('RESULT_93CZ'))
			assert.equal(clicks.length, 1)
			assert.equal(hits, 1)
			assert.equal(await main.locator('output').innerText(), 'RESULT_93CZ')
			assert.ok(transcript.includes(answer))
		} else {
			assert.equal(clicks.length, 0)
			assert.equal(hits, 0)
			if (mode === 'missing') {
				assert.equal(calls.length, 0)
				assert.equal(stateReads.length, 1)
				assert.ok(transcript.includes('刷新'))
			} else if (mode === 'wait') {
				assert.equal(calls.length, 3)
				assert.ok(transcript.includes('已停止'))
			} else {
				assert.ok(calls.length > 0 && calls.length <= 3)
				assert.ok(!relays.some((r) => r.message.action === 'get_last_update_time'))
				assert.ok(!transcript.includes('等待页面更新'))
			}
		}
		console.log('PASS', mode, {
			modelRequests: calls.length,
			stateReads: stateReads.length,
			injections: injections.length,
			hits,
		})
	} catch (error) {
		console.error(
			'FAIL',
			mode,
			{ errors, calls: calls.length, relays: relays.map((r) => r.message.action), injections },
			(await ui.locator('body').innerText()).slice(0, 500)
		)
		throw error
	} finally {
		await ctx.close()
	}
}
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
})
try {
	for (const mode of selected === 'all' ? modes : [selected]) await run(browser, mode)
} finally {
	await browser.close()
}
