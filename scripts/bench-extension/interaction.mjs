// Exercise the compiled content script in a different JS world from the fixture.
// Only the Chrome APIs are simulated. Chromium handles layout, focus, :hover and hit testing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { installMocks } from './mock.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const output = process.argv[2]
	? resolve(process.argv[2])
	: fileURLToPath(new URL('../../packages/extension/.output/chrome-mv3/', import.meta.url))
const content = readFileSync(resolve(output, 'content-scripts/content.js'), 'utf8')
const url = 'https://dialog.test/'
const hoverOnly = 'data-hover-only="true"'

async function controller(page, fastClicks) {
	const cdp = await page.context().newCDPSession(page)
	const { frameTree } = await cdp.send('Page.getFrameTree')
	const { executionContextId: contextId } = await cdp.send('Page.createIsolatedWorld', {
		frameId: frameTree.frame.id,
		worldName: 'interaction-test',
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
	const config = { tabs: [{ id: 1, url, title: 'Details' }], extensionId: 'a'.repeat(32) }
	await evaluate('(' + installMocks.toString() + ')(' + JSON.stringify(config) + ')')
	await evaluate(content)
	return (action, ...payload) =>
		evaluate(
			'window.mock.dispatch(' +
				JSON.stringify({ type: 'PAGE_CONTROL', action, payload, fastClicks }) +
				')'
		)
}

// Keep all counters in the page world: a "clicked" reply alone does not prove activation.
function mount(kind) {
	document.body.innerHTML = `
  <style>
   [role=dialog] { margin:80px; width:500px }
   #pane { height:300px; overflow:auto }
   p { margin:0 0 16px }
   #details { height:478px; position:relative }
   #field { width:250px; padding:4px }
   #copy { width:32px; height:32px }
   #next { position:absolute; bottom:10px }
   .css-only:not(:hover) #copy { opacity:0 }
  </style>
  <div role="dialog"><div id="pane"><div id="details">
   <p>Visible description</p>
   <input type="hidden" value="SECRET_INPUT">
   <span hidden>SECRET_HIDDEN</span>
   <span style="display:none">SECRET_DISPLAY</span>
   <span style="visibility:hidden">SECRET_VISIBILITY</span>
   <span style="opacity:0">SECRET_OPACITY</span>
   <span aria-hidden="true">SECRET_ARIA</span>
   <div id="field"><span id="wrap"><button id="copy" type="button" aria-label="复制"></button></span></div>
   <div style="position:absolute;top:400px">Below the fold</div>
   <button id="next" type="button">Next stage</button>
  </div></div></div>`
	const copy = document.querySelector('#copy')
	window.events = []
	window.activated = []
	for (const type of ['pointerover', 'pointerdown', 'mousedown', 'focus', 'mouseup', 'click']) {
		copy.addEventListener(type, () => window.events.push(type))
	}
	copy.onclick = (event) => window.activated.push(event.isTrusted ? 'pointer' : 'copy')
	document.querySelector('#next').onclick = () => window.activated.push('next')
	window.cover = () => {
		const overlay = document.createElement('div')
		overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:white'
		overlay.onclick = () => window.activated.push('overlay')
		document.body.append(overlay)
	}
	if (['transparent', 'reveal', 'hover'].includes(kind)) copy.style.opacity = '0'
	if (kind === 'ancestor') {
		document.querySelector('#wrap').style.opacity = '0'
		copy.textContent = 'SECRET_COPY'
	}
	if (kind === 'reveal') {
		document.querySelector('#field').onmouseenter = () => {
			setTimeout(() => {
				copy.style.opacity = '1'
				window.events.push('revealed')
			}, 40)
		}
	}
	if (kind === 'hover')
		copy.onmouseover = () => {
			copy.style.opacity = '1'
		}
	if (kind === 'css' || kind === 'pointer') document.querySelector('#field').className = 'css-only'
	if (kind === 'cover on hover') copy.onmouseover = window.cover
	if (kind === 'navigate on hover')
		copy.onmouseover = () => history.replaceState(null, '', '/other')
	if (kind === 'hide on focus')
		copy.onfocus = () => {
			copy.style.visibility = 'hidden'
		}
}

function indexed(state, pattern) {
	const line = state.split('\n').find((text) => pattern.test(text))
	const match = line?.match(/\[(\d+)\]/)
	assert.ok(match, 'Missing indexed ' + pattern + ' in ' + state)
	return { index: Number(match[1]), line }
}

async function test(page, kind, fastClicks) {
	await page.goto(url)
	await page.mouse.move(900, 700)
	await page.evaluate(mount, kind)
	const send = await controller(page, fastClicks)
	const snapshot = async () => (await send('get_browser_state')).content
	const tree = await snapshot()
	if (process.env.TRACE) console.log(kind, tree)
	const copy = /\[\d+\]<button\b[^>]*aria-label=复制/
	const { index, line } = indexed(tree, copy)
	const activations = () => page.evaluate(() => window.activated)
	const events = () => page.evaluate(() => window.events)
	if (kind === 'text') {
		assert.match(tree, /Visible description/)
		assert.doesNotMatch(tree, /SECRET_|Below the fold/)
		return
	}
	if (kind === 'scroll') {
		let state = tree
		for (const down of [true, false]) {
			const pane = indexed(state, /\[\d+\]<div\b[^>]*data-scrollable=/)
			assert.ok(pane.line.includes(down ? 'bottom=178' : 'top=178'), pane.line)
			const reply = await send('scroll', { index: pane.index, pixels: 178, numPages: 0.1, down })
			assert.equal(reply.success, true, reply.message)
			assert.deepEqual(
				await page.evaluate(() => [document.querySelector('#pane').scrollTop, window.scrollY]),
				[down ? 178 : 0, 0]
			)
			state = await snapshot()
			assert.equal(state.includes('Below the fold'), down, state)
			if (down) {
				const next = indexed(state, /\[\d+\]<button\b.*Next stage/)
				const clicked = await send('click_element', next.index)
				assert.equal(clicked.success, true, clicked.message)
				assert.notEqual(clicked.copyControl, true)
				assert.deepEqual(await activations(), ['next'])
				state = await snapshot()
			}
		}
		assert.deepEqual(await activations(), ['next'])
		return
	}
	const transparent = ['transparent', 'ancestor', 'reveal', 'hover', 'css'].includes(kind)
	if (kind === 'pointer') {
		// Independent positive control for the same :hover rule as the synthetic CSS case.
		const opacity = () => page.locator('#copy').evaluate((node) => getComputedStyle(node).opacity)
		assert.equal(await opacity(), '0')
		await page.locator('#field').hover({ position: { x: 150, y: 8 } })
		assert.equal(await opacity(), '1')
		assert.ok(!indexed(await snapshot(), copy).line.includes(hoverOnly))
		await page.locator('#copy').click()
		assert.deepEqual(await activations(), ['pointer'])
		return
	}
	if (kind === 'covered') await page.evaluate(() => window.cover())
	if (kind === 'removed' || kind === 'replace on press') {
		await page.evaluate((onPress) => {
			const button = document.querySelector('#copy')
			const replace = () => {
				const clone = button.cloneNode(true)
				clone.onclick = () => window.activated.push('replacement')
				button.replaceWith(clone)
			}
			if (onPress) button.onmousedown = replace
			else replace()
		}, kind === 'replace on press')
	}
	if (kind === 'disabled')
		await page.evaluate(() => {
			document.querySelector('#copy').disabled = true
		})
	const reply = await send(kind === 'hover' ? 'hover_element' : 'click_element', index)
	const actual = await events()
	const activated = await activations()
	if (process.env.TRACE) console.log(kind, reply, actual, activated)
	// Dispatching a click is distinct from verifying a write to the clipboard.
	assert.equal(reply.copyControl === true, kind === 'visible' || kind === 'reveal', reply.message)
	if (kind === 'hover') {
		assert.equal(reply.success, true, reply.message)
		assert.ok(actual.includes('pointerover'))
		assert.ok(
			!actual.some((type) =>
				['pointerdown', 'mousedown', 'focus', 'mouseup', 'click'].includes(type)
			)
		)
		assert.deepEqual(activated, [])
		assert.ok(!indexed(await snapshot(), copy).line.includes(hoverOnly))
	} else if (kind === 'visible' || kind === 'reveal') {
		assert.equal(reply.success, true, reply.message)
		assert.deepEqual(activated, ['copy'])
		assert.match(reply.message, /No clipboard content was read or verified/i)
		if (kind === 'reveal') {
			assert.ok(actual.includes('revealed'))
			assert.ok(actual.indexOf('revealed') < actual.indexOf('pointerdown'))
		}
		for (const type of ['pointerdown', 'mousedown', 'click'])
			assert.equal(actual.filter((e) => e === type).length, 1, type)
	} else {
		assert.equal(reply.success, false, reply.message)
		assert.deepEqual(activated, [])
		assert.ok(!actual.includes('click'))
		const presses = ['hide on focus', 'replace on press'].includes(kind) ? 1 : 0
		for (const type of ['pointerdown', 'mousedown'])
			assert.equal(actual.filter((e) => e === type).length, presses)
		if (transparent) assert.equal(actual.filter((e) => e === 'pointerover').length, 1)
		if (kind === 'hide on focus') assert.ok(actual.includes('focus'))
	}
	assert.equal(line.includes(hoverOnly), transparent, line)
	if (kind === 'ancestor') assert.doesNotMatch(tree, /SECRET_COPY/)
}

const cases = [
	'visible',
	'transparent',
	'ancestor',
	'reveal',
	'hover',
	'css',
	'pointer',
	'covered',
	'cover on hover',
	'navigate on hover',
	'hide on focus',
	'removed',
	'replace on press',
	'disabled',
	'text',
	'scroll',
]
if (process.env.CASE)
	assert.ok(cases.includes(process.env.CASE), 'Unknown case: ' + process.env.CASE)
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
})
const failures = []
try {
	const context = await browser.newContext({
		viewport: { width: 1000, height: 800 },
		serviceWorkers: 'block',
	})
	await context.route('**/*', (r) =>
		r.request().url() === url
			? r.fulfill({
					contentType: 'text/html; charset=utf-8',
					body: '<!doctype html><title>Details</title><body></body>',
				})
			: r.abort()
	)
	for (const fast of [false, true]) {
		for (const kind of cases) {
			if (process.env.CASE && process.env.CASE !== kind) continue
			const name = (fast ? 'fast' : 'normal') + ' / ' + kind
			const page = await context.newPage()
			const errors = []
			page.setDefaultTimeout(4000)
			page.on('pageerror', (e) => errors.push(e.message))
			try {
				await test(page, kind, fast)
				assert.deepEqual(errors, [])
				console.log('PASS', name)
			} catch (error) {
				failures.push(name)
				console.error('FAIL', name, error.message)
			} finally {
				await page.close()
			}
		}
	}
} finally {
	await browser.close()
}
assert.deepEqual(failures, [])
