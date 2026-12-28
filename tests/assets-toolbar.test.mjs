import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { TFile } from './fixtures/vault.mjs';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { registerStudyTools } = await jiti.import('../src/markdown/toolbar.ts');
const { Platform, fixtureState } = await jiti.import('./fixtures/vault.mjs');

function element(tag, options = {}) {
	return {
		tag, ...options, textContent: options.text, children: [], disabled: false,
		createEl(childTag, childOptions) { const child = element(childTag, childOptions); this.children.push(child); return child; },
		createDiv(childOptions) { return this.createEl('div', childOptions); },
		createSpan(childOptions) { return this.createEl('span', childOptions); },
		setText(text) { this.text = text; },
		addClass() {},
		empty() { this.children = []; this.text = ''; },
		appendText(text) { this.text = (this.text ?? '') + text; },
		remove() { this.removed = true; },
	};
}

test('consumes legacy asset blocks without showing obsolete controls or making requests', async () => {
	fixtureState.requestCalls = 0;
	const note = new TFile('Library/school.example/Course/01 - Unit/01 - Lesson.md');
	note.parent = { parent: { path: 'Library/school.example/Course' } };
	const report = new TFile('Library/school.example/Course/Data/backup-report.json');
	const contents = new Map([[report.path, JSON.stringify({ course_id: '3', asset_failures: [
		{ activity_id: '7', url: 'https://cdn.example/photo.png', error: 'HTTP 503' },
	] })]]);
	const processors = new Map();
	let retries = 0;
	const plugin = {
		app: {
			vault: {
				getAbstractFileByPath: path => path === note.path ? note : path === report.path ? report : null,
				cachedRead: file => contents.get(file.path),
			},
			metadataCache: { getFileCache: () => ({ frontmatter: {
				stratalms: true, activity_id: '7', course_id: '3', instance: 'https://school.example',
			} }) },
		},
		client: { hasToken: true },
		settings: { instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: true },
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
		async backupCourse(courseId) {
			assert.equal(courseId, '3');
			retries++;
			contents.set(report.path, JSON.stringify({ course_id: '3', asset_failures: [] }));
		},
	};
	registerStudyTools(plugin);
	const container = element('div');
	await processors.get('stratalms-assets')('', container, { sourcePath: note.path, addChild() {} });
	assert.equal(fixtureState.requestCalls, 0);
	assert.deepEqual(container.children, []);
	assert.equal(retries, 0);
});

test('consumes legacy asset blocks offline without exposing removal actions', async () => {
	const root = 'Library/school.example/Course';
	const note = new TFile(`${root}/01 - Unit/01 - Lesson.md`);
	note.parent = { parent: { path: root } };
	const manifest = new TFile(`${root}/Data/manifest.json`);
	const source = new TFile(`${root}/Data/Activities/7.json`);
	const report = new TFile(`${root}/Data/backup-report.json`);
	const asset = new TFile(`${root}/Assets/photo.png`);
	const files = new Map([[note.path, note], [manifest.path, manifest], [source.path, source], [report.path, report], [asset.path, asset]]);
	const contents = new Map([
		[manifest.path, JSON.stringify({ instance: 'https://school.example', course_id: '3', activities: { '7': { assets: { ['sha256:' + 'a'.repeat(64)]: 'Assets/photo.png' } } } })],
		[source.path, JSON.stringify({ id: '7' })], [report.path, JSON.stringify({ course_id: '3', asset_failures: [] })],
	]);
	const processors = new Map();
	const plugin = {
		app: {
			vault: { getAbstractFileByPath: path => files.get(path), cachedRead: file => contents.get(file.path) },
			metadataCache: { getFileCache: () => ({ frontmatter: {
				stratalms: true, activity_id: '7', course_id: '3', instance: 'https://school.example',
			} }) },
		},
		client: { hasToken: false },
		settings: { instanceUrl: 'https://school.example', backupDirectory: 'Library', autoDownloadImages: false },
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
		async removeActivityImages() { assert.fail('Legacy asset blocks should not invoke removal.'); },
	};
	registerStudyTools(plugin);
	const container = element('div');
	await processors.get('stratalms-assets')('', container, { sourcePath: note.path, addChild() {} });
	assert.deepEqual(container.children, []);
	assert.equal(fixtureState.requestCalls, 0);
});

test('opens local flashcards in a mobile tab instead of a desktop pop-out', async () => {
	const root = 'Library/school.example/Course';
	const note = new TFile(`${root}/01 - Unit/01 - Lesson.md`);
	note.parent = { parent: { path: root } };
	const source = new TFile(`${root}/Data/Activities/7.json`);
	const files = new Map([[note.path, note], [source.path, source]]);
	const contents = new Map([[source.path, JSON.stringify({ id: '7', ai_flashcards: [{ id: 'c1', front: 'Question?', back: 'Answer.' }] })]]);
	const processors = new Map();
	let requestedLeaf;
	let requestedState;
	const mobileLeaf = { setViewState: async state => { requestedState = state; } };
	const plugin = {
		app: {
			vault: { getAbstractFileByPath: path => files.get(path), cachedRead: file => contents.get(file.path) },
			metadataCache: { getFileCache: () => ({ frontmatter: { stratalms: true, activity_id: '7' } }) },
			workspace: {
				getLeaf: mode => { requestedLeaf = mode; return mobileLeaf; },
				openPopoutLeaf: () => assert.fail('Mobile must not open a desktop pop-out.'),
			},
		},
		settings: {},
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
	};
	registerStudyTools(plugin);
	const container = element('div');
	let child;
	const wasDesktop = Platform.isDesktopApp;
	Platform.isDesktopApp = false;
	try {
		await processors.get('stratalms-tools')('', container, { sourcePath: note.path, addChild: value => { child = value; } });
		const button = container.children[0];
		child.domEvents.find(event => event.element === button && event.type === 'click').callback();
		await new Promise(resolve => setTimeout(resolve, 0));
	} finally {
		Platform.isDesktopApp = wasDesktop;
	}
	assert.equal(requestedLeaf, 'tab');
	assert.equal(requestedState.type, 'stratalms-flashcards');
	assert.equal(requestedState.state.sourcePath, note.path);
});

test('renders article video controls from the vault without checking availability on note open', async () => {
	const root = 'Library/school.example/Course';
	const note = new TFile(`${root}/01 - Unit/01 - Article/index.md`);
	note.parent = { parent: { parent: { path: root } } };
	const processors = new Map();
	let statusChecks = 0;
	const plugin = {
		app: {
			vault: { getAbstractFileByPath: path => path === note.path ? note : null },
			metadataCache: { getFileCache: () => ({ frontmatter: {
				stratalms: true, activity_type: 'ARTICLE', activity_id: '7', course_id: '3', instance: 'https://school.example',
			} }) },
		},
		client: { hasToken: true, async videoStatus() { statusChecks++; return { available: false, status: 'unavailable' }; } },
		settings: { instanceUrl: 'https://school.example' },
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
	};
	registerStudyTools(plugin);
	fixtureState.requestCalls = 0;
	const container = element('div');
	let child;
	await processors.get('stratalms-activity-tools')('stratalms-video', container, { sourcePath: note.path, addChild: value => { child = value; } });
	assert.equal(container.children[0].children[0]?.children.some(item => item.tag === 'button' && item.textContent === 'Check video availability'), true);
	assert.equal(statusChecks, 0);
	assert.equal(fixtureState.requestCalls, 0);
	assert.equal(child.domEvents.some(event => event.type === 'click'), true);
});

test('serializes video removal with course backups and updates', async () => {
	const root = 'Library/school.example/Course';
	const note = new TFile(`${root}/01 - Unit/01 - Article/index.md`);
	note.parent = { parent: { parent: { path: root } } };
	const manifest = new TFile(`${root}/Data/manifest.json`);
	const video = new TFile(`${root}/Assets/Videos/7.mp4`);
	video.stat = { size: 1024 };
	const files = new Map([[note.path, note], [manifest.path, manifest], [video.path, video]]);
	let noteText = '---\nstratalms: true\nactivity_id: "7"\n---\n<!-- stratalms:video:start -->\n![[../Assets/Videos/7.mp4]]\n<!-- stratalms:video:end -->\n';
	let manifestText = JSON.stringify({ course_id: '3', activities: { '7': {
		source_hash: 'revision-a', video_source_hash: 'revision-a', video_downloaded: true,
	} } });
	const processors = new Map();
	let operation;
	let trashed = false;
	const plugin = {
		app: {
			vault: {
				getAbstractFileByPath: path => files.get(path),
				cachedRead: file => file === note ? noteText : manifestText,
				process: async (file, transform) => {
					if (file === note) noteText = transform(noteText);
					else manifestText = transform(manifestText);
				},
			},
			fileManager: {
				trashFile: async file => { trashed = true; files.delete(file.path); },
				processFrontMatter: async () => {},
			},
			metadataCache: { getFileCache: () => ({ frontmatter: {
				stratalms: true, activity_type: 'ARTICLE', activity_id: '7', course_id: '3', instance: 'https://school.example',
			} }) },
		},
		client: { hasToken: true },
		settings: { instanceUrl: 'https://school.example' },
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
		async runCourseOperation(courseId, name, callback, cancellable) {
			operation = { courseId, name, cancellable };
			return callback(new AbortController().signal);
		},
	};
	registerStudyTools(plugin);
	const container = element('div');
	let child;
	await processors.get('stratalms-activity-tools')('stratalms-video', container, { sourcePath: note.path, addChild: value => { child = value; } });
	const remove = container.children[0].children[0].children.find(item => item.tag === 'button' && item.textContent === 'Delete downloaded video');
	assert.ok(remove);
	child.domEvents.find(event => event.element === remove && event.type === 'click').callback();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.deepEqual(operation, { courseId: '3', name: 'video removal', cancellable: false });
	assert.equal(trashed, true);
	assert.equal(noteText.includes('stratalms:video:start'), false);
	assert.equal(JSON.parse(manifestText).activities['7'].video_downloaded, false);
});

test('keeps the cached video when trash fails after removing its note embed', async () => {
	const root = 'Library/school.example/Course';
	const note = new TFile(`${root}/01 - Unit/01 - Article/index.md`);
	note.parent = { parent: { parent: { path: root } } };
	const manifest = new TFile(`${root}/Data/manifest.json`);
	const video = new TFile(`${root}/Assets/Videos/7.mp4`);
	video.stat = { size: 1024 };
	const files = new Map([[note.path, note], [manifest.path, manifest], [video.path, video]]);
	let noteText = '---\nstratalms: true\nactivity_id: "7"\n---\n<!-- stratalms:video:start -->\n![[../Assets/Videos/7.mp4]]\n<!-- stratalms:video:end -->\n';
	let manifestText = JSON.stringify({ course_id: '3', activities: { '7': {
		source_hash: 'revision-a', video_source_hash: 'revision-a', video_downloaded: true,
	} } });
	const processors = new Map();
	const plugin = {
		app: {
			vault: {
				getAbstractFileByPath: path => files.get(path),
				cachedRead: file => file === note ? noteText : manifestText,
				process: async (file, transform) => {
					if (file === note) noteText = transform(noteText);
					else manifestText = transform(manifestText);
				},
			},
			fileManager: {
				trashFile: async () => { throw new Error('Trash is unavailable.'); },
				processFrontMatter: async () => {},
			},
			metadataCache: { getFileCache: () => ({ frontmatter: {
				stratalms: true, activity_type: 'ARTICLE', activity_id: '7', course_id: '3', instance: 'https://school.example',
			} }) },
		},
		client: { hasToken: true }, settings: { instanceUrl: 'https://school.example' },
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
		async runCourseOperation(_courseId, _name, callback) { return callback(new AbortController().signal); },
	};
	registerStudyTools(plugin);
	const container = element('div');
	let child;
	await processors.get('stratalms-activity-tools')('stratalms-video', container, { sourcePath: note.path, addChild: value => { child = value; } });
	const remove = container.children[0].children[0].children.find(item => item.tag === 'button' && item.textContent === 'Delete downloaded video');
	child.domEvents.find(event => event.element === remove && event.type === 'click').callback();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.equal(noteText.includes('stratalms:video:start'), false);
	assert.equal(JSON.parse(manifestText).activities['7'].video_downloaded, false);
	assert.equal(files.get(video.path), video);
	assert.equal(remove.disabled, false);
	assert.match(fixtureState.notice, /Trash is unavailable/);
});

test('rejects a video download when the activity revision changed after status was checked', async () => {
	const root = 'Library/school.example/Course';
	const note = new TFile(`${root}/01 - Unit/01 - Article/index.md`);
	note.parent = { parent: { parent: { path: root } } };
	const manifest = new TFile(`${root}/Data/manifest.json`);
	let manifestText = JSON.stringify({ course_id: '3', activities: { '7': { source_hash: 'revision-a' } } });
	const processors = new Map();
	const plugin = {
		app: {
			vault: {
				getAbstractFileByPath: path => path === note.path ? note : path === manifest.path ? manifest : null,
				cachedRead: () => manifestText,
				process: () => assert.fail('A stale download must not modify the note.'),
			},
			fileManager: {},
			metadataCache: { getFileCache: () => ({ frontmatter: {
				stratalms: true, activity_type: 'ARTICLE', activity_id: '7', course_id: '3', instance: 'https://school.example',
			} }) },
		},
		client: { hasToken: true, async videoStatus() { return { available: true, status: 'ready', url: 'https://media.example/video?signature=signed' }; } },
		settings: { instanceUrl: 'https://school.example' },
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
		async runCourseOperation(_courseId, _name, operation) { return operation(new AbortController().signal); },
	};
	registerStudyTools(plugin);
	const container = element('div');
	let child;
	await processors.get('stratalms-activity-tools')('stratalms-video', container, { sourcePath: note.path, addChild: value => { child = value; } });
	const controls = container.children[0].children[0];
	controls.querySelectorAll = selector => selector === 'button' ? controls.children.filter(item => item.tag === 'button') : [];
	const statusButton = controls.children.find(item => item.tag === 'button');
	const click = () => child.domEvents.find(event => event.element === statusButton && event.type === 'click').callback();
	click();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.equal(statusButton.text, 'Download video');
	manifestText = JSON.stringify({ course_id: '3', activities: { '7': { source_hash: 'revision-b' } } });
	click();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.match(fixtureState.notice, /activity changed after the video status check/);
});

test('adds one assessment PDF action beside preview on current and older notes', async () => {
	const processors = new Map();
	const plugin = {
		app: { vault: { getAbstractFileByPath: () => null } },
		client: { hasToken: false },
		registerView() {},
		registerMarkdownCodeBlockProcessor: (name, processor) => processors.set(name, processor),
	};
	registerStudyTools(plugin);
	const ctx = { sourcePath: 'assessment.md', addChild() {} };
	const labels = el => el.tag === 'button' ? [el.children.at(-1).text] : el.children.flatMap(labels);
	for (const [name, source] of [
		['stratalms-activity-tools', 'stratalms-assessment\nstratalms-assessment-pdf'],
		['stratalms-activity-tools', 'stratalms-assessment\nstratalms-practice'],
		['stratalms-assessment', ''],
	]) {
		const container = element('div');
		await processors.get(name)(source, container, ctx);
		assert.deepEqual(labels(container), ['Preview assessment', 'Export assessment as PDF']);
	}
});
