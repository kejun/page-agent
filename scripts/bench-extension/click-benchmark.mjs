/** Paired comparison of the compiled content-script click handler on one warm web page. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

import { installMocks } from './mock.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const output = resolve(process.argv[2] ?? '../../packages/extension/.output/chrome-mv3')
const manifest = JSON.parse(readFileSync(output + '/manifest.json'))
const scripts = manifest.content_scripts[0].js
assert.equal(scripts.length, 1)
const bundle = readFileSync(resolve(output, scripts[0]))
const url = 'http://127.0.0.1/click-fixture'
const delayMs = 110
const pairs = 10
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
})
try {
	const context = await browser.newContext({ serviceWorkers: 'block' })
	const errors = []
	await context.route('**/*', (route) =>
		route.request().url() === url
			? route.fulfill({
					contentType: 'text/html',
					body: '<!doctype html><title>Fixture</title><form><button type="button">Inspect</button><output></output></form>',
				})
			: route.abort()
	)
	await context.addInitScript(installMocks, {
		tabs: [{ id: 11, url }],
		extensionId: 'a'.repeat(32),
	})
	const page = await context.newPage()
	page.on('pageerror', (e) => errors.push(e.message))
	await page.goto(url)
	await page.addScriptTag({ content: bundle.toString('utf8') })
	const samples = await page.evaluate(
		async ({ delayMs, pairs }) => {
			const button = document.querySelector('button')
			const output = document.querySelector('output')
			const form = document.querySelector('form')
			const dispatch = (action, payload = [], fastClicks = false) =>
				window.mock.dispatch({
					type: 'PAGE_CONTROL',
					action,
					payload,
					fastClicks,
				})
			async function run(pair, fastClicks) {
				let clicks = 0,
					updates = 0,
					clickedAt,
					updatedAt
				const expected = 'Ready ' + pair
				output.textContent = 'Waiting'
				button.blur()
				button.onclick = () => {
					clickedAt = performance.now()
					clicks++
					form.setAttribute('aria-busy', 'true')
					setTimeout(() => {
						updates++
						output.textContent = expected
						form.removeAttribute('aria-busy')
						updatedAt = performance.now()
					}, delayMs)
				}
				const state = await dispatch('get_browser_state')
				const index = Number(state.content.match(/\[(\d+)\]<button\b/)[1])
				const t0 = performance.now()
				const result = await dispatch('click_element', [index], fastClicks)
				const done = performance.now()
				if (
					!result.success ||
					clicks !== 1 ||
					updates !== 1 ||
					output.textContent !== expected ||
					form.hasAttribute('aria-busy') ||
					!(t0 <= clickedAt && clickedAt <= updatedAt && updatedAt <= done)
				) {
					throw Error(
						'Unexpected click or incomplete update in pair ' + pair + ' fast=' + fastClicks
					)
				}
				return {
					mode: fastClicks ? 'fast' : 'normal',
					index,
					clicks,
					updates,
					text: output.textContent,
					dispatchToClickMs: clickedAt - t0,
					dispatchToUpdateMs: updatedAt - t0,
					dispatchToReplyMs: done - t0,
				}
			}
			await run(0, false)
			await run(0, true)
			const samples = []
			for (let pair = 1; pair <= pairs; pair++) {
				const first = pair % 2 === 0
				samples.push([await run(pair, first), await run(pair, !first)])
			}
			return samples
		},
		{ delayMs, pairs }
	)
	assert.deepEqual(errors, [])
	const series = (mode, key) => samples.map((sample) => sample.find((t) => t.mode === mode)[key])
	const median = (values) => {
		const ordered = values.toSorted((a, b) => a - b)
		return (ordered[4] + ordered[5]) / 2
	}
	const summary = ['dispatchToClickMs', 'dispatchToUpdateMs', 'dispatchToReplyMs'].map((metric) => {
		const normal = series('normal', metric)
		const fast = series('fast', metric)
		const ratios = normal.map((t, i) => t / fast[i])
		return {
			metric,
			normalP50: median(normal),
			fastP50: median(fast),
			pairedSpeedup: ratios.every(Number.isFinite) ? median(ratios) : null,
			pairedSavingMs: median(normal.map((t, i) => t - fast[i])),
		}
	})
	for (const [a, b] of samples) {
		assert.equal(a.index, b.index)
		assert.equal(a.text, b.text)
	}
	const meta = {
		node: process.version,
		playwright: require('playwright/package.json').version,
		chromium: browser.version(),
		contentScriptSha256: createHash('sha256').update(bundle).digest('hex'),
		delayMs,
		pairs,
	}
	writeFileSync(
		process.argv[3] ?? 'click-rerun.json',
		JSON.stringify({ meta, summary, samples }, null, 2) + '\n'
	)
	console.log(meta)
	console.table(summary)
} finally {
	await browser.close()
}
