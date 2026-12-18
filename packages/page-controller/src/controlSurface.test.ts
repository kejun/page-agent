import { afterEach, describe, expect, it, vi } from 'vitest'

import { clickElement } from './actions'
import { guardNestedAction, isVisibleCheckable } from './dropdown'

function toggle(type = 'checkbox', wrapper = false) {
	document.body.innerHTML = `<main id="root" data-page-agent-not-interactive="true">
		<label><span><input type="${type}" style="opacity:0" aria-label="Select all">${wrapper ? '' : '<span></span>'}</span></label>
	</main>`
	const label = document.querySelector('label')!
	const input = label.querySelector('input')!
	const marker = (input.nextElementSibling || input.parentElement) as HTMLElement
	marker.style.border = '1px solid black'
	for (const part of [input, label, marker])
		vi.spyOn(part, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 16, 16))
	vi.spyOn(document, 'elementFromPoint').mockReturnValue(input)
	return { input, label, marker }
}

afterEach(() => {
	vi.useRealTimers()
	vi.restoreAllMocks()
	document.body.replaceChildren()
})

describe('styled native toggles', () => {
	it.each([
		['checkbox', false],
		['radio', true],
	] as const)('accepts the %s beneath its own visible marker', (type, wrapper) => {
		const { input, label } = toggle(type, wrapper)
		expect(isVisibleCheckable(input, input, 18, 18)).toBe(true)
		expect(isVisibleCheckable(label, input, 18, 18)).toBe(true)
		expect(() => guardNestedAction(label, input)).not.toThrow()
		expect(() => guardNestedAction(document.body, input)).toThrow(/separate control/)
	})

	it.each([
		'disabled',
		'aria-disabled',
		'aria-hidden',
		'inert',
		'hidden',
		'for',
		'second action',
		'role',
	])('refuses a disabled, hidden or ambiguous binding (%s)', (kind) => {
		const { input, label } = toggle()
		if (kind === 'second action') label.append(document.createElement('button'))
		else if (kind === 'role') label.setAttribute('role', 'button')
		else if (kind === 'for') {
			label.htmlFor = 'another-input'
			document.body.appendChild(document.createElement('input')).id = label.htmlFor
		} else input.setAttribute(kind, 'true')
		expect(isVisibleCheckable(input, input, 18, 18)).toBe(false)
		expect(() => guardNestedAction(label, input)).toThrow(/separate control/)
	})

	it('rejects invisible inputs without a painted marker at the hit point', () => {
		const { input, label, marker } = toggle()
		const visible = () => isVisibleCheckable(input, input, 18, 18)
		expect(isVisibleCheckable(input, input, 38, 38)).toBe(false)
		label.style.opacity = '0'
		expect(visible()).toBe(false)
		label.style.opacity = '1'
		marker.style.display = 'none'
		expect(visible()).toBe(false)
		marker.style.display = 'inline-block'
		marker.style.border = '1px solid rgba(255, 255, 255, 0)'
		expect(visible()).toBe(false)
		marker.style.border = 'none'
		expect(visible()).toBe(false)
		input.type = 'text'
		marker.style.border = '1px solid black'
		expect(visible()).toBe(false)
	})

	it.each([true, false])('activates the exact hit once, indexed by label=%s', async (byLabel) => {
		const { input, label } = toggle('checkbox', byLabel)
		const changed = vi.fn()
		input.onchange = changed
		vi.useFakeTimers()
		await Promise.all([clickElement(byLabel ? label : input, true), vi.runAllTimersAsync()])
		expect(input.checked).toBe(true)
		expect(changed).toHaveBeenCalledOnce()
	})

	it('stops if the marker disappears during the press', async () => {
		const { input, marker } = toggle()
		input.onmousedown = () => marker.remove()
		vi.useFakeTimers()
		await expect(Promise.all([clickElement(input, true), vi.runAllTimersAsync()])).rejects.toThrow(
			/changed before activation/
		)
		expect(input.checked).toBe(false)
	})
})

const edit = `<div role="button" aria-label="Edit">
	<span role="button" aria-label="edit"><svg aria-hidden="true" focusable="false"><path/></svg></span>
</div>`
const page = `<ul>
	<li title="2"><a tabindex="0" role="button" aria-label="Page 2">2</a></li>
	<li><a aria-current="page" aria-label="Page 1">1</a></li>
</ul>`

function guard(markup: string) {
	document.body.innerHTML = markup
	const owner = document.querySelector<HTMLElement>('li[title], div')!
	guardNestedAction(owner, owner.querySelector('path') || owner.firstElementChild!)
}

describe('nested action identities', () => {
	it.each([edit, page, page.replaceAll('Page', '第')])(
		'shares the sole matching icon or page number',
		(markup) => {
			expect(() => guard(markup)).not.toThrow()
		}
	)

	it.each([
		edit.replace('aria-label="edit"', 'aria-label="remove"'),
		edit.replace('<span', '<span tabindex="0"'),
		edit.replace('<span', '<span onclick="remove()"'),
		edit.replace('<span', '<span aria-disabled="true"'),
		edit.replace('<span', '<button').replace('</span>', '</button>'),
		page.replace('<a', '<a href="/other"'),
		page.replace('Page 2', 'Page 3'),
		page.replace('Page 2', 'Remove 2'),
		page.replace('aria-current', 'data-current'),
		page.replace('title="2"', 'title="3"'),
		page.replace('<li', '<li role="menuitem"'),
		page.replace('</li>', '<button>Remove</button></li>'),
	])('blocks a separate, disabled or ambiguous control (%s)', (markup) => {
		expect(() => guard(markup)).toThrow(/separate control/)
	})
})
