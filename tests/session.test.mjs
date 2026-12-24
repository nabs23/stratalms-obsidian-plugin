import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { default: StrataLMSPlugin } = await jiti.import('../src/main.ts');
const { Modal } = await jiti.import('./fixtures/vault.mjs');

test('ignores course results that return after sign-out', async () => {
	let resolveCourses;
	const coursesRequest = new Promise(resolve => { resolveCourses = resolve; });
	const plugin = Object.create(StrataLMSPlugin.prototype);
	plugin.manifest = { version: "1.0.5" };
	plugin.app = { workspace: { getLeavesOfType: () => [] } };
	plugin.sessionGeneration = 0;
	plugin.client = {
		hasToken: true,
		courses: () => coursesRequest,
		async logout() { this.hasToken = false; },
	};
	plugin.settings = { accessToken: 'remembered-token' };
	plugin.currentUser = { name: 'Learner' };
	plugin.courses = [];
	plugin.coursesLoaded = false;
	plugin.renderSidebars = () => {};
	plugin.saveSettings = async () => {};
	plugin.cancelActiveOperation = () => {};

	const refresh = plugin.refreshCourses();
	await plugin.disconnect(false);
	resolveCourses([{ id: 'private-course', title: 'Old account course' }]);
	await refresh;

	assert.deepEqual(plugin.courses, []);
	assert.equal(plugin.coursesLoaded, false);
	assert.equal(plugin.settings.accessToken, '');
	assert.equal(plugin.client.hasToken, false);
});

test('discards an update preview that returns after the session changes', async () => {
	let resolvePreview;
	const previewRequest = new Promise(resolve => { resolvePreview = resolve; });
	const plugin = Object.create(StrataLMSPlugin.prototype);
	plugin.sessionGeneration = 4;
	plugin.client = { hasToken: true };
	plugin.settings = { backupDirectory: 'Library' };
	plugin.app = { workspace: { getLeavesOfType: () => [] } };
	plugin.withCourseOperation = () => previewRequest;
	Modal.instances.length = 0;

	const check = plugin.checkForUpdates('course-1');
	plugin.sessionGeneration++;
	plugin.client = { hasToken: false };
	resolvePreview({ coursePath: 'Library/Course', changes: [], warnings: [], unchanged: 0, resuming: false });
	await assert.rejects(check, /connection or backup directory changed/i);
	assert.equal(Modal.instances.length, 0);
});

test("does not apply an update preview after the session changes", async () => {
	const plugin = Object.create(StrataLMSPlugin.prototype);
	plugin.sessionGeneration = 7;
	plugin.client = { hasToken: true };
	plugin.settings = { backupDirectory: 'Library' };
	plugin.app = { workspace: { getLeavesOfType: () => [] } };
	plugin.withCourseOperation = async () => ({ coursePath: 'Library/Course', changes: [], warnings: [], unchanged: 0, resuming: true });
	plugin.backupCourse = async () => assert.fail('A stale preview must not start an update.');
	Modal.instances.length = 0;

	await plugin.checkForUpdates('course-1');
	const modal = Modal.instances[0];
	assert.ok(modal?.isOpen);
	plugin.sessionGeneration++;
	await assert.rejects(modal.apply(), /connection or backup directory changed/i);
});

test('serializes a video operation against course backups', async () => {
	let release;
	const waiting = new Promise(resolve => { release = resolve; });
	const plugin = Object.create(StrataLMSPlugin.prototype);
	plugin.manifest = { version: "1.0.5" };
	plugin.app = { workspace: { getLeavesOfType: () => [] } };
	plugin.backupController = undefined;
	plugin.app = { workspace: { getLeavesOfType: () => [] } };
	plugin.renderSidebars = () => {};
	plugin.clearExpiredSession = async () => {};
	const video = plugin.runCourseOperation('course-1', 'video download', async () => waiting);
	assert.equal(plugin.activeOperationName, 'video download');
	await assert.rejects(plugin.runCourseOperation('course-1', 'backup', async () => 'unexpected'), /video download is already running/i);
	release('finished');
	assert.equal(await video, 'finished');
	assert.equal(plugin.activeBackupId, undefined);
});

