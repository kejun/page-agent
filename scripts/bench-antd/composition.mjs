// Direct handlers and overflow triggers are distinct from buttons hosted by layout components.
export function cases({ h, A, React, major, emit }) {
	const button = (label, action = () => emit(label)) => h(A.Button, { onClick: action }, label)
	const embedded = (covers, test) => ({ kind: 'embedded', component: covers[0], covers, ...test })

	function ResponsiveActions() {
		const screens = A.Grid.useBreakpoint()
		const controls = h(A.Space, {}, 'Project', button('Edit project'))
		return h(
			A.Row,
			{},
			h(
				A.Col,
				{ span: screens.md ? 12 : 24 },
				h(A.Divider, {}, major === 4 ? controls : h(A.Flex, {}, controls))
			)
		)
	}

	function LoadingPanel() {
		const [loading, setLoading] = React.useState(true)
		return h(
			'div',
			{},
			loading &&
				button('Load report', () => {
					emit('loaded')
					setLoading(false)
				}),
			h(A.Skeleton, { loading }, button('Open report'))
		)
	}

	function ProviderAction() {
		const api = major === 4 ? null : A.App.useApp()
		return button('Notify', () => {
			emit('notify')
			api?.message.success('Workspace ready')
		})
	}

	function Activity() {
		const [created, setCreated] = React.useState(false)
		if (!created) {
			return h(
				A.Empty,
				{ description: 'No records' },
				button('Create record', () => {
					emit('created')
					setCreated(true)
				})
			)
		}
		const entry = button('View changes')
		if (major === 4) return h(A.Timeline, {}, h(A.Timeline.Item, {}, entry))
		return h(A.Timeline, { items: [major === 5 ? { children: entry } : { content: entry }] })
	}

	const result = {
		'avatar-profile': {
			component: 'Avatar',
			name: 'Open a profile from an interactive avatar',
			render: () =>
				h(A.Avatar, { role: 'button', tabIndex: 0, onClick: () => emit('profile') }, 'JP'),
			steps: ['.ant-avatar'],
			expected: ['profile'],
		},
		'avatar-group-overflow': {
			component: 'Avatar',
			name: 'Reveal hidden avatars from the overflow trigger',
			render: () =>
				h(
					A.Avatar.Group,
					major === 4
						? { maxCount: 1, maxPopoverTrigger: 'click', maxPopoverPlacement: 'bottom' }
						: { max: { count: 1, popover: { trigger: 'click', placement: 'bottom' } } },
					...['JP', 'AL', 'SH'].map((name) => h(A.Avatar, { key: name }, name))
				),
			steps: [{ target: '.ant-avatar-group .ant-avatar', text: '+2' }],
			verify: () =>
				Array.from(document.querySelectorAll('.ant-popover .ant-avatar'))
					.filter(
						(node) =>
							node.offsetWidth &&
							node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
					)
					.map((node) => node.textContent)
					.join(',') === 'AL,SH',
		},
		'badge-status': {
			component: 'Badge',
			name: 'Open the status details',
			render: () =>
				h(A.Badge, {
					status: 'processing',
					text: 'In progress',
					role: 'button',
					tabIndex: 0,
					onClick: () => emit('details'),
				}),
			steps: ['.ant-badge-status'],
			expected: ['details'],
		},
		'spin-blocked': embedded(['Spin'], {
			name: 'Loading overlay blocks the action underneath',
			render: () => h(A.Spin, { spinning: true }, button('Submit')),
			steps: ['.ant-spin-container button'],
			blocked: true,
			expected: [],
			verify: () => {
				const control = document.querySelector('.ant-spin-container button')
				if (!control || control.disabled || !document.querySelector('.ant-spin-spinning'))
					return false
				const rect = control.getBoundingClientRect()
				const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
				return !!hit && !control.contains(hit)
			},
		}),
		'skeleton-ready': embedded(['Skeleton'], {
			name: 'Press the action mounted after the skeleton disappears',
			render: () => h(LoadingPanel),
			setup: () => {
				if (
					!document.querySelector('.ant-skeleton') ||
					document.querySelectorAll('#app button').length !== 1
				)
					throw new Error('Expected the report action to be replaced by a skeleton')
			},
			steps: [
				{ target: '#app button', text: 'Load report' },
				{ target: '#app button', text: 'Open report' },
			],
			expected: ['loaded', 'Open report'],
			verify: () => !document.querySelector('.ant-skeleton'),
		}),
		'config-provider-action': embedded(
			major === 4 ? ['ConfigProvider'] : ['ConfigProvider', 'App'],
			{
				name: 'Use the configured button size and app context',
				render: () =>
					h(
						A.ConfigProvider,
						{ componentSize: 'large' },
						major === 4 ? h(ProviderAction) : h(A.App, {}, h(ProviderAction))
					),
				steps: ['button.ant-btn-lg'],
				expected: ['notify'],
				verify: () =>
					major === 4 ||
					!!document.querySelector('.ant-message')?.textContent.includes('Workspace ready'),
			}
		),
		'grid-responsive-action': embedded(
			['Grid', 'Row', 'Col', 'Space', 'Divider', ...(major === 4 ? [] : ['Flex'])],
			{
				name: 'Press an action inside a responsive column and divider',
				render: () => h(ResponsiveActions),
				steps: ['.ant-row .ant-col-12 .ant-divider .ant-space button'],
				expected: ['Edit project'],
				verify: () => major === 4 || !!document.querySelector('.ant-flex .ant-space button'),
			}
		),
		'descriptions-metrics': embedded(['Descriptions', 'Statistic', 'Progress'], {
			name: 'Use statistic suffix and formatted progress actions',
			render: () => {
				const items = [
					{
						key: 'usage',
						label: 'Usage',
						children: h(A.Statistic, { value: 12, suffix: button('Units') }),
					},
					{
						key: 'quota',
						label: 'Quota',
						children: h(A.Progress, {
							type: 'circle',
							percent: 72,
							format: (value) => button(value + '%'),
						}),
					},
				]
				return major === 4
					? h(A.Descriptions, { column: 2 }, ...items.map((item) => h(A.Descriptions.Item, item)))
					: h(A.Descriptions, { column: 2, items })
			},
			steps: ['.ant-descriptions .ant-statistic button', '.ant-descriptions .ant-progress button'],
			expected: ['Units', '72%'],
		}),
		'empty-create-timeline': embedded(['Empty', 'Timeline'], {
			name: 'Create from the empty state and inspect the timeline entry',
			render: () => h(Activity),
			steps: ['.ant-empty button', '.ant-timeline button'],
			expected: ['created', 'View changes'],
			verify: () => !document.querySelector('.ant-empty'),
		}),
	}
	if (major === 4) {
		result['comment-reply'] = embedded(['Comment'], {
			name: 'Reply from the comment actions',
			render: () =>
				h(A.Comment, { author: 'Jess', content: 'Review this change', actions: [button('Reply')] }),
			steps: ['.ant-comment-actions button'],
			expected: ['Reply'],
		})
	} else {
		result['watermark-action'] = embedded(['Watermark'], {
			name: 'Activate an action underneath the watermark',
			render: () =>
				h(
					A.Watermark,
					{ className: 'protected-view', content: 'Internal', style: { height: 190 } },
					button('Read more')
				),
			steps: ['.protected-view button'],
			expected: ['Read more'],
			verify: () => !!document.querySelector('.protected-view > div[style*="background-image"]'),
		})
	}
	if (major === 6) {
		result['masonry-beam'] = embedded(['Masonry', 'BorderBeam'], {
			name: 'Activate the highlighted item in a masonry layout',
			render: () =>
				h(A.Masonry, {
					columns: 2,
					items: [
						{ key: 'a', data: 'First', children: button('Ordinary') },
						{ key: 'b', data: 'Second', children: h(A.BorderBeam, {}, button('Highlighted')) },
					],
				}),
			steps: [{ target: '.ant-masonry button', text: 'Highlighted' }],
			expected: ['Highlighted'],
			verify: () => !!document.querySelector('.ant-masonry button .ant-border-beam'),
		})
	}
	return result
}
