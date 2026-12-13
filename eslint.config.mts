import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import { globalIgnores, defineConfig } from 'eslint/config';

export default defineConfig(
	globalIgnores([
		'node_modules',
		'tests/**',
		'dist',
		'sample-vault',
		'esbuild.config.mjs',
		'version-bump.mjs',
		'versions.json',
		'main.js',
		'package.json',
		'package-lock.json',
		'tsconfig.json',
	]),
	{
		languageOptions: {
			globals: {
				...globals.browser,
			},
			parserOptions: {
				projectService: {
					allowDefaultProject: ['eslint.config.mts', 'manifest.json', 'scripts/validate-release.mjs', 'tests/backup.test.mjs', 'tests/client.test.mjs', 'tests/markdown.test.mjs', 'tests/merge.test.mjs', 'tests/offline.test.mjs', 'tests/practice.test.mjs', 'tests/fixtures/desktop-api.mjs', 'tests/fixtures/vault.mjs'],
				},
				tsconfigRootDir: import.meta.dirname,
				extraFileExtensions: ['.json'],
			},
		},
	},
	...obsidianmd.configs.recommended,
	{
		files: ['scripts/validate-release.mjs', 'tests/backup.test.mjs', 'tests/client.test.mjs', 'tests/markdown.test.mjs', 'tests/merge.test.mjs', 'tests/offline.test.mjs', 'tests/practice.test.mjs', 'tests/fixtures/desktop-api.mjs', 'tests/fixtures/vault.mjs'],
		languageOptions: { globals: globals.node },
		rules: {
			'obsidianmd/no-nodejs-modules': 'off',
			'obsidianmd/no-global-this': 'off',
		},
	},
	{
		files: ['scripts/validate-release.mjs'],
		rules: { 'obsidianmd/hardcoded-config-path': 'off' },
	},
	{
		files: ['src/main.ts', 'src/views/sidebar.ts'],
		rules: { 'obsidianmd/ui/sentence-case': ['warn', { enforceCamelCaseLower: true, brands: ['StrataLMS'] }] },
	},
);
