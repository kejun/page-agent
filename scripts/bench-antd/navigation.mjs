// Serialized into the fixture page. Use each component's own handlers and rendered controls.
export function cases({ h, A, React, major, emit }) {
	const sections = [
		{ key: 'overview', label: 'Overview', children: 'Overview panel', closable: false },
		{ key: 'reports', label: 'Reports', children: 'Reports panel' },
	]
	function EditableTabs() {
		const [items, setItems] = React.useState(sections)
		return h(A.Tabs, {
			items,
			type: 'editable-card',
			hideAdd: true,
			onEdit: (key, action) => {
				emit(action + ':' + key)
				if (action === 'remove') setItems(items.filter((item) => item.key !== key))
			},
		})
	}
	function CheckoutSteps() {
		const [current, setCurrent] = React.useState(0)
		return h(A.Steps, {
			current,
			items: [{ title: 'Cart' }, { title: 'Shipping' }, { title: 'Payment' }],
			onChange: (step) => {
				emit('step:' + step)
				setCurrent(step)
			},
		})
	}
	const tall = { height: 2000 }
	const scrollDown = () => window.scrollTo(0, 560)
	const backToTop = (component, button, target) => ({
		component,
		name: 'Return to top after scrolling',
		render: () =>
			h(
				'div',
				{ style: tall },
				h(button, {
					visibilityHeight: 100,
					duration: 150,
					onClick: () => emit('back'),
				})
			),
		setup: scrollDown,
		steps: [target],
		expected: ['back'],
		verify: () => window.scrollY === 0,
	})
	const pageChange = () =>
		h(A.Pagination, {
			total: 40,
			onChange: (page) => emit('page:' + page),
		})
	const activePage = () =>
		document.querySelector('.ant-pagination-item-active')?.textContent === '2'
	const result = {
		'anchor-navigate': {
			component: 'Anchor',
			name: 'Navigate to a section',
			render: () => {
				const link = { href: '#spec', title: 'Specification' }
				const props = { affix: false, onClick: (_, item) => emit(item.href) }
				return h(
					'div',
					{},
					major === 4
						? h(A.Anchor, props, h(A.Anchor.Link, link))
						: h(A.Anchor, { ...props, items: [{ key: 'spec', ...link }] }),
					h('section', { id: 'spec', style: { marginTop: 950, height: 950 } }, 'Section body')
				)
			},
			steps: [{ target: '.ant-anchor a', text: 'Specification' }],
			expected: ['#spec'],
			verify: () => location.hash === '#spec' && window.scrollY > 0,
		},
		'breadcrumb-link': {
			component: 'Breadcrumb',
			name: 'Follow the parent link',
			render: () => {
				const parent = { href: '#account', onClick: () => emit('account') }
				return major === 4
					? h(
							A.Breadcrumb,
							{},
							h(A.Breadcrumb.Item, parent, 'Account'),
							h(A.Breadcrumb.Item, {}, 'Profile')
						)
					: h(A.Breadcrumb, { items: [{ ...parent, title: 'Account' }, { title: 'Profile' }] })
			},
			steps: [{ target: '.ant-breadcrumb a', text: 'Account' }],
			expected: ['account'],
			verify: () => location.hash === '#account',
		},
		'menu-item': {
			component: 'Menu',
			name: 'Select a menu entry',
			render: () =>
				h(A.Menu, {
					style: { width: 260 },
					items: [
						{ key: 'inbox', label: 'Inbox' },
						{ key: 'sent', label: 'Sent' },
					],
					onClick: ({ key }) => emit(key),
				}),
			steps: [{ target: '.ant-menu-item', text: 'Sent' }],
			expected: ['sent'],
			verify: () => document.querySelector('.ant-menu-item-selected')?.textContent === 'Sent',
		},
		'menu-submenu': {
			component: 'Menu',
			name: 'Open a submenu and select a child',
			render: () =>
				h(A.Menu, {
					style: { width: 260 },
					triggerSubMenuAction: 'click',
					items: [
						{
							key: 'group',
							label: 'Projects',
							children: [
								{ key: 'active', label: 'Active' },
								{ key: 'archive', label: 'Archive' },
							],
						},
					],
					onClick: ({ key }) => emit(key),
				}),
			steps: [
				{ target: '.ant-menu-submenu-title', text: 'Projects' },
				{ target: '.ant-menu-item', text: 'Archive' },
			],
			expected: ['archive'],
		},
		'pagination-number': {
			component: 'Pagination',
			name: 'Jump to a numbered page',
			render: pageChange,
			steps: [{ target: '.ant-pagination-item', text: '2' }],
			expected: ['page:2'],
			verify: activePage,
		},
		'pagination-next': {
			component: 'Pagination',
			name: 'Use the next page arrow',
			render: pageChange,
			steps: ['.ant-pagination-next button'],
			expected: ['page:2'],
			verify: activePage,
		},
		'steps-change': {
			component: 'Steps',
			name: 'Advance to the second step',
			render: () => h(CheckoutSteps),
			steps: [{ target: '.ant-steps [role="button"]', nth: 1 }],
			expected: ['step:1'],
			verify: () =>
				!!document.querySelector('.ant-steps-item-process')?.textContent.includes('Shipping'),
		},
		'tabs-switch': {
			component: 'Tabs',
			name: 'Switch to an inactive tab',
			render: () => h(A.Tabs, { items: sections, onChange: emit }),
			steps: [{ target: '.ant-tabs [role="tab"]', text: 'Reports' }],
			expected: ['reports'],
			verify: () =>
				document.querySelector('[role="tabpanel"][aria-hidden="false"]')?.textContent ===
				'Reports panel',
		},
		'tabs-close': {
			component: 'Tabs',
			name: 'Close an editable tab',
			render: () => h(EditableTabs),
			steps: ['.ant-tabs-tab-remove'],
			expected: ['remove:reports'],
			verify: () => document.querySelectorAll('.ant-tabs [role="tab"]').length === 1,
		},
		'layout-sider-collapse': {
			component: 'Layout',
			name: 'Collapse the sidebar with its trigger',
			render: () =>
				h(
					A.Layout,
					{ style: { height: 290 } },
					h(
						A.Layout.Sider,
						{ collapsible: true, onCollapse: (collapsed) => emit(String(collapsed)) },
						'Sidebar'
					),
					h(A.Layout.Content, {}, 'Main area')
				),
			steps: ['.ant-layout-sider-trigger'],
			expected: ['true'],
			verify: () => !!document.querySelector('.ant-layout-sider-collapsed'),
		},
		'back-top-scroll': backToTop('BackTop', A.BackTop, '.ant-back-top'),
		'affix-fixed': {
			component: 'Affix',
			name: 'Press an affixed action after scrolling',
			render: () =>
				h(
					'div',
					{ style: tall },
					h(A.Affix, { offsetTop: 20 }, h(A.Button, { onClick: () => emit('apply') }, 'Apply'))
				),
			setup: scrollDown,
			steps: ['.ant-affix button'],
			expected: ['apply'],
			verify: () =>
				window.scrollY > 0 &&
				getComputedStyle(document.querySelector('.ant-affix')).position === 'fixed',
		},
		'carousel-dot': {
			component: 'Carousel',
			name: 'Select the second slide with a pagination dot',
			render: () =>
				h(
					A.Carousel,
					{
						speed: 150,
						beforeChange: (from, to) => {
							if (from !== to) emit('slide:' + to)
						},
					},
					...['Alpha', 'Beta', 'Gamma'].map((label) =>
						h(
							'div',
							{ key: label },
							h('div', { style: { height: 190, background: '#24518a', color: 'white' } }, label)
						)
					)
				),
			// Slick navigates to the initial slide on mount.
			setup: () => new Promise((resolve) => setTimeout(resolve, 300)),
			steps: [{ target: '.slick-dots button', nth: 1 }],
			expected: ['slide:1'],
			verify: () => document.querySelector('.slick-current')?.textContent === 'Beta',
		},
	}
	if (major === 4) {
		result['page-header-back'] = {
			component: 'PageHeader',
			name: 'Use the page back arrow',
			render: () => h(A.PageHeader, { title: 'Order details', onBack: () => emit('back') }),
			steps: ['.ant-page-header-back-button'],
			expected: ['back'],
		}
	} else {
		result['float-button-press'] = {
			component: 'FloatButton',
			name: 'Press the floating action',
			render: () => h(A.FloatButton, { onClick: () => emit('help'), 'aria-label': 'Help' }),
			steps: ['.ant-float-btn'],
			expected: ['help'],
		}
		result['float-button-back-top'] = backToTop(
			'FloatButton',
			A.FloatButton.BackTop,
			'.ant-float-btn'
		)
		result['splitter-collapse'] = {
			component: 'Splitter',
			name: 'Collapse the first pane with the visible handle',
			render: () =>
				h(
					A.Splitter,
					{
						style: { height: 220 },
						onResizeEnd: ([first]) => emit('width:' + first),
					},
					h(
						A.Splitter.Panel,
						{ collapsible: { end: true, showCollapsibleIcon: true } },
						'Left pane'
					),
					h(A.Splitter.Panel, {}, 'Right pane')
				),
			steps: ['.ant-splitter-bar-collapse-bar-start'],
			expected: ['width:0'],
			verify: () => document.querySelector('.ant-splitter-panel')?.offsetWidth === 0,
		}
	}
	return result
}
