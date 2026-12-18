import { useMemo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import './MessageMarkdown.css'

function webDestination(href: string | undefined): URL | undefined {
	// Require an explicit authority. URL() alone accepts https:///host and userinfo.
	if (!href || !/^https?:\/\/[^/?#@\\\s]+(?:[/?#]|$)/i.test(href)) return
	if (/%(?:0[0-9a-f]|1[0-9a-f]|5c|7f)/i.test(href)) return
	try {
		const url = new URL(href)
		if (!url.username && !url.password) return url
	} catch {
		// Keep a malformed link's label as plain text.
	}
}

const components: Components = {
	// Model-generated content must never initiate image requests or preloads.
	img: ({ alt }) => <>{alt}</>,
	a: ({ children, href }) => {
		const url = webDestination(href)
		if (!url) return <>{children}</>

		// Keep untrusted labels outside the clickable destination. Never forward a supplied title.
		const bare = children === href || !children
		return (
			<>
				{!bare && <bdi>{children} </bdi>}
				<a
					dir="ltr"
					href={url.href}
					title={url.href}
					target="_blank"
					rel="noopener noreferrer nofollow"
					referrerPolicy="no-referrer"
				>
					{bare ? url.href : url.host}
				</a>
			</>
		)
	},
}

export function MessageMarkdown({ text }: { text: string }) {
	return useMemo(
		() => (
			<div className="message-markdown">
				<Markdown skipHtml remarkPlugins={[remarkGfm]} components={components}>
					{text}
				</Markdown>
			</div>
		),
		[text]
	)
}
