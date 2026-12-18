export interface Candidate {
	id: string
	label: string
}

export interface Preview extends Candidate {
	role: string
	href?: string
}

export type PageCommand =
	| { action: 'read'; query: string }
	| { action: 'find'; goal: string; semantic: boolean }
	| { action: 'reveal'; id: string }
	| { action: 'verify'; id: string }
export type PageRequest = {
	type: 'PAGE_AGENT_PARALLEL'
	url: string
	expiresAt: number
} & PageCommand
export type PageReply =
	| { kind: 'text'; text: string; truncated: boolean }
	| { kind: 'preview'; target: Preview }
	| { kind: 'choices'; candidates: Candidate[] }
	| { kind: 'verified'; href: string }
	| { kind: 'error'; message: string }

const selector = 'a[href],button,[role="button"],[role="tab"],[role="heading"],h1,h2,h3,h4,h5,h6'
const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const fold = (text: string) => clean(text).toLowerCase()
const failure = (message: string): PageReply => ({ kind: 'error', message })

export function navigable(url: string): boolean {
	try {
		const parsed = new URL(url)
		return /^https?:$/.test(parsed.protocol) && !parsed.username && !parsed.password
	} catch {
		return false
	}
}

// Read text nodes only. Do not serialize HTML, form values or link destinations.
function excerpt(query: string): PageReply {
	if (typeof query !== 'string' || query.length > 80) return failure('Invalid search term.')
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
	const chunks: string[] = []
	let length = 0
	let visited = 0
	const sourceLimit = 65536
	const excerptLimit = 1200
	let truncated = false
	for (let text = walker.nextNode(); text; text = walker.nextNode()) {
		if (++visited > 4096 || length >= sourceLimit) {
			truncated = true
			break
		}
		const parent = text.parentElement
		if (
			!parent ||
			parent.closest(
				'script,style,template,noscript,textarea,input,select,option,[contenteditable],[role="textbox"],[hidden],[inert],[aria-hidden="true"]'
			) ||
			!parent.getClientRects().length ||
			!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })
		)
			continue
		const value = text.nodeValue ?? ''
		const room = sourceLimit - length
		if (value.length > room) truncated = true
		const part = clean(value.slice(0, room))
		if (part) {
			chunks.push(part)
			length += part.length + 1
		}
	}
	const source = chunks.join(' ')
	if (!source) return failure('No readable text.')
	const index = source.toLowerCase().indexOf(fold(query))
	if (index < 0) return failure('No literal match in scanned text.')
	const start = Math.max(0, Math.min(index - 320, source.length - excerptLimit))
	return {
		kind: 'text',
		text: source.slice(start, start + excerptLimit),
		truncated: truncated || source.length > excerptLimit,
	}
}

function describe(node: HTMLElement): Omit<Preview, 'id'> | undefined {
	if (
		!node.isConnected ||
		!node.matches(selector) ||
		node.querySelector('textarea,input,select,[contenteditable],[role="textbox"]') ||
		node.closest(
			'[hidden],[inert],[aria-hidden="true"],[aria-disabled="true"],:disabled,[contenteditable]:not([contenteditable="false"])'
		) ||
		!node.getClientRects().length ||
		!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
	)
		return
	const label = clean(node.getAttribute('aria-label') || node.innerText || '')
	if (!label || label.length > 80) return
	if (node instanceof HTMLAnchorElement) {
		const href = !node.hasAttribute('download') && navigable(node.href) ? node.href : undefined
		return { label, role: 'link', href }
	}
	const role = node.getAttribute('role')
	return {
		label,
		role: role === 'tab' ? 'tab' : node.matches('button,[role="button"]') ? 'button' : 'heading',
	}
}

interface Entry {
	node: WeakRef<HTMLElement>
	preview: Preview
}

// This map belongs to the isolated world of one top-level document. Page Agent's
// live selector map can be rebuilt at any time without invalidating our indices.
export function createTargetSession(): (request: PageRequest) => PageReply {
	const entries = new Map<string, Entry>()
	let url = ''
	let validUntil = 0
	let reviewed: string | undefined

	function reveal(node: HTMLElement, target: Preview): PageReply {
		reviewed = target.id
		node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
		node.animate?.([{ outline: '3px solid #6366f1' }, { outline: '3px solid transparent' }], 1800)
		return { kind: 'preview', target }
	}

	function find(goal: string, semantic: boolean): PageReply {
		entries.clear()
		reviewed = undefined
		url = location.href
		validUntil = Date.now() + 60_000
		const needle = fold(goal)
		if (!needle) return failure('Enter a goal.')
		const byLabel = new Map<string, { node: HTMLElement; target: Omit<Preview, 'id'> } | null>()
		const nodes = document.querySelectorAll<HTMLElement>(selector)
		// Do not treat a partial scan as evidence that a label is unique.
		if (nodes.length > 1500) return failure('Too many controls to check safely.')
		for (const node of nodes) {
			const target = describe(node)
			if (!target) continue
			const key = fold(target.label)
			if (key !== needle && !semantic) continue
			byLabel.set(key, byLabel.has(key) ? null : { node, target })
		}
		const exact = byLabel.get(needle)
		if (exact === null) return failure('Multiple controls match this label.')
		const candidates: Candidate[] = []
		const items = exact ? [exact] : [...byLabel.values()].filter((item) => item !== null)
		// Keep relevant controls beyond the first screen in a bounded semantic shortlist.
		if (items.length > 16) {
			const words = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(needle)]
				.filter((token) => token.isWordLike)
				.slice(0, 24)
				.map((token) => token.segment)
			const scored = new Map(
				items.map((item) => {
					const label = fold(item.target.label)
					return [
						item,
						words.reduce((score, word) => score + (label.includes(word) ? word.length : 0), 0),
					]
				})
			)
			items.sort((a, b) => scored.get(b)! - scored.get(a)!)
		}
		for (const item of items) {
			if (!exact && /(?:https?:\/\/|www\.|\S+@\S+)/i.test(item.target.label)) continue
			// randomUUID is unavailable on plain HTTP origins.
			const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
			const preview = { ...item.target, id }
			entries.set(id, { node: new WeakRef(item.node), preview })
			if (exact) return reveal(item.node, preview)
			candidates.push({ id, label: preview.label })
			if (candidates.length === 16) break
		}
		return candidates.length
			? { kind: 'choices', candidates }
			: failure(semantic ? 'No unique labels available.' : 'No exact label match.')
	}

	return (request: PageRequest): PageReply => {
		if (
			!Number.isFinite(request.expiresAt) ||
			Date.now() >= request.expiresAt ||
			request.url !== location.href ||
			!navigable(request.url)
		)
			return failure('Tab changed or request expired. Refresh and retry.')
		if (request.action === 'read') return excerpt(request.query)
		if (request.action === 'find') return find(request.goal, request.semantic)
		const entry = entries.get(request.id)
		const node = entry?.node.deref()
		const target = node && describe(node)
		if (
			!entry ||
			!target ||
			!node ||
			url !== location.href ||
			Date.now() >= validUntil ||
			target.label !== entry.preview.label ||
			target.role !== entry.preview.role ||
			target.href !== entry.preview.href
		) {
			return failure('Target changed or expired. Find it again.')
		}
		if (request.action === 'reveal' && !reviewed) return reveal(node, entry.preview)
		if (request.action === 'verify' && reviewed === request.id && target.href) {
			entries.clear()
			reviewed = undefined
			return { kind: 'verified', href: target.href }
		}
		return failure('No reviewed link available.')
	}
}

export function initParallelTargets(): void {
	const handle = createTargetSession()
	chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
		if (
			message?.type !== 'PAGE_AGENT_PARALLEL' ||
			sender.id !== chrome.runtime.id ||
			sender.url !== chrome.runtime.getURL('sidepanel.html') ||
			window !== window.top
		)
			return
		try {
			sendResponse(handle(message))
		} catch {
			sendResponse(failure('Could not inspect this page.'))
		}
	})
}
