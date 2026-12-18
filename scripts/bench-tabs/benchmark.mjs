/** Run from the benchmark directory with Node 24. See README.md for setup. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const queuePath = process.argv[2]
	? pathToFileURL(process.argv[2])
	: new URL('../../packages/extension/src/agent/parallel/queue.ts', import.meta.url)
const outputPath = process.argv[3] ?? 'rerun.json'
const { runTabJobs } = await import(queuePath)
const queueHash = createHash('sha256').update(readFileSync(queuePath)).digest('hex')
const html = readFileSync(new URL('fixture.html', import.meta.url), 'utf8')
const ids = [17, 61, 42, 88]
const limits = [1, 2, 3, 4]
const rounds = 20
const seed = 20261218
let state = seed

function randomInt(max) {
	state = (Math.imul(1664525, state) + 1013904223) >>> 0
	return Math.floor((state / 2 ** 32) * max)
}

function shuffle(values) {
	const list = [...values]
	for (let i = list.length - 1; i > 0; --i) {
		const j = randomInt(i + 1)
		;[list[j], list[i]] = [list[i], list[j]]
	}
	return list
}

let active
const server = createServer((req, res) => {
	const url = new URL(req.url, 'http://127.0.0.1')
	const match = /^\/(tab|records)\/(\d+)$/.exec(url.pathname)
	const id = Number(match?.[2])
	res.setHeader('Cache-Control', 'no-store')
	if (req.method !== 'GET' || !ids.includes(id)) return res.writeHead(404).end()
	if (match[1] === 'tab') {
		res.setHeader('Content-Type', 'text/html; charset=utf-8')
		return res.end(html.replaceAll('__ID__', String(id)))
	}
	const batch = Number(url.searchParams.get('batch'))
	if (batch !== active?.batch) return res.writeHead(400).end()
	active.requests.push(id)
	const delay = active.delays[ids.indexOf(id)]
	const record = 'report-' + id + '/batch-' + batch
	res.setHeader('Content-Type', 'application/json')
	setTimeout(() => res.end(JSON.stringify({ record })), delay)
})

// Run in a real tab. The page handles the click, fetch and render.
async function load({ id, batch }) {
	const main = document.querySelector('main')
	const output = document.querySelector('output')
	function checkIdentity() {
		if (
			location.pathname !== '/tab/' + id ||
			document.title !== 'Report ' + id ||
			main.dataset.tab !== String(id)
		)
			throw Error('Wrong tab ' + id)
	}
	checkIdentity()
	document.querySelector('input').value = batch
	await new Promise((resolve, reject) => {
		const observer = new MutationObserver(() => {
			if (output.dataset.state === 'loading') return
			clearTimeout(timer)
			observer.disconnect()
			if (output.dataset.state === 'ready') resolve()
			else reject(new Error(output.textContent))
		})
		const timer = setTimeout(() => {
			observer.disconnect()
			reject(new Error('Timeout in tab ' + id))
		}, 5000)
		observer.observe(output, { attributes: true, attributeFilter: ['data-state'] })
		document.querySelector('button').click()
	})
	checkIdentity()
	return output.textContent
}

async function measure(pages, batch, delays, concurrency) {
	const jobs = ids.map((id) => ({ id, batch }))
	const signal = new AbortController().signal
	active = { batch, delays, requests: [] }
	const completed = []
	let current = 0
	let peak = 0
	const start = performance.now()
	const results = await runTabJobs(jobs, {
		concurrency,
		signal,
		tabId: (job) => job.id,
		run: async (job) => {
			peak = Math.max(peak, ++current)
			try {
				return await pages.get(job.id).evaluate(load, job)
			} finally {
				current--
				completed.push(job.id)
			}
		},
	})
	const elapsedMs = performance.now() - start
	const records = results.map((r) => {
		if (r.status === 'rejected') throw r.reason
		return r.value
	})
	assert.equal(peak, concurrency)
	assert.deepEqual(active.requests.toSorted(), ids.toSorted())
	assert.deepEqual(
		records,
		ids.map((id) => 'report-' + id + '/batch-' + batch)
	)
	active = undefined
	return { concurrency, elapsedMs, peak, completed, records }
}

function median(values) {
	const sorted = values.toSorted((a, b) => a - b)
	const mid = Math.floor(sorted.length / 2)
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function summarize(samples) {
	const forLimit = (l) => samples.map((s) => s.trials.find((t) => t.concurrency === l).elapsedMs)
	const baseline = forLimit(1)
	return limits.map((concurrency) => {
		const values = forLimit(concurrency)
		const ratios = values.map((elapsed, i) => baseline[i] / elapsed)
		return {
			concurrency,
			n: values.length,
			p50Ms: median(values),
			p95Ms: values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1],
			pairedMedianSpeedup: median(ratios),
		}
	})
}

server.listen(0, '127.0.0.1')
await once(server, 'listening')
let browser
try {
	browser = await chromium.launch({
		executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
	})
	const context = await browser.newContext()
	const pages = new Map()
	for (const id of ids) {
		const page = await context.newPage()
		await page.goto('http://127.0.0.1:' + server.address().port + '/tab/' + id)
		pages.set(id, page)
	}
	assert.equal(context.pages().length, ids.length)
	for (const limit of limits) await measure(pages, 0, [45, 60, 75, 90], limit)
	const samples = []
	for (let batch = 1; batch <= rounds; batch++) {
		const delays = ids.map(() => 45 + randomInt(71))
		const trials = []
		for (const limit of shuffle(limits)) {
			const result = await measure(pages, batch, delays, limit)
			if (trials.length) assert.deepEqual(result.records, trials[0].records)
			trials.push(result)
		}
		samples.push({ batch, delays, trials })
	}
	const summary = summarize(samples)
	const meta = {
		node: process.version,
		playwright: require('playwright/package.json').version,
		chromium: browser.version(),
		queueHash,
		ids,
		seed,
		rounds,
	}
	writeFileSync(outputPath, JSON.stringify({ meta, summary, samples }, null, 2) + '\n')
	console.log(meta)
	console.table(summary)
} finally {
	await browser?.close()
	server.close()
}
