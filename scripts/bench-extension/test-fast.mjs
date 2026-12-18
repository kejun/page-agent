import assert from 'node:assert/strict'

export async function testFast(panel, page) {
	const button = (name) => panel.getByRole('button', { name, exact: true })
	await button('Back').click()
	await button('Settings').click()
	await button('Advanced').click()
	const option = panel.getByRole('switch', { name: /Fast clicks/ })
	assert.equal(await option.getAttribute('aria-checked'), 'false')
	await option.click()
	assert.equal(await option.getAttribute('aria-checked'), 'true')
	if (process.env.SCREENSHOT)
		await panel.screenshot({ path: 'settings.png', animations: 'disabled' })
	await button('Save').click()
	await button('Parallel').waitFor()
	assert.equal(await panel.evaluate(() => window.mock.storage.advancedConfig.fastClicks), true)
	await page.evaluate(() => {
		document.body.innerHTML =
			'<form><input placeholder="Text"><button type="button">Inspect</button><output>Initial</output></form>'
		window.count = 0
		const form = document.querySelector('form')
		const output = document.querySelector('output')
		document.querySelector('button').onclick = () => {
			window.count++
			form.setAttribute('aria-busy', 'true')
			setTimeout(() => {
				output.textContent = 'Updated'
				form.removeAttribute('aria-busy')
			}, 110)
		}
	})
	const send = (action, payload = []) =>
		page.evaluate(
			({ action, payload }) =>
				window.mock.dispatch({ type: 'PAGE_CONTROL', action, payload, fastClicks: true }),
			{ action, payload }
		)
	const state = await send('get_browser_state')
	const inputIndex = Number(state.content.match(/\[(\d+)\]<input\b/)[1])
	const buttonIndex = Number(state.content.match(/\[(\d+)\]<button\b/)[1])
	const input = await send('input_text', [inputIndex, 'Example'])
	assert.equal(input.success, true, input.message)
	assert.equal(await page.locator('input').inputValue(), 'Example')
	const clicked = await send('click_element', [buttonIndex])
	assert.equal(clicked.success, true, clicked.message)
	assert.equal(await page.evaluate(() => window.count), 1)
	assert.equal(await page.locator('output').textContent(), 'Updated')
	console.log(
		'PASS fast mode: toggle default off, save opt-in, indexed input and one click, awaited delayed DOM update.'
	)
	await page.evaluate(() => {
		const cover = document.createElement('div')
		cover.id = 'mask'
		cover.style.cssText = 'position:fixed;inset:0;z-index:99999;background:white'
		document.body.append(cover)
	})
	const covered = await send('click_element', [buttonIndex])
	assert.equal(covered.success, false)
	assert.match(covered.message, /covered/i)
	await page.evaluate(() => {
		const mask = document.querySelector('#mask')
		mask.remove()
		document.querySelector('button').onmouseover = () => document.body.append(mask)
	})
	const hover = await send('click_element', [buttonIndex])
	assert.equal(hover.success, false)
	assert.match(hover.message, /covered|changed/i)
	await page.evaluate(() => {
		document.querySelector('#mask').remove()
		document.querySelector('button').remove()
	})
	const stale = await send('click_element', [buttonIndex])
	assert.equal(stale.success, false)
	assert.equal(await page.evaluate(() => window.count), 1)
	console.log(
		'PASS fast mode: existing overlay, overlay on hover and detached target all stopped without another click.'
	)
}
