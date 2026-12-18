import { afterEach, describe, expect, it, vi } from 'vitest'

import domTree from './dom_tree/index.js'
import type { FlatDomTree } from './dom_tree/type'
import { hoverTarget } from './hoverReveal'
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
		['data-hover-*', 'data-control']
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
			scrollHeight: { value: element.matches('section,ul') ? 200 : rect.height },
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
	it('describes a transparent input over its visible toggle without exposing the hidden value', () => {
		layout(
			'<label><span style="border:1px solid black"><input type="checkbox" style="opacity:0" value="secret"></span></label>'
		)
		const result = snapshot()
		expect(result).toContain('type=checkbox')
		expect(result).not.toMatch(/data-hover-only|secret/)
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

describe('independent targets in composite controls', () => {
	it.each(['auto', 'hidden'])('indexes a pointer row in an overflow-y:%s column', (overflow) => {
		layout(
			'<ul style="overflow-y:' + overflow + '"><li><div style="cursor:pointer">03</div></li></ul>'
		)
		const result = snapshot()
		expect(result).toMatch(/\[\d+\]<li [^>]*>03/)
		expect(result).not.toContain('<div')
	})
	it.each([
		'<li><div>03</div></li>',
		'<li><button style="cursor:pointer">03</button></li>',
		'<li><div style="cursor:pointer"><a href="/">03</a></div></li>',
		'<li><div style="cursor:pointer;opacity:0">03</div></li>',
		'<li aria-disabled="true"><div style="cursor:pointer">03</div></li>',
		'<li><div style="cursor:pointer" data-action="details">03</div></li>',
	])('does not infer an action on a passive or composite list row %s', (row) => {
		layout('<ul style="overflow-y:auto">' + row + '</ul>')
		expect(snapshot()).not.toContain('<li')
	})
	it('identifies a visible preview wrapper without revealing its hidden overlay text', () => {
		layout(
			'<div class="ui-image"><img alt="Forest"><div class="ui-image-mask" style="cursor:pointer;opacity:0">Hidden</div></div>'
		)
		const result = snapshot()
		expect(result).toContain('alt=Forest')
		expect(result).not.toContain('Hidden')
	})
	it('only identifies the overflow counter inside the avatar group', () => {
		layout(
			'<div class="ui-avatar-group"><span class="ui-avatar">A</span><span class="ui-avatar"><span>+2</span></span></div>'
		)
		expect(snapshot()).toMatch(/\[\d+\]<span [^>]*>\+2/)
	})
	it.each(['message', 'notification'])(
		'distinguishes the body of a %s from plain alert text',
		(kind) => {
			const cls = 'ui-' + kind + '-notice'
			layout('<div class="' + cls + '"><div class="' + cls + '-content">Review</div></div>')
			expect(snapshot()).toMatch(/\[\d+\]<div [^>]*>Review/)
			layout('<div role="alert">Review</div>')
			expect(snapshot()).not.toContain('[0]')
		}
	)
	it('only exposes a hit-tested backdrop of a visible open drawer', () => {
		const backdrop = '<div class="ui-drawer-mask" style="position:absolute"></div>'
		const drawer =
			'<div class="ui-drawer ui-drawer-open"><div role="dialog" aria-modal="true">Panel</div>' +
			backdrop +
			'</div>'
		layout(drawer)
		expect(snapshot()).toContain('data-control="backdrop"')
		layout(backdrop)
		expect(snapshot()).not.toContain('backdrop')
		layout(drawer, document.body)
		expect(snapshot(-1)).not.toContain('backdrop')
		layout(drawer.replace('role="dialog"', 'role="dialog" style="opacity:0"'))
		expect(snapshot()).not.toContain('backdrop')
	})
	it('retains the focused numeric value and advertises the hidden stepper on its trigger', () => {
		layout(
			'<div class="ui-input-number"><div class="ui-input-number-actions" style="opacity:0"><span role="button">up</span><span role="button">down</span></div><input role="spinbutton" value="17"></div>'
		)
		const result = snapshot()
		expect(result).toContain('value=17')
		expect(result).toContain('data-hover-reveals="stepper"')
		expect(result).not.toContain('role=button')
		const trigger = document.querySelector('input')!
		expect(hoverTarget(trigger)).toBe(hoverTarget(trigger.parentElement!))
		trigger.disabled = true
		expect(hoverTarget(trigger)).toBeNull()
	})
	it('hints on the trigger until the clear control is painted and separately hittable', () => {
		const combo = (opacity: number) =>
			'<div class="ui-select ui-select-allow-clear" style="cursor:pointer"><input role="combobox"><span class="ui-select-clear" aria-hidden="true" style="cursor:pointer;opacity:' +
			opacity +
			'"><span role="img">secret</span></span></div>'
		layout(combo(0))
		expect(snapshot()).toContain('data-hover-reveals="clear"')
		expect(snapshot()).not.toContain('data-control="clear"')
		const field = document.querySelector('input')!
		expect(hoverTarget(field)).toBe(field.nextElementSibling)
		expect(hoverTarget(field.parentElement!)).toBe(field.nextElementSibling)
		layout(combo(1))
		expect(snapshot()).toContain('data-control="clear"')
		expect(snapshot()).not.toContain('secret')
		expect(hoverTarget(document.querySelector('input')!)).toBeNull()
		layout(combo(1).replace('<input', '<input disabled'))
		expect(snapshot()).not.toContain('data-control="clear"')
	})
	it('does not infer targets from unrelated components or page-supplied hints', () => {
		for (const html of [
			'<span class="ui-avatar">+2</span>',
			'<div class="ui-image"><img alt="Forest"></div>',
			'<div class="ui-message-notice">Plain text</div>',
			'<span aria-hidden="true" class="ui-select-clear" style="cursor:pointer">secret</span>',
		]) {
			layout(html)
			expect(snapshot()).not.toContain('[0]')
		}
		layout('<button data-control="clear" data-hover-reveals="stepper">Action</button>')
		expect(snapshot()).not.toMatch(/data-control|data-hover-reveals/)
	})
})
