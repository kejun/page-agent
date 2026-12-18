// This function runs inside Chromium. The real Ant Design components render their popups in portals.
export function mount(kind) {
	const { createElement: h, useState } = window.React
	const { Select, Dropdown, Modal, Popover } = window.antd
	window.activated = []
	window.hits = []
	document.addEventListener(
		'click',
		(e) => {
			const target = e.target
			const row = target.closest('[role="menuitem"],.ant-select-item-option')
			if (row) window.hits.push([target.localName, target.className, row.textContent].join(' '))
		},
		true
	)

	function Example() {
		const [dialog, setDialog] = useState('')
		const [entries, setEntries] = useState(['Alpha', 'Beta', 'Gamma'])
		const [open, setOpen] = useState(false)
		window.refreshList = () => setEntries(['Alpha', 'New option', 'Gamma'])

		function activate(key) {
			window.activated.push(key)
			setDialog(key)
		}

		function label(key) {
			const nested = h('span', {}, h('span', {}, h('b', {}, key)))
			if (kind === 'short label') return h('span', { onClick: () => activate(key) }, nested)
			if (kind === 'popover')
				return h(
					Popover,
					{
						content: 'Details for ' + key,
						trigger: 'click',
						onOpenChange: (next) => {
							if (next) window.activated.push(key)
						},
					},
					nested
				)
			return nested
		}

		const select = kind === 'search' || kind === 'plain'
		const control = select
			? h(Select, {
					style: { width: 280 },
					showSearch: kind === 'search',
					onBlur: () => {
						if (kind === 'search') setEntries([])
					},
					options: entries.map((value) => ({ value, label: label(value) })),
					placeholder: 'Choose',
					onChange: activate,
				})
			: h(
					Dropdown,
					{
						trigger: ['click'],
						// Keep the parent mounted while its child popover is open.
						...(kind === 'popover' && {
							open,
							onOpenChange: (next, info) => {
								if (info?.source !== 'menu') setOpen(next)
							},
						}),
						overlayStyle: { width: 300 },
						menu: {
							items: entries.map((key) => {
								if (kind === 'submenu' && key === 'Beta')
									return {
										key: 'group',
										label: label(key),
										children: [{ key: 'Beta', label: 'Inspect' }],
									}
								return { key, label: label(key), disabled: kind === 'disabled' && key === 'Beta' }
							}),
							...(!['short label', 'popover'].includes(kind) && {
								onClick: ({ key }) => activate(key),
							}),
						},
					},
					h('button', {}, 'Choose')
				)

		return h(
			'div',
			{},
			control,
			h(Modal, { open: !!dialog, footer: null, title: 'Details for ' + dialog }, 'Review selection')
		)
	}
	window.ReactDOM.createRoot(document.getElementById('app')).render(h(Example))
}
