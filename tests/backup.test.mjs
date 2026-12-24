import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { BackupManager } = await jiti.import('../src/backup/manager.ts');

test('retains a readable local activity note when its update request fails', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	let unavailable = false;
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Lesson', order: 1 }] }] }),
		activity: () => {
			if (unavailable) throw new Error('Network disconnected');
			return { id: '3', content: 'Saved lesson for offline reading.' };
		},
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school.example', backupDirectory: 'Library' });
	const { coursePath } = await manager.backupCourse('1');
	const notePath = `${coursePath}/01 - Unit/01 - Lesson/index.md`;
	const savedNote = files.get(notePath);
	assert.ok(savedNote?.includes('Saved lesson for offline reading.'));

	unavailable = true;
	const result = await manager.backupCourse('1');
	assert.equal(result.failed, 1);
	assert.equal(files.get(notePath), savedNote);
	const report = JSON.parse(files.get(`${coursePath}/Data/backup-report.json`));
	assert.deepEqual(report.failed, [{ id: '3', error: 'Network disconnected' }]);
});

test('reports backup activity progress and keeps running if a progress observer fails', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, read: path => files.get(path) ?? null, write: (path, value) => files.set(path, value) };
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [
			{ id: '3', title: 'First', order: 1 }, { id: '4', title: 'Second', order: 2 },
		] }] }),
		activity: (_courseId, id) => {
			if (id === '4') throw new Error('Activity unavailable');
			return { id, content: 'Saved reading.' };
		},
	};
	const progress = [];
	const result = await new BackupManager(client, store, { instanceUrl: 'https://school.example', backupDirectory: 'Library' })
		.backupCourse('1', undefined, value => {
			progress.push(value);
			if (value.processed === 1) throw new Error('Progress view closed.');
		});
	assert.deepEqual(progress, [
		{ courseTitle: 'Course', processed: 0, total: 2, failed: 0 },
		{ courseTitle: 'Course', processed: 1, total: 2, failed: 0 },
		{ courseTitle: 'Course', processed: 2, total: 2, failed: 1 },
	]);
	assert.equal(result.completed, 1);
	assert.equal(result.failed, 1);
});

test('adds article video properties and controls from local activity data', async () => {
	const { activityMarkdown, addDownloadedVideoEmbed } = await jiti.import('../src/converters/notes.ts');
	const note = activityMarkdown('https://school.example', 'Library/Course', 'Library/Course/01 - Unit',
		{ id: '1', title: 'Course' }, { id: '2', title: 'Unit' },
		{ id: '3', title: 'Lesson video', type: 'ARTICLE', order: 1, unitId: '2' }, { id: '3', has_video: true }, true);
	assert.match(note, /has_video: true/);
	assert.match(note, /stratalms-video/);
	const updated = addDownloadedVideoEmbed(note, '3');
	assert.match(updated, /<!-- stratalms:video:start -->\n!\[\[\.\.\/\.\.\/Assets\/Videos\/3\.mp4\]\]/);
	assert.equal(addDownloadedVideoEmbed(updated, '3'), updated);
	const withoutJson = activityMarkdown('https://school.example', 'Library/Course', 'Library/Course/01 - Unit',
		{ id: '1', title: 'Course' }, { id: '2', title: 'Unit' },
		{ id: '3', title: 'Lesson video', type: 'ARTICLE', order: 1, unitId: '2' }, { id: '3', has_video: true }, false);
	assert.match(addDownloadedVideoEmbed(withoutJson, '3'), /stratalms:video:start/);
	const muxArticle = activityMarkdown('https://school.example', 'Library/Course', 'Library/Course/01 - Unit',
		{ id: '1', title: 'Course' }, { id: '2', title: 'Unit' },
		{ id: '3', title: 'Mux lesson', type: 'article', order: 1, unitId: '2' }, { id: '3', url: 'mux://playback-id?assetId=asset-id' }, true);
	assert.match(muxArticle, /has_video: true/);
	assert.match(muxArticle, /^activity_type: "ARTICLE"$/m);
	assert.match(muxArticle, /stratalms-video/);
});

test('adds local asset recovery controls to activity notes with detected images', async () => {
	const { activityMarkdown } = await jiti.import('../src/converters/notes.ts');
	const note = activityMarkdown('https://school.example', 'Library/Course', 'Library/Course/01 - Unit',
		{ id: '1', title: 'Course' }, { id: '2', title: 'Unit' },
		{ id: '3', title: 'Lesson', type: 'ARTICLE', order: 1 }, { id: '3', content: '<img src="/photo.png" alt="Photo">' }, false);
	assert.doesNotMatch(note, /```stratalms-assets/);
});

test('resolves signed slide image URLs for downloads without persisting their signatures', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		exists: () => false,
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	let mediaRequests = 0;
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Lesson', type: 'ARTICLE', order: 1 }] }] }),
		activity: () => ({ id: '3', slides: [{ id: '8', image_url: '/storage/photo.jpg' }] }),
		activityMedia: () => {
			mediaRequests++;
			return { id: '3', slides: [{ id: '8', image_url: 'https://storage.example/photo.jpg?signature=private-signature' }] };
		},
	};
	const { coursePath } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: true, preserveActivityJson: true,
	}).backupCourse('1');
	assert.equal(mediaRequests, 1);
	const report = JSON.parse(files.get(`${coursePath}/Data/backup-report.json`));
	assert.equal(report.asset_failures.length, 1);
	assert.ok(report.asset_failures[0].url.includes('signature=REDACTED'));
	assert.ok(!JSON.stringify([...files]).includes('private-signature'));
	const saved = files.get(`${coursePath}/Data/Activities/3.json`);
	assert.match(saved, /https:\/\/storage\.example\/photo\.jpg\?signature=REDACTED/);
	assert.doesNotMatch(saved, /private-signature/);
	assert.ok(files.has(`${coursePath}/01 - Unit/01 - Lesson/index.md`));
});

async function imageRemovalFixture(otherNoteUsesAsset = false) {
	const root = 'Library/school.example/Course';
	const notePath = `${root}/01 - Unit/01 - Lesson/index.md`;
	const manifestPath = `${root}/Data/manifest.json`;
	const activityPath = `${root}/Data/Activities/3.json`;
	const assetPath = `${root}/Assets/photo.png`;
	const imageUrl = 'https://cdn.example/photo.png';
	const region = '<!-- stratalms:content:start -->\n\n![[../Assets/photo.png|Photo]]\n\n<!-- stratalms:content:end -->';
	const originalNote = `---\nstratalms: true\nactivity_id: "3"\n---\n\n${region}\n\n## My notes\n\nPersonal annotation.`;
	const { hashText } = await jiti.import('../src/backup/merge.ts');
	const cacheKey = await hashText(imageUrl);
	const manifest = {
		schema_version: 1, instance: 'https://school.example', course_id: '5', last_backup: '2026-12-14T00:00:00.000Z',
		activities: { '3': {
			path: '01 - Unit/01 - Lesson/index.md', status: 'complete', source_hash: 'source',
			generated_hash: await hashText(region), assets: { [cacheKey]: 'Assets/photo.png' }, assets_source_hash: 'source',
		} },
	};
	const files = new Map([
		[notePath, originalNote], [manifestPath, JSON.stringify(manifest)],
		[activityPath, JSON.stringify({ id: '3', content: `![Photo](${imageUrl})` })], [assetPath, 'image bytes'],
	]);
	const otherPath = `${root}/Personal Notes/References.md`;
	if (otherNoteUsesAsset) files.set(otherPath, '![Reusable image](<../Assets/photo.png>)');
	const trashed = [];
	const store = {
		read: async path => files.get(path) ?? null,
		process: async (path, transform) => files.set(path, transform(files.get(path))),
		trash: async path => { trashed.push(path); files.delete(path); return true; },
		vault: {
			getMarkdownFiles: () => [{ path: notePath }, ...(otherNoteUsesAsset ? [{ path: otherPath }] : [])],
			cachedRead: async file => files.get(file.path) ?? '',
		},
	};
	const manager = new BackupManager({ course() {}, tree() {}, activity() {} }, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library',
	});
	return { manager, root, notePath, manifestPath, assetPath, files, trashed };
}

test('removes local article embeds, updates their baseline, and trashes unreferenced images', async () => {
	const fixture = await imageRemovalFixture();
	const result = await fixture.manager.removeActivityImages(fixture.root, '5', '3');
	assert.deepEqual(result, { unlinked: 1, trashed: 1, retained: 0 });
	const note = fixture.files.get(fixture.notePath);
	assert.match(note, /\[Photo\]\(<https:\/\/cdn\.example\/photo\.png>\)/);
	assert.ok(note.endsWith('Personal annotation.'));
	assert.doesNotMatch(note, /!\[\[\.\.\/Assets\/photo\.png/);
	assert.equal(fixture.files.has(fixture.assetPath), false);
	assert.deepEqual(fixture.trashed, [fixture.assetPath]);
	const manifest = JSON.parse(fixture.files.get(fixture.manifestPath));
	assert.equal(manifest.activities['3'].assets, undefined);
	assert.notEqual(manifest.activities['3'].generated_hash, undefined);
});

test('keeps downloaded images that another vault note still references', async () => {
	const fixture = await imageRemovalFixture(true);
	const result = await fixture.manager.removeActivityImages(fixture.root, '5', '3');
	assert.deepEqual(result, { unlinked: 1, trashed: 0, retained: 1 });
	assert.equal(fixture.files.has(fixture.assetPath), true);
	assert.deepEqual(fixture.trashed, []);
});

test('migrates other legacy asset keys when image removal updates the manifest', async () => {
	const fixture = await imageRemovalFixture();
	const manifest = JSON.parse(fixture.files.get(fixture.manifestPath));
	const secret = 'second-private-signature';
	const legacyUrl = `https://cdn.example/another.png?signature=${secret}`;
	manifest.activities['4'] = {
		path: '02 - Unit/01 - Other.md', status: 'complete', generated_hash: 'other',
		assets: { [legacyUrl]: 'Assets/another.png' },
	};
	fixture.files.set(fixture.manifestPath, JSON.stringify(manifest));
	await fixture.manager.removeActivityImages(fixture.root, '5', '3');
	const manifestText = fixture.files.get(fixture.manifestPath);
	assert.doesNotMatch(manifestText, new RegExp(secret));
	const updated = JSON.parse(manifestText);
	const { hashText } = await jiti.import('../src/backup/merge.ts');
	const { redactSensitiveText } = await jiti.import('../src/storage/privacy.ts');
	const migratedKey = await hashText(redactSensitiveText(legacyUrl));
	assert.deepEqual(updated.activities['4'].assets, { [migratedKey]: 'Assets/another.png' });
});

test('keeps remote course, unit, and article images as links when downloads are disabled', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, read: path => files.get(path) ?? null, write: (path, content) => files.set(path, content) };
	const client = {
		course: () => ({ id: '1', title: 'Course', description: '<img src="https://cdn.example/course.png" alt="Course image">' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', description: '<img src="https://cdn.example/unit.png" alt="Unit image">', activities: [{ id: '3', title: 'Lesson', order: 1 }] }] }),
		activity: () => ({ id: '3', content: '![Article image](https://cdn.example/article.png)' }),
	};
	const { coursePath } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: false,
	}).backupCourse('1');
	for (const path of [
		`${coursePath}/Course.md`, `${coursePath}/01 - Unit/Unit.md`, `${coursePath}/01 - Unit/01 - Lesson/index.md`,
	]) {
		const note = files.get(path);
		assert.doesNotMatch(note, /!\[[^\]]+\]\(<https?:\/\//);
		assert.match(note, /\[[^\]]+\]\(<?https:\/\/cdn\.example\//);
	}
});

test('keeps mixed Markdown and HTML article images as explicit links when downloads are disabled', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, read: path => files.get(path) ?? null, write: (path, value) => files.set(path, value) };
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Lesson', order: 1 }] }] }),
		activity: () => ({ id: '3', content: 'Introduction text. <img src="/photo.png" alt="Field photo"> More text.' }),
	};
	const { coursePath } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: false,
	}).backupCourse('1');
	const note = files.get(`${coursePath}/01 - Unit/01 - Lesson/index.md`);
	assert.match(note, /Introduction text\. \[Field photo\]\(<https:\/\/school\.example\/photo\.png>\) More text\./);
	assert.doesNotMatch(note, /!\[Field photo\]/);
});

test('migrates legacy signed asset URL keys when backups run with downloads disabled', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, read: path => files.get(path) ?? null, write: (path, value) => files.set(path, value) };
	const root = 'Library/school.example/Course';
	const signature = 'secret-signature-value';
	const signedUrl = `https://cdn.example/photo.png?X-Amz-Signature=${signature}`;
	files.set(`${root}/Data/manifest.json`, JSON.stringify({
		schema_version: 1, instance: 'https://school.example', course_id: '1', last_backup: '2026-12-13T00:00:00.000Z',
		activities: { '3': { path: '01 - Unit/01 - Lesson/index.md', status: 'complete', assets: { [signedUrl]: 'Assets/photo.png' } } },
	}));
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Lesson', order: 1 }] }] }),
		activity: () => ({ id: '3', content: 'Lesson content.' }),
	};
	const { coursePath } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: false,
	}).backupCourse('1');
	const manifestText = files.get(`${coursePath}/Data/manifest.json`);
	assert.doesNotMatch(manifestText, new RegExp(signature));
	const manifest = JSON.parse(manifestText);
	const { hashText } = await jiti.import('../src/backup/merge.ts');
	const { redactSensitiveText } = await jiti.import('../src/storage/privacy.ts');
	const migratedKey = await hashText(redactSensitiveText(signedUrl));
	assert.deepEqual(manifest.activities['3'].assets, { [migratedKey]: 'Assets/photo.png' });
});

test('updates course navigation, preserves annotations and reports failed and unchanged activities', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read(path) { return files.get(path) ?? null; },
		write(path, value) { files.set(path, value); },
	};
	const activities = [{ id: '7', order: 1, title: 'Numbers' }];
	const course = { id: '1', title: 'Math', description: 'Intro' };
	const unit = { id: '2', title: 'Arithmetic', activities };
	const client = {
		course: () => course, tree: () => ({ units: [unit] }),
		activity(courseId, id) {
			if (id === '9') throw new Error('Activity unavailable');
			return { id, content: 'Count to ten.' };
		},
	};
	const manager = new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', preserveActivityJson: true,
	});
	const { coursePath } = await manager.backupCourse('1');
	const courseIndex = coursePath + '/Course.md';
	const unitRoot = coursePath + '/01 - Arithmetic';
	const unitIndex = unitRoot + '/Unit.md';
	files.set(courseIndex, files.get(courseIndex) + 'Personal course annotation');
	files.set(unitIndex, files.get(unitIndex) + 'Personal unit annotation');
	course.description = 'New introduction';
	activities.push({ id: '8', order: 2, title: 'Decimals' }, { id: '9', order: 3, title: 'Fractions' });
	const result = await manager.backupCourse('1');
	assert.equal(result.conflicts, 0);
	assert.ok(files.get(courseIndex).includes('New introduction'));
	assert.ok(files.get(courseIndex).includes('[[' + unitRoot + '/Unit|'));
	assert.ok(files.get(courseIndex).endsWith('Personal course annotation'));
	assert.ok(files.get(unitIndex).includes('Decimals'));
	assert.ok(files.get(unitIndex).endsWith('Personal unit annotation'));
	const report = JSON.parse(files.get(coursePath + '/Data/backup-report.json'));
	assert.deepEqual(report.completed, ['8']);
	assert.deepEqual(report.skipped, ['7']);
	assert.deepEqual(report.failed, [{ id: '9', error: 'Activity unavailable' }]);
	files.set(courseIndex, 'Legacy course index with annotations');
	assert.equal((await manager.backupCourse('1')).conflicts, 1);
	assert.equal(files.get(courseIndex), 'Legacy course index with annotations');
	assert.ok([...files.keys()].some(path => path.includes('/Data/Conflicts/') && path.endsWith('/Course.md')));
});

test('repeating an unchanged backup leaves generated notes stable and records activity properties', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, exists: path => files.has(path), read: path => files.get(path) ?? null, write: (path, value) => files.set(path, value) };
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Lesson', type: 'ARTICLE', order: 4 }] }] }),
		activity: () => ({ id: '3', content: 'Lesson content' }),
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school.example', backupDirectory: 'Library' });
	const { coursePath } = await manager.backupCourse('1');
	const notePath = coursePath + '/01 - Unit/01 - Lesson/index.md';
	const courseIndex = coursePath + '/Course.md';
	const generatedPaths = [coursePath + '/01 - Unit/Unit.md', notePath];
	const first = new Map(generatedPaths.map(path => [path, files.get(path)]));
	const firstCourseBody = files.get(courseIndex).split('<!-- stratalms:content:start -->')[1]?.split('<!-- stratalms:content:end -->')[0];
	const second = await manager.backupCourse('1');
	for (const path of generatedPaths) assert.equal(files.get(path), first.get(path), `${path} should be unchanged`);
	const secondCourse = files.get(courseIndex);
	assert.equal(secondCourse.split('<!-- stratalms:content:start -->')[1]?.split('<!-- stratalms:content:end -->')[0], firstCourseBody);
	assert.match(secondCourse, /^last_backup: \d{4}-\d\d-\d\dT/m);
	assert.equal(second.completed, 0);
	assert.equal(second.failed, 0);
	const report = JSON.parse(files.get(coursePath + '/Data/backup-report.json'));
	assert.deepEqual(report.skipped, ['3']);
	const note = files.get(notePath);
	for (const [property, value] of Object.entries({
		instance: 'https://school.example', course_id: '1', unit_id: '2', activity_id: '3', activity_type: 'ARTICLE', order: 4,
	})) assert.match(note, new RegExp(`^${property}:.*${value}`, 'm'));
	assert.match(note, /^last_backup: \d{4}-\d\d-\d\dT/m);
});

test('escapes unit titles in course navigation aliases', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, read: path => files.get(path) ?? null, write: (path, value) => files.set(path, value) };
	const unitTitle = 'Unit|[[Injected]]\n## Evil';
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: unitTitle, activities: [] }] }),
	};
	const { coursePath } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library',
	}).backupCourse('1');
	const course = files.get(coursePath + '/Course.md');
	assert.ok(course.includes('|Unit\\|\\[\\[Injected\\]\\] \\#\\# Evil]]'));
	assert.doesNotMatch(course, /\|Unit\|\[\[Injected\]\]\n## Evil/);
	assert.doesNotMatch(course, /\n## Evil\]\]/);
});

test('cancel and resume across manager instances reuses finished activities and retries outstanding work', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		exists: path => files.has(path),
		read: path => files.get(path) ?? null,
		write: (path, content) => { files.set(path, content); if (path.endsWith("index.md")) controller.abort(); },
	};
	const controller = new AbortController();
	const requests = [];
	const client = {
		course: () => ({ id: '4', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [
			{ id: '1', order: 1, title: 'First' }, { id: '2', order: 2, title: 'Second' },
		] }] }),
		activity(courseId, id) {
			requests.push(id);
			return { id, content: id };
		},
	};
	const settings = { instanceUrl: 'https://school', backupDirectory: 'Library', preserveActivityJson: true };
	await assert.rejects(new BackupManager(client, store, settings).backupCourse('4', controller.signal), /cancelled/i);
	const manifestPath = 'Library/school/Course/Data/manifest.json';
	const partial = JSON.parse(files.get(manifestPath));
	assert.ok(partial.pending_run);
	assert.equal(partial.activities['1'].status, 'complete');
	assert.equal(partial.activities['2'], undefined);
	await new BackupManager(client, store, settings).backupCourse('4');
	assert.deepEqual(requests, ['1', '2']);
	assert.equal(JSON.parse(files.get(manifestPath)).pending_run, undefined);
	const report = JSON.parse(files.get('Library/school/Course/Data/backup-report.json'));
	assert.deepEqual(report.skipped, ['1']);
	assert.deepEqual(report.completed, ['2']);
	await new BackupManager(client, store, settings).backupCourse('4');
	assert.deepEqual(requests, ['1', '2', '1', '2']);
});

test('update preview refetches checkpointed activities after a partial backup without mutating the checkpoint', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	const controller = new AbortController();
	const requests = [];
	let body = 'Original activity content';
	const client = {
		course: () => ({ id: '4', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [
			{ id: '1', order: 1, title: 'First' }, { id: '2', order: 2, title: 'Second' },
		] }] }),
		activity(courseId, id) { requests.push(id); return { id, content: id === '1' ? body : 'Second content' }; },
	};
	const settings = { instanceUrl: 'https://school', backupDirectory: 'Library' };
	const manager = new BackupManager(client, store, settings);
	await assert.rejects(manager.backupCourse('4', controller.signal, progress => {
		if (progress.processed === 1) controller.abort();
	}), /cancelled/i);
	assert.deepEqual(requests, ['1']);
	body = 'Updated while the backup was paused';
	const beforePreview = new Map(files);
	const preview = await manager.previewUpdate('4');
	assert.equal(preview.resuming, true);
	assert.deepEqual(requests, ['1', '1', '2']);
	assert.ok(preview.changes.some(change => change.action === 'Update' && change.path === '01 - Unit/01 - First/index.md'));
	assert.deepEqual(files, beforePreview, 'preview must leave the resumable checkpoint and notes unchanged');
});

test('cancellation during a rejected media request leaves the course run resumable', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	const controller = new AbortController();
	const client = {
		course: () => ({ id: '4', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '1', order: 1, title: 'First' }] }] }),
		activity: () => ({ id: '1', slides: [{ id: '8', image_url: '/photo.png' }] }),
		activityMedia: async () => { controller.abort(); throw new Error('Request cancelled.'); },
	};
	const settings = { instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: true };
	await assert.rejects(new BackupManager(client, store, settings).backupCourse('4', controller.signal), /cancelled/i);
	const manifestPath = 'Library/school.example/Course/Data/manifest.json';
	const partial = JSON.parse(files.get(manifestPath));
	assert.ok(partial.pending_run);
	assert.equal(partial.activities['1'], undefined);
	assert.equal(files.has('Library/school.example/Course/Data/backup-report.json'), false);
});

test('keeps asset revision metadata unchanged when image downloads are disabled during an update', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	let body = 'Original';
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Reading', order: 1 }] }] }),
		activity: () => ({ id: '3', content: body }),
	};
	const settings = { instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: false };
	const manager = new BackupManager(client, store, settings);
	const { coursePath } = await manager.backupCourse('1');
	const manifestPath = coursePath + '/Data/manifest.json';
	const manifest = JSON.parse(files.get(manifestPath));
	const activity = manifest.activities['3'];
	activity.assets = { 'https://school.example/image.png': 'Assets/old-image.png' };
	activity.assets_source_hash = activity.source_hash;
	files.set(manifestPath, JSON.stringify(manifest));
	body = 'Updated';
	await manager.backupCourse('1');
	const updated = JSON.parse(files.get(manifestPath)).activities['3'];
	assert.notEqual(updated.source_hash, updated.assets_source_hash);
	assert.equal(Object.values(updated.assets)[0], 'Assets/old-image.png');
});

test('keeps a downloaded article video embedded through a course update', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		exists: path => files.has(path),
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Lesson', type: 'ARTICLE', order: 1 }] }] }),
		activity: () => ({ id: '3', has_video: true, content: 'Lesson text' }),
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school.example', backupDirectory: 'Library' });
	const { coursePath } = await manager.backupCourse('1');
	const notePath = coursePath + '/01 - Unit/01 - Lesson/index.md';
	const videoPath = coursePath + '/Assets/Videos/3.mp4';
	files.set(videoPath, 'video bytes');
	const manifestPath = coursePath + '/Data/manifest.json';
	const manifest = JSON.parse(files.get(manifestPath));
	manifest.activities['3'].video_downloaded = true;
	files.set(manifestPath, JSON.stringify(manifest));
	await manager.backupCourse('1');
	assert.match(files.get(notePath), /video_downloaded: true/);
	assert.match(files.get(notePath), /<!-- stratalms:video:start -->\n!\[\[\.\.\/\.\.\/Assets\/Videos\/3\.mp4\]\]/);
	assert.equal(JSON.parse(files.get(manifestPath)).activities['3'].video_downloaded, true);
});

test('archives a downloaded article video when its source activity changes', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		exists: path => files.has(path),
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
		move(from, to) {
			if (!files.has(from)) throw new Error('Missing source file');
			files.set(to, files.get(from));
			files.delete(from);
		},
	};
	let content = 'Original lesson';
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Lesson', type: 'ARTICLE', order: 1 }] }] }),
		activity: () => ({ id: '3', has_video: true, content }),
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school.example', backupDirectory: 'Library' });
	const { coursePath } = await manager.backupCourse('1');
	const notePath = coursePath + '/01 - Unit/01 - Lesson/index.md';
	const videoPath = coursePath + '/Assets/Videos/3.mp4';
	const manifestPath = coursePath + '/Data/manifest.json';
	files.set(videoPath, 'old video bytes');
	const manifest = JSON.parse(files.get(manifestPath));
	manifest.activities['3'].video_downloaded = true;
	manifest.activities['3'].video_source_hash = manifest.activities['3'].source_hash;
	files.set(manifestPath, JSON.stringify(manifest));
	const oldNote = files.get(notePath).replace(/stratalms-video/, '<!-- stratalms:video:start -->\n![[../Assets/Videos/3.mp4]]\n<!-- stratalms:video:end -->\n\nstratalms-video');
	files.set(notePath, oldNote);
	content = 'Updated lesson';
	const preview = await manager.previewUpdate('1');
	assert.ok(preview.warnings.some(warning => warning.includes('downloaded video is outdated')));
	assert.ok(files.has(videoPath), 'preview leaves the original video untouched');
	await manager.backupCourse('1');
	assert.equal(files.has(videoPath), false);
	assert.equal(files.get(notePath).includes('<!-- stratalms:video:start -->'), false);
	assert.ok([...files.keys()].some(path => path.includes('/Assets/Videos/Archive/3-') && files.get(path) === 'old video bytes'));
	const updated = JSON.parse(files.get(manifestPath)).activities['3'];
	assert.equal(updated.video_downloaded, false);
	assert.equal(updated.video_source_hash, undefined);
});

test('backs up normalized assessment questions without answer keys and tolerates an unavailable endpoint', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Check', type: 'ASSESSMENT', order: 1 }] }] }),
		activity: () => ({ id: '3', assessment_questions_to_ask: 1 }),
		assessmentQuestions: async () => ({ activity_id: '3', question_count: 1, questions: [{
			id: 'q1', type: 'multiple_choice', text: 'Pick one', points: 1,
			options: [{ id: 'a', text: 'First' }, { id: 'b', text: 'Second' }], correct_option_ids: ['b'],
		}] }),
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school.example', backupDirectory: 'Library', preserveActivityJson: true });
	const { coursePath, failed } = await manager.backupCourse('1');
	assert.equal(failed, 0);
	const source = files.get(coursePath + '/Data/Activities/3.json');
	assert.match(source, /"assessment_question_bank"/);
	assert.doesNotMatch(source, /correct_option_ids/);
	const note = files.get(coursePath + '/01 - Unit/01 - Check/index.md');
	assert.match(note, /```stratalms-activity-tools\n[\s\S]*?stratalms-assessment/);
	assert.doesNotMatch(note, /\bstratalms-practice\b/);
	const report = JSON.parse(files.get(coursePath + '/Data/backup-report.json'));
	assert.deepEqual(report.assessment_failures, []);

	client.assessmentQuestions = async () => { throw new Error('Question backup endpoint unavailable (404).'); };
	const beforePreview = new Map(files);
	const preview = await manager.previewUpdate('1');
	assert.ok(preview.warnings.includes('Assessment 3: Question backup endpoint unavailable (404).'));
	assert.deepEqual(files, beforePreview);
	await manager.backupCourse('1');
	const retainedSource = JSON.parse(files.get(coursePath + '/Data/Activities/3.json'));
	assert.equal(retainedSource.assessment_question_bank[0].text, 'Pick one');
	assert.doesNotMatch(JSON.stringify(retainedSource), /correct_option_ids/);
	assert.deepEqual(JSON.parse(files.get(coursePath + '/Data/backup-report.json')).assessment_failures, [
		{ activity_id: '3', error: 'Question backup endpoint unavailable (404).' },
	]);
	const filesWithoutBank = new Map();
	const fallback = await new BackupManager(client, {
		ensureFolder() {}, read: path => filesWithoutBank.get(path) ?? null, write: (path, content) => filesWithoutBank.set(path, content),
	}, { instanceUrl: 'https://school.example', backupDirectory: 'Library', preserveActivityJson: true }).backupCourse('1');
	assert.equal(fallback.failed, 0);
	assert.deepEqual(JSON.parse(filesWithoutBank.get(fallback.coursePath + '/Data/backup-report.json')).assessment_failures, [
		{ activity_id: '3', error: 'Question backup endpoint unavailable (404).' },
	]);
});

test('strips inline assessment answer keys from preserved activity JSON', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, read: path => files.get(path) ?? null, write: (path, content) => files.set(path, content) };
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Exam', type: 'ASSESSMENT', order: 1 }] }] }),
		activity: () => ({ id: '3', questions: [{
			id: 'q1', text: 'Choose one', correct_option_ids: ['b'], answer_key: 'secret',
			solution: 'solution-secret', rationale: 'rationale-secret', explanation: 'explanation-secret',
			feedback: 'feedback-secret', marking_guide: 'marking-guide-secret',
			options: [{ id: 'a', text: 'First', is_correct: false }, { id: 'b', text: 'Second', is_correct: true }],
		}] }),
		assessmentQuestions: async () => ({ activity_id: '3', question_count: 0, questions: [] }),
	};
	const { coursePath, failed } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', preserveActivityJson: true,
	}).backupCourse('1');
	assert.equal(failed, 0);
	const json = files.get(coursePath + '/Data/Activities/3.json');
	assert.match(json, /Choose one/);
	assert.match(json, /Second/);
	assert.doesNotMatch(json, /correct_option_ids|answer_key|is_correct|solution-secret|rationale-secret|explanation-secret|feedback-secret|marking-guide-secret/);
});

test('redacts credentials from every persisted course and activity artifact', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	const client = {
		course: () => ({ id: '1', title: 'Course', description: 'https://cdn.example/course?access_token=course-secret' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities: [{ id: '3', title: 'Reading', order: 1 }] }] }),
		activity: () => ({ id: '3', token: 'payload-secret', content: '![Image](https://cdn.example/image.png?X-Amz-Signature=image-secret&size=small)' }),
	};
	const { coursePath } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', preserveActivityJson: true,
	}).backupCourse('1');
	const saved = [...files.entries()].filter(([path]) => path.startsWith(coursePath)).map(([, content]) => content).join('\n');
	assert.doesNotMatch(saved, /course-secret|payload-secret|image-secret/);
	assert.match(saved, /access_token=REDACTED/);
	assert.match(saved, /X-Amz-Signature=REDACTED/);
});

test('redacts signed URL values from generated titles, frontmatter, headings, and filenames', async () => {
	const files = new Map();
	const store = { ensureFolder() {}, read: path => files.get(path) ?? null, write: (path, content) => files.set(path, content) };
	const client = {
		course: () => ({ id: '1', title: 'Course https://cdn.example/course?token=course-title-secret' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit https://cdn.example/unit?signature=unit-title-secret', activities: [
			{ id: '3', title: 'Lesson https://cdn.example/lesson?access_token=activity-title-secret', type: 'ARTICLE', order: 1 },
		] }] }),
		activity: () => ({ id: '3', content: 'Readable lesson.' }),
	};
	const { coursePath } = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library',
	}).backupCourse('1');
	const persisted = [...files.entries()].map(([path, content]) => path + '\n' + content).join('\n');
	const activityNote = [...files.entries()].find(([path, content]) => path.endsWith('.md') && content.includes('activity_id: "3"'))?.[1];
	assert.doesNotMatch(persisted, /course-title-secret|unit-title-secret|activity-title-secret/);
	assert.match(persisted, /token=REDACTED/);
	assert.match(persisted, /signature=REDACTED/);
	assert.ok(activityNote);
	assert.match(activityNote, /title: "Lesson https:\/\/cdn\.example\/lesson\?access_token=REDACTED"/);
});

test('rejects invalid backup roots before contacting the instance or writing files', async () => {
	for (const path of ['', '   ', '///', '../Courses', '/Courses', 'C:/Courses', '.hidden/Courses', 'Library/../Elsewhere']) {
		const manager = new BackupManager({}, {}, { backupDirectory: path });
		await assert.rejects(manager.backupCourse('1'), /vault-relative backup folder/);
	}
});

test('keeps backups for same-titled courses separate and preserves an occupied folder', async () => {
	const personalNote = 'Library/school/Shared/Personal Notes/Essay.md';
	const files = new Map([[personalNote, 'A personal note']]);
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
		hasEntry: path => [...files.keys()].some(file => file === path || file.startsWith(path + '/')),
	};
	const client = {
		course: id => ({ id, title: 'Shared' }),
		tree: () => ({ units: [] }),
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school', backupDirectory: 'Library' });
	const first = await manager.backupCourse('1');
	const second = await manager.backupCourse('2');
	const resumed = await manager.backupCourse('2');
	assert.notEqual(first.coursePath, second.coursePath);
	assert.equal(second.coursePath, resumed.coursePath);
	assert.equal(files.get(personalNote), 'A personal note');
	assert.equal(files.has('Library/school/Shared/Course.md'), false);
	assert.ok(files.has(first.coursePath + '/Data/manifest.json'));
	assert.ok(files.has(second.coursePath + '/Data/manifest.json'));
});

test('generates portable names and accepts only generated activity paths for archival', async () => {
	const { backupDirectory, isActivityNotePath, safeName } = await jiti.import('../src/storage/paths.ts');
	assert.equal(backupDirectory(' Learning/Courses/ '), 'Learning/Courses');
	assert.equal(safeName('..', 'Course 1'), 'Course 1');
	assert.equal(safeName('CON', 'Course'), '_CON');
	assert.equal(safeName('Nursing: A/B?', 'Course'), 'Nursing AB');
	assert.ok(new TextEncoder().encode(safeName('📓'.repeat(200), 'Activity')).length <= 180);
	assert.ok(isActivityNotePath('01 - Unit/02 - Activity.md'));
	const { instanceFolder } = await jiti.import('../src/storage/vault.ts');
	assert.equal(instanceFolder('https://school.example/'), instanceFolder('https://school.example'));
	assert.notEqual(instanceFolder('https://school.example'), instanceFolder('https://school.example/tenant'));
	assert.notEqual(instanceFolder('https://school.example'), instanceFolder('http://school.example'));
	for (const path of ['../02 - Activity.md', 'Personal Notes/Essay.md', 'Course.md', '01 - Unit/Unit.md']) {
		assert.equal(isActivityNotePath(path), false);
	}
});

test('archives a removed activity only when enabled and rejects manifest paths into personal notes', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
		move(from, to) { files.set(to, files.get(from)); files.delete(from); },
	};
	const unit = { id: '1', title: 'Unit', activities: [{ id: '2', title: 'Activity', order: 1 }] };
	const client = {
		course: () => ({ id: '3', title: 'Course' }),
		tree: () => ({ units: [unit] }),
		activity: () => ({ id: '2', content: 'Original lesson' }),
	};
	const settings = { instanceUrl: 'https://school', backupDirectory: 'Library', archiveRemovedActivities: false };
	const manager = new BackupManager(client, store, settings);
	const { coursePath } = await manager.backupCourse('3');
	const notePath = coursePath + '/01 - Unit/01 - Activity/index.md';
	const original = files.get(notePath);
	unit.activities = [];
	await manager.backupCourse('3');
	assert.equal(files.get(notePath), original);
	settings.archiveRemovedActivities = true;
	await manager.backupCourse('3');
	assert.equal(files.has(notePath), false);
	assert.ok([...files].some(([path, content]) => path.includes('/Archive/') && content === original));
	const manifestPath = coursePath + '/Data/manifest.json';
	const manifest = JSON.parse(files.get(manifestPath));
	manifest.activities['2'] = { path: 'Personal Notes/Research.md', status: 'complete' };
	files.set(manifestPath, JSON.stringify(manifest));
	const before = new Map(files);
	await assert.rejects(manager.backupCourse('3'), /Cannot read the course manifest/);
	assert.deepEqual(files, before);
	manifest.activities['2'] = {
		path: '01 - Unit/01 - Activity.md', status: 'complete',
		assets: { 'https://school/image.png': '../../Personal Notes/private.png' },
	};
	files.set(manifestPath, JSON.stringify(manifest));
	await assert.rejects(manager.backupCourse('3'), /Cannot read the course manifest/);
});


test('vault operations respect a custom configuration folder', async () => {
	const { VaultStore } = await jiti.import('../src/storage/vault.ts');
	const store = new VaultStore({ configDir: 'Settings' });
	await assert.rejects(store.write('settings/import/Course.md', 'Course'), /configuration folder/);
	await assert.rejects(store.read('Settings/import/Data/manifest.json'), /configuration folder/);
});

test('renames and reorders annotated activities without taking over an occupied destination', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
		move(from, to) {
			assert.equal(files.has(to), false);
			files.set(to, files.get(from));
			files.delete(from);
		},
	};
	const a = { id: '1', title: 'First', order: 1 };
	const b = { id: '2', title: 'Second', order: 2 };
	const client = {
		course: () => ({ id: '3', title: 'Course' }),
		tree: () => ({ units: [{ id: '4', title: 'Unit', activities: [a, b] }] }),
		activity: (courseId, id) => ({ id, content: 'Reading ' + id }),
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school', backupDirectory: 'Library' });
	const { coursePath } = await manager.backupCourse('3');
	const unit = coursePath + '/01 - Unit';
	const original = unit + '/01 - First/index.md';
	files.set(original, files.get(original) + 'Personal annotation');
	const occupied = unit + '/02 - Updated/index.md';
	files.set(occupied, 'A handwritten note');
	a.title = 'Updated';
	a.order = 2;
	b.order = 1;
	await manager.backupCourse('3');
	assert.equal(files.get(occupied), 'A handwritten note');
	assert.equal(files.has(original), false);
	const renamed = unit + '/02 - Updated (1)/index.md';
	assert.match(files.get(renamed), /# Updated\n/);
	assert.match(files.get(renamed), /order: 2\n/);
	assert.ok(files.get(renamed).endsWith('Personal annotation'));
	assert.ok(files.get(unit + '/Unit.md').includes(renamed.replace(/\.md$/, "") + '|Updated'));
	const snapshot = files.get(renamed);
	await manager.backupCourse('3');
	assert.equal(files.get(renamed), snapshot);
});

test('keeps failed renamed activities linked to their previous note and retries the move later', async () => {
	const files = new Map();
	const activity = { id: '1', title: 'Original title', order: 1 };
	let unavailable = false;
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
		move(from, to) {
			if (!files.has(from) || files.has(to)) throw new Error('Move failed');
			files.set(to, files.get(from));
			files.delete(from);
		},
	};
	const client = {
		course: () => ({ id: '3', title: 'Course' }),
		tree: () => ({ units: [{ id: '4', title: 'Unit', activities: [activity] }] }),
		activity: () => {
			if (unavailable) throw new Error('Temporary activity outage');
			return { id: '1', content: 'Updated reading' };
		},
	};
	const manager = new BackupManager(client, store, { instanceUrl: 'https://school', backupDirectory: 'Library' });
	const { coursePath } = await manager.backupCourse('3');
	const unitRoot = coursePath + '/01 - Unit';
	const previousNote = unitRoot + '/01 - Original title/index.md';
	files.set(previousNote, files.get(previousNote) + '\nPersonal annotation');
	activity.title = 'Renamed title';
	unavailable = true;
	const failed = await manager.backupCourse('3');
	const manifestPath = coursePath + '/Data/manifest.json';
	assert.equal(failed.failed, 1);
	assert.equal(JSON.parse(files.get(manifestPath)).activities['1'].path, '01 - Unit/01 - Original title/index.md');
	assert.ok(files.get(unitRoot + '/Unit.md').includes(`[[${coursePath}/01 - Unit/01 - Original title/index|Renamed title]]`));
	assert.ok(files.get(previousNote).endsWith('Personal annotation'));
	const beforePreview = new Map(files);
	const preview = await manager.previewUpdate('3');
	assert.ok(preview.changes.some(change => change.action === 'Failed' && change.path === '01 - Unit/01 - Renamed title/index.md'));
	assert.equal(preview.changes.some(change => change.action === 'Move'), false);
	assert.deepEqual(files, beforePreview);

	unavailable = false;
	await manager.backupCourse('3');
	const renamedNote = unitRoot + '/01 - Renamed title/index.md';
	assert.equal(files.has(previousNote), false);
	assert.ok(files.get(renamedNote).endsWith('Personal annotation'));
	assert.ok(files.get(unitRoot + '/Unit.md').includes(`[[${coursePath}/01 - Unit/01 - Renamed title/index|Renamed title]]`));
});

test('previews local conflicts, moves, archives, and new files without mutating vault data', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	const activities = [{ id: '1', title: 'Original', order: 1 }, { id: '2', title: 'Old', order: 2 }];
	const unit = { id: '1', title: 'Unit', activities };
	let body = 'First version';
	const client = {
		course: () => ({ id: '3', title: 'Course' }),
		tree: () => ({ units: [unit] }),
		activity: (courseId, id) => ({ id, content: body }),
	};
	const settings = { instanceUrl: 'https://school', backupDirectory: 'Library', archiveRemovedActivities: true, preserveActivityJson: true };
	const manager = new BackupManager(client, store, settings);
	const { coursePath } = await manager.backupCourse('3');
	const note = coursePath + '/01 - Unit/01 - Original/index.md';
	files.set(note, files.get(note).replace('First version', 'Local revision'));
	body = 'Updated reading';
	activities[0].title = 'Renamed';
	activities[1] = { id: '3', title: 'New', order: 2 };
	const before = new Map(files);
	store.ensureFolder = store.write = store.move = () => assert.fail('Preview mutated the vault');
	const preview = await manager.previewUpdate('3');
	assert.deepEqual(files, before);
	for (const [action, path] of [
		['Conflict', '01 - Unit/01 - Renamed/index.md'], ['Move', '01 - Unit/01 - Original/index.md'],
		['Archive', '01 - Unit/02 - Old/index.md'], ['Create', '01 - Unit/02 - New/index.md'],
	]) assert.ok(preview.changes.some(change => change.action === action && change.path === path));
	assert.equal(preview.changes.some(change => change.action === 'Failed'), false);
});

test('bounds concurrent activity requests and commits successful notes in course order', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	let active = 0;
	let peak = 0;
	const activities = Array.from({ length: 7 }, (_, index) => ({ id: String(index), title: 'Lesson ' + index, order: index }));
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '1', title: 'Unit', activities }] }),
		async activity(courseId, id) {
			active++;
			peak = Math.max(peak, active);
			await delay(id === '0' ? 10 : 0);
			active--;
			if (id === '2') throw new Error('Unavailable');
			return { id, content: 'Reading' };
		},
	};
	const settings = { instanceUrl: 'https://school', backupDirectory: 'Library', concurrentDownloads: 3 };
	const { coursePath, failed } = await new BackupManager(client, store, settings).backupCourse('1');
	assert.equal(peak, 3);
	assert.equal(failed, 1);
	const report = JSON.parse(files.get(coursePath + '/Data/backup-report.json'));
	assert.deepEqual(report.completed, ['0', '1', '3', '4', '5', '6']);
	assert.deepEqual(report.failed, [{ id: '2', error: 'Unavailable' }]);
});

test('caps concurrent activity requests when a stored limit is invalid', async () => {
	const files = new Map();
	const store = {
		ensureFolder() {}, exists: path => files.has(path),
		read: path => files.get(path) ?? null, write: (path, value) => files.set(path, value),
	};
	let active = 0;
	let peak = 0;
	const activities = Array.from({ length: 12 }, (_, index) => ({ id: String(index + 1), title: `Lesson ${index + 1}`, order: index + 1 }));
	const client = {
		course: () => ({ id: '1', title: 'Course' }),
		tree: () => ({ units: [{ id: '2', title: 'Unit', activities }] }),
		async activity(_courseId, id) {
			active++;
			peak = Math.max(peak, active);
			await delay(1);
			active--;
			return { id, content: 'Reading' };
		},
	};
	await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Library', concurrentDownloads: Number.POSITIVE_INFINITY,
	}).backupCourse('1');
	assert.equal(peak, 4);
});

test('exports a six-activity course as linked Markdown and portable JSON', async t => {
	const { DOMParser } = await import('linkedom');
	const { readFile } = await import('node:fs/promises');
	global.DOMParser = DOMParser;
	t.after(() => { delete global.DOMParser; });
	const fixture = JSON.parse(await readFile(new URL('./fixtures/course-backup.json', import.meta.url), 'utf8'));
	const files = new Map();
	const store = {
		ensureFolder() {},
		read: path => files.get(path) ?? null,
		write: (path, content) => files.set(path, content),
	};
	const client = {
		course: () => fixture.course,
		tree: () => fixture.tree,
		activity: (courseId, id) => fixture.activities[id],
	};
	const result = await new BackupManager(client, store, {
		instanceUrl: 'https://school.example', backupDirectory: 'Courses', preserveActivityJson: true,
	}).backupCourse('42');
	assert.equal(result.failed, 0);
	const root = result.coursePath;
	const course = files.get(root + '/Course.md');
	assert.ok(course.includes('Prepare a field notebook.'));
	assert.ok(!course.includes('<p>'));
	const links = note => [...note.matchAll(/\[\[([^|\]]+)\|/g)].map(match => match[1]);
	const noteAt = path => files.get(`${path}/index.md`) ?? files.get(`${path}.md`);
	const [unitPath] = links(course);
	const unit = noteAt(unitPath);
	assert.ok(unit.includes('Collect observations in sequence.'));
	const paths = links(unit).slice(1);
	assert.equal(paths.length, 6);
	const notes = paths.map(noteAt);
	assert.ok(notes.every(note => note && links(note).slice(0, 2).every(target => noteAt(target))));
	for (const expected of ['Record the **time**.', '## Activity tools', 'stratalms-learning-ui', 'stratalms-tools']) assert.ok(notes[0].includes(expected));
	assert.ok(!notes[1].includes('stratalms-tools'));
	assert.ok(notes[0].includes('stratalms-slides'));
	assert.ok(notes[1].includes('No activity content was provided by StrataLMS.'));
	assert.equal(JSON.parse(files.get(root + '/Data/Activities/11.json')).assignment_deadline, '2027-01-30');
	assert.ok(notes[2].includes('Time limit (minutes): 20'));
	assert.ok(notes[3].includes('[Open video](<https://media.example/demo.mp4>)'));
	assert.ok(notes[4].includes('[Open file](<https://school.example/attachments/worksheet.pdf>)'));
	assert.ok(notes[5].includes('[Open website](<https://guide.example/field>)'));
	for (const [id, activity] of Object.entries(fixture.activities)) {
		assert.deepEqual(JSON.parse(files.get(root + '/Data/Activities/' + id + '.json')), activity);
	}
});
