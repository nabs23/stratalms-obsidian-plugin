import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { default: StrataLMSPlugin } = await jiti.import('../src/main.ts');
const { fixtureState } = await jiti.import('./fixtures/vault.mjs');

test('loads with StrataLMS registrations and no startup network request', async () => {
	const commands = [];
	const views = [];
	const processors = [];
	const cleanups = [];
	let layoutReadyCallback;
	const plugin = Object.create(StrataLMSPlugin.prototype);
	plugin.manifest = { version: "1.0.5" };
	plugin.loadData = async () => null;
	plugin.saveData = async () => {};
	plugin.register = cleanup => cleanups.push(cleanup);
	plugin.registerEvent = () => {};
	plugin.registerView = type => views.push(type);
	plugin.registerMarkdownCodeBlockProcessor = type => processors.push(type);
	plugin.addCommand = command => commands.push(command);
	plugin.addRibbonIcon = () => {};
	plugin.addSettingTab = () => {};
	plugin.registerInterval = () => assert.fail('Startup must not create sample intervals.');
	plugin.app = {
		workspace: { on() { return {}; }, onLayoutReady(callback) { layoutReadyCallback = callback; }, getLeavesOfType: () => [] },
		vault: { configDir: '.obsidian' },
		fileManager: {},
	};
	fixtureState.requestCalls = 0;

	await plugin.onload();

	assert.deepEqual(commands.map(command => command.id), ['open', 'refresh-courses', 'sign-out']);
	assert.deepEqual(views.sort(), ['stratalms-assessment', 'stratalms-flashcards', 'stratalms-html-slides', 'stratalms-learning-ui', 'stratalms-mindmap', 'stratalms-practice', 'stratalms-sidebar', 'stratalms-slides']);
	assert.deepEqual(processors.sort(), ['stratalms-activity-tools', 'stratalms-assessment', 'stratalms-assets', 'stratalms-html-slides', 'stratalms-inline-video', 'stratalms-learning-ui', 'stratalms-mindmap', 'stratalms-practice', 'stratalms-slide-audio', 'stratalms-slide-images', 'stratalms-slides', 'stratalms-tools', 'stratalms-video']);
	assert.equal(plugin.client.hasToken, false);
	assert.equal(fixtureState.requestCalls, 0);
	assert.equal(typeof layoutReadyCallback, 'function');
	assert.equal(cleanups.length, 2);
});

