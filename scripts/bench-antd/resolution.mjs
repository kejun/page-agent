// RESOLUTION=1 node scripts/bench-antd/native.mjs [path-to-unpacked-build]
// No framework dependencies. The application, isolated extension world and
// browser each observe the same DOM, including CSS :hover and hit testing.
import assert from 'node:assert/strict'

export const resolutionCases = {
	'option-spans': { outcome: 'local' },
	'option-second': { conceal: 'js', outcome: 'local' },
	'option-pointer': { conceal: 'pointer', outcome: 'native' },
	'option-unresolved': { conceal: 'never', outcome: 'stopped' },
	'option-opacity': { conceal: 'opacity', outcome: 'native' },
	'option-replaced': { conceal: 'pointer', replace: true, outcome: 'stopped' },
	'option-ambiguous': { ambiguous: true, outcome: 'reject' },
	'nested-visible': { nested: true, outcome: 'local' },
	'nested-second': { nested: true, conceal: 'js', outcome: 'local' },
	'nested-unresolved': { nested: true, conceal: 'never', outcome: 'stopped' },
	'nested-pointer': { nested: true, conceal: 'pointer', outcome: 'native' },
	'nested-opacity': { nested: true, conceal: 'opacity', outcome: 'native' },
	'nested-replaced': { nested: true, conceal: 'pointer', replace: true, outcome: 'stopped' },
	'nested-danger-hidden': { nested: true, conceal: 'pointer', dangerous: true, outcome: 'blocked' },
	'nested-danger': { nested: true, dangerous: true, outcome: 'reject' },
	'nested-conflict': { nested: true, conflict: true, outcome: 'reject' },
}

for (const field of ['text', 'search', 'email', 'tel', 'url', 'textarea']) {
	resolutionCases['input-' + field] = { field, outcome: 'native' }
}
for (const change of ['remove', 'cover']) {
	resolutionCases['input-focus-' + change] = { field: 'text', change, outcome: 'aborted' }
}
for (const change of ['disabled', 'readOnly']) {
	resolutionCases['input-' + change.toLowerCase()] = { field: 'text', change, outcome: 'blocked' }
}
for (const field of ['number', 'password']) {
	resolutionCases['input-' + field] = { field, outcome: 'blocked' }
}

// Serialized into the main world. Register the business callback on the real
// owner for a composite option, or solely on the inner button for nested input.
export function mountResolution({
	nested,
	conceal,
	ambiguous,
	dangerous,
	conflict,
	replace,
	field,
	change,
}) {
	const root = document.querySelector('#app')
	const observation = (window.observation = { overs: [], presses: [], effects: [] })
	for (const type of ['pointerdown', 'click']) {
		document.addEventListener(
			type,
			(e) => observation.presses.push([type, e.isTrusted, e.target.id]),
			true
		)
	}
	if (field) {
		const control = document.createElement(field === 'textarea' ? 'textarea' : 'input')
		if (field !== 'textarea') control.type = field
		control.id = 'item'
		control.className = 'reveal'
		root.append(control)
		observation.focus = []
		control.addEventListener('mouseover', (e) => observation.overs.push(e.isTrusted))
		// Keep a direct reference to detect a write even on a detached field.
		window.field = control
		control.addEventListener('input', () => observation.effects.push(control.value))
		control.addEventListener('focus', (e) => {
			observation.focus.push(e.isTrusted)
			if (change === 'remove') control.remove()
			if (change === 'cover') {
				const cover = document.createElement('div')
				cover.id = 'blocker'
				cover.style.cssText = 'position:fixed;inset:0;background:white;z-index:1000'
				document.body.append(cover)
			}
		})
		return
	}
	root.innerHTML = `<style>
		#item { display:flex; align-items:center; gap:12px; height:48px; width:420px; }
		#item > button:only-child { width:100%; height:100%; }
		#item.pointer:hover > * { pointer-events:auto !important; }
		#item.opacity:not(:hover), #item.child-opacity:not(:hover) > button { opacity:0; }
	</style><div id="item" tabindex="0"></div>`
	const item = document.querySelector('#item')
	item.setAttribute('role', nested ? 'button' : 'option')
	if (nested) {
		item.setAttribute('aria-label', 'Preview')
		const name = dangerous ? 'Delete' : 'Preview'
		item.innerHTML = `<button id="child" type="button" aria-label="${name}">${name}</button>`
		if (conflict) {
			item.dataset.key = 'record-one'
			item.firstElementChild.dataset.key = 'record-two'
		}
	} else {
		item.dataset.value = 'beta'
		item.innerHTML = '<span id="name">Beta</span><span id="detail">Connection</span>'
		if (ambiguous)
			item.insertAdjacentHTML(
				'beforeend',
				'<button id="inspect" type="button">Inspect</button><button type="button" id="delete">Delete</button>'
			)
	}
	if (['pointer', 'never', 'js'].includes(conceal)) {
		for (const el of item.children) el.style.pointerEvents = 'none'
	}
	item.className = conceal === 'opacity' && nested ? 'child-opacity' : conceal || ''
	const first = item.firstElementChild
	const record = (el, name) =>
		el.addEventListener('click', (e) => {
			e.stopPropagation()
			observation.effects.push([name, e.isTrusted])
		})
	if (!nested) record(item, 'select')
	for (const button of item.querySelectorAll('button')) record(button, button.textContent)
	item.addEventListener(
		'mouseover',
		(e) => {
			observation.overs.push(e.isTrusted)
			if (!e.isTrusted && conceal === 'js' && observation.overs.length === 2)
				first.style.pointerEvents = 'auto'
			if (e.isTrusted && replace) first.replaceWith(first.cloneNode(true))
		},
		true
	)
}

function findIndex(state, id) {
	for (const [, index, key] of state.content.matchAll(/\[(\d+)\]<[^>\n]* id=([^\s>]+)/g)) {
		if (key === id && state.indexes.includes(Number(index))) return Number(index)
	}
}

export async function checkResolution(page, api, log, state) {
	const scenario = resolutionCases[log.kind]
	const { outcome, nested, conceal, ambiguous, field, change } = scenario
	log.snapshot = state.content
	const parent = findIndex(state, 'item')
	const child = findIndex(state, 'child')
	log.index = parent ?? child
	if (nested && ['pointer', 'never', 'js'].includes(conceal))
		assert.equal(child, undefined, 'Unclickable child already has an index')
	if (!nested || outcome === 'reject' || ['pointer', 'never', 'js'].includes(conceal))
		assert.ok(parent !== undefined, 'Missing parent index')
	assert.ok(state.snapshotId && log.index !== undefined, 'No indexed test target')
	const value =
		{ tel: '5550100', email: 'local@example.test', url: 'https://example.test/report' }[field] ||
		'Fixture value'
	if (change === 'disabled' || change === 'readOnly')
		await page.evaluate((key) => {
			window.field[key] = true
		}, change)
	const reply = await api.send(field ? 'input_text' : 'click_element', {
		payload: field ? [log.index, value] : [log.index],
		snapshotId: state.snapshotId,
		fastClicks: log.mode === 'fast',
	})
	Object.assign(log, await page.evaluate(() => window.observation), {
		success: reply?.success,
		message: reply?.message || reply?.error,
	})
	const native = outcome === 'native' || outcome === 'aborted'
	const moved = native || outcome === 'stopped'
	const success = outcome === 'native' || outcome === 'local'
	assert.deepEqual(log.requests, moved ? [3] : [])
	assert.deepEqual(log.checks, moved ? ['move', 'press'] : [])
	assert.deepEqual(
		log.commands,
		moved
			? ['attach', 'mouseMoved', ...(native ? ['mousePressed', 'mouseReleased'] : []), 'detach']
			: []
	)
	if (outcome === 'local') assert.deepEqual(log.overs, conceal === 'js' ? [false, false] : [false])
	if (moved) {
		// Never forward the input value, target coordinates or page data to
		// the debugger bridge. Only the single-use token and count are needed.
		assert.deepEqual(log.requestKeys, ['failures', 'token', 'type'])
		assert.deepEqual(log.atRequest, [false, false, false])
		assert.equal(reply.nativeMouse, true)
		assert.equal(reply.failures, 3)
		if (!success) assert.equal(reply.uncertain, outcome === 'aborted')
		assert.deepEqual(
			log.overs.filter((t) => !t),
			[false, false, false]
		)
		assert.equal(log.overs[3], true, 'Missing trusted hover after three synthetic attempts')
	}
	if (field) {
		const result = await page.evaluate(() => ({
			value: window.field.value,
			attached: window.field.isConnected,
			covered: !!document.querySelector('#blocker'),
		}))
		assert.equal(reply?.success, success, log.message)
		assert.deepEqual(log.focus, native ? [true] : [])
		assert.deepEqual(log.effects, success ? [value] : [])
		assert.equal(result.value, success ? value : '')
		assert.equal(result.attached, change !== 'remove')
		assert.equal(result.covered, change === 'cover')
		if (native) {
			assert.deepEqual(log.presses[0], ['pointerdown', true, 'item'])
			// A removed field may not receive a click after the native press.
			assert.ok(log.presses.length <= 2)
			if (success) assert.deepEqual(log.presses[1], ['click', true, 'item'])
		} else assert.deepEqual(log.presses, [])
		return
	}
	assert.deepEqual(log.effects, success ? [[nested ? 'Preview' : 'select', native]] : [])
	assert.deepEqual(
		log.presses.map(([type, trusted]) => [type, trusted]),
		success
			? [
					['pointerdown', native],
					['click', native],
				]
			: []
	)
	if (success && (nested || conceal === 'pointer' || conceal === 'js'))
		assert.ok(log.presses.every(([, , id]) => id === (nested ? 'child' : 'name')))
	assert.equal(reply?.success, success, log.message)
	if (outcome === 'reject') {
		const alternatives = ambiguous ? ['inspect', 'delete'] : ['child']
		const indexes = alternatives.map((id) => findIndex(state, id))
		assert.ok(
			indexes.every((index) => index !== undefined),
			'Missing alternative control'
		)
		const matched = log.message?.match(/Available indexes: (\[\d+\](?:, \[\d+\]){0,4})\./)
		assert.ok(matched, 'No alternative indexes in the rejection')
		const listed = matched[1].match(/\d+/g).map(Number)
		assert.deepEqual(listed, indexes)
	}
}
