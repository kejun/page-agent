// Offline side panel: real UI, layout and IndexedDB. No extension installation or network.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { installMocks } from './mock.mjs'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = process.argv[2]
	? resolve(process.argv[2])
	: fileURLToPath(new URL('../../packages/extension/.output/chrome-mv3/', import.meta.url))
const task = '请总结当前页，保留 **重要内容**'
const quote = 'Sample visible text'
const long = 'https://docs.test/' + 'Long_Value_'.repeat(50) + 'end'
const answer = [
	'## 测试报告',
	'',
	'正文中的 **项目** 和 `示例`。',
	'',
	'| 说明 | 内容 |',
	'| --- | --- |',
	'| 地址 | ' + long + ' |',
	'',
	'```text',
	long,
	'```',
	'',
	'[文档](' + long + ') ![图片](https://tracker.test/pixel)',
	'[非法](javascript:alert) <img src="https://tracker.test/raw" onerror="alert()">',
].join('\n')
const reply = { action: { done: { text: answer, success: true, evidence: [quote] } } }
const tabs = ['Sample', 'Ignored'].map((title, i) => ({
	id: i + 1,
	title,
	active: i === 0,
	url: 'https://tab' + i + '.test/',
	status: 'complete',
	pinned: false,
	windowId: 1,
}))

function setup(quote) {
	const { storage } = window.mock
	storage.llmConfig = { baseURL: 'https://model.test/v1', model: 'test' }
	Object.assign(storage, JSON.parse(sessionStorage.getItem('mock-local') || '{}'))
	const write = chrome.storage.local.set
	chrome.storage.local.set = async (values) => {
		await write(values)
		sessionStorage.setItem('mock-local', JSON.stringify(storage))
	}
	chrome.runtime.sendMessage = async ({ action }) => {
		const tab = await chrome.tabs.get(1)
		if (action === 'get_active_tab') return { tab }
		if (action === 'get_tab_info') return tab
		if (action === 'get_window_tabs' || action === 'get_task_tabs')
			return { success: true, tabs: [tab] }
		if (action === 'get_browser_state')
			return {
				title: tab.title,
				url: tab.url,
				header: '',
				content: quote,
				footer: '',
				snapshotId: 'read',
				indexes: [],
			}
		return { success: true, groupId: 5 }
	}
}

const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
	ignoreDefaultArgs: ['--hide-scrollbars'],
})
const page = await browser.newPage({
	viewport: { width: 320, height: 760 },
	locale: 'zh-CN',
	serviceWorkers: 'block',
})
page.setDefaultTimeout(8000)
const errors = []
const button = (name) => page.getByRole('button', { name, exact: true })
const size = page.getByRole('combobox', { name: '消息字号' })
const markdown = page.locator('article .message-markdown')
const layout = async () => {
	const overflow = await page.evaluate(() =>
		[...document.querySelectorAll('*')]
			.filter(
				(el) =>
					el.clientWidth &&
					el.scrollWidth > el.clientWidth &&
					(el === document.documentElement ||
						/scroll|auto/.test(getComputedStyle(el).overflowX) ||
						el.matches('.message-markdown, pre, table, td'))
			)
			.map((el) => [el.tagName, el.className, el.scrollWidth - el.clientWidth])
	)
	assert.deepEqual(overflow, [])
}
async function typography(locator, px) {
	const [font, line] = await locator.evaluate((el) => [
		getComputedStyle(el).fontSize,
		parseFloat(getComputedStyle(el).lineHeight),
	])
	assert.equal(font, px + 'px')
	assert.ok(line >= px * 1.7, 'Line height: ' + line)
}
async function checkMessage(px) {
	await markdown.locator('strong').filter({ hasText: '项目' }).waitFor()
	await typography(page.locator('.message-markdown strong').filter({ hasText: '重要内容' }), px)
	await typography(markdown.locator('p').first(), px)
	assert.ok((await markdown.locator('td').allTextContents()).includes(long))
	assert.equal((await markdown.locator('pre code').textContent()).trim(), long)
	assert.equal(await markdown.locator('img,iframe,script,object,embed').count(), 0)
	const links = await markdown
		.locator('a')
		.evaluateAll((nodes) => nodes.map((a) => [a.href, a.referrerPolicy, a.textContent]))
	assert.ok(links.some(([, , label]) => label === 'docs.test'))
	assert.ok(links.every(([url, policy]) => url === long && policy === 'no-referrer'))
	await layout()
}
try {
	page.on('pageerror', (err) => errors.push(err.message))
	page.on('dialog', (dialog) => {
		errors.push(dialog.message())
		void dialog.dismiss()
	})
	await page.route('**/*', (route) => {
		const req = route.request(),
			url = new URL(req.url())
		if (
			url.origin === 'https://panel.test' &&
			/^\/(?:sidepanel\.html|(?:chunks|assets)\/[\w.-]+)$/.test(url.pathname)
		)
			return route.fulfill({ path: resolve(root, url.pathname.slice(1)) })
		if (url.href !== 'https://model.test/v1/chat/completions') {
			errors.push('Unexpected request: ' + url.host)
			return route.abort()
		}
		const headers = {
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Allow-Headers': '*',
			'Access-Control-Allow-Methods': 'POST,OPTIONS',
		}
		if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 })
		const fn = { name: 'AgentOutput', arguments: JSON.stringify(reply) }
		const message = {
			role: 'assistant',
			content: null,
			tool_calls: [{ id: 'call_1', type: 'function', function: fn }],
		}
		return route.fulfill({
			headers,
			json: { choices: [{ index: 0, finish_reason: 'tool_calls', message }], usage: {} },
		})
	})
	await page.addInitScript({
		content: `(${installMocks})(${JSON.stringify({ tabs, extensionId: 'a'.repeat(32) })}); (${setup})(${JSON.stringify(quote)})`,
	})
	await page.goto('https://panel.test/sidepanel.html')
	await button('当前标签页').click()
	await page.getByRole('checkbox', { name: /Sample/ }).check()
	await button('完成').click()
	await button('选择标签页').waitFor()
	await button('清除所选标签页').click()
	await button('当前标签页').waitFor()
	await page.getByRole('textbox', { name: '任务指令' }).fill(task)
	await button('发送').click()
	await button('修改指令').waitFor()
	await checkMessage(14)
	await button('设置').click()
	assert.equal(await size.inputValue(), '14')
	await size.selectOption('18')
	await typography(page.locator('#message-font-preview'), 18)
	await layout()
	await button('保存').click()
	await checkMessage(18)
	await page.reload()
	await button('设置').click()
	assert.equal(await size.inputValue(), '18')
	await button('返回').click()
	await button('历史记录').click()
	await button(task).click()
	await checkMessage(18)
	assert.deepEqual(errors, [])
	console.log('PASS active tab, 14→18 px, reload, history, offline Markdown and 320 px layout.')
} finally {
	await browser.close()
}
