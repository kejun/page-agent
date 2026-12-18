import chalk from 'chalk'

export * from './autoFixer'

/**
 * Wait for `seconds`. If a `signal` is provided, the wait is cancellable:
 * aborting rejects with the signal's reason (an `AbortError`).
 */
export async function waitFor(seconds: number, signal?: AbortSignal): Promise<void> {
	if (!signal) {
		await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
		return
	}
	signal.throwIfAborted()
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort)
			resolve()
		}, seconds * 1000)
		const onAbort = () => {
			clearTimeout(timer)
			// reason is a DOMException AbortError.
			reject(signal.reason as DOMException)
		}
		signal.addEventListener('abort', onAbort, { once: true })
	})
}

//

export function truncate(text: string, maxLength: number): string {
	if (text.length > maxLength) {
		return text.substring(0, maxLength) + '...'
	}
	return text
}

//

export function randomID(existingIDs?: string[]): string {
	let id = Math.random().toString(36).substring(2, 11)

	if (!existingIDs) {
		return id
	}

	const MAX_TRY = 1000
	let tryCount = 0

	while (existingIDs.includes(id)) {
		id = Math.random().toString(36).substring(2, 11)
		tryCount++
		if (tryCount > MAX_TRY) {
			throw new Error('randomID: too many tries')
		}
	}

	return id
}

//
const _global = globalThis as any

if (!_global.__PAGE_AGENT_IDS__) {
	_global.__PAGE_AGENT_IDS__ = []
}

const ids = _global.__PAGE_AGENT_IDS__

/**
 * Generate a random ID.
 * @note Unique within this window.
 */
export function uid() {
	const id = randomID(ids)
	ids.push(id)
	return id
}

const llmsTxtCache = new Map<string, string | null>()
const LLMS_TXT_LIMIT = 1000

async function readLlmsTxt(res: Response, endpoint: string): Promise<string | null> {
	if (!res.body) return null
	const reader = res.body.getReader()
	try {
		if (res.status !== 200 || res.redirected || (res.url && res.url !== endpoint)) return null
		const type = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
		if (type !== 'text/plain' && type !== 'text/markdown' && type !== 'text/x-markdown') return null

		// Bound decoded input even on chunked or compressed responses. Only
		// read far enough to know whether the prompt needs an ellipsis.
		const decoder = new TextDecoder('utf-8', { fatal: true })
		let text = ''
		while (text.length <= LLMS_TXT_LIMIT) {
			const { done, value } = await reader.read()
			if (done) {
				text += decoder.decode()
				break
			}
			const maxBytes = 4 * (LLMS_TXT_LIMIT + 1 - text.length)
			text += decoder.decode(value.subarray(0, maxBytes), { stream: true })
		}
		text = text.trim()
		// SPA fallbacks and login screens can return 200 even as text/plain.
		// Reject markup (including prompt delimiters), but allow Markdown URLs.
		if (!text || text.includes('\0') || /<(?:[!?/]|[a-z][\w.-]*(?=[\s/>]))/i.test(text)) return null
		if (
			/^(?:\{|\[\s*["{\]]|(?:#+\s*)?(?:[45]\d\d\b|(?:page )?not found\b|forbidden\b|access denied\b|internal server error\b|bad gateway\b|service unavailable\b|cannot get \/llms\.txt\b))/i.test(
				text
			)
		)
			return null
		if (text.length <= LLMS_TXT_LIMIT) return text
		const prefix = text.slice(0, LLMS_TXT_LIMIT - 3).replace(/[\ud800-\udbff]$/, '')
		return prefix + '...'
	} finally {
		void reader.cancel().catch(() => {})
	}
}

/** Fetch /llms.txt for a URL's origin. Cached per origin, `null` = tried and not found. */
export async function fetchLlmsTxt(url: string): Promise<string | null> {
	let page: URL
	try {
		page = new URL(url)
	} catch {
		return null
	}
	if (page.protocol !== 'https:' && page.protocol !== 'http:') return null
	const origin = page.origin
	if (llmsTxtCache.has(origin)) return llmsTxtCache.get(origin)!

	const endpoint = `${origin}/llms.txt`
	let result: string | null = null
	try {
		const res = await fetch(endpoint, {
			credentials: 'omit',
			redirect: 'error',
			referrerPolicy: 'no-referrer',
			signal: AbortSignal.timeout(3000),
		})
		result = await readLlmsTxt(res, endpoint)
	} catch {
		console.debug(chalk.gray(`[llms.txt] not available for ${endpoint}`))
	}
	llmsTxtCache.set(origin, result)
	return result
}

/**
 * Simple assertion function that throws an error if the condition is falsy
 * @param condition - The condition to assert
 * @param message - Optional error message
 * @throws Error if condition is falsy
 */
export function assert(condition: unknown, message?: string, silent?: boolean): asserts condition {
	if (!condition) {
		const errorMessage = message ?? 'Assertion failed'

		if (!silent) console.error(chalk.red(`❌ assert: ${errorMessage}`))

		throw new Error(errorMessage)
	}
}

/**
 * Suppress errors from a function.
 */
export async function suppress<T>(fn: () => T | Promise<T>): Promise<Awaited<T> | undefined> {
	try {
		return await fn()
	} catch (error) {
		console.error(error)
		return undefined
	}
}
