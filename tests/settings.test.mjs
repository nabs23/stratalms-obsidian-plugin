import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/settings-api.mjs', import.meta.url)) },
});
const { DEFAULT_SETTINGS, loadAndMigrateSettings, normalizeSettings, StrataLMSSettingTab } = await jiti.import('../src/settings.ts');

test('normalizes malformed or legacy persisted settings to safe defaults', () => {
	const settings = normalizeSettings({
		instanceUrl: 'javascript:alert(1)', email: 42, accessToken: 'stale-token', password: 'legacy-password', rememberDevice: false,
		backupDirectory: '../outside', autoDownloadImages: 'false', preserveActivityJson: null,
		archiveRemovedActivities: 0, concurrentDownloads: Number.POSITIVE_INFINITY,
	});
	assert.deepEqual(settings, DEFAULT_SETTINGS);
	assert.equal(Object.hasOwn(settings, 'password'), false);

	const remembered = normalizeSettings({
		instanceUrl: 'https://school.example/tenant/', email: ' learner@example.edu ',
		accessToken: 'remembered-token', rememberDevice: true, concurrentDownloads: 100,
	});
	assert.equal(remembered.instanceUrl, 'https://school.example/tenant');
	assert.equal(remembered.email, 'learner@example.edu');
	assert.equal(remembered.accessToken, 'remembered-token');
	assert.equal(remembered.concurrentDownloads, 8);
});

test('persists sanitized settings when migrating a legacy password or stale token', async () => {
	const writes = [];
	const settings = await loadAndMigrateSettings(
		async () => ({ ...DEFAULT_SETTINGS, password: 'legacy-password', accessToken: 'stale-token', rememberDevice: false }),
		async value => { writes.push(value); },
	);
	assert.equal(settings.accessToken, '');
	assert.equal(Object.hasOwn(writes[0], 'password'), false);
	assert.equal(writes.length, 1);

	await loadAndMigrateSettings(async () => settings, async value => { writes.push(value); });
	assert.equal(writes.length, 1);
});

test('connection settings persist a normalized instance URL and prefilled email, without password state', async () => {
	const plugin = {
		settings: { ...DEFAULT_SETTINGS },
		client: { hasToken: false },
		saves: 0,
		async saveSettings() { this.saves++; },
	};
	const tab = new StrataLMSSettingTab({}, plugin);
	tab.display();
	const instance = tab.containerEl.settings.find(setting => setting.name === 'Instance URL');
	const email = tab.containerEl.settings.find(setting => setting.name === 'Email address');
	assert.ok(instance?.component);
	assert.ok(email?.component);
	assert.equal(email.component.inputEl.type, 'email');
	await instance.component.change(' https://school.example/tenant/ ');
	await email.component.change(' learner@example.edu ');
	assert.equal(plugin.settings.instanceUrl, 'https://school.example/tenant');
	assert.equal(plugin.settings.email, 'learner@example.edu');
	assert.equal(plugin.saves, 2);
	assert.equal(Object.hasOwn(plugin.settings, 'password'), false);
});

test('connection settings reject an invalid instance URL without saving it', async () => {
	const plugin = {
		settings: { ...DEFAULT_SETTINGS }, client: { hasToken: false }, saves: 0,
		async saveSettings() { this.saves++; },
	};
	const tab = new StrataLMSSettingTab({}, plugin);
	tab.display();
	const instance = tab.containerEl.settings.find(setting => setting.name === 'Instance URL');
	await instance.component.change('javascript:alert(1)');
	assert.equal(plugin.settings.instanceUrl, '');
	assert.equal(plugin.saves, 0);
});
