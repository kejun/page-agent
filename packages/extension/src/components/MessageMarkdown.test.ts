// @vitest-environment happy-dom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { MessageMarkdown } from './MessageMarkdown'

function render(text: string) {
	const template = document.createElement('template')
	template.innerHTML = renderToStaticMarkup(createElement(MessageMarkdown, { text }))
	return template.content
}

describe('message markdown', () => {
	it('renders structured answers and keeps code literal', () => {
		const result = render(
			[
				'## Summary',
				'',
				'> **Done** and *verified*',
				'',
				'- `step one`',
				'- ~~step two~~',
				'',
				'1. Finish',
				'',
				'| Name | Rows |',
				'| --- | ---: |',
				'| Orders | 42 |',
				'',
				'```html',
				'<script>alert(1)</script>',
				'```',
			].join('\n')
		)
		expect(result.querySelector('h2')?.textContent).toBe('Summary')
		expect(result.querySelector('blockquote strong')?.textContent).toBe('Done')
		expect(result.querySelector('blockquote em')?.textContent).toBe('verified')
		expect(result.querySelector('ul li code')?.textContent).toBe('step one')
		expect(result.querySelector('ul li del')?.textContent).toBe('step two')
		expect(result.querySelector('ol li')?.textContent).toBe('Finish')
		expect(result.querySelector('table tbody td:last-child')?.textContent).toBe('42')
		expect(result.querySelector('pre code')?.textContent.trim()).toBe('<script>alert(1)</script>')
		expect(result.querySelector('script')).toBeNull()
	})

	it('discards raw HTML and emits no image or preload, even for permitted web origins', () => {
		const result = render(
			[
				'<script>alert(1)</script>',
				'<iframe src="https://tracking.example"></iframe>',
				'<img src=x onerror=alert(1)>',
				'<svg onload=alert(1)></svg>',
				'![chart](https://tracking.example/pixel)',
				'![inline](data:image/svg+xml,foo)',
			].join('\n\n')
		)
		expect(result.textContent).toContain('chart')
		expect(result.textContent).toContain('inline')
		expect(result.querySelector('script, svg, iframe, link, img, [src], [onerror]')).toBeNull()
	})

	it('keeps non-web, relative, malformed and credential-bearing links inert', () => {
		const destinations = [
			'javascript:alert(1)',
			'jav&#x61;script:alert(1)',
			'data:text/html,alert(1)',
			'file:///etc/passwd',
			'chrome://settings',
			'chrome-extension://id/page.html',
			'blob:https://example.org/foo',
			'mailto:a@example.org',
			'//example.org/path',
			'/local/path',
			'#fragment',
			'https:///example.org',
			'https://expected.example:secret@other.example',
			'https://expected.example%5c@other.example',
			'https://example.org/%0afoo',
			'https://example.org:99999',
		]
		const result = render(destinations.map((url, i) => `[link${i}](${url})`).join('\n\n'))
		expect(result.querySelectorAll('a')).toHaveLength(0)
		destinations.forEach((_, i) => expect(result.textContent).toContain(`link${i}`))
	})

	it('makes only the actual destination clickable and isolates the new tab', () => {
		const result = render(
			'[**trusted.example**](https://other.example:8443/path "trusted.example") and http://example.org/path'
		)
		const links = result.querySelectorAll('a')
		expect(links).toHaveLength(2)
		expect(result.querySelector('strong')?.textContent).toBe('trusted.example')
		expect(links[0].textContent).toBe('other.example:8443')
		expect(links[0].href).toBe('https://other.example:8443/path')
		expect(links[0].title).toBe(links[0].href)
		expect(links[0].target).toBe('_blank')
		expect(links[0].rel).toContain('noopener')
		expect(links[0].rel).toContain('noreferrer')
		expect(links[0].getAttribute('referrerpolicy')).toBe('no-referrer')
		expect(links[1].textContent).toBe('http://example.org/path')
	})
})
