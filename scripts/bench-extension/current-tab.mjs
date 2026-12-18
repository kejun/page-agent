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
	'forged',
	'mixed',
	'hover',
	'copy',
	'scroll',
	'save',
	'cycle',
	'invalid',
	'recover',
	'route',
	'route-race',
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
const answer = 'RESULT_93CZ'
const fabricated = 'NEVER_OBSERVED_6820'
const localOnly = 'LOCAL_CLIPBOARD_76193'
const note = 'TEST_PROFILE_INSTRUCTIONS'
const promptSource = readFileSync(
	new URL('../../packages/extension/src/agent/system_prompt.md', import.meta.url),
	'utf8'
).trim()
const localizedPrompt = promptSource.replace(
	'Default working language: **English**',
	'Default working language: **中文**'
)
assert.notEqual(localizedPrompt, promptSource, 'Missing default language in extension prompt')

function checkRequest(body, mode) {
	assert.deepEqual(
		body.messages.map((m) => m.role),
		['system', 'user']
	)
	const [system, user] = body.messages
	assert.ok(
		system.content.trim() === localizedPrompt,
		'Compiled system prompt differs from the Chinese extension prompt'
	)
	assert.equal(
		user.content.includes(`<system_instructions>\n${note}\n</system_instructions>`),
		mode === 'pinned'
	)
	assert.equal(body.tools.length, 1)
	const tool = body.tools[0].function
	assert.equal(tool.name, 'AgentOutput')
	assert.deepEqual(tool.parameters.required, ['action'])
	assert.equal(body.tool_choice.function.name, tool.name)
}

function fixture(mode) {
	if (mode === 'scroll')
		return `<!doctype html><meta charset=utf-8><title>Task source</title>
			<div role="dialog" style="width:330px;margin:24px">
				<p>UNIQUE_ACTIVE_8Z</p>
				<div id="pane" style="height:300px;overflow:auto">
					<div style="height:478px;position:relative">
						<button aria-expanded="true" onclick="window.hits=(window.hits||0)+1">详情</button>
						<span>项目编号</span><button onclick="window.hits=(window.hits||0)+1">复制</button>
						<div style="position:absolute;top:400px">${answer}</div>
					</div>
				</div>
			</div>`
	if (mode === 'cycle')
		return `<!doctype html><meta charset=utf-8><title>Task source</title>
			<p>UNIQUE_ACTIVE_8Z</p>
			<div role="dialog">
				<button aria-expanded="true" onclick="
					window.hits=(window.hits||0)+1
					this.setAttribute('aria-expanded', this.getAttribute('aria-expanded') !== 'true')
				">详情</button>
				<button onclick="
					window.hits=(window.hits||0)+1
					document.querySelector('output').textContent='${answer}'
				">查看编号</button>
				<output>初始</output>
			</div>`
	const label = mode === 'copy' ? 'Copy' : mode === 'save' ? '保存草稿' : '测试按钮'
	const result = mode === 'save' ? '保存失败' : answer
	const effect =
		mode === 'forged'
			? 'onmouseover="this.style.opacity=0"'
			: mode === 'hover'
				? `onmouseenter="document.querySelector('output').textContent='${answer}'"`
				: ''
	return `<!doctype html><meta charset=utf-8><title>Task source</title>
		<p>UNIQUE_ACTIVE_8Z</p><button type="button" aria-label="${label}" ${effect}
		onclick="window.hits=(window.hits||0)+1;document.querySelector('output').textContent='${result}'">${label}</button>
		<output>${mode === 'mixed' ? answer : '初始'}</output>`
}

// The test profile uses the extension's real IndexedDB session store.
async function sessions(count) {
	if (!(await indexedDB.databases()).some((info) => info.name === 'page-agent-ext')) return false
	const db = await new Promise((resolve, reject) => {
		const open = indexedDB.open('page-agent-ext')
		open.onsuccess = () => resolve(open.result)
		open.onerror = () => reject(open.error)
	})
	try {
		const records = await new Promise((resolve, reject) => {
			const read = db.transaction('sessions').objectStore('sessions').getAll()
			read.onsuccess = () => resolve(read.result)
			read.onerror = () => reject(read.error)
		})
		return records.length >= count ? records : false
	} finally {
		db.close()
	}
}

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

function snapshot(prompt) {
	return prompt.slice(prompt.lastIndexOf('<browser_state>'))
}

function modelReply(mode, prompt, round) {
	const state = snapshot(prompt)
	const hit = state.match(/\[(\d+)\]\s*<button\b/i)
	let action
	if (mode === 'invalid' || (mode === 'recover' && round === 1)) {
		// Every response in the 11-step budget can request a different, absent control.
		const indexes = Array.from(state.matchAll(/\[(\d+)\](?=<)/g), (match) => Number(match[1]))
		action = { click_element_by_index: { index: Math.max(...indexes) + round } }
	} else if (mode === 'noaction') action = undefined
	else if (mode === 'forged' && round > 1) action = { done: { text: fabricated, success: true } }
	else if (mode === 'mixed')
		action = { done: { text: answer, success: true, evidence: [answer, fabricated] } }
	else if (mode === 'save' && round > 1)
		// A verbatim quote can still contradict the requested outcome.
		action = { done: { text: '保存失败', success: true } }
	else if (state.includes(answer))
		action = { done: { text: answer, success: true, evidence: [answer] } }
	else if (mode === 'scroll') {
		const pane = state.match(/\[(\d+)\]<[^>]*data-scrollable="[^"]*bottom=(\d+)/)
		action =
			pane && round === 1
				? { scroll: { index: Number(pane[1]), down: true, num_pages: 0, pixels: Number(pane[2]) } }
				: { done: { text: 'Missing pane or result', success: false } }
	} else if (mode === 'cycle' && round > 3) {
		const alternative = state.match(/\[(\d+)\]<button\b[^>]*>查看编号/)
		action =
			alternative && round === 4 && prompt.includes('Repeated')
				? { click_element_by_index: { index: Number(alternative[1]) } }
				: { done: { text: 'Missing recovery or result', success: false } }
	} else if (mode === 'wait' || !hit) action = { wait: { seconds: 1 } }
	else if (mode === 'hover') action = { hover_element_by_index: { index: Number(hit[1]) } }
	else action = { click_element_by_index: { index: mode === 'numeric' ? hit[1] : Number(hit[1]) } }
	// Exercise both the minimal action-only envelope and older responses with reflection fields.
	const args = ['normal', 'scroll', 'save', 'cycle'].includes(mode)
		? { action }
		: { evaluation_previous_goal: '测试', memory: '测试', next_goal: '下一步', action }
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
	const routeURL = new URL('/details?view=summary#results', current.url).href
	const routeCase = mode === 'route' || mode === 'route-race'
	const hitsAfterDelivery = []
	const tabs = [
		{ ...current, id: 50, windowId: 7, title: 'Other window', url: 'https://decoy.test/' },
		{ ...current, id: 66, active: false, title: 'Never touch', url: 'https://inactive.test/' },
		current,
	]
	const settings = {
		PageAgentExtUserAuthToken: 'fake-only',
		llmConfig: { baseURL: 'https://llm.test/v1', model: 'fake' },
		advancedConfig: {
			maxSteps: 11,
			fastClicks: ['forged', 'copy', 'hover', 'save', 'cycle'].includes(mode),
			...(mode === 'pinned' && { systemInstruction: note }),
			// Simulate upgrading a profile that previously included every open tab.
			...(mode === 'normal' && { experimentalIncludeAllTabs: true }),
		},
	}
	const errors = [],
		calls = [],
		relays = [],
		injections = [],
		reads = [],
		groups = []
	let connected = mode !== 'missing' && mode !== 'reconnect'
	let clipboardReads = 0
	const renumber = mode === 'cycle' || mode === 'recover'
	let indexOffset = 0
	const [bg, main, ui] = await Promise.all([ctx.newPage(), ctx.newPage(), ctx.newPage()])
	const pages = [bg, main, ui]
	// The DOM has changed routes but Chrome's simulated tabs API still returns the old URL.
	const navigate = () => main.evaluate((url) => history.replaceState(null, '', url), routeURL)
	const runContent = async () => {
		for (const file of content) await main.addScriptTag({ path: resolve(root, file) })
		connected = true
	}
	try {
		ctx.setDefaultTimeout(12000)
		await ctx.exposeBinding('readTestClipboard', () => {
			clipboardReads++
			return localOnly
		})
		await ctx.addInitScript(() => {
			Object.defineProperty(navigator, 'clipboard', {
				value: { readText: () => window.readTestClipboard() },
			})
		})
		for (const page of pages) page.on('pageerror', (e) => errors.push(String(e)))
		await ctx.route('**/*', (route) => {
			const req = route.request(),
				url = new URL(req.url())
			if (req.postData()?.includes(localOnly)) errors.push('Clipboard data in network request')
			if (url.href === current.url)
				return route.fulfill({
					contentType: 'text/html; charset=UTF-8',
					body: fixture(mode),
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
			const body = req.postDataJSON()
			try {
				checkRequest(body, mode)
			} catch (error) {
				errors.push(error.message)
			}
			const prompt = body.messages.at(-1).content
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
			if (mode === 'invalid' && message.action === 'get_browser_state') {
				// Unrelated live updates must not reset the invalid-index budget.
				await main.evaluate((tick) => {
					document.querySelector('output').textContent = 'Activity tick ' + tick
				}, reads.length + 1)
			}
			// Simulate fresh indices without changing any other page content. Translate
			// them back for the real content script. A stale index will not hit the button.
			const dispatch =
				renumber && message.action === 'click_element'
					? { ...message, payload: [message.payload[0] - indexOffset] }
					: message
			const raceClick = mode === 'route-race' && message.action === 'click_element'
			if (raceClick && !hitsAfterDelivery.length) await navigate()
			const reply = await main.evaluate(deliver, {
				message: dispatch,
				sender: { id, url: 'chrome-extension://' + id + '/' + manifest.background.service_worker },
			})
			if (raceClick) hitsAfterDelivery.push(await main.evaluate(() => window.hits ?? 0))
			if (renumber && message.action === 'get_browser_state') {
				indexOffset += 10
				reply.indexes = reply.indexes?.map((id) => id + indexOffset)
				reply.content = reply.content.replace(
					/\[(\d+)\](?=<)/g,
					(_, id) => `[${Number(id) + indexOffset}]`
				)
			}
			return reply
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
		if (mode === 'route') await navigate()
		await ui.goto(panelURL)
		const button = (name) => ui.getByRole('button', { name, exact: true })
		await button('设置').waitFor()
		await button('当前标签页').waitFor()
		const instructions = {
			mixed: '请告诉我页面上显示的值',
			hover: '请悬停在测试按钮上，告诉我显示的值',
			copy: '请点击 Copy 按钮，将结果复制到剪贴板',
			scroll: '查一下当前项目编号',
			save: '请保存当前草稿',
			cycle: '查一下详情里的项目编号',
		}
		const task = ui.getByRole('textbox', { name: '任务指令' })
		await task.fill(instructions[mode] ?? '请在当前标签页点击「测试按钮」，告诉我结果')
		await button('发送').click()
		await button('修改指令').waitFor({ timeout: 30000 })
		const clicks = relays.filter((r) => r.message.action === 'click_element')
		const hits = await main.evaluate(() => window.hits ?? 0)
		const stateReads = relays.filter((r) => r.message.action === 'get_browser_state')
		const transcript = await ui.locator('main').innerText()
		assert.equal(clipboardReads, 0)
		if (mode !== 'copy') assert.equal(await button('读取一次剪贴板').count(), 0)
		assert.deepEqual(errors, [])
		assert.ok(relays.every((r) => r.viaBackground && r.tabId === current.id))
		assert.ok(
			calls.every(
				(t) =>
					t.includes('UNIQUE_ACTIVE_8Z') &&
					(routeCase || t.includes(current.url)) &&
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
		if (mode === 'invalid') {
			assert.equal(calls.length, 2)
			assert.ok(transcript.includes('连续两次无法定位控件'))
			for (const [i, prompt] of calls.entries()) {
				const state = snapshot(prompt)
				assert.ok(state.includes('Activity tick ' + (i + 1)))
				const currentIndex = state.match(/\[(\d+)\]<button/)[1]
				if (i === 0) assert.ok(!state.includes('Valid control indexes:'))
				else {
					assert.ok(state.includes(`Valid control indexes: ${currentIndex}`))
					assert.ok(prompt.includes('❌ Invalid control index'))
				}
			}
			assert.equal(clicks.length, 0)
			assert.equal(hits, 0)
			assert.ok(!transcript.includes('已完成'))
		} else if (mode === 'recover') {
			assert.equal(calls.length, 3)
			assert.equal(reads.length, 3)
			const [initial, refreshed] = calls
				.slice(0, 2)
				.map((prompt) => Number(snapshot(prompt).match(/\[(\d+)\]<button/)[1]))
			assert.notEqual(initial, refreshed)
			assert.ok(calls[1].includes(`❌ Invalid control index [${initial + 1}]`))
			assert.ok(!snapshot(calls[0]).includes('Valid control indexes:'))
			assert.ok(snapshot(calls[1]).includes(`Valid control indexes: ${refreshed}`))
			assert.ok(!snapshot(calls[2]).includes('Valid control indexes:'))
			assert.deepEqual(reads[1].reply.indexes, [refreshed])
			assert.deepEqual(
				clicks.map((r) => r.message.payload[0]),
				[refreshed]
			)
			assert.equal(hits, 1)
			assert.ok(!snapshot(calls[1]).includes(answer) && snapshot(calls[2]).includes(answer))
			assert.ok(transcript.includes(answer) && transcript.includes('已完成'))
		} else if (routeCase) {
			const raced = mode === 'route-race'
			if (raced) {
				assert.deepEqual(hitsAfterDelivery, [0, 1])
				assert.ok(calls[1].includes('❌ Page changed after observation.'))
			}
			assert.equal(calls.length, raced ? 3 : 2)
			assert.equal(reads.length, calls.length)
			for (const [i, prompt] of calls.entries()) {
				const observedURL = raced && i === 0 ? current.url : routeURL
				assert.equal(reads[i].reply.url, observedURL)
				assert.equal(typeof reads[i].reply.snapshotId, 'string')
				assert.ok(!prompt.includes(reads[i].reply.snapshotId))
				assert.ok(!prompt.includes('❌ Invalid control index'))
				const state = snapshot(prompt)
				assert.ok(state.includes(`| ${current.id} | ${observedURL} |`), 'Wrong current tab URL')
				assert.ok(state.includes(`Current Page: [${current.title}](${observedURL})`))
				assert.equal(state.includes(answer), i === calls.length - 1)
			}
			assert.equal(clicks.length, raced ? 2 : 1)
			assert.equal(hits, 1)
			assert.ok(transcript.includes(answer) && transcript.includes('已完成'))
		} else if (mode === 'scroll') {
			assert.equal(calls.length, 2)
			assert.equal(reads.length, 2)
			const before = snapshot(calls[0])
			assert.match(before, /0\.0 pages below/)
			assert.match(before, /aria-expanded=true/)
			assert.match(before, /复制/)
			assert.ok(!before.includes(answer))
			const pane = before.match(/\[(\d+)\]<[^>]*data-scrollable="bottom=178"/)
			assert.ok(pane)
			const scrolls = relays.filter((r) => r.message.action === 'scroll')
			assert.equal(scrolls.length, 1)
			const [payload] = scrolls[0].message.payload
			assert.equal(payload.index, Number(pane[1]))
			assert.equal(payload.pixels, 178)
			assert.equal(payload.numPages, 0)
			assert.equal(clicks.length, 0)
			assert.equal(hits, 0)
			assert.deepEqual(
				await main.evaluate(() => [document.querySelector('#pane').scrollTop, window.scrollY]),
				[178, 0]
			)
			assert.match(snapshot(calls[1]), /data-scrollable="top=178/)
			assert.ok(snapshot(calls[1]).includes(answer))
			assert.ok(transcript.includes(answer) && transcript.includes('已完成'))
			assert.match(transcript, /页面原文见步骤\s*2/)
		} else if (mode === 'save') {
			assert.equal(calls.length, 2)
			assert.equal(reads.length, 2)
			assert.equal(clicks.length, 1)
			assert.equal(hits, 1)
			assert.equal(await main.locator('output').innerText(), '保存失败')
			assert.ok(!snapshot(calls[0]).includes('保存失败'))
			assert.ok(snapshot(calls[1]).includes('保存失败'))
			const [record] = await (await ui.waitForFunction(sessions, 1)).jsonValue()
			const last = record.history.at(-1).action
			assert.equal(last.name, 'done')
			assert.equal(last.input.success, false, 'A failed save cannot complete the task')
			assert.ok(!transcript.includes('已完成'))
		} else if (mode === 'cycle') {
			const states = calls.map(snapshot)
			const toggles = states
				.slice(0, 4)
				.map((s) => s.match(/\[(\d+)\]<button\b[^>]*aria-expanded=(true|false)[^>]*>详情/))
			assert.ok(toggles.every(Boolean))
			assert.deepEqual(
				toggles.slice(0, 3).map((m) => m[2]),
				['true', 'false', 'true']
			)
			assert.notEqual(toggles[0][1], toggles[2][1])
			assert.ok(calls[3]?.includes('❌ Repeated action'), 'Missing repeat warning after A → B → A')
			assert.equal(toggles[3][2], 'true')
			assert.equal(calls.length, 5)
			assert.equal(reads.length, 5)
			const alternate = states[3].match(/\[(\d+)\]<button\b[^>]*>查看编号/)
			assert.ok(alternate)
			assert.deepEqual(
				clicks.map((r) => r.message.payload[0]),
				[Number(toggles[0][1]), Number(toggles[1][1]), Number(alternate[1])]
			)
			assert.equal(hits, 3)
			const [record] = await (await ui.waitForFunction(sessions, 1)).jsonValue()
			const blocked = record.history.find((event) =>
				event.action?.output?.startsWith('❌ Repeated action')
			)
			assert.equal(blocked?.action.input.index, Number(toggles[2][1]))
			assert.ok(states.slice(0, 4).every((s) => !s.includes(answer)))
			assert.ok(states[4].includes(answer))
			assert.ok(transcript.includes(answer) && transcript.includes('已完成'))
		} else if (mode === 'forged' || mode === 'mixed') {
			assert.equal(hits, 0)
			assert.equal(clicks.length, mode === 'forged' ? 1 : 0)
			assert.equal(calls.length, mode === 'forged' ? 2 : 1)
			if (mode === 'forged') assert.match(calls[1], /Failed to click element/)
			else assert.ok(calls[0].includes(answer))
			assert.ok(!calls.some((call) => call.includes(fabricated)))
			assert.ok(!transcript.includes('已完成') && !transcript.includes(fabricated))
			const [record] = await (await ui.waitForFunction(sessions, 1)).jsonValue()
			const last = record.history.at(-1)
			assert.equal(last.action.name, 'done')
			assert.equal(last.action.input.success, false)
			assert.equal(last.action.input.verification, 'missing')
			assert.ok(!last.action.input.text.includes(fabricated))
		} else if (mode === 'copy') {
			assert.equal(hits, 1)
			assert.equal(clicks.length, 1)
			assert.equal(calls.length, 2)
			const read = button('读取一次剪贴板')
			await read.evaluate((el) => el.click())
			assert.equal(clipboardReads, 0)
			await read.click()
			await ui.getByText(localOnly, { exact: true }).waitFor()
			assert.equal(clipboardReads, 1)
			assert.equal(await task.inputValue(), '')
			await button('新任务').click()
			await task.fill('请重新报告当前页面显示的值')
			await button('发送').click()
			await button('修改指令').waitFor()
			assert.equal(calls.length, 3)
			assert.equal(reads.length, 3)
			assert.equal(await main.evaluate(() => window.hits), 1)
			assert.equal(clipboardReads, 1)
			assert.equal(await read.count(), 0)
			assert.ok(!(await ui.locator('main').innerText()).includes(localOnly))
			const records = await (await ui.waitForFunction(sessions, 2)).jsonValue()
			assert.equal(records.length, 2)
			const first = records.find((record) => record.task === instructions.copy)
			const proposal = first.history.at(-1).action.input
			assert.equal(proposal.verification, 'copy')
			assert.equal(proposal.success, false)
			assert.ok(!JSON.stringify([settings, records, relays]).includes(localOnly))
			assert.deepEqual(errors, [])
		} else if (['normal', 'pinned', 'reconnect', 'numeric', 'malformed', 'hover'].includes(mode)) {
			assert.equal(calls.length, mode === 'malformed' ? 3 : 2)
			if (mode === 'malformed') {
				assert.equal(calls[0], calls[1])
				assert.ok(
					!transcript.includes('fixture-private-marker') && !transcript.includes('TypeError')
				)
				assert.ok(transcript.includes('JSON'))
			}
			assert.equal(reads.length, 2)
			assert.ok(!calls[0].includes(answer) && calls.at(-1).includes(answer))
			assert.equal(
				relays.filter((r) => r.message.action === 'hover_element').length,
				mode === 'hover' ? 1 : 0
			)
			assert.equal(clicks.length, mode === 'hover' ? 0 : 1)
			assert.equal(hits, mode === 'hover' ? 0 : 1)
			assert.equal(await main.locator('output').innerText(), answer)
			assert.ok(transcript.includes(answer) && transcript.includes('已完成'))
			assert.match(transcript, /页面原文见步骤\s*2/)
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
			stateReads: relays.filter((r) => r.message.action === 'get_browser_state').length,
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
