import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { jevKey, makeFixture, newGoal, originalGoal, planner, plannerKey } from './fixture.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const output = process.argv[2]
	? resolve(process.argv[2])
	: fileURLToPath(new URL('../../packages/extension/.output/chrome-mv3/', import.meta.url))
const local = '在所有标签页依次打开「Pricing」，再展开「FAQ」，然后读取「Monthly」'
const free = '在所有标签页' + originalGoal
const paraphrase = '在所有标签页' + newGoal

async function configure(panel) {
	const button = (name) => panel.getByRole('button', { name, exact: true })
	await button('Settings').click()
	await panel.locator('#base-url').fill(planner)
	await panel.locator('#api-key').fill(plannerKey)
	await panel.locator('#model').fill('stub-planner')
	const acceleration = panel.getByRole('switch', { name: 'Jev acceleration', exact: true })
	assert.equal(await acceleration.getAttribute('aria-checked'), 'true')
	await panel.locator('#jev-api-key').fill(jevKey)
	await button('Save').click()
	await button('Settings').waitFor()
}

async function optIn(panel) {
	const settings = panel.getByRole('button', { name: 'Settings', exact: true })
	await settings.click()
	assert.equal(await panel.locator('#jev-api-key').inputValue(), jevKey)
	const checkbox = panel.getByRole('checkbox', { name: 'Match saved tasks with Jev' })
	assert.equal(await checkbox.isChecked(), false)
	await checkbox.check()
	await panel.getByRole('button', { name: 'Save', exact: true }).click()
	await settings.waitFor()
}

const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',
})
try {
	const context = await browser.newContext({
		serviceWorkers: 'block',
		locale: 'en-US',
		viewport: { width: 410, height: 960 },
	})
	context.setDefaultTimeout(8000)
	const { panel, begin, verify, errors } = await makeFixture(context, output)

	const rows = []
	async function run(name, instruction, alias, llm, jev, reused) {
		await begin(rows.length + 1, alias)
		const main = panel.getByRole('main')
		if (name === 'plan-replay' || name === 'paraphrase-repeat') {
			assert.equal(await panel.locator('textarea').inputValue(), '')
			await main.getByRole('button', { name: 'Run again', exact: true }).click()
		} else {
			await panel.locator('textarea').fill(instruction)
			const send = panel.getByRole('button', { name: 'Send', exact: true })
			const current = panel.getByRole('button', { name: 'Current tab', exact: true })
			if (!rows.length) {
				await send.click()
				await panel.getByRole('alert').filter({ hasText: 'Current tab' }).waitFor()
				assert.equal(await panel.locator('textarea').inputValue(), instruction)
			}
			await current.click()
			for (const name of ['Alpha', 'Beta', 'Gamma']) {
				await panel.getByRole('checkbox', { name: new RegExp('^' + name + ' ', 'i') }).check()
			}
			await panel.getByRole('button', { name: 'Done', exact: true }).click()
			await send.click()
		}
		const section = panel.getByLabel('Task results', { exact: true })
		await section.waitFor()
		await panel.waitForFunction(() =>
			['completed', 'failed', 'partial', 'stopped'].includes(
				document.querySelector('section[aria-label="Task results"]')?.dataset.phase
			)
		)
		assert.equal(await section.getAttribute('data-phase'), 'completed')
		const counts = await verify(section)
		assert.deepEqual(counts, { llm, jev, reused })
		const details = section.locator('summary').filter({ hasText: 'Run details' })
		assert.equal(await details.evaluate((node) => node.closest('details').open), false)
		const request = main.getByText(instruction, { exact: true })
		assert.ok(await request.isVisible())
		if (!rows.length) {
			const excerpts = section.locator('article p').filter({ hasText: 'Monthly' })
			assert.equal(await excerpts.count(), 3)
			for (const field of [request, ...(await excerpts.all())])
				assert.equal(await field.evaluate((node) => getComputedStyle(node).fontSize), '14px')
		}
		if (process.env.SCREENSHOT_DIR)
			await panel.screenshot({
				path: resolve(process.env.SCREENSHOT_DIR, name + '.png'),
				animations: 'disabled',
			})
		await details.click()
		assert.ok(
			await main.evaluate((node) => node.scrollWidth <= node.clientWidth),
			'Message stream must fit the panel'
		)
		assert.equal(await details.evaluate((node) => node.closest('details').open), true)
		const text = await section.innerText()
		assert.ok(text.includes('LLM ' + counts.llm))
		assert.ok(text.includes('Jev ' + counts.jev))
		assert.ok(text.includes('Reused ' + counts.reused))
		if (name === 'plan-replay') assert.ok(text.includes('Saved plan'))
		if (instruction === paraphrase) assert.ok(text.includes('Jev plan match'))
		rows.push({ scenario: name, ...counts })
	}

	try {
		await configure(panel)
		await run('local', local, 'Costs', 0, 1, 0)
		await run('replay', local, 'Costs', 0, 0, 1)
		await run('changed-link', local, 'Rates', 0, 1, 0)
		await optIn(panel)
		await run('planned', free, 'Pricing', 1, 0, 0)
		await run('plan-replay', free, 'Pricing', 0, 0, 0)
		await run('paraphrase', paraphrase, 'Pricing', 0, 1, 0)
		await run('paraphrase-repeat', paraphrase, 'Pricing', 0, 1, 0)
		console.table(rows)
		console.log(
			'PASS: all sources preserved, three concurrent lanes, fresh excerpts, checked model counts.'
		)
	} catch (error) {
		const status = await panel.locator('body').ariaSnapshot()
		console.error({
			errors,
			status: status.replaceAll(jevKey, '[mock]').replaceAll(plannerKey, '[mock]'),
		})
		throw error
	}
} finally {
	await browser.close()
}
