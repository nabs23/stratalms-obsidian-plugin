import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { default: StrataLMSPlugin } = await jiti.import('../src/main.ts');
const { fixtureState } = await jiti.import('./fixtures/vault.mjs');

test('connects, loads authorized courses, and persists only an optional session token', async () => {
	fixtureState.requestCalls = 0;
	for (const rememberDevice of [false, true]) {
		const token = rememberDevice ? 'remembered-session' : 'memory-only-session';
	const requests = [];
	const saved = [];
	fixtureState.requestHandler = async options => {
		const url = new URL(options.url);
		requests.push({ method: options.method ?? 'GET', path: url.pathname, headers: options.headers ?? {}, body: options.body });
		if (url.pathname === '/api/v1/desktop/session' && options.method === 'POST') {
			return { status: 200, json: { data: { token, user: { id: '9', name: 'Learner', email: 'learner@example.edu' } } } };
		}
		if (url.pathname === '/api/v1/desktop/courses') {
			return { status: 200, json: { data: [{ id: '42', title: 'Biology' }], meta: { current_page: 1, last_page: 1 } } };
		}
		if (url.pathname === '/api/v1/desktop/session' && options.method === 'DELETE') return { status: 204, text: '' };
		throw new Error(`Unexpected request: ${options.method} ${url.pathname}`);
	};
	const plugin = Object.create(StrataLMSPlugin.prototype);
	plugin.manifest = { version: "1.0.5" };
	plugin.sessionGeneration = 0;
	plugin.settings = {
		instanceUrl: '', email: '', accessToken: '', rememberDevice: false,
		backupDirectory: 'Library', autoDownloadImages: true, preserveActivityJson: true,
		archiveRemovedActivities: true, concurrentDownloads: 4,
	};
	plugin.app = { vault: {}, fileManager: {}, workspace: { getLeavesOfType: () => [] } };
	plugin.renderSidebars = () => {};
	plugin.saveSettings = async () => saved.push({ ...plugin.settings });

		await plugin.connect('https://school.example', 'learner@example.edu', 'private-password', rememberDevice);
		assert.deepEqual(plugin.courses.map(course => course.title), ['Biology'], plugin.courseLoadError);
		assert.equal(plugin.currentUser.name, 'Learner');
		assert.equal(plugin.settings.accessToken, rememberDevice ? token : '');
		assert.ok(saved.every(settings => !('password' in settings) && !JSON.stringify(settings).includes('private-password')));
		assert.equal(requests[0].path, '/api/v1/desktop/session');
		assert.equal(JSON.parse(requests[0].body).password, 'private-password');
		assert.ok(requests.some(request => request.path === '/api/v1/desktop/courses'
			&& request.headers.Authorization === `Bearer ${token}`));

		await plugin.disconnect(false);
		const logout = requests.find(request => request.method === 'DELETE');
		assert.equal(logout.headers.Authorization, `Bearer ${token}`);
		assert.equal(plugin.settings.accessToken, '');
		assert.equal(plugin.currentUser, undefined);
	}
	assert.equal(fixtureState.requestCalls, 6);
	fixtureState.requestHandler = undefined;
});
