// node scripts/bench-antd/resolution-report.mjs mask-off.jsonl mask-on.jsonl > resolution-results.csv
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { resolutionCases } from './resolution.mjs'

// Publish counts only. Raw fixture logs contain browser state and input values.
const results = new Map()
for (const file of process.argv.slice(2)) {
	const [header, ...rows] = readFileSync(file, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line))
	assert.ok(header.chromium)
	for (const row of rows) {
		const { kind, mode, mask, status, requests, commands, presses, effects } = row
		assert.equal(status, 'pass')
		const { outcome } = resolutionCases[kind]
		const key = [kind, mode, mask].join(',')
		assert.ok(!results.has(key), key)
		const count = (command) => commands.filter((cmd) => cmd === command).length
		assert.deepEqual(requests, count('mouseMoved') ? [3] : [])
		assert.equal(row.atRequest?.length ?? 0, requests[0] ?? 0)
		assert.equal(count('mousePressed'), count('mouseReleased'))
		assert.ok(count('mousePressed') <= 1)
		results.set(
			key,
			[
				key,
				outcome,
				requests[0] ?? 0,
				count('mouseMoved'),
				count('mousePressed'),
				count('mouseReleased'),
				presses.filter(([name, trusted]) => name === 'click' && trusted).length,
				effects.length,
				status,
			].join(',')
		)
	}
}
const lines = [
	'Case,Mode,Mask,Expected,Local failures before CDP,Native moves,Native presses,Native releases,Trusted clicks,Effects,Test',
]
for (const kind of Object.keys(resolutionCases)) {
	for (const mode of ['normal', 'fast']) {
		for (const mask of [false, true]) {
			const key = [kind, mode, mask].join(',')
			assert.ok(results.has(key), key)
			lines.push(results.get(key))
		}
	}
}
assert.equal(lines.length, results.size + 1)
console.log(lines.join('\n'))
