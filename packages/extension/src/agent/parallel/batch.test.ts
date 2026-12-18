import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type Result, type SourceTab, findInTabs, listTabs, openReviewed } from './batch'
import type { PageReply, PageRequest, Preview } from './targets'

function tab(id: number): SourceTab {
	return { id, windowId: 8, url: `https://source.test/${id}`, title: `Source ${id}` }
}

const goal = 'Annual report'
const exact = {
	id: 'local',
	role: 'link',
	label: goal,
	href: 'https://reports.test/annual',
} satisfies Preview
const similar = {
	id: 'suggestion',
	role: 'link',
	label: 'Yearly review',
	href: 'https://other.test/review',
} satisfies Preview
const choices: PageReply = {
	kind: 'choices',
	candidates: [{ id: similar.id, label: similar.label }],
}
const reviewed: Result = { tab: tab(1), target: exact, message: 'Local', ms: 1 }
const signal = new AbortController().signal
const send =
	vi.fn<(id: number, request: PageRequest, options: { frameId: number }) => Promise<PageReply>>()
const get = vi.fn<(id: number) => Promise<SourceTab & { pendingUrl?: string }>>()
const create = vi.fn()
const query = vi.fn()
const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
	vi.stubGlobal('chrome', {
		tabs: {
			sendMessage: send.mockReset(),
			get: get.mockReset().mockImplementation(async (id) => tab(id)),
			create: create.mockReset().mockResolvedValue({ id: 99 }),
			query: query.mockReset(),
		},
	})
	vi.stubGlobal('fetch', fetchMock.mockReset())
})

afterEach(() => vi.unstubAllGlobals())

describe('tab selection', () => {
	it('offers only loaded, usable web tabs in the current window', async () => {
		const ready = { ...tab(1), status: 'complete' }
		query.mockResolvedValue([
			ready,
			{ ...ready, id: 2, url: 'chrome://settings' },
			{ ...ready, id: 3, status: 'loading' },
			{ ...ready, id: 4, frozen: true },
			{ ...ready, id: 5, discarded: true },
			{ ...ready, id: 6, url: 'https://user:secret@private.test/' },
		])
		expect(await listTabs()).toEqual([tab(1)])
		expect(query).toHaveBeenCalledWith({ currentWindow: true })
	})

	it('rejects duplicate, oversized or cross-window batches before contacting a tab', async () => {
		for (const selection of [
			[tab(1), tab(1)],
			[1, 2, 3, 4, 5].map(tab),
			[tab(1), { ...tab(2), windowId: 9 }],
		]) {
			await expect(findInTabs(selection, goal, undefined, signal)).rejects.toThrow()
		}
		expect(send).not.toHaveBeenCalled()
	})
})

describe('findInTabs', () => {
	it('starts all reads together, streams local results, and ranks only unresolved tabs in one Jev call', async () => {
		const slow = Promise.withResolvers<PageReply>()
		const local = Promise.withResolvers<Result>()
		const tabs = [tab(1), tab(2), tab(3)]
		send
			.mockReturnValueOnce(slow.promise)
			.mockResolvedValueOnce({ kind: 'preview', target: exact })
			.mockResolvedValueOnce({
				kind: 'choices',
				candidates: [{ id: 'unrelated', label: 'Shopping cart' }],
			})
			.mockResolvedValueOnce({ kind: 'preview', target: similar })
		fetchMock.mockResolvedValueOnce(
			Response.json({
				model: 'jev-1.16.0',
				answers: {
					page1: {
						type: 'choice',
						choice: 'none',
						confidence: 0.97,
						probabilities: { page1_item0: 0.03, none: 0.97 },
					},
					page0: {
						type: 'choice',
						choice: 'page0_item0',
						confidence: 0.93,
						probabilities: { page0_item0: 0.95, none: 0.05 },
					},
				},
			})
		)

		const batch = findInTabs(tabs, goal, 'test-key', signal, local.resolve)
		expect(send.mock.calls.map(([id]) => id)).toEqual([1, 2, 3])
		expect(await local.promise).toMatchObject({ tab: tab(2), target: exact })
		expect(fetchMock).not.toHaveBeenCalled()
		slow.resolve(choices)
		const rows = await batch

		expect(fetchMock).toHaveBeenCalledOnce()
		const body = fetchMock.mock.calls[0][1]!.body as string
		expect(JSON.parse(body).questions).toMatchObject({
			page0: { criteria: { page0_item0: similar.label } },
			page1: { criteria: { page1_item0: 'Shopping cart' } },
		})
		expect(body).not.toMatch(/source\.test|reports\.test|Source 2|suggestion/)
		expect(rows.map((row) => row.target)).toEqual([similar, exact, undefined])
		expect(rows[2].message).toMatch(/no confident match/i)
		expect(send).toHaveBeenCalledTimes(4)
		expect(send).toHaveBeenLastCalledWith(
			1,
			expect.objectContaining({ action: 'reveal', id: similar.id, url: tab(1).url }),
			{ frameId: 0 }
		)
		expect(create).not.toHaveBeenCalled()
	})

	it('isolates a closed tab and a failed provider without losing exact matches', async () => {
		send
			.mockRejectedValueOnce(new Error('Disconnected'))
			.mockResolvedValueOnce({ kind: 'preview', target: exact })
			.mockResolvedValueOnce(choices)
		fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }))
		const results = await findInTabs([tab(1), tab(2), tab(3)], goal, 'test-key', signal)
		expect(results.map((row) => row.target)).toEqual([undefined, exact, undefined])
		expect(results[0].message).toMatch(/unavailable/i)
		expect(results[2].message).toContain('503')
		expect(create).not.toHaveBeenCalled()
	})

	it('stops an in-flight read and ignores late results after cancellation', async () => {
		const controller = new AbortController()
		const late = Promise.withResolvers<PageReply>()
		const onResult = vi.fn()
		send.mockReturnValueOnce(late.promise)
		const batch = findInTabs([tab(1)], goal, 'test-key', controller.signal, onResult)
		controller.abort()
		await expect(batch).rejects.toMatchObject({ name: 'AbortError' })
		late.resolve(choices)
		await late.promise
		expect(onResult).not.toHaveBeenCalled()
		expect(fetchMock).not.toHaveBeenCalled()
		expect(create).not.toHaveBeenCalled()
	})
})

describe('openReviewed', () => {
	it('only opens the selected, reverified preview in the source window after explicit approval', async () => {
		send
			.mockResolvedValueOnce({ kind: 'preview', target: exact })
			.mockResolvedValueOnce({ kind: 'preview', target: similar })
		const previews = await findInTabs([tab(1), tab(2)], goal, undefined, signal)
		expect(fetchMock).not.toHaveBeenCalled()
		expect(get).not.toHaveBeenCalled()
		expect(create).not.toHaveBeenCalled()

		const verified = Promise.withResolvers<PageReply>()
		send.mockReturnValueOnce(verified.promise)
		const opening = openReviewed([previews[1]], signal)
		expect(send).toHaveBeenLastCalledWith(
			2,
			expect.objectContaining({ action: 'verify', url: tab(2).url, id: similar.id }),
			{ frameId: 0 }
		)
		expect(create).not.toHaveBeenCalled()
		verified.resolve({ kind: 'verified', href: similar.href })
		expect(await opening).toMatchObject([{ tab: tab(2), opened: true }])
		expect(get).toHaveBeenCalledWith(2)
		expect(create).toHaveBeenCalledOnce()
		expect(create).toHaveBeenCalledWith({ url: similar.href, windowId: 8, active: false })
	})

	it.each([
		{
			change: 'source URL',
			current: { ...tab(1), url: 'https://source.test/new' },
			href: exact.href,
		},
		{ change: 'source window', current: { ...tab(1), windowId: 9 }, href: exact.href },
		{
			change: 'pending navigation',
			current: { ...tab(1), pendingUrl: 'https://next.test/' },
			href: exact.href,
		},
		{ change: 'link destination', current: tab(1), href: 'https://unexpected.test/' },
	])('refuses to open after a change to $change', async ({ current, href }) => {
		get.mockResolvedValueOnce(current)
		send.mockResolvedValueOnce({ kind: 'verified', href })
		const [row] = await openReviewed([reviewed], signal)
		expect(row.opened).not.toBe(true)
		expect(row.target).toBeUndefined()
		expect(create).not.toHaveBeenCalled()
	})

	it('opens only the still-valid link when one preview expired and one has no safe URL', async () => {
		send
			.mockResolvedValueOnce({ kind: 'error', message: 'Preview expired.' })
			.mockResolvedValueOnce({ kind: 'verified', href: similar.href })
		const blocked = { ...exact, href: 'mailto:feedback@example.test' }
		const rows = await openReviewed(
			[
				reviewed,
				{ ...reviewed, tab: tab(2), target: blocked },
				{ ...reviewed, tab: tab(3), target: similar },
			],
			signal
		)
		expect(rows.filter((row) => row.opened).map((row) => row.tab.id)).toEqual([3])
		expect(create).toHaveBeenCalledOnce()
		expect(create).toHaveBeenCalledWith({ url: similar.href, windowId: 8, active: false })
	})

	it('does not navigate after cancellation, even if a successful verification arrives', async () => {
		const controller = new AbortController()
		const reply = Promise.withResolvers<PageReply>()
		send.mockReturnValueOnce(reply.promise)
		const opening = openReviewed([reviewed], controller.signal)
		controller.abort()
		reply.resolve({ kind: 'verified', href: exact.href })
		const [row] = await opening
		expect(row.opened).not.toBe(true)
		expect(create).not.toHaveBeenCalled()
	})
})
