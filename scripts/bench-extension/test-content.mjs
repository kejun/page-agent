import assert from 'node:assert/strict'

export async function testContent(page) {
	const send = (action, params) =>
		page.evaluate(
			({ action, params }) =>
				window.mock.dispatch({
					type: 'PAGE_AGENT_PARALLEL',
					action,
					url: location.href,
					expiresAt: Date.now() + 5000,
					...params,
				}),
			{ action, params }
		)
	const local = { goal: 'Pricing', semantic: false }
	const fallback = { goal: 'fee', semantic: true }
	assert.equal((await send('find', { ...local, expiresAt: 1 })).kind, 'error')
	assert.equal((await send('find', { ...local, url: page.url() + '?stale' })).kind, 'error')
	const find = await send('find', local)
	assert.equal(find.kind, 'preview')
	assert.equal(find.target.label, 'Pricing')
	const ref = { id: find.target.id }
	const confirmed = await send('verify', ref)
	assert.equal(confirmed.kind, 'verified')
	assert.equal(confirmed.href, new URL('/target/11', page.url()).href)
	assert.equal((await send('verify', ref)).kind, 'error')
	const next = await send('find', fallback)
	const id = next.candidates.find((x) => x.label === 'Pricing').id
	assert.equal((await send('verify', { id })).kind, 'error')
	assert.equal((await send('reveal', { id })).kind, 'preview')
	await page
		.locator('a')
		.first()
		.evaluate((a) => (a.href = '/target/other'))
	assert.equal((await send('verify', { id })).kind, 'error')
	await page
		.locator('a')
		.first()
		.evaluate((a) => a.after(a.cloneNode(true)))
	assert.equal((await send('find', local)).kind, 'error')
	await page
		.locator('a')
		.first()
		.evaluate((a) => (a.hidden = true))
	assert.equal((await send('find', local)).kind, 'preview')
	await page.reload()
	console.log(
		'PASS content: expired request, page mismatch, exact match, one-time confirmation, preview required, stale href, duplicate and hidden link.'
	)
}
