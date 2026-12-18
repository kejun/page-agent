// Executed in the page with real React 18 and Ant Design components.
export function cases({ h, A, React, major, emit }) {
	const one = (selector) => document.querySelector(selector)
	const rows = [
		{ key: 'beta', title: 'Beta' },
		{ key: 'alpha', title: 'Alpha' },
	]
	const title = { title: 'Project', dataIndex: 'title' }
	const table = (props) =>
		h(A.Table, { pagination: false, dataSource: rows, columns: [title], ...props })
	const row = '.ant-table-tbody tr.ant-table-row'
	const alpha = row + '[data-row-key="alpha"]'
	const actions = (record) =>
		h(A.Button, { key: record.key, type: 'link', onClick: () => emit(record.key) }, 'Inspect')
	const treeData = rows.map(({ key, title }) => ({ key, title }))

	function collapse(iconOnly) {
		const props = {
			collapsible: iconOnly ? 'icon' : undefined,
			onChange: (keys) => emit([keys].flat().join(',')),
		}
		const body = 'Expanded description'
		return major === 4
			? h(A.Collapse, props, h(A.Collapse.Panel, { key: 'info', header: 'Details' }, body))
			: h(A.Collapse, { ...props, items: [{ key: 'info', label: 'Details', children: body }] })
	}
	const expanded = () =>
		one('.ant-collapse-item-active')?.innerText.includes('Expanded description') === true

	function Checkable() {
		const [checked, setChecked] = React.useState(false)
		return h(
			A.Tag.CheckableTag,
			{
				checked,
				onChange: (next) => {
					emit(String(next))
					setChecked(next)
				},
			},
			'Featured'
		)
	}
	const preview = (open) => emit(String(open))
	const article =
		'This paragraph contains enough content to overflow the first line. An expanded paragraph shows this final sentence.'
	const result = {
		'table-sort': {
			component: 'Table',
			name: 'Sort rows by column header',
			render: () =>
				table({
					columns: [{ ...title, sorter: (a, b) => a.title.localeCompare(b.title) }],
					onChange: (_, __, sorter, info) =>
						emit([info.action, sorter.field, sorter.order].join(':')),
				}),
			steps: ['th.ant-table-column-has-sorters'],
			expected: ['sort:title:ascend'],
			verify: () => one(row)?.dataset.rowKey === 'alpha' && !!one('th[aria-sort="ascending"]'),
		},
		'table-filter': {
			component: 'Table',
			name: 'Filter a column and apply the menu selection',
			render: () =>
				table({
					columns: [
						{
							...title,
							filters: rows.map(({ key, title }) => ({ text: title, value: key })),
							onFilter: (value, record) => record.key === value,
						},
					],
					onChange: (_, filters, __, info) => emit(info.action + ':' + filters.title?.join(',')),
				}),
			steps: [
				'.ant-table-filter-trigger',
				{ target: '.ant-table-filter-dropdown [role="menuitem"]', text: 'Alpha' },
				'.ant-table-filter-dropdown-btns .ant-btn-primary',
			],
			expected: ['filter:alpha'],
			verify: () => document.querySelectorAll(row).length === 1 && !!one(alpha),
		},
		'table-select': {
			component: 'Table',
			name: 'Select a single row by checkbox',
			render: () =>
				table({
					rowSelection: { onChange: (keys) => emit(keys.join(',')) },
				}),
			steps: [{ target: alpha + ' .ant-checkbox-wrapper', via: 'input[type="checkbox"]' }],
			expected: ['alpha'],
			verify: () => !!one(alpha + '.ant-table-row-selected input:checked'),
		},
		'table-select-all': {
			component: 'Table',
			name: 'Select all rows with the header checkbox',
			render: () =>
				table({
					rowSelection: { onChange: (keys) => emit([...keys].sort().join(',')) },
				}),
			steps: [{ target: 'thead .ant-checkbox-wrapper', via: 'input[type="checkbox"]' }],
			expected: ['alpha,beta'],
			verify: () => document.querySelectorAll(row + ' input:checked').length === 2,
		},
		'table-expand': {
			component: 'Table',
			name: 'Expand the second row',
			render: () =>
				table({
					expandable: {
						expandedRowRender: (record) => 'Details for ' + record.title,
						onExpand: (open, record) => emit(record.key + ':' + open),
					},
				}),
			steps: [alpha + ' .ant-table-row-expand-icon'],
			expected: ['alpha:true'],
			verify: () => one('.ant-table-expanded-row')?.innerText.trim() === 'Details for Alpha',
		},
		'table-row-action': {
			component: 'Table',
			name: 'Inspect the correct row with duplicate action labels',
			render: () =>
				table({
					columns: [
						title,
						{ title: 'Action', key: 'action', render: (_, record) => actions(record) },
					],
				}),
			steps: [alpha + ' .ant-btn'],
			expected: ['alpha'],
		},
		'tree-select': {
			component: 'Tree',
			name: 'Select a leaf by title',
			render: () => h(A.Tree, { treeData, onSelect: (keys) => emit(keys.join(',')) }),
			steps: [{ target: '.ant-tree-node-content-wrapper', text: 'Alpha' }],
			expected: ['alpha'],
			verify: () => one('.ant-tree-node-selected')?.textContent.trim() === 'Alpha',
		},
		'tree-check': {
			component: 'Tree',
			name: 'Check the second leaf',
			render: () =>
				h(A.Tree, { treeData, checkable: true, onCheck: (keys) => emit(keys.join(',')) }),
			steps: [{ target: '.ant-tree-checkbox', nth: 1 }],
			expected: ['alpha'],
			verify: () => !!one('.ant-tree-checkbox-checked'),
		},
		'tree-expand': {
			component: 'Tree',
			name: 'Expand a branch by its switcher',
			render: () =>
				h(A.Tree, {
					treeData: [{ key: 'folder', title: 'Projects', children: treeData }],
					onExpand: (keys) => emit(keys.join(',')),
				}),
			steps: ['.ant-tree-switcher'],
			expected: ['folder'],
			verify: () => one('.ant-tree')?.innerText.includes('Alpha') === true,
		},
		'card-action': {
			component: 'Card',
			name: 'Embedded action in the card footer',
			render: () => h(A.Card, { title: 'Alpha', actions: [actions(rows[1])] }, 'Project details'),
			steps: ['.ant-card-actions .ant-btn'],
			expected: ['alpha'],
		},
		'card-tabs': {
			component: 'Card',
			name: 'Switch the active card tab',
			render: () =>
				h(A.Card, {
					tabList: rows.map(({ title, key }) => ({ tab: title, key })),
					onTabChange: emit,
				}),
			steps: [{ target: '.ant-card [role="tab"]', text: 'Alpha' }],
			expected: ['alpha'],
			verify: () => !!one('.ant-card [data-node-key="alpha"] [role="tab"][aria-selected="true"]'),
		},
		'collapse-header': {
			component: 'Collapse',
			name: 'Open the panel using its header',
			render: () => collapse(false),
			steps: ['.ant-collapse-header'],
			expected: ['info'],
			verify: expanded,
		},
		'collapse-arrow': {
			component: 'Collapse',
			name: 'Open an icon-only panel with its arrow',
			render: () => collapse(true),
			steps: ['.ant-collapse-expand-icon'],
			expected: ['info'],
			verify: expanded,
		},
		'tag-close': {
			component: 'Tag',
			name: 'Close a removable tag',
			render: () => h(A.Tag, { closable: true, onClose: () => emit('close') }, 'Alpha'),
			steps: ['.ant-tag-close-icon'],
			expected: ['close'],
			verify: () => !one('.ant-tag')?.getClientRects().length,
		},
		'tag-checkable': {
			component: 'Tag',
			name: 'Toggle a checkable tag',
			render: () => h(Checkable),
			steps: ['.ant-tag-checkable'],
			expected: ['true'],
			verify: () => !!one('.ant-tag-checkable-checked'),
		},
		'image-preview': {
			component: 'Image',
			name: 'Open an image preview',
			render: () =>
				h(A.Image, {
					alt: 'Blue square',
					width: 120,
					height: 120,
					src:
						'data:image/svg+xml,' +
						encodeURIComponent(
							'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="blue"/></svg>'
						),
					preview: major === 6 ? { onOpenChange: preview } : { onVisibleChange: preview },
				}),
			steps: ['.ant-image'],
			expected: ['true'],
			verify: () => !!one('.ant-image-preview img')?.getClientRects().length,
		},
		'typography-expand': {
			component: 'Typography',
			name: 'Expand a truncated paragraph',
			render: () =>
				h(
					A.Typography.Paragraph,
					{
						style: { width: 230 },
						ellipsis: {
							rows: 1,
							expandable: true,
							symbol: 'Read more',
							onExpand: () => emit('expand'),
						},
					},
					article
				),
			steps: ['.ant-typography-expand'],
			expected: ['expand'],
			verify: () =>
				!one('.ant-typography-expand') &&
				one('.ant-typography')?.innerText.includes('final sentence.') === true,
		},
		'typography-edit': {
			component: 'Typography',
			name: 'Enter paragraph editing mode',
			render: () =>
				h(
					A.Typography.Paragraph,
					{ editable: { onStart: () => emit('edit') } },
					'Project description'
				),
			steps: ['.ant-typography-edit'],
			expected: ['edit'],
			verify: () => one('.ant-typography textarea')?.value === 'Project description',
		},
		'list-action': {
			component: 'List',
			name: 'Embedded action in the second list item',
			render: () =>
				h(A.List, {
					dataSource: rows,
					renderItem: (item) => h(A.List.Item, { actions: [actions(item)] }, item.title),
				}),
			steps: [{ target: '.ant-list-item .ant-btn', nth: 1 }],
			expected: ['alpha'],
		},
	}
	if (major >= 5)
		result['qr-code-refresh'] = {
			component: 'QRCode',
			name: 'Refresh an expired QR code',
			render: () =>
				h(A.QRCode, {
					value: 'Local fixture',
					status: 'expired',
					onRefresh: () => emit('refresh'),
				}),
			steps: ['.ant-qrcode .ant-btn'],
			expected: ['refresh'],
		}
	if (major >= 6)
		result['listy-action'] = {
			component: 'Listy',
			name: 'Embedded action in the second Listy item',
			render: () =>
				h(A.Listy, {
					items: rows,
					rowKey: 'key',
					itemRender: (item) => h('div', null, item.title, actions(item)),
				}),
			steps: [{ target: '.ant-listy-item .ant-btn', nth: 1 }],
			expected: ['alpha'],
		}
	if (major < 6)
		result['image-preview-mask'] = {
			...result['image-preview'],
			name: 'Click the inner preview mask',
			steps: ['.ant-image-mask'],
		}
	return result
}
