import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
	test: {
		silent: 'passed-only',
		projects: [
			{
				test: {
					name: 'ext',
					include: ['src/**/*.test.ts'],
					exclude: [...configDefaults.exclude, 'src/**/*.live.test.ts'],
				},
			},
			{ test: { name: 'ext:live', include: ['src/**/*.live.test.ts'] } },
		],
	},
})
