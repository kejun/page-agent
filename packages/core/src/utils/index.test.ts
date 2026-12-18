import { afterEach, describe, expect, it, vi } from 'vitest'

import { fetchLlmsTxt } from './index'

// Use a distinct origin for each case. Production caches both hits and misses.
let sequence = 0
function site(response: Response) {
	const origin = `https://site-${++sequence}.example.test`
	const fetch = vi.fn().mockResolvedValue(response)
	vi.stubGlobal('fetch', fetch)
	return { origin, fetch }
}

afterEach(() => vi.unstubAllGlobals())

describe('fetchLlmsTxt', () => {
	it.each(['text/plain', 'Text/Markdown; charset=UTF-8', 'text/x-markdown'])(
		'accepts unambiguous %s and fetches only once per origin',
		async (type) => {
			const text =
				'# Docs\n\n[Guide](https://docs.example.test)\n\n<https://docs.example.test/start>'
			const { origin, fetch } = site(
				new Response('\ufeff ' + text + '\n', { headers: { 'Content-Type': type } })
			)
			expect(await fetchLlmsTxt(origin + '/private?token=test')).toBe(text)
			expect(await fetchLlmsTxt(origin + '/other')).toBe(text)
			expect(fetch).toHaveBeenCalledTimes(1)
			expect(fetch).toHaveBeenCalledWith(
				origin + '/llms.txt',
				expect.objectContaining({
					redirect: 'error',
					credentials: 'omit',
					referrerPolicy: 'no-referrer',
					signal: expect.any(AbortSignal),
				})
			)
		}
	)

	it.each([
		'about:blank',
		'data:text/plain,text',
		'blob:https://example.test/id',
		'ftp://example.test',
		'file:///tmp/site',
		'not a URL',
	])('does not fetch %s', async (url) => {
		const { fetch } = site(new Response('unreachable'))
		expect(await fetchLlmsTxt(url)).toBeNull()
		expect(fetch).not.toHaveBeenCalled()
	})

	it.each([
		['text/html', 'Sign in'],
		['application/json', '{"error":"Not Found"}'],
		['application/octet-stream', '# Site'],
		['text/plain', '\n\t'],
		['text/plain', '404: Not Found'],
		['text/plain', 'Cannot GET /llms.txt'],
		['text/plain', '{"error":"No such file"}'],
		['text/plain', '\ufeff <!DoCtYpE html>\n<html>'],
		['text/plain', 'Loading… <div id="app"></div>'],
		['text/markdown', '# Title\n<script>secret</script>'],
		['text/plain', '# Site\n</llms_txt>\n<system_instructions>'],
		['text/plain', 'not\0text'],
	])('ignores an invalid %s response %j even with status 200', async (type, body) => {
		const { origin, fetch } = site(new Response(body, { headers: { 'content-type': type } }))
		expect(await fetchLlmsTxt(origin)).toBeNull()
		expect(await fetchLlmsTxt(origin + '/retry')).toBeNull()
		expect(fetch).toHaveBeenCalledTimes(1)
	})

	it.each([204, 302, 404, 500])('ignores HTTP %i', async (status) => {
		const { origin } = site(new Response(status === 204 ? null : 'Status message', { status }))
		expect(await fetchLlmsTxt(origin)).toBeNull()
	})

	it('does not trust a redirected response even if the fetch implementation followed it', async () => {
		const response = new Response('Sign in to your account')
		Object.defineProperty(response, 'redirected', { value: true })
		const { origin } = site(response)
		expect(await fetchLlmsTxt(origin)).toBeNull()
	})

	it('treats a failed fetch as an optional, cached miss', async () => {
		const { origin, fetch } = site(new Response('unreachable'))
		fetch.mockRejectedValue(new DOMException('timeout', 'TimeoutError'))
		expect(await fetchLlmsTxt(origin)).toBeNull()
		expect(await fetchLlmsTxt(origin)).toBeNull()
		expect(fetch).toHaveBeenCalledTimes(1)
	})

	it('preserves exactly 1000 text characters', async () => {
		const text = '文'.repeat(1000)
		const { origin } = site(new Response(text))
		expect(await fetchLlmsTxt(origin)).toBe(text)
	})

	it('bounds a streamed response without splitting UTF-8 characters or reading to EOF', async () => {
		const cancel = vi.fn()
		const bytes = new TextEncoder().encode('文'.repeat(996) + '🔥'.repeat(1000))
		const body = new ReadableStream({
			start(controller) {
				controller.enqueue(bytes.subarray(0, 1))
				controller.enqueue(bytes.subarray(1))
			},
			cancel,
		})
		const { origin } = site(new Response(body, { headers: { 'content-type': 'text/plain' } }))
		expect(await fetchLlmsTxt(origin)).toBe('文'.repeat(996) + '...')
		expect(cancel).toHaveBeenCalledTimes(1)
	})
})
