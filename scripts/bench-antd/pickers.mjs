export function cases({ h, A, major, date, emit }) {
	const style = { width: 280 }
	const options = ['Alpha', 'Beta', 'Gamma'].map((value) => ({ value, label: value }))
	const open = { target: '#app .ant-select', via: 'input[role="combobox"]' }
	const beta = { target: '.ant-select-item-option', text: 'Beta' }
	const select = (name, props, steps = [open, beta], expected = ['Beta']) => ({
		component: 'Select',
		name,
		render: () =>
			h(A.Select, {
				style,
				options,
				placeholder: 'Choose',
				onChange: (value) => emit(Array.isArray(value) ? value.join(',') : (value ?? 'cleared')),
				...props,
			}),
		steps,
		expected,
	})
	const input = '#app .ant-picker input'
	const day = 'td[title="2024-05-10"]'
	const dayString = (value) => value.format('YYYY-MM-DD')
	const result = {
		'select-plain': select('Choose an option', {}),
		'select-search': select('Choose from a searchable list', { showSearch: true }),
		'select-multiple': select(
			'Choose two distinct options',
			{ mode: 'multiple' },
			['#app .ant-select', beta, { target: '.ant-select-item-option', text: 'Gamma' }],
			['Beta', 'Beta,Gamma']
		),
		'select-clear': {
			...select(
				'Hover over the selection and clear it',
				{ allowClear: true, defaultValue: 'Beta' },
				[{ target: '#app .ant-select', action: 'hover' }, '.ant-select-clear'],
				['cleared']
			),
			verify: () => !document.querySelector('#app .ant-select').textContent.includes('Beta'),
		},
		'auto-complete-option': {
			component: 'AutoComplete',
			name: 'Pick an autocomplete suggestion',
			render: () => h(A.AutoComplete, { style, options, onSelect: (value) => emit(value) }),
			steps: [open, beta],
			expected: ['Beta'],
			verify: () => document.querySelector('#app input').value === 'Beta',
		},
		'cascader-path': {
			component: 'Cascader',
			name: 'Choose a parent and then a child',
			render: () =>
				h(A.Cascader, {
					style,
					options: [{ value: 'North', label: 'North', children: options }],
					onChange: (path) => emit(path.join('/')),
				}),
			steps: [
				open,
				{ target: '.ant-cascader-menu-item', text: 'North' },
				{ target: '.ant-cascader-menu-item', text: 'Beta' },
			],
			expected: ['North/Beta'],
		},
		'tree-select-leaf': {
			component: 'TreeSelect',
			name: 'Expand a tree branch and select a leaf',
			render: () =>
				h(A.TreeSelect, {
					style,
					treeData: [
						{
							title: 'North',
							value: 'North',
							children: options.map(({ value }) => ({ title: value, value })),
						},
					],
					onChange: (value) => emit(value),
				}),
			steps: [
				open,
				'.ant-select-tree-switcher',
				{ target: '.ant-select-tree-node-content-wrapper', text: 'Beta' },
			],
			expected: ['Beta'],
		},
		'date-picker-day': {
			component: 'DatePicker',
			name: 'Select a day in the popup',
			render: () =>
				h(A.DatePicker, {
					defaultPickerValue: date('2024-05-01'),
					onChange: (value) => emit(dayString(value)),
				}),
			steps: [input, day],
			expected: ['2024-05-10'],
		},
		'date-picker-range': {
			component: 'DatePicker',
			name: 'Select the start and end dates with RangePicker',
			render: () =>
				h(A.DatePicker.RangePicker, {
					defaultPickerValue: [date('2024-05-01'), date('2024-06-01')],
					onChange: (values) => emit(values.map(dayString).join('/')),
				}),
			steps: [input, day, 'td[title="2024-06-18"]'],
			expected: ['2024-05-10/2024-06-18'],
		},
		'calendar-day': {
			component: 'Calendar',
			name: 'Select a day in the inline calendar',
			render: () =>
				h(A.Calendar, {
					style,
					fullscreen: false,
					defaultValue: date('2024-05-01'),
					onSelect: (value) => emit(dayString(value)),
				}),
			steps: [day],
			expected: ['2024-05-10'],
		},
		'time-picker-confirm': {
			component: 'TimePicker',
			name: 'Choose an hour and minute, then confirm',
			render: () =>
				h(A.TimePicker, {
					format: 'HH:mm',
					defaultValue: date('2024-05-01'),
					onChange: (value) => emit(value.format('HH:mm')),
				}),
			steps: [
				input,
				{ target: '.ant-picker-time-panel-column:first-child li', text: '03' },
				{ target: '.ant-picker-time-panel-column:nth-child(2) li', text: '05' },
				major >= 6 ? 'button.ant-picker-ok' : '.ant-picker-ok button',
			],
			expected: ['03:05'],
		},
		'mentions-option': {
			component: 'Mentions',
			name: 'Insert a suggested mention',
			render: () =>
				h(A.Mentions, {
					style,
					defaultValue: '@B',
					options,
					onSelect: ({ value }) => emit(value),
				}),
			setup: () => {
				// Mentions computes its suggestions on keyup at the caret.
				const field = document.querySelector('#app textarea')
				field.focus()
				field.setSelectionRange(2, 2)
				field.dispatchEvent(new KeyboardEvent('keyup', { key: 'B', bubbles: true }))
			},
			steps: [{ target: '.ant-mentions-dropdown [role="menuitem"]', text: 'Beta' }],
			expected: ['Beta'],
			verify: () => document.querySelector('#app textarea').value.trim() === '@Beta',
		},
	}
	if (major >= 5) {
		result['color-picker-preset'] = {
			component: 'ColorPicker',
			name: 'Pick the second color preset',
			render: () =>
				h(A.ColorPicker, {
					defaultValue: '#333333',
					showText: true,
					presets: [{ label: 'Palette', colors: ['#eb008b', '#446aff'] }],
					onChange: (value) => emit(value.toHexString().toLowerCase()),
				}),
			steps: ['.ant-color-picker-trigger', { target: '.ant-color-picker-presets-color', nth: 1 }],
			expected: ['#446aff'],
		}
	}
	return result
}
