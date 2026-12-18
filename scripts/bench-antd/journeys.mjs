// Paired paths isolate index granularity from the component's actual behavior.
export function cases({ h, A, major, React, emit }) {
	const result = {
		'pagination-link': {
			component: 'Pagination',
			name: 'Click the link within a numbered page item',
			render: () => h(A.Pagination, { total: 40, onChange: (page) => emit(String(page)) }),
			steps: [{ target: '.ant-pagination-item a', text: '2' }],
			expected: ['2'],
			verify: () => document.querySelector('.ant-pagination-item-active')?.textContent === '2',
		},

		'button-loading': {
			component: 'Button',
			name: 'Do not press a loading button',
			render: () => h(A.Button, { loading: true, onClick: () => emit('unexpected') }, 'Apply'),
			steps: ['button.ant-btn-loading'],
			blocked: true,
			expected: [],
			verify: () => !!document.querySelector('button.ant-btn-loading'),
		},
		'modal-blocked': {
			component: 'Modal',
			name: 'Do not click through an open dialog',
			render: () =>
				h(
					React.Fragment,
					null,
					h(A.Button, { id: 'behind', onClick: () => emit('behind') }, 'Apply'),
					h(
						A.Modal,
						{
							open: true,
							...(major === 6 ? { mask: { closable: false } } : { maskClosable: false }),
							title: 'Review',
							onCancel: () => emit('cancel'),
							onOk: () => emit('ok'),
						},
						'Confirm changes'
					)
				),
			steps: ['#behind'],
			blocked: true,
			expected: [],
			verify: () => !!document.querySelector('[role=dialog]')?.getClientRects().length,
		},
		'table-label': {
			component: 'Table',
			name: 'Select one row through the visible checkbox label',
			render: () =>
				h(A.Table, {
					pagination: false,
					columns: [{ title: 'City', dataIndex: 'title' }],
					dataSource: [
						{ key: 1, title: 'Berlin' },
						{ key: 2, title: 'Rome' },
					],
					rowSelection: { onChange: (keys) => emit(keys.join(',')) },
				}),
			steps: ['tr[data-row-key="2"] label'],
			expected: ['2'],
			verify: () => !!document.querySelector('tr[data-row-key="2"] input:checked'),
		},
		'typography-edit-icon': {
			component: 'Typography',
			name: 'Enter edit mode via the inner edit icon',
			render: () =>
				h(
					A.Typography.Paragraph,
					{ editable: { onStart: () => emit('edit') } },
					'Project description'
				),
			steps: ['.ant-typography-edit .anticon'],
			expected: ['edit'],
			verify: () =>
				document.querySelector('.ant-typography textarea')?.value === 'Project description',
		},
	}
	if (major >= 5)
		result['input-otp'] = {
			component: 'Input',
			name: 'Focus the third field in a one-time code group',
			render: () => h(A.Input.OTP, { length: 4, defaultValue: '1234' }),
			steps: [{ target: '#app input', nth: 2 }],
			verify: () => document.activeElement === document.querySelectorAll('#app input')[2],
		}

	// Only acknowledge a request to copy synthetic fixture text. No system clipboard access.
	function stubClipboard() {
		const record = (text) => emit(text === 'Sample text' ? 'copy' : 'wrong-text')
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText: async (text) => record(text) },
		})
		document.execCommand = (command) => {
			if (command !== 'copy') throw Error('Unexpected command')
			record(window.getSelection().toString())
			return true
		}
	}
	function DetailDialog() {
		const [open, setOpen] = React.useState(false)
		const copy = h(
			A.Typography.Text,
			{ copyable: { text: 'Sample text', onCopy: () => emit('callback') } },
			'Sample text'
		)
		const content =
			major === 4
				? h(A.Collapse, {}, h(A.Collapse.Panel, { header: 'Summary', key: 's' }, copy))
				: h(A.Collapse, { items: [{ key: 's', label: 'Summary', children: copy }] })
		return h(
			React.Fragment,
			null,
			h(
				A.Dropdown,
				{
					trigger: ['click'],
					menu: {
						items: [{ key: 'details', label: 'Details' }],
						onClick: ({ key }) => {
							emit(key)
							setOpen(true)
						},
					},
				},
				h(A.Button, { id: 'menu' }, 'Actions')
			),
			h(A.Modal, { open, title: 'Report', footer: null }, content)
		)
	}
	for (const inner of [false, true]) {
		result['modal-copy-' + (inner ? 'icon' : 'control')] = {
			component: 'Typography',
			name: 'Dropdown to Modal to Collapse to copy ' + (inner ? 'icon' : 'control'),
			render: () => h(DetailDialog),
			setup: stubClipboard,
			steps: [
				'#menu',
				'.ant-dropdown-menu-item',
				'.ant-modal .ant-collapse-header',
				'.ant-typography-copy' + (inner ? ' .anticon' : ''),
			],
			expected: ['details', 'copy', 'callback'],
			verify: () => !!document.querySelector('.ant-modal .ant-typography-copy-success'),
		}
	}
	return result
}
