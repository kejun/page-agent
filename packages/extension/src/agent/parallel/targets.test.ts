// @vitest-environment happy-dom
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { type PageRequest, createTargetSession, initParallelTargets } from './targets'

const scroll = vi.fn<(node: HTMLElement) => void>()

function envelope() {
	return { type: 'PAGE_AGENT_PARALLEL' as const, url: location.href, expiresAt: Date.now() + 1000 }
}

function find(goal: string, semantic = false): PageRequest {
	return { ...envelope(), action: 'find', goal, semantic }
}

function verify(id: string): PageRequest {
	return { ...envelope(), action: 'verify', id }
}

beforeEach(() => {
	vi.useFakeTimers()
	history.replaceState({}, '', '/workspace')
	document.body.innerHTML = '<a href="/reports">Reports</a>'
	// Simulate a highlight without starting an animation or scrolling the test window.
	scroll.mockClear()
	vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
		this: HTMLElement
	) {
		scroll(this)
	})
	vi.spyOn(HTMLElement.prototype, 'animate').mockReturnValue({} as Animation)
})

afterEach(() => {
	document.body.replaceChildren()
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe('parallel target discovery', () => {
	it('prefers an exact visible label even in semantic mode and never clicks it', () => {
		document.body.innerHTML = `
			<button disabled>Open reports</button>
			<div aria-hidden="true"><h2>Open reports</h2></div>
			<div contenteditable="true"><h3>Open reports</h3></div>
			<a style="opacity:0" href="/hidden">Open reports</a>
			<button aria-label=" Open    reports ">Go</button>
		`
		const button = document.querySelector('button[aria-label]')!
		const click = vi.fn()
		button.addEventListener('click', click)
		const handle = createTargetSession()
		const reply = handle(find('open REPORTS', true))
		assert(reply.kind === 'preview')
		expect(reply.target).toMatchObject({ role: 'button', label: 'Open reports' })
		expect(scroll).toHaveBeenCalledWith(button)
		expect(click).not.toHaveBeenCalled()
		expect(handle(verify(reply.target.id)).kind).toBe('error')
	})

	it('never guesses between duplicate labels or sends partial matches in local mode', () => {
		document.body.insertAdjacentHTML('beforeend', '<button> reports </button><h1>Settings</h1>')
		const handle = createTargetSession()
		expect(handle(find('Reports', true))).toMatchObject({ kind: 'error', message: /Multiple/ })
		expect(handle(find('Report')).kind).toBe('error')
		expect(scroll).not.toHaveBeenCalled()
	})

	it('sends only bounded unique labels and opaque IDs for semantic ranking', () => {
		document.body.innerHTML = `
			<h1>finance@example.test</h1><button>www.example.test</button>
			<h3>Read https://private.test</h3><span role="tab">${'x'.repeat(81)}</span>
			<button>Copy</button><button>COPY</button>
			<a href="/private?token=secret" aria-label="Reports">Private text</a>
			${Array.from({ length: 20 }, (_, i) => `<button>Item ${i}</button>`).join('')}
		`
		const reply = createTargetSession()(find('annual overview', true))
		assert(reply.kind === 'choices')
		expect(reply.candidates.map(({ label }) => label)).toEqual([
			'Reports',
			...Array.from({ length: 15 }, (_, i) => `Item ${i}`),
		])
		expect(new Set(reply.candidates.map(({ id }) => id)).size).toBe(16)
		for (const candidate of reply.candidates) {
			expect(candidate).toEqual({ id: expect.any(String), label: expect.any(String) })
		}
		expect(JSON.stringify(reply)).not.toMatch(/private|secret/i)
		expect(scroll).not.toHaveBeenCalled()
	})

	it('retains relevant labels beyond the first 16 and skips nested form content', () => {
		document.body.innerHTML =
			'<button><textarea>private</textarea>comments</button>' +
			Array.from({ length: 40 }, (_, i) => `<h2>News ${i}</h2>`).join('') +
			'<a href="/annual">Annual report</a>'
		const response = createTargetSession()(find('Find annual spending', true))
		assert(response.kind === 'choices')
		expect(response.candidates[0].label).toBe('Annual report')
		expect(response.candidates).toHaveLength(16)
		expect(JSON.stringify(response)).not.toMatch(/comments|private/)
	})

	it('refuses a partial scan even if the first label appears unique', () => {
		document.body.insertAdjacentHTML('beforeend', '<h2>Other</h2>'.repeat(1500))
		expect(createTargetSession()(find('Reports')).kind).toBe('error')
	})
})

describe('reviewed links', () => {
	it('refuses invented IDs and rechecks the link after remote ranking, before revealing it', () => {
		const handle = createTargetSession()
		const reply = handle(find('annual report', true))
		assert(reply.kind === 'choices')
		const reveal = { ...envelope(), action: 'reveal' as const }
		expect(handle({ ...reveal, id: 'unknown' }).kind).toBe('error')
		document.querySelector('a')!.href = '/changed'
		expect(handle({ ...reveal, id: reply.candidates[0].id }).kind).toBe('error')
		expect(scroll).not.toHaveBeenCalled()
	})

	it('requires review of the same candidate and consumes the verified link once', () => {
		document.body.insertAdjacentHTML('beforeend', '<a href="/history">History</a>')
		const handle = createTargetSession()
		const result = handle(find('recent activity', true))
		assert(result.kind === 'choices')
		const [first, second] = result.candidates
		expect(handle(verify(second.id)).kind).toBe('error')
		const reveal = { ...envelope(), action: 'reveal' as const, id: second.id }
		expect(handle(reveal)).toMatchObject({ kind: 'preview', target: { label: 'History' } })
		expect(handle(reveal).kind).toBe('error')
		expect(handle(verify(first.id)).kind).toBe('error')
		expect(handle(verify(second.id))).toEqual({
			kind: 'verified',
			href: location.origin + '/history',
		})
		expect(handle(verify(second.id)).kind).toBe('error')
	})

	it.each([
		'changed URL',
		'replaced node',
		'new label',
		'new href',
		'hidden',
		'new search',
		'expired',
	])('rejects a stale preview after %s', (change) => {
		const handle = createTargetSession()
		const result = handle(find('Reports'))
		assert(result.kind === 'preview')
		const link = document.querySelector('a')!
		if (change === 'changed URL') history.replaceState({}, '', '/different')
		if (change === 'replaced node') link.replaceWith(link.cloneNode(true))
		if (change === 'new label') link.textContent = 'Other'
		if (change === 'new href') link.href = '/elsewhere'
		if (change === 'hidden') link.hidden = true
		if (change === 'new search') handle(find('Missing'))
		if (change === 'expired') vi.advanceTimersByTime(60_000)
		// A fresh request cannot revive a target from a previous document state.
		expect(handle(verify(result.target.id)).kind).toBe('error')
	})

	it.each([
		'javascript:void(0)',
		'https://user:password@example.test/',
		'data:text/plain,x',
		'download',
	])('never verifies a non-navigable or download link (%s)', (value) => {
		const link = document.querySelector('a')!
		if (value === 'download') link.download = 'report.csv'
		else link.href = value
		const handle = createTargetSession()
		const result = handle(find('Reports'))
		assert(result.kind === 'preview')
		expect(result.target.href).toBeUndefined()
		expect(handle(verify(result.target.id)).kind).toBe('error')
	})

	it('checks the original tab URL and deadline before inspecting a page', () => {
		const handle = createTargetSession()
		const original = find('Reports')
		expect(handle({ ...original, url: location.origin + '/different' }).kind).toBe('error')
		vi.advanceTimersByTime(1000)
		expect(handle(original).kind).toBe('error')
		expect(scroll).not.toHaveBeenCalled()
	})
})

describe('parallel content messages', () => {
	it('accepts only this extension’s side panel in the top-level document', () => {
		type Listener = (
			message: unknown,
			sender: chrome.runtime.MessageSender,
			reply: (value: unknown) => void
		) => void
		const addListener = vi.fn<(listener: Listener) => void>()
		const getURL = (path: string) => `chrome-extension://test-id/${path}`
		vi.stubGlobal('chrome', { runtime: { id: 'test-id', getURL, onMessage: { addListener } } })
		initParallelTargets()
		const [listener] = addListener.mock.calls[0]
		const sender = { id: 'test-id', url: getURL('sidepanel.html') }
		const reply = vi.fn()
		const request = find('Reports')
		listener(request, { ...sender, id: 'other-id' }, reply)
		listener(request, { ...sender, url: location.href }, reply)
		listener({ ...request, type: 'OTHER' }, sender, reply)
		const top = vi.spyOn(window, 'top', 'get').mockReturnValue(null)
		listener(request, sender, reply)
		top.mockRestore()
		expect(reply).not.toHaveBeenCalled()
		listener(request, sender, reply)
		expect(reply).toHaveBeenCalledWith(expect.objectContaining({ kind: 'preview' }))
	})
})

describe('read excerpts', () => {
	const read = (query = ''): PageRequest => ({ ...envelope(), action: 'read', query })
	it('reads rendered text without controls and does not disturb an existing preview', () => {
		document.body.insertAdjacentHTML(
			'beforeend',
			`<textarea>secret</textarea><div hidden>secret</div><p aria-hidden="true">secret</p>
		<script>secret</script><div contenteditable>secret</div><input value="secret"><span role="textbox">secret</span><p>Demo: <b>42</b> units</p>`
		)
		const handle = createTargetSession()
		const match = handle(find('Reports'))
		assert(match.kind === 'preview')
		expect(handle(read('demo: 42'))).toEqual({
			kind: 'text',
			text: 'Reports Demo: 42 units',
			truncated: false,
		})
		expect(handle(read('secret')).kind).toBe('error')
		expect(handle(verify(match.target.id)).kind).toBe('verified')
	})
	it('bounds source size and centers a literal hit with context', () => {
		document.body.innerHTML = '<p>' + 'a'.repeat(1800) + ' c++ ' + 'b'.repeat(68000) + ' end</p>'
		const handle = createTargetSession()
		const reply = handle(read('C++'))
		assert(reply.kind === 'text')
		expect(reply.text).toContain(' c++ ')
		expect(reply.text).toHaveLength(1200)
		expect(reply.truncated).toBe(true)
		expect(handle(read('end')).kind).toBe('error')
		expect(handle(read('x'.repeat(81))).kind).toBe('error')
		expect(scroll).not.toHaveBeenCalled()
	})
})
