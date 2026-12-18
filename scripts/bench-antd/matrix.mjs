import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { installMocks } from '../bench-extension/mock.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const output =
	process.argv[2] ||
	fileURLToPath(new URL('../../packages/extension/.output/chrome-mv3/', import.meta.url))
const deps = process.env.ANTD_DEPS || 'node_modules'
const read = (file) => readFileSync(resolve(deps, file), 'utf8')
const version = JSON.parse(read('antd/package.json')).version
const major = Number(version.split('.')[0])
const url = 'https://app.test/'
const viewport = { width: 1100, height: 820 }
const nativeBridge = process.env.NATIVE_BRIDGE === 'cdp'
assert(!process.env.NATIVE_BRIDGE || nativeBridge, 'Expected NATIVE_BRIDGE=cdp')
const modes = (process.env.MODES || 'pointer,normal,fast').split(',')
assert(modes.every((m) => ['pointer', 'normal', 'fast'].includes(m)))
const focusProbe = process.env.HOLD_INPUT_BLUR === '1'
if (focusProbe) assert.deepEqual(modes, ['normal'], 'Focus experiment requires MODES=normal')
const filter = new RegExp(process.env.CASE || '.')
const suites = (
	process.env.SUITES || 'forms,pickers,display,navigation,overlays,composition,journeys'
).split(',')
const content = readFileSync(resolve(output, 'content-scripts/content.js'), 'utf8')
const libraries = [
	'react/umd/react.production.min.js',
	'react-dom/umd/react-dom.production.min.js',
	major === 4 ? 'moment/min/moment.min.js' : 'dayjs/dayjs.min.js',
	'antd/dist/antd.min.js',
]
	.map(read)
	.join('\n;\n')
const html =
	'<!doctype html><meta charset="utf-8"><title>Form</title><style>' +
	(major === 4 ? read('antd/dist/antd.min.css') : '') +
	'body{margin:0}#app{margin:72px 58px;width:900px}</style><div id="app"></div>'

// The reference mouse and the extension resolve the same rendered target.
function locate({ target, nth = 0, text }) {
	return [...document.querySelectorAll(target)]
		.filter((node) => {
			const box = node.getBoundingClientRect()
			return (
				box.width > 0 &&
				box.height > 0 &&
				node.checkVisibility({ visibilityProperty: true }) &&
				(text === undefined || node.textContent.trim() === text)
			)
		})
		.at(nth)
}

async function ready(step) {
	const deadline = performance.now() + 1800
	let prior
	let settled = 0
	while (performance.now() < deadline) {
		await new Promise((resolve) => requestAnimationFrame(resolve))
		const node = window.locate(step)
		if (!node) {
			settled = 0
			continue
		}
		const { x, y, width, height } = node.getBoundingClientRect()
		const cx = x + width / 2,
			cy = y + height / 2
		if (cx < 0 || cx >= innerWidth || cy < 0 || cy >= innerHeight) continue
		let moving = false
		for (let el = node; el; el = el.parentElement) {
			if (
				el
					.getAnimations()
					.some((a) => a.playState === 'running' && a.effect.getComputedTiming().endTime < 1600)
			)
				moving = true
		}
		const key = [cx, cy, width, height].join(',')
		// rc-motion may install its enter class several frames after mount.
		const hit = document.elementFromPoint(cx, cy)
		if (
			!moving &&
			prior === key &&
			hit &&
			(node.contains(hit) ||
				hit === node.parentElement ||
				node.matches(':disabled') ||
				step.allowCovered)
		) {
			if (++settled >= 4) return { x: cx, y: cy }
		} else settled = 0
		prior = key
	}
	return null
}

// This observer runs only in the isolated test world. Preserve every map write,
// never mark the DOM or manufacture an index, and restore before sending input.
async function exercise(step, fastClicks, trace, nativeToken) {
	const ids = new WeakMap()
	const original = Map.prototype.set
	let state
	try {
		Map.prototype.set = function (key, value) {
			if (value?.isInteractive && value.highlightIndex === key && value.ref instanceof Element)
				ids.set(value.ref, key)
			return original.call(this, key, value)
		}
		state = await window.mock.dispatch({
			type: 'PAGE_CONTROL',
			action: 'get_browser_state',
			payload: [],
		})
	} finally {
		Map.prototype.set = original
	}
	if (!state.snapshotId || !Array.isArray(state.indexes)) throw Error('Missing observation')
	const target = window.locate(step)
	const el = step.via ? target?.closest(step.via) || target?.querySelector(step.via) : target
	if (!el) return { status: 'missing', detail: step.via || step.target }
	const result = trace ? { snapshot: state.content } : {}
	const listed = new Set(
		Array.from(state.content.matchAll(/^\s*\*?\[(\d+)\]</gm), (m) => Number(m[1]))
	)
	// No implicit ancestor fallback, especially not a scrollable column for a row.
	const index = ids.get(el)
	if (state.indexes.includes(index) && listed.has(index)) {
		const action = step.action === 'hover' ? 'hover_element' : 'click_element'
		const command = {
			type: 'PAGE_CONTROL',
			action,
			payload: [index],
			fastClicks: action === 'click_element' && fastClicks,
			snapshotId: state.snapshotId,
		}
		const reply = nativeToken
			? await window.mock.activateToken({ ...command, nativeToken })
			: await window.mock.dispatch(command)
		return {
			...result,
			...(nativeToken && { nativeMouse: reply?.nativeMouse, failures: reply?.failures }),
			held: window.held,
			index,
			via: step.via,
			control: el.localName + '.' + [...el.classList].slice(0, 2).join('.'),
			status: reply?.success ? 'sent' : 'rejected',
			detail: reply?.error || (reply?.success ? undefined : reply?.message),
		}
	}
	return { ...result, status: 'unindexed', detail: step.target }
}

// Only the isolated test world can reach the binding. Never take coordinates,
// action types or a debugger command from an outgoing runtime message.
function installNativeBridge() {
	const runtime = window.chrome.runtime
	const send = runtime.sendMessage.bind(runtime)
	const issued = new Set()
	const denied = { ok: false, error: 'Invalid native mouse request' }
	let active
	window.mock.activateToken = async (message) => {
		if (
			active ||
			message.type !== 'PAGE_CONTROL' ||
			!['click_element', 'hover_element'].includes(message.action) ||
			!message.nativeToken ||
			issued.has(message.nativeToken)
		)
			throw Error('Invalid native mouse grant')
		issued.add(message.nativeToken)
		active = { token: message.nativeToken }
		try {
			return await window.mock.dispatch(message)
		} finally {
			active = undefined
		}
	}
	runtime.sendMessage = async (message, ...rest) => {
		if (message?.type !== 'NATIVE_MOUSE') return send(message, ...rest)
		if (!active || active.used || message.token !== active.token) return denied
		active.used = true
		if (message.failures !== 3 || Object.keys(message).length !== 3) return denied
		return new Promise((resolve) => {
			active.reply = resolve
			window.matrixMouse(active.token)
		})
	}
	window.mock.finishMouse = (token, result) => {
		if (active?.token === token) active.reply(result)
	}
}

// Recheck the content script's own target before and after moving. Hover
// validates the same point as click, but never sends a press.
async function dispatchNative(cdp, evaluate, token, hover, events) {
	async function check(stage) {
		const request = { type: 'NATIVE_MOUSE_CHECK', token, stage }
		const point = await evaluate('window.mock.dispatch(' + JSON.stringify(request) + ')')
		if (point?.ok !== true) throw Error(point?.error || 'Native check failed at ' + stage)
		const { x, y } = point
		assert(Number.isFinite(x) && x >= 0 && x < viewport.width, 'Invalid native x')
		assert(Number.isFinite(y) && y >= 0 && y < viewport.height, 'Invalid native y')
		return { x, y }
	}
	const point = await check('move')
	const mouse = async (type, options) => {
		events.push(type)
		await cdp.send('Input.dispatchMouseEvent', { type, ...point, ...options })
	}
	await mouse('mouseMoved')
	assert.deepEqual(await check('press'), point, 'Native target moved')
	if (!hover) {
		try {
			await mouse('mousePressed', { button: 'left', buttons: 1, clickCount: 1 })
		} finally {
			await mouse('mouseReleased', { button: 'left', buttons: 0, clickCount: 1 })
		}
	}
}

async function withNativeBridge(cdp, contextId, evaluate, step, execute) {
	const token = randomUUID()
	const nativeEvents = []
	const failure = Promise.withResolvers()
	let pending
	let nativeError
	function onBinding({ name, executionContextId, payload }) {
		if (name !== 'matrixMouse' || executionContextId !== contextId || payload !== token || pending)
			return
		pending = dispatchNative(cdp, evaluate, token, step.action === 'hover', nativeEvents)
			.catch((error) => {
				nativeError = error.message
			})
			.then(() => {
				const reply = nativeError
					? { ok: false, uncertain: nativeEvents.includes('mousePressed'), error: nativeError }
					: { ok: true }
				return evaluate(
					'window.mock.finishMouse(' + JSON.stringify(token) + ',' + JSON.stringify(reply) + ')'
				)
			})
			.catch(failure.reject)
	}
	cdp.on('Runtime.bindingCalled', onBinding)
	try {
		const outcome = await Promise.race([execute(step, token), failure.promise])
		return { ...outcome, native: !!pending && !nativeError, nativeEvents, nativeError }
	} finally {
		cdp.off('Runtime.bindingCalled', onBinding)
		await pending
	}
}

// Separate diagnostic only. Change one method in the disposable isolated
// world, leaving page handlers, mouse input and the content bundle intact.
function holdInputBlur() {
	const blur = HTMLElement.prototype.blur
	window.held = 0
	HTMLElement.prototype.blur = function () {
		if (this instanceof HTMLInputElement && this === document.activeElement) {
			window.held++
			return
		}
		return blur.call(this)
	}
}

async function controller(cdp, fast) {
	const { frameTree } = await cdp.send('Page.getFrameTree')
	const { executionContextId: contextId } = await cdp.send('Page.createIsolatedWorld', {
		frameId: frameTree.frame.id,
		worldName: 'matrix-test',
	})
	const evaluate = async (expression) => {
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
	const config = { tabs: [{ id: 1, url, title: 'Form' }], extensionId: 'a'.repeat(32) }
	await evaluate(
		'(' + installMocks + ')(' + JSON.stringify(config) + ');window.locate=(' + locate + ');void 0'
	)
	if (nativeBridge) await evaluate('(' + installNativeBridge + ')()')
	await evaluate(content)
	if (focusProbe) await evaluate('(' + holdInputBlur + ')()')
	const execute = (step, token) => {
		const args = JSON.stringify([step, fast, !!process.env.TRACE, token])
		return evaluate('(' + exercise + ')(...' + args + ')')
	}
	return nativeBridge
		? (step) => withNativeBridge(cdp, contextId, evaluate, step, execute)
		: execute
}

function loadSuite(createCases, major) {
	const { React, antd: A } = window
	window.events = []
	window.clicks = []
	window.timeline = []
	for (const type of ['focusin', 'focusout', 'pointerdown', 'mousedown', 'click']) {
		document.addEventListener(
			type,
			(event) =>
				window.timeline.push([
					Math.round(performance.now()),
					type,
					event.target.localName,
					event.target.getAttribute('class')?.slice(0, 70),
				]),
			true
		)
	}
	document.addEventListener(
		'click',
		(e) =>
			window.clicks.push(e.target.localName + '.' + [...e.target.classList].slice(0, 2).join('.')),
		true
	)
	window.tests = createCases({
		h: React.createElement,
		React,
		A,
		major,
		date: major === 4 ? window.moment : window.dayjs,
		emit: (value) => window.events.push(value),
	})
	return Object.keys(window.tests)
}
async function mount(id) {
	const test = (window.test = window.tests[id])
	const root = window.ReactDOM.createRoot(document.querySelector('#app'))
	window.ReactDOM.flushSync(() => root.render(test.render()))
	await new Promise((resolve) => requestAnimationFrame(resolve))
	await test.setup?.()
	return {
		component: test.component,
		name: test.name,
		steps: test.steps,
		blocked: test.blocked,
		expected: test.expected,
		kind: test.kind,
		covers: test.covers,
		verify: !!test.verify,
	}
}
function matches() {
	const { expected, verify } = window.test
	if (expected && JSON.stringify(expected) !== JSON.stringify(window.events)) return false
	if (!verify) return true
	const outcome = verify()
	if (typeof outcome !== 'boolean') throw Error('Expected synchronous boolean assertion')
	return outcome
}
async function run(page, cdp, row, source) {
	const errors = []
	const log = (e) => errors.push(e.message)
	page.on('pageerror', log)
	try {
		await page.mouse.move(1060, 800)
		await page.goto(url)
		await page.evaluate(source)
		const send = row.mode === 'pointer' ? null : await controller(cdp, row.mode === 'fast')
		const { steps, verify, ...meta } = await page.evaluate(mount, row.id)
		Object.assign(row, meta)
		assert(steps.length && (verify || row.expected), 'Missing assertion')
		assert.deepEqual(await page.evaluate(() => window.events), [], 'Unexpected event before input')
		if (row.blocked) assert.equal(steps.length, 1)
		else if (!row.expected)
			assert.equal(await page.evaluate(matches), false, 'Already satisfied at mount')
		for (const entry of steps) {
			const step = typeof entry === 'string' ? { target: entry } : entry
			const center = await page.evaluate(ready, { ...step, allowCovered: row.blocked })
			if (row.blocked && center)
				await page.evaluate((step) => {
					const node = window.locate(step)
					window.presses = []
					for (const type of ['pointerdown', 'mousedown', 'click'])
						node.addEventListener(type, () => window.presses.push(type), true)
				}, step)
			let result
			if (!center) result = { status: 'missing', detail: step.target }
			else if (send) result = await send(step)
			else {
				if (step.action === 'hover') await page.mouse.move(center.x, center.y)
				else await page.mouse.click(center.x, center.y)
				result = { status: 'sent' }
			}
			row.actions.push({ target: step.target, action: step.action || 'click', ...result })
			if (result.status !== 'sent') {
				row.status = result.status
				break
			}
		}
		if (!row.status && !row.blocked) {
			try {
				await page.waitForFunction(matches, null, { timeout: 1800 })
			} catch (error) {
				if (error.name !== 'TimeoutError') throw error
			}
		}
		await page.waitForTimeout(row.blocked ? 350 : 100)
		const match = await page.evaluate(matches)
		Object.assign(
			row,
			await page.evaluate(() => ({
				events: window.events,
				clicks: window.clicks,
				presses: window.presses,
				timeline: window.timeline,
			}))
		)
		if (!process.env.TRACE) delete row.timeline
		if (row.blocked && !match) row.status = 'unsafe'
		else if (row.blocked && send && (row.presses?.length || !row.status))
			row.status = 'unexpected-dispatch'
		else if (row.blocked && row.status !== 'missing') row.status = 'inert'
		else if (!row.status)
			row.status = match
				? 'pass'
				: row.events.length > (row.expected?.length ?? Infinity)
					? 'extra-events'
					: row.events.length
						? 'wrong-result'
						: 'no-effect'
		if (errors.length) throw Error(errors.join(' | '))
		if (process.env.TRACE && !['pass', 'inert'].includes(row.status))
			row.html = await page.evaluate(() => document.body.innerHTML.slice(0, 9000))
	} catch (error) {
		row.status = 'error'
		row.error = [error.message, ...errors].join(' | ').slice(0, 900)
	} finally {
		page.off('pageerror', log)
	}
}
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
})
try {
	const page = await browser.newPage({
		viewport,
		serviceWorkers: 'block',
	})
	const cdp = await page.context().newCDPSession(page)
	if (nativeBridge) {
		await cdp.send('Runtime.enable')
		await cdp.send('Runtime.addBinding', {
			name: 'matrixMouse',
			executionContextName: 'matrix-test',
		})
	}
	await page.route('**/*', (route) =>
		route.request().url() === url
			? route.fulfill({ contentType: 'text/html', body: html })
			: route.abort()
	)
	await page.addInitScript({
		content:
			'document.addEventListener("DOMContentLoaded",()=>{\n' +
			libraries +
			'\nwindow.locate=(' +
			locate +
			');\n})',
	})
	await page.goto(url)
	console.error(
		JSON.stringify({
			version,
			chromium: browser.version(),
			content: createHash('sha256').update(content).digest('hex'),
			...(await page.evaluate(() => ({
				react: window.React.version,
				components: Object.keys(window.antd),
			}))),
		})
	)
	const ids = new Set()
	const totals = {}
	for (const suite of suites) {
		const { cases } = await import('./' + suite + '.mjs')
		const source = '(' + loadSuite + ')(' + cases + ',' + major + ')'
		for (const id of await page.evaluate(source)) {
			if (!filter.test(id)) continue
			assert(!ids.has(id), 'Duplicate case ' + id)
			ids.add(id)
			for (const mode of modes) {
				const row = {
					version,
					suite,
					id,
					mode,
					actions: [],
					...(nativeBridge && mode !== 'pointer' ? { nativeBridge: 'cdp' } : {}),
					...(focusProbe ? { experiment: 'hold-input-blur' } : {}),
				}
				await run(page, cdp, row, source)
				console.log(JSON.stringify(row))
				totals[row.status] = (totals[row.status] || 0) + 1
				if (!['pass', 'inert'].includes(row.status)) process.exitCode = 1
			}
		}
	}
	assert(ids.size, 'No cases matched')
	console.error(JSON.stringify(totals))
} finally {
	await browser.close()
}
