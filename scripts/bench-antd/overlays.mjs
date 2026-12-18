export function cases({ h, A, React, major, emit }) {
	const shown = (selector) =>
		[...document.querySelectorAll(selector)].some((el) =>
			el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
		)
	const title = (text) => (major >= 6 ? { title: text } : { message: text })
	const action = (label) => h(A.Button, { onClick: () => emit(label) }, label)
	const launch = (onClick) => h(A.Button, { id: 'launch', onClick }, 'Open')
	const hoverTrigger = { target: '#launch', action: 'hover' }

	function Drawer() {
		const [open, setOpen] = React.useState(true)
		const onClose = (event) => {
			if (event.target.closest('.ant-drawer-mask')) emit('mask')
			else if (event.target.closest('.ant-drawer-close')) emit('close')
			else emit('unexpected-dismiss')
			setOpen(false)
		}
		return h(A.Drawer, { open, title: 'Details', onClose }, 'Account settings')
	}

	function Modal() {
		const [open, setOpen] = React.useState(true)
		const close = (via) => {
			emit(via)
			setOpen(false)
		}
		return h(A.Modal, {
			open,
			title: 'Save changes?',
			okText: 'Save',
			cancelText: 'Discard',
			onOk: () => close('confirm'),
			// A click that misses a moving button can dismiss the modal via its backdrop.
			onCancel: ({ target }) => {
				if (target.closest('.ant-modal-close')) close('close')
				else if (target.closest('.ant-modal-footer .ant-btn')) close('cancel')
				else close('unexpected-dismiss')
			},
		})
	}

	function confirmation(label) {
		return {
			component: 'Popconfirm',
			name: label + ' in a confirmation popup',
			render: () =>
				h(
					A.Popconfirm,
					{
						title: 'Archive report?',
						okText: 'Archive',
						cancelText: 'Cancel',
						onConfirm: () => emit('Archive'),
						onCancel: () => emit('Cancel'),
					},
					launch()
				),
			steps: ['#launch', { target: '.ant-popconfirm .ant-btn', text: label }],
			expected: [label],
			verify: () => !shown('.ant-popconfirm'),
		}
	}

	function MenuModal({ nested }) {
		const [open, setOpen] = React.useState(false)
		const show = () => {
			emit('open')
			setOpen(true)
		}
		const label = nested
			? h('span', { id: 'details', onClick: show }, h('strong', null, 'Details'))
			: 'Details'
		const menu = {
			items: [
				{ key: 'details', label },
				{ key: 'other', label: 'Other' },
			],
			onClick: ({ key }) => {
				if (key !== 'details') emit('wrong-item')
				else if (!nested) show()
			},
		}
		return h(
			React.Fragment,
			null,
			h(A.Dropdown, { trigger: ['click'], menu, overlayStyle: { minWidth: 320 } }, launch()),
			h(A.Modal, { open, title: 'Details', footer: null }, action('Inspect'))
		)
	}

	const notice = (mode) => {
		const props = {
			...title('New report'),
			duration: 0,
			onClose: () => emit('close'),
		}
		if (mode === 'action') props[major === 4 ? 'btn' : 'actions'] = action('Review')
		if (mode === 'click') props.onClick = () => emit('review')
		return launch(() => A.notification.open(props))
	}

	const result = {
		'alert-close': {
			component: 'Alert',
			name: 'Dismiss alert with close icon',
			render: () => {
				const onClose = () => emit('close')
				const close = major >= 6 ? { closable: { onClose } } : { closable: true, onClose }
				return h(A.Alert, { ...title('Report ready'), ...close })
			},
			steps: ['.ant-alert-close-icon'],
			expected: ['close'],
			verify: () => !shown('.ant-alert'),
		},
		'alert-action': {
			component: 'Alert',
			name: 'Use alert action',
			render: () => h(A.Alert, { ...title('Offline'), action: action('Reconnect') }),
			steps: ['.ant-alert .ant-btn'],
			expected: ['Reconnect'],
		},
		'popconfirm-confirm': confirmation('Archive'),
		'popconfirm-cancel': confirmation('Cancel'),
		'popover-action': {
			component: 'Popover',
			name: 'Click action inside portal',
			render: () => h(A.Popover, { trigger: 'click', content: action('Manage') }, launch()),
			steps: ['#launch', { target: '.ant-popover .ant-btn', text: 'Manage' }],
			expected: ['Manage'],
		},
		'tooltip-hover': {
			component: 'Tooltip',
			name: 'Reveal hint without activating button',
			render: () =>
				h(
					A.Tooltip,
					{
						title: 'Open details',
						onOpenChange: (open) => {
							if (open) emit('hint')
						},
					},
					launch(() => emit('clicked'))
				),
			steps: [hoverTrigger],
			expected: ['hint'],
			verify: () => shown('.ant-tooltip'),
		},
		'dropdown-modal': {
			component: 'Dropdown',
			name: 'Select menu item and act inside modal',
			render: () => h(MenuModal),
			steps: [
				'#launch',
				{ target: '.ant-dropdown-menu-item', text: 'Details' },
				'.ant-modal-body .ant-btn',
			],
			expected: ['open', 'Inspect'],
		},
		'dropdown-nested-action': {
			component: 'Dropdown',
			name: 'Activate short nested label inside wide menu row',
			render: () => h(MenuModal, { nested: true }),
			// A user clicks the label. The snapshot indexes the surrounding menu item.
			steps: [
				'#launch',
				{ target: '#details', via: '.ant-dropdown-menu-item' },
				'.ant-modal-body .ant-btn',
			],
			expected: ['open', 'Inspect'],
		},
		'dropdown-hover': {
			component: 'Dropdown',
			name: 'Hover trigger then select menu item',
			render: () =>
				h(
					A.Dropdown,
					{
						trigger: ['hover'],
						menu: { items: [{ key: 'edit', label: 'Edit' }], onClick: ({ key }) => emit(key) },
					},
					launch(() => emit('clicked'))
				),
			steps: [hoverTrigger, { target: '.ant-dropdown-menu-item', text: 'Edit' }],
			expected: ['edit'],
		},
		'message-click': {
			component: 'message',
			name: 'Click a persistent message with onClick',
			render: () =>
				launch(() =>
					A.message.open({
						content: 'Click to review',
						duration: 0,
						onClick: () => emit('review'),
					})
				),
			steps: ['#launch', '.ant-message-notice'],
			expected: ['review'],
		},
		'message-action': {
			component: 'message',
			name: 'Use button in message content',
			render: () => launch(() => A.message.open({ content: action('Undo'), duration: 0 })),
			steps: ['#launch', '.ant-message .ant-btn'],
			expected: ['Undo'],
		},
		'notification-click': {
			component: 'notification',
			name: 'Click notification body with onClick',
			render: () => notice('click'),
			steps: ['#launch', '.ant-notification-notice'],
			expected: ['review'],
		},
		'notification-action': {
			component: 'notification',
			name: 'Use notification action',
			render: () => notice('action'),
			steps: ['#launch', '.ant-notification .ant-btn'],
			expected: ['Review'],
		},
		'notification-close': {
			component: 'notification',
			name: 'Dismiss notification',
			render: () => notice('close'),
			steps: ['#launch', '.ant-notification-notice-close'],
			expected: ['close'],
			verify: () => !shown('.ant-notification-notice'),
		},
		'result-action': {
			component: 'Result',
			name: 'Use recovery button',
			render: () => h(A.Result, { status: 'error', title: 'Failed', extra: action('Retry') }),
			steps: ['.ant-result-extra .ant-btn'],
			expected: ['Retry'],
		},
	}

	for (const mode of ['hover', 'click']) {
		result['dropdown-submenu-' + mode] = {
			component: 'Dropdown',
			name: (mode === 'hover' ? 'Hover' : 'Click') + ' submenu title then select child',
			render: () =>
				h(
					A.Dropdown,
					{
						trigger: ['click'],
						menu: {
							triggerSubMenuAction: mode,
							items: [
								{ key: 'more', label: 'More', children: [{ key: 'export', label: 'Export' }] },
							],
							onClick: ({ key }) => emit(key),
						},
					},
					launch()
				),
			steps: [
				'#launch',
				{ target: '.ant-dropdown-menu-submenu-title', action: mode },
				{ target: '.ant-dropdown-menu-item', text: 'Export' },
			],
			expected: ['export'],
		}
	}

	for (const route of ['close', 'mask']) {
		result['drawer-' + route] = {
			component: 'Drawer',
			name: route === 'mask' ? 'Dismiss via mask' : 'Dismiss via close icon',
			render: () => h(Drawer),
			steps: ['.ant-drawer-' + route],
			expected: [route],
			verify: () => !shown('.ant-drawer-mask'),
		}
	}

	for (const [route, target] of Object.entries({
		confirm: { target: '.ant-modal-footer .ant-btn', text: 'Save' },
		cancel: { target: '.ant-modal-footer .ant-btn', text: 'Discard' },
		close: '.ant-modal-close',
	})) {
		result['modal-' + route] = {
			component: 'Modal',
			name: 'Dismiss via ' + route,
			render: () => h(Modal),
			steps: [target],
			expected: [route],
			verify: () => !shown('.ant-modal'),
		}
	}

	if (major >= 5) {
		function Tour() {
			const [open, setOpen] = React.useState(true)
			return h(A.Tour, {
				open,
				steps: [
					{ title: 'Welcome', nextButtonProps: { children: 'Continue' } },
					{ title: 'Last step', nextButtonProps: { children: 'Finish' } },
				],
				onChange: (step) => emit('step-' + step),
				onClose: () => setOpen(false),
				onFinish: () => emit('finish'),
			})
		}
		const next = { target: '.ant-tour-next-btn', text: 'Continue' }
		result['tour-navigation'] = {
			component: 'Tour',
			name: 'Advance, go back and finish',
			render: () => h(Tour),
			steps: [next, '.ant-tour-prev-btn', next, { target: '.ant-tour-next-btn', text: 'Finish' }],
			expected: ['step-1', 'step-0', 'step-1', 'finish'],
			verify: () => !shown('.ant-tour'),
		}
	}
	return result
}
