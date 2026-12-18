import assert from 'node:assert/strict'

export async function testParallel({ panel, pages, tabs, base, calls, jev, dummyKey, opened }) {
	const button = (name) => panel.getByRole('button', { name })
	const box = (name) => panel.getByRole('checkbox', { name })
	const noNavigation = () => {
		assert.equal(opened.length, 0)
		assert.equal(calls.filter((c) => c.create).length, 0)
		assert.equal(calls.filter((c) => c.action === 'verify').length, 0)
		tabs.forEach((tab) => assert.equal(pages.get(tab.id).url(), tab.url))
	}
	if (process.env.SCREENSHOT) await panel.screenshot({ path: 'home.png' })
	await button(/Parallel/).click()
	const alpha = box(/Team Alpha/)
	const beta = box(/Team Beta/)
	const gamma = box(/Team Gamma/)
	await alpha.check()
	await beta.check()
	assert.equal(await gamma.isChecked(), false)
	const useJev = box(/Use Jev/)
	assert.equal(await useJev.isChecked(), false)
	const goal = panel.getByRole('textbox', { name: /Goal/ })
	await goal.fill('Pricing')
	const search = button(/Find in tabs/)
	await search.click()
	await panel.getByText(/No exact label match/).waitFor()
	await panel.getByText(/Local/).waitFor()
	assert.equal(jev.length, 0)
	assert.deepEqual(calls.map((c) => c.tabId).sort(), [11, 22])
	noNavigation()
	console.log(
		'PASS local-only scan: selected tabs only, one exact match, one miss, zero remote requests.'
	)
	if (process.env.SCREENSHOT) await panel.screenshot({ path: 'local.png' })
	await useJev.check()
	await panel.getByLabel(/Jev API key/).fill(dummyKey)
	await search.click()
	await panel.getByText(/Jev.*95%/).waitFor()
	await panel.getByText(/Local/).waitFor()
	assert.equal(jev.length, 1)
	const [{ body, auth }] = jev
	assert.equal(auth, true)
	assert.equal(body.model, 'jev-1.16.0')
	assert.equal(body.state, 'Pricing')
	assert.deepEqual(Object.keys(body.questions), ['page0'])
	const { none, ...labels } = body.questions.page0.criteria
	assert.ok(none)
	assert.deepEqual(Object.values(labels).sort(), ['Costs', 'Help', 'Overview'])
	assert.doesNotMatch(
		JSON.stringify(body),
		/127\.0\.0\.1|private-marker|Team |Ignored|mock-value-only|\/target\//
	)
	assert.deepEqual(
		calls.filter((c) => c.action === 'reveal').map((c) => c.tabId),
		[22]
	)
	const stored = await panel.evaluate(() =>
		JSON.stringify([window.mock.storage, localStorage, sessionStorage])
	)
	assert.ok(!stored.includes(dummyKey))
	noNavigation()
	console.log(
		'PASS opt-in: only unresolved labels sent to a local Jev stub. The "Costs" match returned to its source tab.'
	)
	const approvals = panel.getByRole('checkbox', { name: /target\/(11|22)/ })
	assert.equal(await approvals.count(), 2)
	assert.equal(await approvals.nth(0).isChecked(), false)
	assert.equal(await approvals.nth(1).isChecked(), false)
	const open = button(/Open selected/)
	assert.equal(await open.isDisabled(), true)
	if (process.env.SCREENSHOT) await panel.screenshot({ path: 'review.png' })
	await box(/target\/22/).check()
	noNavigation()
	if (process.env.SCREENSHOT) {
		await panel.screenshot({ path: 'approved.png', animations: 'disabled' })
		await panel.setViewportSize({ width: 400, height: 1040 })
		await panel.screenshot({ path: 'overview.png', animations: 'disabled' })
	}
	await open.click()
	await panel.getByText(/Opened in a background tab/).waitFor()
	assert.deepEqual(
		calls.filter((c) => c.action === 'verify').map((c) => c.tabId),
		[22]
	)
	assert.deepEqual(
		opened.map((p) => p.url()),
		[base + '/target/22']
	)
	tabs.forEach((tab) => assert.equal(pages.get(tab.id).url(), tab.url))
	if (process.env.SCREENSHOT) await panel.screenshot({ path: 'opened.png' })
	console.log(
		'PASS approval: exactly one reviewed destination opened, with no source-page navigation.'
	)
	await box(/target\/11/).check()
	await pages
		.get(11)
		.locator('a')
		.first()
		.evaluate((a) => (a.href = '/changed'))
	await open.click()
	await panel.getByText(/Not confirmed/).waitFor()
	assert.deepEqual(
		calls.filter((c) => c.action === 'verify').map((c) => c.tabId),
		[22, 11]
	)
	assert.deepEqual(
		opened.map((p) => p.url()),
		[base + '/target/22']
	)
	console.log('PASS changed destination: the checked link failed verification and did not open.')
}
