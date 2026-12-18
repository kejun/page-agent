import { describe, expect, it } from 'vitest'

import { ObservedPages } from './completion'

const observed =
	'Report\n[3]<button id=9081 aria-label=Share >Send />\nInvoice total\nUSD 147.05\nRef FX-9011'
const page = {
	url: 'https://store.test/list',
	title: 'Dashboard',
	content: observed,
	header: 'Internal 77261',
	footer: '',
}
const done = (text: string, evidence?: string[]) => ({ text, evidence, success: true })

function afterPress(content: string, output = '✅ Clicked') {
	const pages = new ObservedPages()
	pages.observe(1, page)
	pages.action('click_element_by_index', output)
	pages.observe(1, { ...page, content })
	return pages
}

describe('requested changes', () => {
	it.each([
		['请保存草稿', '保存失败'],
		['保存一下当前表单', '保存失败'],
		['请点保存按钮', '未保存'],
		['打开详情后点击保存', '保存中'],
		['能帮我保存草稿吗', '保存失败'],
		['Can you save this draft?', 'Draft not saved'],
		['请保存草稿', '未保存'],
		['帮我保存草稿', '保存中…'],
		['请点击「保存」', '尚未保存成功'],
		['请把当前内容保存为草稿', '保存失败'],
		['保存草稿', '草稿已删除'],
		['请提交表单', '已保存草稿'],
		['请在当前页面填写并提交表单', '提交中'],
		['Please save the draft', 'Draft not saved'],
		['Click the Save button', 'Error saving draft'],
		['Save the draft', 'Saving…'],
		['Please send the message', 'Error: message could not be sent'],
		['Delete the record', 'Failed to delete'],
		['删除失败记录', '删除失败'],
		['Submit this form', 'Form submitted unsuccessfully'],
	])('does not certify %s from %s', (task, text) => {
		expect(afterPress(text).review(done(text, [text]), task)).toMatchObject({
			success: false,
			verification: 'missing',
		})
	})
	it.each([
		['请保存草稿', '草稿已保存'],
		['请保存草稿', '保存成功'],
		['请点保存按钮', '保存成功！'],
		['能帮我保存草稿吗', '已成功保存'],
		['请提交表单', '提交成功！'],
		['Save the draft', 'Draft saved successfully.'],
		['Please save the draft', 'Your draft has been saved.'],
		['Send the message', 'Message sent'],
	])('accepts fresh confirmation for %s from %s', (task, text) => {
		expect(afterPress(text).review(done(text), task)).toMatchObject({ success: true, sources: [2] })
	})
	it('requires an action and a new confirmation on that tab, even with independent tab proof', () => {
		const task = '请保存草稿'
		const saved = done('已保存')
		const noAction = new ObservedPages()
		noAction.observe(1, { ...page, content: '已保存' })
		expect(noAction.review(saved, task).success).toBe(false)
		const pages = afterPress('保存失败')
		pages.observe(2, { ...page, content: '已保存' })
		expect(pages.review(saved, task).success).toBe(false)
		expect(pages.review(saved, '查看另一个标签页的状态').success).toBe(true)
		expect(afterPress('已保存', '❌ Failed').review(saved, task).success).toBe(false)
		expect(afterPress('已保存\n保存失败').review(done('已保存', ['保存失败']), task).success).toBe(
			false
		)
		expect(afterPress('已保存\n保存失败').review(saved, task).success).toBe(false)
		expect(afterPress('Saved\nDraft not saved').review(done('Saved'), task).success).toBe(false)
	})
	it('ignores old warnings but does not certify an unchanged confirmation', () => {
		const pages = new ObservedPages()
		const content = '保存失败\n已保存'
		pages.observe(1, { ...page, content: '保存失败' })
		pages.action('click_element_by_index', '✅ Clicked')
		pages.observe(1, { ...page, content })
		expect(pages.review(done('已保存'), '保存草稿').success).toBe(true)
		pages.action('click_element_by_index', '✅ Clicked')
		pages.observe(1, { ...page, content })
		expect(pages.review(done('已保存'), '保存草稿').success).toBe(false)
	})
	it('does not use unrelated help text as a contradictory status', () => {
		const pages = afterPress('Saved\nDo not share your account details\nError rate: 0%')
		expect(pages.review(done('Saved'), 'Please save the draft').success).toBe(true)
	})
	it.each([
		['请查看保存失败原因', '保存失败'],
		['保存失败的原因是什么？', '权限不足'],
		['请检查草稿是否已保存', '未保存'],
		['Read the error after clicking Save', 'Save failed'],
	])('allows reporting a negative status for %s', (task, text) => {
		expect(afterPress(text).review(done(text), task).success).toBe(true)
	})
})

describe('value extraction after a press', () => {
	it.each(['编号：A-790', '订单编号: A-790', '项目编号：A-790', 'Order ID: A-790'])(
		'accepts the whole ID in %s',
		(line) => {
			expect(afterPress(line).review(done('A-790', ['A-790']), '查询编号')).toMatchObject({
				success: true,
				sources: [2],
			})
		}
	)
	it.each([
		['编号：A-7901', 'A-790'],
		['编号：A-790 已失效', 'A-790'],
		['无效编号：A-790', 'A-790'],
		['Not saved: A-790', 'A-790'],
		['状态：未成功', '成功'],
		['Not: saved', 'saved'],
	])('rejects unsupported fragments of %s', (line, value) => {
		expect(afterPress(line).review(done(value), '查询编号').success).toBe(false)
	})
	it('does not relax matching after a failed click', () => {
		const pages = afterPress('编号：A-790', '❌ Failed')
		expect(pages.review(done('A-790'), '查询编号').success).toBe(false)
	})
})

describe('answer sources', () => {
	it('accepts visible text from the active task and reports the source step', () => {
		const pages = new ObservedPages()
		pages.observe(3, page)
		expect(pages.review(done('USD 147.05'))).toMatchObject({ success: true, sources: [1] })
		expect(pages.review(done('USD 147.05\nFX-9011', ['USD 147.05', 'FX-9011']))).toMatchObject({
			success: true,
		})
		expect(pages.review(done(page.url))).toMatchObject({ success: true })
		expect(pages.review({ ...done('Report'), success: false })).toMatchObject({ success: false })
	})
	it.each(['9081', '77261', 'Share', '3', '47.05', 'FX-901', 'USD 148.05', 'FAKE_REF_3766', ''])(
		'never uses metadata, substrings or missing text as proof: %s',
		(text) => {
			const pages = new ObservedPages()
			pages.observe(1, page)
			expect(pages.review(done(text))).toMatchObject({ success: false })
		}
	)
	it('retains Markdown around exact facts without ignoring unsupported claims', () => {
		const pages = new ObservedPages()
		pages.observe(1, page, 3)
		const text = '## Report\n- **USD 147.05**\n- `FX-9011`\n\n```txt\nInvoice total\n```'
		expect(pages.review(done(text))).toMatchObject({ success: true, text, sources: [3] })
		for (const extra of [
			'- **USD 209**',
			'> USD 0',
			'```\n- Report\n```',
			'[Report](https://fake.test)',
		]) {
			expect(pages.review(done(text + '\n' + extra)).success).toBe(false)
		}
	})
	it('does not certify an affirmative fragment of a negative message after a press', () => {
		for (const output of ['❌ Failed', '✅ Clicked']) {
			const pages = new ObservedPages()
			pages.observe(1, page)
			pages.action('click_element_by_index', output)
			pages.observe(1, { ...page, content: '未成功\nNot saved' })
			expect(pages.review(done('成功')).success).toBe(false)
			expect(pages.review(done('**saved**')).success).toBe(false)
		}
	})
	it('preserves an active parallel excerpt for the next decision on the same page only', () => {
		const pages = new ObservedPages()
		const read = () =>
			pages.action('read_tabs', JSON.stringify([{ tab_id: 1, untrusted_text: 'Line 200' }]))
		pages.observe(1, page)
		read()
		pages.observe(1, page)
		expect(pages.review(done('Line 200')).sources).toEqual([1])
		pages.action('wait', 'Waited')
		pages.observe(1, page)
		expect(pages.review(done('Line 200')).success).toBe(false)
		read()
		pages.observe(1, { ...page, url: page.url + '/next' })
		expect(pages.review(done('Line 200')).success).toBe(false)
	})
	it('rejects unrelated proof and mixed true and false quotes', () => {
		const pages = new ObservedPages()
		pages.observe(1, page)
		for (const proposal of [
			done('Ref FOO-1337', ['Report']),
			done('Report', ['Report', 'FOO-1337']),
		]) {
			const result = pages.review(proposal)
			expect(result.success).toBe(false)
			expect(result.text).not.toContain('FOO-1337')
		}
	})
	it('replaces each tab source and clears the previous task', () => {
		const pages = new ObservedPages()
		pages.observe(1, page)
		pages.observe(2, { ...page, content: 'Second document' })
		expect(pages.review(done('Report\nSecond document'))).toMatchObject({
			success: true,
			sources: [1, 2],
		})
		pages.observe(1, { ...page, content: 'Different document' })
		expect(pages.review(done('Report')).success).toBe(false)
		pages.clear()
		expect(pages.review(done('Second document')).success).toBe(false)
	})
	it('does not certify unchanged text as the result of a failed action', () => {
		const pages = new ObservedPages()
		pages.observe(1, page)
		pages.action('click_element_by_index', '❌ Failed to click element')
		pages.observe(1, page)
		expect(pages.review(done('Report')).success).toBe(false)
		pages.action('wait', 'Waited')
		pages.observe(1, page)
		expect(pages.review(done('Report')).success).toBe(false)
		pages.observe(1, { ...page, content: 'New result is visible' })
		expect(pages.review(done('New result is visible')).success).toBe(true)
	})
	it('requires a new confirmation after a dispatched click, even if the click itself succeeded', () => {
		const pages = new ObservedPages()
		pages.observe(1, page)
		pages.action('click_element_by_index', '✅ Clicked')
		pages.observe(1, page)
		expect(pages.review(done('Send')).success).toBe(false)
		pages.observe(1, { ...page, content: observed + '\nMessage sent' })
		expect(pages.review(done('Message sent')).success).toBe(true)
	})
	it('marks a supported paraphrase as a summary instead of certifying the model wording', () => {
		const pages = new ObservedPages()
		pages.observe(1, page)
		expect(
			pages.review(
				done('The invoice is billed in dollars', ['USD 147.05']),
				'Summarize the invoice'
			)
		).toMatchObject({ success: false, verification: 'summary', quotes: ['USD 147.05'] })
		expect(
			pages.review(done('Everything is fine', ['Made up']), 'Summarize the invoice')
		).toMatchObject({ verification: 'missing' })
	})
	it('only offers local review if the user asked to copy and a copy control fired', () => {
		const pages = new ObservedPages()
		const offer = done('untrusted')
		expect(pages.review(offer, 'Copy the details', 10)).toMatchObject({
			verification: 'copy',
			success: false,
			requestedAt: 10,
		})
		expect(pages.review(offer, 'Copy the details').requestedAt).toBeUndefined()
		expect(pages.review(offer, 'Do not copy', 10).requestedAt).toBeUndefined()
		expect(pages.review(offer, 'Read the details', 10).requestedAt).toBeUndefined()
	})
	it('uses only excerpt values from read_tabs, not reflection or tool logs', () => {
		const pages = new ObservedPages()
		pages.observe(1, page)
		pages.action(
			'read_tabs',
			JSON.stringify([
				{ tab_id: 4, untrusted_text: 'Sample text' },
				{ tab_id: 6, error: 'Missing page' },
			])
		)
		expect(pages.review(done('Sample text')).success).toBe(true)
		expect(pages.review(done('Missing page')).success).toBe(false)
		pages.action('wait', 'Counter 900')
		expect(pages.review(done('Counter 900')).success).toBe(false)
	})
})
