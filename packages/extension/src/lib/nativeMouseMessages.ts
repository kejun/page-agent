// These notices are included in the action history, after any original result.
const attempts = '3 local attempts on the same target failed before any press.'
export const nativeMouseStatus = {
	used: attempts + ' Native mouse used. Verify the result.',
	disabled: attempts + ' Native mouse fallback is off. No press was sent.',
	uncertain: attempts + ' Native mouse outcome unknown. Check the page. Do not repeat the action.',
	stopped:
		attempts + ' Native mouse stopped. Check the active tab, target and debugger availability.',
} as const
