import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { installMocks } from '../bench-extension/mock.mjs'
import { mount } from './fixture.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const output = process.argv[2]
	? resolve(process.argv[2])
	: fileURLToPath(new URL('../../packages/extension/.output/chrome-mv3/', import.meta.url))
const deps = process.env.DROPDOWN_DEPS ?? 'node_modules'
const url = 'https://app.test/'
const { version } = JSON.parse(readFileSync(resolve(deps, 'antd/package.json'), 'utf8'))
console.log('Ant Design', version)
const assets = [
	'react/umd/react.production.min.js',
	'react-dom/umd/react-dom.production.min.js',
	version.startsWith('4.') ? 'moment/min/moment.min.js' : 'dayjs/dayjs.min.js',
	'antd/dist/antd.min.js',
]
const cases = [
	'search',
	'plain',
	'menu',
	'short label',
	'popover',
	'submenu',
	'disabled',
	'replaced',
]

const content = readFileSync(resolve(output, 'content-scripts/content.js'), 'utf8')

// A real extension content script cannot see React's private page-world properties.
// Create a separate JS world in our own disposable test page with the same DOM.
async function controller(page, fastClicks) {
	const cdp = await page.context().newCDPSession(page)
	const { frameTree } = await cdp.send('Page.getFrameTree')
	const { executionContextId: contextId } = await cdp.send('Page.createIsolatedWorld', {
		frameId: frameTree.frame.id,
		worldName: 'dropdown-test',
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
	await evaluate('(' + installMocks.toString() + ')(' + JSON.stringify(config) + ')')
	await evaluate(content)
	let snapshotId
	let indexes
	return async (action, ...payload) => {
		if (action === 'click_element' && !process.env.BASELINE) {
			assert.ok(snapshotId && indexes.includes(payload[0]), 'Expected an indexed dropdown target')
		}
		const reply = await evaluate(
			'window.mock.dispatch(' +
				JSON.stringify({
					type: 'PAGE_CONTROL',
					action,
					payload,
					fastClicks,
					snapshotId: action === 'click_element' ? snapshotId : undefined,
				}) +
				')'
		)
		if (action === 'get_browser_state') {
			snapshotId = reply.snapshotId
			indexes = reply.indexes
		}
		return reply
	}
}

async function visibleRow(target) {
	await target.waitFor()
	await target.evaluate(async (node) => {
		const until = performance.now() + 2000
		while (performance.now() < until) {
			const { left, top, width, height } = node.getBoundingClientRect()
			if (
				width > 0 &&
				height > 0 &&
				node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
				node.contains(document.elementFromPoint(left + width / 2, top + height / 2))
			) {
				const panel = node.closest(
					'.ant-select-dropdown,.ant-dropdown,.ant-dropdown-menu-submenu-popup'
				)
				await Promise.allSettled(
					(panel?.getAnimations() ?? []).map((animation) => animation.finished)
				)
				return
			}
			await new Promise((resolve) => requestAnimationFrame(resolve))
		}
		throw new Error('Menu item not visible after entry motion')
	})
}

async function test(page, kind, mode) {
	const fastClicks = mode === 'fast'
	const errors = []
	page.on('pageerror', (error) => errors.push(error.message))
	await page.goto(url)
	if (version.startsWith('4.'))
		await page.addStyleTag({ path: resolve(deps, 'antd/dist/antd.min.css') })
	for (const filename of assets) await page.addScriptTag({ path: resolve(deps, filename) })
	await page.evaluate(mount, kind)
	await page.locator('#app > *').first().waitFor()
	const send = await controller(page, fastClicks)
	const snapshot = async () => (await send('get_browser_state')).content
	const click = (index) => send('click_element', index)
	const select = kind === 'search' || kind === 'plain'
	const expected = page
		.locator(kind === 'popover' ? '.ant-popover' : '.ant-modal')
		.filter({ hasText: 'Details for Beta' })
	if (mode === 'pointer') {
		await page.locator(select ? '.ant-select' : 'button').click()
	} else {
		const source = await snapshot()
		const trigger = source.match(
			select ? /\[(\d+)\]<input\b.*role=combobox/ : /\[(\d+)\]<button\b.*Choose/
		)
		assert.ok(trigger, 'Trigger missing from observation')
		const opened = await click(Number(trigger[1]))
		assert.equal(opened.success, true, 'Trigger: ' + opened.message)
	}

	const rows = page.locator(select ? '.ant-select-item-option' : '[role="menuitem"]')
	const target = rows.filter({ hasText: 'Beta' })
	await visibleRow(target)
	let observation
	assert.equal(await expected.count(), 0)
	if (kind === 'short label' || kind === 'popover') {
		const centerMissesText = await target.evaluate((node) => {
			const row = node.getBoundingClientRect()
			const label = node.querySelector('b').getBoundingClientRect()
			return row.width >= 280 && row.left + row.width / 2 > label.right
		})
		assert.ok(centerMissesText, 'Test requires the row center to miss its text')
	}
	if (mode === 'pointer') {
		await target.getByText('Beta', { exact: true }).click()
	} else {
		const tree = await snapshot()
		// Pick the actual row, even when its label has a separate child index.
		const lines = tree.split('\n')
		if (process.env.TRACE) console.log(kind, mode, 'snapshot', tree)
		const label = lines.findIndex((line) => line.includes('Beta'))
		assert.ok(label >= 0, 'Beta missing from observation')
		const row = select
			? lines[label]
			: lines
					.slice(0, label + 1)
					.reverse()
					.find((line) => line.includes('role=menuitem'))
		const index = row?.match(/\[(\d+)\]/)
		assert.ok(index, 'Beta row missing from observation')
		if (kind === 'replaced') {
			await page.evaluate(() => window.refreshList())
			await target.waitFor({ state: 'detached' })
		}
		if (process.env.TRACE) console.log(kind, mode, 'using index', index[1])
		const reply = await click(Number(index[1]))
		observation = reply.message
		if (process.env.TRACE) console.log('response', kind, mode, reply.message)
		if (kind === 'disabled' || kind === 'replaced') {
			assert.equal(reply.success, false, 'Unexpected success for invalid target: ' + reply.message)
			assert.deepEqual(await page.evaluate(() => window.activated), [])
			assert.equal(await page.locator('.ant-modal:visible').count(), 0)
			assert.equal(await page.evaluate(() => window.hits.length), 0, 'Invalid row received a click')
			assert.deepEqual(errors, [])
			return
		}
		assert.equal(reply.success, true, reply.message)
	}
	if (kind === 'submenu') {
		const command = page.locator('[role="menuitem"]').filter({ hasText: 'Inspect' })
		await visibleRow(command)
		if (mode === 'pointer') await command.click()
		else {
			const sub = await snapshot()
			if (process.env.TRACE) console.log(kind, mode, 'submenu', sub)
			const idx = sub.match(/\[(\d+)\]<.*role=menuitem.*Inspect/)
			assert.ok(idx, 'Inspect missing from submenu observation')
			const action = await click(Number(idx[1]))
			observation = action.message
			assert.equal(action.success, true, action.message)
		}
	}
	await expected.waitFor({ timeout: 1200 }).catch(() => {})
	assert.deepEqual(
		await page.evaluate(() => window.activated),
		['Beta'],
		'Expected exactly one Beta callback'
	)
	assert.equal(
		await page.evaluate(() => window.hits.length),
		kind === 'submenu' ? 2 : 1,
		'Expected a single click per row'
	)
	assert.equal(await expected.isVisible(), true, 'Expected visible Beta overlay')
	if (mode !== 'pointer' && !process.env.BASELINE) {
		if (kind === 'popover') assert.match(observation, /No new visible dialog observed/)
		else {
			assert.match(observation, /New visible dialog observed/)
			assert.match(await snapshot(), /Details for Beta|Review selection/)
		}
	}
	assert.deepEqual(errors, [])
}

const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
})
const results = []
try {
	const context = await browser.newContext({ serviceWorkers: 'block' })
	context.setDefaultTimeout(4000)
	await context.route('**/*', (route) =>
		route.request().url() === url
			? route.fulfill({
					contentType: 'text/html',
					body: '<!doctype html><body><div style="margin:44px" id="app"></div>',
				})
			: route.abort()
	)
	for (const kind of cases) {
		if (process.env.CASE && !kind.includes(process.env.CASE)) continue
		const modes =
			kind === 'disabled' || kind === 'replaced'
				? ['normal', 'fast']
				: ['pointer', 'normal', 'fast']
		// A pointer control page stealing focus would close a searchable Select in another trial.
		for (const mode of modes) {
			const page = await context.newPage()
			try {
				await test(page, kind, mode)
				results.push({ kind, mode, status: 'PASS' })
			} catch (error) {
				results.push({ kind, mode, status: 'FAIL', detail: error.message.split('\n')[0] })
			} finally {
				if (process.env.TRACE)
					console.log(kind, mode, 'hits', await page.evaluate(() => window.hits))
				await page.close()
			}
		}
	}
} finally {
	await browser.close()
}
assert.ok(results.length, 'No matching cases')
console.table(results)
if (results.some((row) => row.status === 'FAIL')) process.exitCode = 1
