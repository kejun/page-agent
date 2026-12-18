// Serialized into the page that owns the React tree. Only component callbacks
// and observable DOM state establish whether the intended operation occurred.
export function cases({ h, A, React, major, emit }) {
	const checked = (event) => emit(String(event.target.checked))
	const focus = (event) => emit(event.target.tagName)
	const hasFocus = (selector) => document.activeElement === document.querySelector(selector)
	const value = (next) => emit(String(next))

	function MoveItems() {
		const [targetKeys, setTargetKeys] = React.useState([])
		return h(A.Transfer, {
			dataSource: [
				{ key: 'a', title: 'Alpha' },
				{ key: 'b', title: 'Beta' },
			],
			titles: ['Available', 'Assigned'],
			[major >= 6 ? 'actions' : 'operations']: ['Assign', 'Return'],
			render: (item) => item.title,
			targetKeys,
			onChange: (keys, direction, moved) => {
				emit(direction + ' ' + moved.join(','))
				setTargetKeys(keys)
			},
		})
	}

	return {
		'button-nested-icon': {
			component: 'Button',
			name: 'Activate an icon-only button with nested SVG content',
			render: () =>
				h(A.Button, {
					'aria-label': 'Add item',
					icon: h(
						'span',
						null,
						h(
							'svg',
							{ width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': true },
							h('path', { d: 'M7 1h2v6h6v2H9v6H7V9H1V7h6z' })
						)
					),
					onClick: () => emit('added'),
				}),
			steps: ['button[aria-label="Add item"]'],
			expected: ['added'],
		},
		'button-disabled': {
			component: 'Button',
			name: 'Reject a disabled action',
			render: () => h(A.Button, { disabled: true, onClick: () => emit('removed') }, 'Remove'),
			steps: ['button:disabled'],
			blocked: true,
			expected: [],
			verify: () => !!document.querySelector('button:disabled'),
		},
		'form-submit': {
			component: 'Form',
			name: 'Submit valid form data exactly once',
			render: () =>
				h(
					A.Form,
					{
						initialValues: { city: 'Oslo' },
						onFinish: (values) => emit(values.city),
						onFinishFailed: () => emit('invalid'),
					},
					h(A.Form.Item, { name: 'city', label: 'City', rules: [{ required: true }] }, h(A.Input)),
					h(A.Button, { htmlType: 'submit' }, 'Save')
				),
			steps: ['button[type=submit]'],
			expected: ['Oslo'],
		},
		'input-focus': {
			component: 'Input',
			name: 'Focus a text field',
			render: () => h(A.Input, { placeholder: 'Project', onFocus: focus }),
			steps: ['input'],
			expected: ['INPUT'],
			verify: () => hasFocus('input'),
		},
		'input-clear': {
			component: 'Input',
			name: 'Clear the field with its built-in control',
			render: () =>
				h(A.Input, {
					allowClear: true,
					defaultValue: 'Draft',
					onChange: (event) => emit('value=' + event.target.value),
				}),
			steps: ['.ant-input-clear-icon'],
			expected: ['value='],
			verify: () => document.querySelector('input')?.value === '',
		},
		'input-password-toggle': {
			component: 'Input',
			name: 'Toggle password visibility',
			render: () =>
				h(A.Input.Password, {
					defaultValue: 'sample',
					visibilityToggle: { onVisibleChange: value },
				}),
			steps: ['.ant-input-password-icon'],
			expected: ['true'],
			verify: () => document.querySelector('input')?.type === 'text',
		},
		'input-search': {
			component: 'Input',
			name: 'Submit the text through the search button',
			render: () =>
				h(A.Input.Search, { defaultValue: 'Orchid', enterButton: 'Find', onSearch: value }),
			steps: [{ target: 'button', text: 'Find' }],
			expected: ['Orchid'],
		},
		'input-textarea': {
			component: 'Input',
			name: 'Focus a multiline field',
			render: () => h(A.Input.TextArea, { rows: 3, placeholder: 'Notes', onFocus: focus }),
			steps: ['textarea'],
			expected: ['TEXTAREA'],
			verify: () => hasFocus('textarea'),
		},
		'input-number-increment': {
			component: 'InputNumber',
			name: 'Focus the input and increment once',
			render: () => h(A.InputNumber, { defaultValue: 3, onChange: value }),
			steps: ['input[role=spinbutton]', '[aria-label="Increase Value"]'],
			expected: ['4'],
			verify: () => document.querySelector('input')?.value === '4',
		},
		'checkbox-box': {
			component: 'Checkbox',
			name: 'Check the box at the native input',
			render: () => h(A.Checkbox, { onChange: checked }, 'Enable reminders'),
			steps: ['input[type=checkbox]'],
			expected: ['true'],
			verify: () => !!document.querySelector('input:checked'),
		},
		'checkbox-group': {
			component: 'Checkbox',
			name: 'Check a second option by label and retain the first',
			render: () =>
				h(A.Checkbox.Group, {
					options: ['Blue', 'Orange'],
					defaultValue: ['Blue'],
					onChange: (options) => emit(options.join(',')),
				}),
			steps: [{ target: 'label', text: 'Orange' }],
			expected: ['Blue,Orange'],
			verify: () => document.querySelectorAll('input:checked').length === 2,
		},
		'radio-option': {
			component: 'Radio',
			name: 'Select a radio at the native input',
			render: () => h(A.Radio, { onChange: checked }, 'Use a custom location'),
			steps: ['input[type=radio]'],
			expected: ['true'],
			verify: () => !!document.querySelector('input:checked'),
		},
		'radio-group': {
			component: 'Radio',
			name: 'Select a different radio by label',
			render: () =>
				h(A.Radio.Group, {
					defaultValue: 'West',
					options: ['West', 'East'],
					onChange: (event) => emit(event.target.value),
				}),
			steps: [{ target: 'label', text: 'East' }],
			expected: ['East'],
			verify: () => document.querySelector('input:checked')?.value === 'East',
		},
		'switch-toggle': {
			component: 'Switch',
			name: 'Turn on the switch',
			render: () => h(A.Switch, { onChange: value }),
			steps: ['button[role=switch]'],
			expected: ['true'],
			verify: () => !!document.querySelector('[role=switch][aria-checked=true]'),
		},
		'rate-star': {
			component: 'Rate',
			name: 'Set a four-star rating',
			render: () => h(A.Rate, { onChange: value }),
			steps: [{ target: '[role=radio]', nth: 3 }],
			expected: ['4'],
			verify: () => document.querySelectorAll('[role=radio][aria-checked=true]').length === 4,
		},
		'slider-midpoint': {
			component: 'Slider',
			name: 'Click the midpoint of the track',
			render: () =>
				h(A.Slider, { defaultValue: 20, step: 10, style: { width: 240 }, onChange: value }),
			steps: ['.ant-slider'],
			expected: ['50'],
			verify: () => document.querySelector('[role=slider]')?.getAttribute('aria-valuenow') === '50',
		},
		'segmented-option': {
			component: 'Segmented',
			name: 'Change the selected segment',
			render: () => h(A.Segmented, { options: ['Early', 'Late'], onChange: value }),
			steps: [{ target: 'label', text: 'Late' }],
			expected: ['Late'],
			verify: () =>
				document.querySelector('.ant-segmented-item-selected')?.textContent.trim() === 'Late',
		},
		'upload-remove': {
			component: 'Upload',
			name: 'Remove a local list entry without opening a file picker',
			render: () =>
				h(A.Upload, {
					openFileDialogOnClick: false,
					beforeUpload: () => false,
					defaultFileList: [{ uid: 'one', name: 'sample.txt', status: 'done' }],
					onRemove: (file) => emit(file.name),
				}),
			steps: ['.ant-upload-list-item button'],
			expected: ['sample.txt'],
			verify: () => !document.querySelector('.ant-upload-list-item'),
		},
		'transfer-assign': {
			component: 'Transfer',
			name: 'Select one item and move it to the right',
			render: () => h(MoveItems),
			steps: ['li[title="Beta"] .ant-checkbox-wrapper', { target: 'button', text: 'Assign' }],
			expected: ['right b'],
			verify: () => {
				const lists = document.querySelectorAll('.ant-transfer-list, .ant-transfer-section')
				return (
					lists.length === 2 &&
					!!lists[0].querySelector('li[title="Alpha"]') &&
					!!lists[1].querySelector('li[title="Beta"]')
				)
			},
		},
	}
}
