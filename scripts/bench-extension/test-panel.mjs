import assert from 'node:assert/strict'

export async function testPanel(panel, dummyKey) {
	const button = (name) => panel.getByRole('button', { name, exact: true })
	const task = panel.getByRole('textbox', { name: 'Task', exact: true })
	const key = panel.locator('#jev-api-key')
	const brand = 'rgb(13, 108, 242)'
	const background = async (el) => el.evaluate((node) => getComputedStyle(node).backgroundColor)
	const settings = button('Settings')
	const history = button('History')
	const toggle = panel.getByRole('switch', { name: 'Jev acceleration', exact: true })
	await task.waitFor()
	assert.ok(await task.evaluate((el) => document.activeElement === el))
	assert.equal(await panel.locator('header, img[alt="Page Agent"]').count(), 0)
	const [left, right] = await Promise.all([history.boundingBox(), settings.boundingBox()])
	assert.ok(left.x > panel.viewportSize().width / 2 && left.x < right.x && right.y < 24)
	await button('Open an item from a menu').click()
	const draft = await task.inputValue()
	assert.match(draft, /dialog/)
	await panel.waitForFunction(
		() =>
			getComputedStyle(document.querySelector('button[aria-label="Send"]')).backgroundColor ===
			'rgb(13, 108, 242)'
	)
	assert.equal(await background(button('Send')), brand)
	await settings.click()
	assert.equal(await background(toggle), brand)
	const [url, model, apiKey] = await Promise.all(
		['#base-url', '#model', '#api-key'].map((selector) => panel.locator(selector).boundingBox())
	)
	for (const [above, below] of [
		[url, model],
		[model, apiKey],
	]) {
		assert.equal(below.x, above.x)
		assert.equal(below.width, above.width)
		assert.ok(below.y >= above.y + above.height, 'Chat model fields should be stacked')
	}
	await key.fill(dummyKey)
	assert.equal(
		await panel.getByRole('checkbox', { name: 'Match saved tasks with Jev' }).isChecked(),
		false
	)
	await button('Cancel').click()
	assert.equal(await task.inputValue(), draft)
	await settings.click()
	assert.equal(await key.inputValue(), '')
	await key.fill(dummyKey)
	await toggle.click()
	const native = panel.getByRole('switch', { name: 'Native mouse fallback', exact: true })
	await button('Advanced').click()
	assert.equal(await native.getAttribute('aria-checked'), 'true')
	await native.click()
	await button('Save').click()
	assert.equal(await panel.evaluate(() => window.mock.storage.nativeMouseEnabled), false)
	await settings.click()
	await button('Advanced').click()
	assert.equal(await native.getAttribute('aria-checked'), 'false')
	await native.click()
	await button('Cancel').click()
	assert.equal(await panel.evaluate(() => window.mock.storage.nativeMouseEnabled), false)
	await settings.click()
	assert.equal(await toggle.getAttribute('aria-checked'), 'false')
	await toggle.click()
	await button('Remove key').click()
	await button('Save').click()
	await settings.click()
	assert.equal(await key.inputValue(), '')
	await key.fill(dummyKey)
	await button('Save').click()
	await settings.click()
	// Simulate a second window clearing the key while this settings form is open.
	await panel.evaluate(() => {
		delete window.mock.storage.jevSettings
		for (const notify of chrome.storage.onChanged.listeners)
			notify({ jevSettings: { newValue: undefined } }, 'local')
	})
	await panel.waitForFunction(() => document.querySelector('#jev-api-key').value === '')
	await panel.locator('#language').selectOption('zh-CN')
	await button('Save').click()
	await button('设置').click()
	await button('高级设置').click()
	const nativeZh = panel.getByRole('switch', { name: '原生鼠标兜底', exact: true })
	assert.equal(await nativeZh.getAttribute('aria-checked'), 'false')
	assert.equal(await panel.evaluate(() => document.body.scrollWidth <= window.innerWidth), true)
	await nativeZh.click()
	assert.equal(await key.inputValue(), '')
	await panel.locator('#language').selectOption('en-US')
	await button('保存').click()
	assert.equal(await panel.evaluate(() => window.mock.storage.nativeMouseEnabled), true)
	console.log('PASS native mouse default, opt-out, cancellation and re-enabling in Chinese.')
	await task.fill('')
	await button('Current tab').click()
	await panel.getByRole('checkbox', { name: /Team Alpha/ }).check()
	await button('Done').click()
	await button('Find pricing').click()
	assert.equal(await task.inputValue(), 'Find “Pricing”')
	await button('Choose tabs').click()
	assert.equal(await panel.getByRole('checkbox', { name: /Team Alpha/ }).isChecked(), true)
	await button('Done').click()
	await button('Clear selected tabs').click()
	await task.fill('')
	console.log(
		'PASS toolbar, shortcuts, draft, language, Jev opt-out, removal and cross-window revocation.'
	)
}
