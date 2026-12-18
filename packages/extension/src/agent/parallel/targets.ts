export interface Candidate {
	id: string
	label: string
}

export interface Preview extends Candidate {
	role: string
	href?: string
}

export type TargetHint = Omit<Preview, 'id'>
type TargetMode = 'find' | 'open' | 'expand'

export type PageCommand =
	| { action: 'read'; query: string; waitForText?: true }
	| { action: 'find'; goal: string; semantic: boolean; mode?: TargetMode; hint?: TargetHint }
	| { action: 'expand'; id: string }
	| { action: 'reveal'; id: string }
	| { action: 'verify'; id: string }
export type PageRequest = {
	type: 'PAGE_AGENT_PARALLEL'
	url: string
	expiresAt: number
} & PageCommand
export type PageReply =
	| { kind: 'text'; text: string; truncated: boolean }
	| { kind: 'preview'; target: Preview; viaHint?: boolean }
	| { kind: 'expanded' }
	| { kind: 'choices'; candidates: Candidate[] }
	| { kind: 'verified'; href: string }
	| { kind: 'error'; message: string }

const selectors: Record<TargetMode, string> = {
	find: 'a[href],button,[role="button"],[role="tab"],[role="heading"],h1,h2,h3,h4,h5,h6',
	open: 'a[href]',
	expand: 'details > summary',
}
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

const NO_TEXT = 'No readable text.'
const NO_MATCH = 'No literal match in scanned text.'

function missingText(reply: PageReply): boolean {
	return reply.kind === 'error' && (reply.message === NO_TEXT || reply.message === NO_MATCH)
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
	if (!source) return failure(NO_TEXT)
	const index = source.toLowerCase().indexOf(fold(query))
	if (index < 0) return failure(NO_MATCH)
	const start = Math.max(0, Math.min(index - 320, source.length - excerptLimit))
	return {
		kind: 'text',
		text: source.slice(start, start + excerptLimit),
		truncated: truncated || source.length > excerptLimit,
	}
}

function disclosure(node: HTMLElement): HTMLDetailsElement | undefined {
	const details = node.parentElement
	if (
		!(details instanceof HTMLDetailsElement) ||
		details.querySelector(':scope > summary') !== node ||
		node.querySelector(
			'a,area,button,summary,details,label,iframe,embed,object,audio[controls],video[controls],[tabindex],[role],[onclick]'
		)
	)
		return
	return details
}

function describe(node: HTMLElement, mode: TargetMode): TargetHint | undefined {
	if (
		!node.isConnected ||
		node.ownerDocument !== document ||
		!node.matches(selectors[mode]) ||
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
	if (mode === 'expand') return disclosure(node) ? { label, role: 'summary' } : undefined
	if (node instanceof HTMLAnchorElement) {
		const href = !node.hasAttribute('download') && navigable(node.href) ? node.href : undefined
		if (mode === 'open' && !href) return
		return { label, role: 'link', href }
	}
	if (mode === 'open') return
	const role = node.getAttribute('role')
	return {
		label,
		role: role === 'tab' ? 'tab' : node.matches('button,[role="button"]') ? 'button' : 'heading',
	}
}

interface Entry {
	mode: TargetMode
	details?: WeakRef<HTMLDetailsElement>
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

	function reveal(node: HTMLElement, target: Preview, viaHint = false): PageReply {
		reviewed = target.id
		node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
		node.animate?.([{ outline: '3px solid #6366f1' }, { outline: '3px solid transparent' }], 1800)
		return { kind: 'preview', target, ...(viaHint && { viaHint: true }) }
	}

	function find({
		goal,
		semantic,
		mode = 'find',
		hint,
	}: Extract<PageCommand, { action: 'find' }>): PageReply {
		entries.clear()
		reviewed = undefined
		url = location.href
		validUntil = Date.now() + 60_000
		const needle = fold(goal)
		if (!needle) return failure('Enter a goal.')
		const hintKey = hint && fold(hint.label)
		const byLabel = new Map<string, { node: HTMLElement; target: TargetHint } | null>()
		const nodes = document.querySelectorAll<HTMLElement>(selectors[mode])
		// Do not treat a partial scan as evidence that a label is unique.
		if (nodes.length > 1500) return failure('Too many controls to check safely.')
		for (const node of nodes) {
			const target = describe(node, mode)
			if (!target) continue
			const key = fold(target.label)
			if (key !== needle && key !== hintKey && !semantic) continue
			byLabel.set(key, byLabel.has(key) ? null : { node, target })
		}
		const exact = byLabel.get(needle)
		if (exact === null) return failure('Multiple controls match this label.')
		// Always prefer a fresh exact match. A trace only identifies a candidate
		// if its label is still unique and its original attributes still match.
		const prior = hintKey ? byLabel.get(hintKey) : undefined
		const match =
			exact ??
			(hint &&
			prior &&
			prior.target.label === hint.label &&
			prior.target.role === hint.role &&
			(hint.href === undefined || prior.target.href === hint.href)
				? prior
				: undefined)
		if (!match && !semantic) return failure('No exact label match.')
		const candidates: Candidate[] = []
		const items = match ? [match] : [...byLabel.values()].filter((item) => item !== null)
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
			if (!match && /(?:https?:\/\/|www\.|\S+@\S+)/i.test(item.target.label)) continue
			// randomUUID is unavailable on plain HTTP origins.
			const id = crypto.getRandomValues(new Uint32Array(4)).join('-')
			const preview = { ...item.target, id }
			const details = mode === 'expand' ? disclosure(item.node) : undefined
			entries.set(id, {
				mode,
				node: new WeakRef(item.node),
				preview,
				details: details && new WeakRef(details),
			})
			if (match) return reveal(item.node, preview, !exact)
			candidates.push({ id, label: preview.label })
			if (candidates.length === 16) break
		}
		return candidates.length
			? { kind: 'choices', candidates }
			: failure('No unique labels available.')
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
		if (request.action === 'find') return find(request)
		const entry = entries.get(request.id)
		const node = entry?.node.deref()
		const target = entry && node && describe(node, entry.mode)
		const details = entry?.details?.deref()
		if (
			!entry ||
			!target ||
			!node ||
			(entry.mode === 'expand' && (!details || node.parentElement !== details)) ||
			url !== location.href ||
			Date.now() >= validUntil ||
			target.label !== entry.preview.label ||
			target.role !== entry.preview.role ||
			target.href !== entry.preview.href
		) {
			return failure('Target changed or expired. Find it again.')
		}
		if (request.action === 'reveal' && !reviewed) return reveal(node, entry.preview)
		if (
			request.action === 'expand' &&
			reviewed === request.id &&
			entry.mode === 'expand' &&
			details
		) {
			// Use the native disclosure state. Never dispatch a click or toggle a
			// disclosure back to closed if it was already open.
			entries.clear()
			reviewed = undefined
			if (!details.open) details.open = true
			if (!details.open || node.parentElement !== details || !describe(node, entry.mode))
				return failure('Could not verify the expanded section.')
			return { kind: 'expanded' }
		}
		if (request.action === 'verify' && reviewed === request.id && target.href) {
			entries.clear()
			reviewed = undefined
			return { kind: 'verified', href: target.href }
		}
		return failure('No reviewed link available.')
	}
}

// Retry only a read that missed. Navigation, invalid requests and action
// commands never enter this observer. Reserve time to deliver the IPC reply.
function waitForText(
	request: Extract<PageRequest, { action: 'read' }>,
	handle: (request: PageRequest) => PageReply,
	sendResponse: (result: PageReply) => void,
	initial: PageReply
): void {
	const duration = Math.min(1_000, request.expiresAt - Date.now() - 50)
	if (duration <= 0) return sendResponse(initial)
	let settled = false
	let debounce: number | undefined
	const observer = new MutationObserver(() => {
		if (settled) return
		window.clearTimeout(debounce)
		debounce = window.setTimeout(() => check(false), 30)
	})
	function finish(result: PageReply): void {
		if (settled) return
		settled = true
		observer.disconnect()
		window.clearTimeout(deadline)
		window.clearTimeout(debounce)
		window.removeEventListener('pagehide', onHide)
		sendResponse(result)
	}
	function onHide(): void {
		finish(failure('Tab changed while waiting for text.'))
	}
	function check(final: boolean): void {
		if (settled) return
		let result: PageReply
		try {
			result = handle(request)
		} catch {
			result = failure('Could not inspect this page.')
		}
		if (final || !missingText(result)) finish(result)
	}
	observer.observe(document, {
		subtree: true,
		childList: true,
		characterData: true,
		attributes: true,
		attributeFilter: ['class', 'style', 'hidden', 'open', 'inert', 'aria-hidden'],
	})
	window.addEventListener('pagehide', onHide, { once: true })
	const deadline = window.setTimeout(() => check(true), duration)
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
			const result = handle(message)
			if (message.action === 'read' && message.waitForText === true && missingText(result)) {
				waitForText(message, handle, sendResponse, result)
				return true
			}
			sendResponse(result)
		} catch {
			sendResponse(failure('Could not inspect this page.'))
		}
	})
}
