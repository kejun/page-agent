// Keep the original focus-only benchmark as a separate baseline. A stepper
// can require CSS hover before its buttons have a hit-testable rectangle.
export function cases({ h, A, emit }) {
	return {
		'input-number-reveal': {
			component: 'InputNumber',
			name: 'Reveal the stepper by hovering the indexed input, then increment once',
			render: () => h(A.InputNumber, { defaultValue: 3, onChange: (value) => emit(String(value)) }),
			steps: [
				{ target: 'input[role=spinbutton]', action: 'hover' },
				'[aria-label="Increase Value"]',
			],
			expected: ['4'],
			verify: () => document.querySelector('input')?.value === '4',
		},
	}
}
