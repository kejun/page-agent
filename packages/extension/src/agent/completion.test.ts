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
