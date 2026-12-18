// Disposable, offline Chromium fixture. No extensions are installed. The compiled
// worker and content script own the retry and targeting decisions. The debugger
// adapter can deliver only mouse input to this script's own test page.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { installMocks } from '../bench-extension/mock.mjs'
import { cases as display } from './display.mjs'
import { cases as forms } from './forms.mjs'
import { cases as pickers } from './pickers.mjs'
import { checkResolution, mountResolution, resolutionCases } from './resolution.mjs'
import { cases as reveal } from './reveal.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = process.argv[2]
	? resolve(process.argv[2])
	: fileURLToPath(new URL('../../packages/extension/.output/chrome-mv3/', import.meta.url))
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'))
const content = manifest.content_scripts[0].js
	.map((file) => readFileSync(resolve(root, file), 'utf8'))
	.join('\n;\n')
// Explicit MASK=0 and MASK=1 add paired two-step hover tests. Omitting MASK
// preserves the original one-action smoke suite and its trial counts.
assert.ok([undefined, '0', '1'].includes(process.env.MASK), 'MASK must be 0 or 1')
const mask = process.env.MASK === '1'
const interrupt = process.env.MASK_INTERRUPT === '1'
const resolution = process.env.RESOLUTION === '1'
assert.ok(!resolution || !interrupt, 'Run RESOLUTION and MASK_INTERRUPT separately')
assert.ok(!interrupt || mask, 'MASK_INTERRUPT=1 requires MASK=1')
const deps = process.env.ANTD_DEPS
const version = deps && JSON.parse(readFileSync(resolve(deps, 'antd/package.json'), 'utf8')).version
const major = Number(version?.split('.')[0])
const id = 'a'.repeat(32)
const extension = 'chrome-extension://' + id + '/'
const url = 'http://127.0.0.1/fixture'
const documentId = 'fixture-document'
const tab = { id: 31, windowId: 8, url, active: true, status: 'complete', title: 'Local test' }
const config = { extensionId: id, tabs: [tab] }

// The count is the number of untrusted mouseovers expected before any press.
// "stopped" permits a native move but forbids a press on the changed target.
const cases = {
	visible: { overs: 1, outcome: 'synthetic' },
	js: { overs: 2, outcome: 'synthetic' },
	disabled: { overs: 0, outcome: 'blocked' },
	covered: { overs: 0, outcome: 'blocked' },
	replace: { overs: 2, outcome: 'blocked' },
	recycled: { overs: 2, outcome: 'blocked' },
	navigation: { overs: 2, outcome: 'blocked' },
	inactive: { overs: 3, outcome: 'denied' },
	unfocused: { overs: 3, outcome: 'denied' },
	optout: { overs: 3, outcome: 'denied' },
	css: { overs: 3, outcome: 'native' },
	hover: { overs: 3, outcome: 'hover' },
	permanent: { overs: 3, outcome: 'stopped' },
	'replace-on-move': { overs: 3, outcome: 'stopped' },
	'disable-on-move': { overs: 3, outcome: 'stopped' },
}
if (interrupt) cases['mask-interrupt'] = { overs: 3, outcome: 'hover' }
if (deps) {
	cases.upload = { suite: forms, key: 'upload-remove', overs: 3, outcome: 'native' }
	cases.image = {
		suite: display,
		key: major === 6 ? 'image-preview' : 'image-preview-mask',
		overs: 3,
		outcome: 'native',
	}
	if (process.env.MASK !== undefined) {
		cases['select-clear'] = { suite: pickers, twoSteps: true }
		cases['input-number-reveal'] = { suite: reveal, twoSteps: true }
	}
}

function deliver({ message, sender }) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(Error('No reply to ' + message.type)), 10000)
		const reply = (value) => {
			clearTimeout(timer)
			resolve(value)
		}
		for (const listener of chrome.runtime.onMessage.listeners) {
			const result = listener(message, sender, reply)
			if (result?.then) result.then(reply, reject)
		}
	})
}

function setupContent() {
	const pending = new Map()
	let seq = 0
	chrome.runtime.sendMessage = (message) =>
		new Promise((resolve) => {
			pending.set(++seq, resolve)
			window.requestFromContent(JSON.stringify({ seq, message }))
		})
	window.replyFromWorker = (key, value) => {
		pending.get(key)(value)
		pending.delete(key)
	}
}

// Drive the same storage observer as the panel. Do not change the mask DOM,
// bypass hit testing or invoke the controller directly.
function startHeartbeat(tabId) {
	const beat = () => {
		const values = { currentTabId: tabId, isAgentRunning: true, agentHeartbeat: Date.now() }
		chrome.storage.local.set(values)
		const changes = Object.fromEntries(
			Object.entries(values).map(([key, newValue]) => [key, { newValue }])
		)
		for (const cb of chrome.storage.onChanged.listeners) cb(changes, 'local')
	}
	beat()
	setInterval(beat, 500)
}

function maskActive() {
	const el = document.querySelector('#page-agent-runtime_simulator-mask')
	// This point is inside the fixture's control area, not an arbitrary corner.
	return (
		!!el &&
		el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
		getComputedStyle(el).pointerEvents === 'auto' &&
		el.contains(document.elementFromPoint(150, 120))
	)
}

async function bridge(ctx, page, log) {
	const bg = await ctx.newPage()
	const panel = await ctx.newPage()
	const cdp = await ctx.newCDPSession(page)
	let contextId
	let mouse
	const run = async (expression) => {
		const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
			contextId,
			expression,
			awaitPromise: true,
			returnByValue: true,
		})
		if (exceptionDetails)
			throw Error(exceptionDetails.exception?.description || exceptionDetails.text)
		return result.value
	}
	const current = () => ({
		...tab,
		url: page.url(),
		active: log.kind !== 'inactive' || !log.requests.length,
	})
	const send = (message, sender) => bg.evaluate(deliver, { message, sender })
	await cdp.send('Runtime.enable')
	await cdp.send('Runtime.addBinding', {
		name: 'requestFromContent',
		executionContextName: 'fixture-content',
	})
	cdp.on('Runtime.bindingCalled', async (event) => {
		if (event.name !== 'requestFromContent' || event.executionContextId !== contextId) return
		const { seq, message } = JSON.parse(event.payload)
		if (message.type === 'NATIVE_MOUSE') {
			log.requests.push(message.failures)
			if (resolution) {
				log.requestKeys = Object.keys(message).sort()
				log.atRequest = await page.evaluate(() => window.observation.overs)
			}
		}
		const reply = await send(message, {
			id,
			tab: current(),
			url: page.url(),
			frameId: 0,
			documentId,
		})
		await run('window.replyFromWorker(' + seq + ',' + JSON.stringify(reply) + ')')
	})
	await bg.goto('http://127.0.0.1/background.html')
	await bg.evaluate(installMocks, config)
	await bg.exposeFunction('currentTab', current)
	await bg.exposeFunction('currentWindow', () => ({
		id: tab.windowId,
		focused: log.kind !== 'unfocused',
	}))
	await bg.exposeFunction('relay', async ({ tabId, message, options }) => {
		assert.equal(tabId, tab.id)
		if (message.type === 'NATIVE_MOUSE_CHECK') {
			assert.deepEqual(options, { documentId })
			log.checks.push(message.stage)
		}
		const sender = { id, url: extension + manifest.background.service_worker }
		return run('(' + deliver + ')(' + JSON.stringify({ message, sender }) + ')')
	})
	await bg.exposeFunction('mouseOperation', async (op, target, method, params) => {
		assert.deepEqual(target, { tabId: tab.id })
		log.commands.push(op === 'command' ? params.type : op)
		if (op === 'attach') {
			assert.equal(mouse, undefined)
			mouse = await ctx.newCDPSession(page)
		} else if (op === 'detach') {
			await mouse.detach()
			mouse = undefined
		} else {
			assert.equal(method, 'Input.dispatchMouseEvent')
			assert.ok(['mouseMoved', 'mousePressed', 'mouseReleased'].includes(params.type))
			if (interrupt && params.type === 'mouseMoved') log.point = { x: params.x, y: params.y }
			return mouse.send(method, params)
		}
	})
	await bg.evaluate(() => {
		chrome.tabs.get = window.currentTab
		chrome.windows.get = window.currentWindow
		chrome.windows.onFocusChanged = { addListener() {}, removeListener() {} }
		chrome.runtime.onMessageExternal = { addListener() {} }
		chrome.sidePanel = { setPanelBehavior: async () => {} }
		chrome.debugger = {
			attach: (target) => window.mouseOperation('attach', target),
			detach: (target) => window.mouseOperation('detach', target),
			sendCommand: (...args) => window.mouseOperation('command', ...args),
		}
	})
	await bg.addScriptTag({ path: resolve(root, manifest.background.service_worker) })
	await panel.exposeFunction('fromPanel', (message) =>
		send(message, { id, url: extension + 'sidepanel.html' })
	)
	await panel.addInitScript({
		content:
			'(' +
			installMocks +
			')(' +
			JSON.stringify(config) +
			');chrome.runtime.sendMessage=window.fromPanel;',
	})
	await panel.goto('http://127.0.0.1/sidepanel.html')
	return {
		async connect() {
			await bg.evaluate(
				(optOut) =>
					optOut
						? chrome.storage.local.set({ nativeMouseEnabled: false })
						: chrome.storage.local.remove('nativeMouseEnabled'),
				log.kind === 'optout'
			)
			const { frameTree } = await cdp.send('Page.getFrameTree')
			;({ executionContextId: contextId } = await cdp.send('Page.createIsolatedWorld', {
				frameId: frameTree.frame.id,
				worldName: 'fixture-content',
			}))
			await run('(' + installMocks + ')(' + JSON.stringify(config) + ');(' + setupContent + ')()')
			if (mask) await run('(' + startHeartbeat + ')(' + tab.id + ')')
			await run(content)
			if (mask) await page.waitForFunction(maskActive, null, { timeout: 2500 })
		},
		send: (action, options = {}) =>
			panel.evaluate((message) => chrome.runtime.sendMessage(message), {
				type: 'PAGE_CONTROL',
				action,
				payload: [],
				targetTabId: tab.id,
				expectedWindowId: tab.windowId,
				expectedUrl: tab.url,
				...options,
			}),
	}
}

function capture({ kind, selector }) {
	const target = document.querySelector(selector)
	if (!target) throw Error('Missing ' + selector)
	window.events = []
	let hovers = 0
	for (const type of ['mouseover', 'pointerdown', 'click']) {
		document.addEventListener(
			type,
			(e) => {
				const same = target.contains(e.target)
				if (!same && type === 'mouseover') return
				window.events.push([type, e.isTrusted, same])
				if (type !== 'mouseover') return
				const second = !e.isTrusted && ++hovers === 2
				if (second && kind === 'js') target.className = ''
				if (second && kind === 'recycled') target.textContent = 'Different record'
				if (e.isTrusted && kind === 'disable-on-move') target.disabled = true
				if (second && kind === 'navigation') history.replaceState(null, '', '/other')
				if ((second && kind === 'replace') || (e.isTrusted && kind === 'replace-on-move')) {
					target.replaceWith(target.cloneNode(true))
				}
			},
			true
		)
	}
}

async function mount(page, kind) {
	await page.goto(url)
	await page.bringToFront()
	await page.mouse.move(5, 5)
	if (resolution) return page.evaluate(mountResolution, resolutionCases[kind])
	let selector = '#target'
	const { suite, key = kind } = cases[kind]
	if (suite) {
		for (const file of [
			'react/umd/react.production.min.js',
			'react-dom/umd/react-dom.production.min.js',
			major === 4 ? 'moment/min/moment.min.js' : 'dayjs/dayjs.min.js',
			'antd/dist/antd.min.js',
		]) {
			await page.addScriptTag({ path: resolve(deps, file) })
		}
		if (major === 4) await page.addStyleTag({ path: resolve(deps, 'antd/dist/antd.min.css') })
		selector = await page.evaluate(`(()=>{
			window.effects=[]
			const test=window.test=(${suite})({h:React.createElement,A:antd,React,major:${major},emit:v=>window.effects.push(v)})['${key}']
			const app=ReactDOM.createRoot(document.querySelector('#app'))
			ReactDOM.flushSync(()=>app.render(test.render()))
			return test.steps.at(-1)
		})()`)
		await page.locator(selector).waitFor()
		await page.waitForFunction(
			() => !document.getAnimations().some((a) => a.playState === 'running')
		)
	} else {
		await page.evaluate((kind) => {
			const button = document.createElement('button')
			button.id = 'target'
			button.textContent = 'Action'
			if (kind === 'permanent') button.style.opacity = '0'
			else if (kind !== 'visible') button.className = 'reveal'
			document.querySelector('#app').append(button)
			if (kind === 'mask-interrupt') {
				window.effects = []
				for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
					button.addEventListener(type, () => window.effects.push(type))
				}
				// Observe the test input before the mask's capture listener runs.
				window.addEventListener(
					'pointerdown',
					(e) => {
						window.userPress = { trusted: e.isTrusted, overButton: e.target === button }
					},
					{ capture: true, once: true }
				)
			}
		}, kind)
	}
	await page.evaluate(capture, { kind, selector })
}

async function twoSteps(page, api, log, state) {
	const select = log.kind === 'select-clear'
	const trigger = select
		? /\[(\d+)\]<div[^>]*data-hover-reveals="clear"/
		: /\[(\d+)\]<input[^>]*role=spinbutton/
	const action = select
		? /\[(\d+)\]<[^>]*(?:data-control="clear"|aria-label=Clear)/
		: /\[(\d+)\]<[^>]*aria-label=Increase Value/
	log.before = state.content
	const first = Number(state.content.match(trigger)?.[1])
	assert.ok(state.snapshotId && state.indexes.includes(first), 'Missing hover trigger')
	log.hover = await api.send('hover_element', { payload: [first], snapshotId: state.snapshotId })
	assert.equal(log.hover.success, true)
	assert.equal(log.hover.nativeMouse, true)
	assert.deepEqual(log.requests, [3])
	assert.deepEqual(log.commands, ['attach', 'mouseMoved', 'detach'])

	// Let the overlay reclaim the pointer and the component finish its exit
	// transition. An immediate snapshot can still see a fading hover control.
	await page.waitForTimeout(300)
	log.maskAfterHover = await page.evaluate(maskActive)
	assert.equal(
		await page.evaluate(() =>
			window.events.some(([type]) => type === 'pointerdown' || type === 'click')
		),
		false
	)
	const fresh = await api.send('get_browser_state')
	log.after = fresh.content
	assert.ok(fresh.snapshotId && fresh.snapshotId !== state.snapshotId)
	const index = Number(fresh.content.match(action)?.[1])
	assert.ok(fresh.indexes.includes(index), 'Missing index after hover')
	log.clicked = await api.send('click_element', {
		payload: [index],
		snapshotId: fresh.snapshotId,
		fastClicks: log.mode === 'fast',
	})
	log.maskAfterClick = await page.evaluate(maskActive)
	log.events = await page.evaluate(() => window.events)
	log.effects = await page.evaluate(() => window.effects)
	assert.equal(log.maskAfterClick, mask, 'Mask did not restore hit testing after click')
	assert.equal(log.clicked.success, true)
	assert.deepEqual(
		log.events.filter(([type]) => type !== 'mouseover').map(([type, , same]) => [type, same]),
		[
			['pointerdown', true],
			['click', true],
		]
	)
	assert.equal(await page.evaluate(() => window.test.verify()), true)
	assert.deepEqual(log.effects, select ? ['cleared'] : ['4'])
}

// MASK=1 MASK_INTERRUPT=1 runs this independent control without an AntD bundle.
// Use a real pointer click while the button still owns CSS :hover.
async function interruptHover(page, log) {
	await page.waitForTimeout(300)
	const { x, y } = log.point
	const ready = await page.evaluate(({ x, y }) => {
		const button = document.querySelector('#target')
		return (
			button.matches(':hover') &&
			button.checkVisibility({ checkOpacity: true }) &&
			document.elementFromPoint(x, y) === button
		)
	}, log.point)
	assert.ok(ready, 'Native hover was lost before the interruption')
	await page.mouse.click(x, y)
	const result = await page.evaluate(({ x, y }) => {
		const overlay = document.querySelector('#page-agent-runtime_simulator-mask')
		return {
			userPress: window.userPress,
			effects: window.effects,
			maskRestored: !!overlay?.contains(document.elementFromPoint(x, y)),
		}
	}, log.point)
	Object.assign(log, result)
	assert.deepEqual(result.userPress, { trusted: true, overButton: true })
	assert.deepEqual(result.effects, [])
	assert.equal(result.maskRestored, true)
	assert.equal(await page.evaluate(maskActive), true)
}

async function trial(page, api, log, kind, mode) {
	Object.assign(log, { kind, mode, mask, commands: [], requests: [], checks: [] })
	await mount(page, kind)
	await api.connect()
	const state = await api.send('get_browser_state')
	if (resolution) {
		await checkResolution(page, api, log, state)
		if (mask) assert.equal(await page.evaluate(maskActive), true)
		return
	}
	if (cases[kind].twoSteps) return twoSteps(page, api, log, state)
	const index = Number(
		state.content?.match(kind === 'image' ? /\[(\d+)\]<div\b/ : /\[(\d+)\]<button\b/)?.[1]
	)
	assert.ok(state.snapshotId && state.indexes.includes(index), state.error || state.content)
	// Change the UI only after the extension has captured the original control.
	await page.evaluate((kind) => {
		if (kind === 'disabled') document.querySelector('#target').disabled = true
		if (kind === 'covered') {
			const cover = document.createElement('div')
			cover.style.cssText = 'position:fixed;inset:0;background:white;z-index:1000'
			document.body.append(cover)
		}
	}, kind)
	const action = cases[kind].outcome === 'hover' ? 'hover_element' : 'click_element'
	const reply = await api.send(action, {
		payload: [index],
		snapshotId: state.snapshotId,
		fastClicks: mode === 'fast',
	})
	const events = await page.evaluate(() => window.events)
	Object.assign(log, { events, success: reply?.success })
	if (mask) {
		log.maskAfterAction = await page.evaluate(maskActive)
		assert.equal(log.maskAfterAction, true)
	}
	if (!reply?.success) log.error = reply?.error || reply?.message
	const { overs, outcome } = cases[kind]
	const click = outcome === 'native'
	const move = click || outcome === 'hover' || outcome === 'stopped'
	const request = move || outcome === 'denied'
	assert.equal(reply?.success, click || outcome === 'hover' || outcome === 'synthetic', log.error)
	assert.deepEqual(log.requests, request ? [3] : [])
	assert.deepEqual(log.checks, move ? ['move', 'press'] : [])
	assert.deepEqual(
		log.commands,
		move
			? ['attach', 'mouseMoved', ...(click ? ['mousePressed', 'mouseReleased'] : []), 'detach']
			: []
	)
	// [type, isTrusted, belongs to the original target]. Count all presses, even
	// those on unrelated nodes, so a replacement or duplicate click always fails.
	const expected = Array.from({ length: overs }, () => ['mouseover', false, true])
	if (move) expected.push(['mouseover', true, true])
	if (click || outcome === 'synthetic')
		expected.push(['pointerdown', click, true], ['click', click, true])
	assert.deepEqual(events, expected)
	if (request) {
		assert.equal(reply.nativeMouse, kind !== 'optout')
		assert.equal(reply.failures, 3)
		if (kind === 'optout') {
			assert.equal(reply.uncertain, false)
			assert.match(reply.message, /fallback is off.*No press was sent/)
		}
	}
	if (interrupt) await interruptHover(page, log)
	if (kind === 'image' || kind === 'upload') {
		await page.waitForFunction(() => window.test.verify(), null, { timeout: 2500 })
		assert.equal(
			await page.evaluate(
				() => JSON.stringify(window.test.expected) === JSON.stringify(window.effects)
			),
			true
		)
	}
}

const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
	args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
	const ctx = await browser.newContext({
		serviceWorkers: 'block',
		viewport: { width: 1100, height: 820 },
	})
	const page = await ctx.newPage()
	await ctx.route('**/*', (route) => {
		const request = new URL(route.request().url())
		if (request.origin !== 'http://127.0.0.1') return route.abort()
		if (/^\/(sidepanel\.html|(?:chunks|assets)\/[\w.-]+)$/.test(request.pathname))
			return route.fulfill({ path: resolve(root, request.pathname.slice(1)) })
		return route.fulfill({
			contentType: 'text/html',
			body: '<!doctype html><style>#app{margin:110px;width:500px}.reveal:not(:hover){opacity:0}</style><div id="app"></div>',
		})
	})
	const log = {}
	const api = await bridge(ctx, page, log)
	const filter = interrupt ? /^mask-interrupt$/ : new RegExp(process.env.CASE || '.')
	const modes = (process.env.MODES || 'normal,fast').split(',')
	assert.ok(modes.every((mode) => mode === 'normal' || mode === 'fast'))
	let trials = 0
	console.error(
		JSON.stringify({
			chromium: browser.version(),
			version,
			bridge: 'simulated extension APIs, real Chromium mouse input',
		})
	)
	for (const kind of Object.keys(resolution ? resolutionCases : cases)) {
		if (!filter.test(kind)) continue
		for (const mode of modes) {
			for (const key of Object.keys(log)) delete log[key]
			try {
				await trial(page, api, log, kind, mode)
				log.status = 'pass'
			} catch (error) {
				log.status = 'fail'
				log.failure = error.message
				process.exitCode = 1
			}
			console.log(JSON.stringify(log))
			trials++
		}
	}
	assert.ok(trials, 'No matching tests')
} finally {
	await browser.close()
}
