// Merge complete JSONL runs into a small, reviewable CSV. No page text, HTML or event payloads.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const groups = new Map()
const modes = ['pointer', 'normal', 'fast']
for (const file of process.argv.slice(2)) {
	for (const line of readFileSync(file, 'utf8').trim().split('\n')) {
		const row = JSON.parse(line)
		assert(!row.experiment, 'Experimental trials cannot be included in the matrix')
		const key = row.version + '/' + row.id
		assert(modes.includes(row.mode), key + ' unknown mode')
		const group = groups.get(key) || {}
		assert(!group[row.mode], key + ' duplicate ' + row.mode)
		group[row.mode] = row
		groups.set(key, group)
	}
}
assert(groups.size, 'Supply matrix JSONL files')
const versions = new Map()
const rows = []
const record = (values) => values.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(',')
function outcome(row) {
	const step = row.actions.at(-1)
	switch (row.status) {
		case 'pass':
			return 'pass'
		case 'inert':
			return row.mode === 'pointer' ? 'inert' : 'inert / ' + step.status
		case 'rejected': {
			const reason = step.detail || ''
			if (reason.includes('transparent')) return 'transparent'
			if (reason.includes('separate control')) return 'nested-control'
			if (reason.includes('not visible')) return 'not-visible'
			return 'rejected'
		}
		case 'missing':
			return 'not-ready'
		default:
			return row.status
	}
}
const groupList = [...groups.values()].sort((a, b) => {
	const key = (g) => [g.pointer?.version, g.pointer?.component, g.pointer?.id].join('/')
	return key(a).localeCompare(key(b), 'en')
})
for (const group of groupList) {
	const { pointer, normal, fast } = group
	const label = (pointer || normal || fast).id
	assert(pointer && normal && fast, 'Unpaired trial ' + label)
	for (const row of [normal, fast]) {
		for (const field of ['suite', 'component', 'blocked', 'name', 'expected', 'covers'])
			assert.deepEqual(row[field], pointer[field], label + ' mismatch ' + field)
		assert.deepEqual(
			row.actions.map((a) => a.target),
			pointer.actions.slice(0, row.actions.length).map((a) => a.target),
			label + ' mismatched steps'
		)
		assert.notEqual(row.status, 'error', label + ' harness error')
	}
	assert.equal(
		pointer.status,
		pointer.blocked ? 'inert' : 'pass',
		pointer.version + '/' + label + ' invalid reference'
	)
	const summary = versions.get(pointer.version) || {
		components: new Set(),
		positive: 0,
		negative: 0,
		normal: 0,
		fast: 0,
		normalInert: 0,
		fastInert: 0,
		improved: [],
		regressed: [],
	}
	for (const name of pointer.covers || [pointer.component]) summary.components.add(name)
	summary[pointer.blocked ? 'negative' : 'positive']++
	for (const row of [normal, fast]) {
		if (row.status === 'pass') summary[row.mode]++
		if (row.status === 'inert') summary[row.mode + 'Inert']++
		if (pointer.blocked && row.status !== 'inert') process.exitCode = 1
	}
	if (normal.status !== 'pass' && fast.status === 'pass') summary.improved.push(label)
	if (normal.status === 'pass' && fast.status !== 'pass') summary.regressed.push(label)
	versions.set(pointer.version, summary)
	const path = (row) =>
		['pass', 'inert'].includes(row.status)
			? ''
			: row.actions.length + ' ' + row.actions.at(-1).target
	rows.push(
		record([
			pointer.version,
			(pointer.covers || [pointer.component]).join(' + '),
			label,
			pointer.name,
			pointer.suite,
			pointer.blocked ? 'negative' : pointer.kind || 'positive',
			outcome(pointer),
			outcome(normal),
			outcome(fast),
			path(normal),
			path(fast),
		])
	)
}
for (const [version, summary] of versions)
	console.error(JSON.stringify({ version, ...summary, components: summary.components.size }))
console.log(
	[
		'Ant Design,Component,Case,Scenario,Suite,Type,Mouse,Normal,Fast,Normal stop,Fast stop',
		...rows,
	].join('\n')
)
