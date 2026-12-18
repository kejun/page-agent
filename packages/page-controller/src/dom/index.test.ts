import { afterEach, describe, expect, it, vi } from 'vitest'

import domTree from './dom_tree/index.js'
import type { FlatDomTree } from './dom_tree/type'
import { flatTreeToString } from './index'

afterEach(() => {
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

// Supply layout for happy-dom without drawing highlight overlays.
function snapshot(viewportExpansion = 0): string {
	return flatTreeToString(
		domTree({
			doHighlightElements: true,
			focusHighlightIndex: 9999,
			interactiveBlacklist: [],
			interactiveWhitelist: [],
			viewportExpansion,
		}),
		['data-hover-*']
	)
}

function layout(html: string, hit?: HTMLElement): void {
	document.body.innerHTML = html
	const elements = Array.from(document.body.querySelectorAll<HTMLElement>('*'))
	for (const element of elements) {
		const rect = new DOMRect(0, Number(element.dataset.y ?? 0), 180, 36)
		Object.defineProperties(element, {
			offsetWidth: { value: rect.width },
			offsetHeight: { value: rect.height },
			clientWidth: { value: rect.width },
			clientHeight: { value: rect.height },
			scrollWidth: { value: rect.width },
			scrollHeight: { value: element.matches('section') ? 200 : rect.height },
		})
		vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect)
		vi.spyOn(element, 'getClientRects').mockReturnValue([rect] as unknown as DOMRectList)
		vi.spyOn(element, 'checkVisibility').mockImplementation(
			(options) => !options?.checkOpacity || !element.closest('[style*="opacity:0"]')
		)
	}
	vi.spyOn(document, 'elementFromPoint').mockReturnValue(hit ?? elements.at(-1)!)
	vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
		return this.startContainer.parentElement!.getClientRects()
	})
}

describe('snapshot visibility', () => {
	it.each([
		'<button style="opacity:0" aria-label="More">secret</button>',
		'<div style="opacity:0"><button aria-label="More">secret</button></div>',
	])('marks a hit-testable transparent target without indexing hidden text: %s', (html) => {
		layout(html)
		const result = snapshot()
		expect(result).toContain('aria-label=More')
		expect(result).toContain('data-hover-only="true"')
		expect(result).not.toContain('secret')
	})
	it('does not trust a page-supplied hover marker, even with a wildcard attribute filter', () => {
		layout('<button data-hover-only="true">Save</button>')
		expect(snapshot()).not.toContain('data-hover-only')
	})
	it('leaves an input with a visible select proxy actionable', () => {
		layout(
			'<div class="ant-select-selector"><input style="opacity:0" role="combobox" aria-haspopup="listbox"></div>'
		)
		expect(snapshot()).toContain('role=combobox')
		expect(snapshot()).not.toContain('data-hover-only')
	})
	it.each([0, -1])(
		'keeps static text separate from scroll targets and omits clipped text (expansion %s)',
		(expansion) => {
			layout(
				'<section style="display:block;overflow-y:auto">Next<span data-y="70">secret</span><span style="opacity:0">secret</span><span aria-hidden="true">secret</span><button>OK</button></section>'
			)
			const result = snapshot(expansion)
			expect(result).toContain('data-scrollable=')
			expect(result).toMatch(/\n\s*Next\n/)
			expect(result).toContain('>OK')
			expect(result).not.toContain('secret')
		}
	)
	it('does not advertise a transparent non-hit target in full-page mode', () => {
		layout('<button style="opacity:0" aria-label="secret">secret</button>', document.body)
		expect(snapshot(-1)).not.toContain('secret')
	})
	it('does not expose clipped control values when reading the full page', () => {
		layout(
			'<section style="display:block;overflow-y:auto">Header<input data-y="120" value="secret"><button data-y="80" aria-label="secret"></button></section><button data-y="6000">Far down</button>'
		)
		const result = snapshot(-1)
		expect(result).toContain('Header')
		expect(result).toContain('>Far down')
		expect(result).not.toContain('secret')
	})
	it('retains offscreen context in full-page mode without ranging every text node', () => {
		layout('<div data-y="6000">Far down</div>')
		const range = vi.spyOn(document, 'createRange')
		expect(snapshot(-1)).toContain('Far down')
		expect(range).not.toHaveBeenCalled()
	})
	it('honors visibility on both standalone and nested labels', () => {
		const tree: FlatDomTree = {
			rootId: 'root',
			map: {
				root: { tagName: 'div', children: ['a', 'b'], isVisible: true, isTopElement: true },
				a: { type: 'TEXT_NODE', isVisible: false, text: 'hidden' },
				b: { tagName: 'button', highlightIndex: 1, children: ['c', 'd'] },
				c: { type: 'TEXT_NODE', isVisible: true, text: 'visible' },
				d: { type: 'TEXT_NODE', isVisible: false, text: 'hidden' },
			},
		}
		expect(flatTreeToString(tree)).toContain('visible')
		expect(flatTreeToString(tree)).not.toContain('hidden')
	})
})
