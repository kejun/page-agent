/** Independently check the recorded report with no external packages. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const { meta, samples, summary } = JSON.parse(
	readFileSync(process.argv[2] ?? 'results.json', 'utf8')
)
if (process.argv[3]) {
	assert.equal(
		createHash('sha256').update(readFileSync(process.argv[3])).digest('hex'),
		meta.queueHash
	)
}
assert.equal(samples.length, 20)
assert.equal(meta.rounds, 20)
assert.equal(new Set(meta.ids).size, 4)
assert.equal(summary.length, 4)
for (const [i, sample] of samples.entries()) {
	assert.equal(sample.batch, i + 1)
	assert.equal(sample.delays.length, 4)
	assert.ok(sample.delays.every((ms) => Number.isInteger(ms) && ms >= 45 && ms <= 115))
	assert.deepEqual(sample.trials.map((t) => t.concurrency).sort(), [1, 2, 3, 4])
	for (const trial of sample.trials) {
		assert.equal(trial.peak, trial.concurrency)
		assert.deepEqual(trial.completed.toSorted(), meta.ids.toSorted())
		assert.deepEqual(
			trial.records,
			meta.ids.map((id) => 'report-' + id + '/batch-' + sample.batch)
		)
		assert.ok(trial.elapsedMs > 0)
	}
}
function statsSeries(c) {
	return samples.map((s) => s.trials.find((t) => t.concurrency === c).elapsedMs)
}
function sorted(values) {
	return values.toSorted((a, b) => a - b)
}
const baseline = statsSeries(1)
for (const c of [1, 2, 3, 4]) {
	const values = statsSeries(c)
	const times = sorted(values)
	const ratios = sorted(values.map((value, i) => baseline[i] / value))
	const s = summary.find((s) => s.concurrency === c)
	assert.equal(s.n, 20)
	assert.equal((times[9] + times[10]) / 2, s.p50Ms)
	assert.equal(times[18], s.p95Ms)
	assert.equal((ratios[9] + ratios[10]) / 2, s.pairedMedianSpeedup)
}
console.table(summary)
console.log('Verified 20 paired rounds, 80 batches, 320 tab records.')
