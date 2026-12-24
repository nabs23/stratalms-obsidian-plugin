import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { Modal, fixtureState, TFile, TFolder } from './fixtures/vault.mjs';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { StrataSidebarView } = await jiti.import('../src/views/sidebar.ts');

function createElement(tag, options = {}, elements = []) {
	return {
		tag, ...options, value: '', checked: false, disabled: false, children: [], dataset: {},
		focus() {},
		setAttribute() {},
		addEventListener(type, callback) { this[type] = callback; },
		appendText() {},
		addClass() {},
		classList: { add() {}, remove() {}, toggle() {} },
		createSpan(childOptions) { return this.createEl('span', childOptions); },
		createEl(childTag, childOptions) {
			const child = createElement(childTag, childOptions, elements);
			this.children.push(child);
			elements.push(child);
			return child;
		},
		createDiv(childOptions) { return this.createEl('div', childOptions); },
		empty() { this.children = []; },
	};
}

function createControls() {
	return {
		domEvents: [],
		children: [],
		addChild(child) { this.children.push(child); return child; },
		removeChild(child) { this.children = this.children.filter(candidate => candidate !== child); child.unloaded = true; },
		registerDomEvent(element, type, callback) { this.domEvents.push({ element, type, callback }); },
	};
}

async function submitLogin(connect) {
	const elements = [];
	const handlers = [];
	const root = {
		createEl(tag, options) {
			const element = createElement(tag, options, elements);
			elements.push(element);
			return element;
		},
		createDiv(options) {
			const element = createElement('div', options, elements);
			elements.push(element);
			return element;
		},
	};
	const controls = { registerDomEvent: (element, type, callback) => handlers.push({ element, type, callback }) };
	const view = Object.create(StrataSidebarView.prototype);
	view.plugin = { settings: { instanceUrl: 'https://school.example', email: 'learner@example.edu' }, connect };
	view.render = () => {};
	view.renderLogin(root, controls);
	handlers[0].callback();
	const modal = Modal.instances.at(-1);
	modal.titleEl = { setText() {} };
	modal.modalEl = { addClass() {} };
	modal.contentEl = root;
	modal.close = () => {};
	modal.onOpen();
	const password = elements.find(element => element.tag === 'input' && element.type === 'password');
	const button = elements.find(element => element.tag === 'button' && element.click);
	password.value = 'private-password';
	button.click();
	await new Promise(resolve => setTimeout(resolve, 0));
	return { password, button };
}

test('clears the password input after a successful login', async () => {
	const result = await submitLogin(async () => {});
	assert.equal(result.password.value, '');
});

test('clears the password input and re-enables the button after a failed login', async () => {
	const result = await submitLogin(async () => { throw new Error('Login failed.'); });
	assert.equal(result.password.value, '');
	assert.equal(result.button.disabled, false);
});

test('renders and opens a local course from the offline sidebar list', async () => {
	const instance = new TFolder('Library/school.example');
	const course = new TFolder(`${instance.path}/Biology`);
	instance.children.push(course);
	const index = new TFile(`${course.path}/Course.md`);
	const manifest = new TFile(`${course.path}/Data/manifest.json`);
	const metadata = new TFile(`${course.path}/Data/course.json`);
	const files = new Map([
		['Library', new TFolder('Library', [instance])],
		[instance.path, instance], [course.path, course], [index.path, index],
		[manifest.path, manifest], [metadata.path, metadata],
	]);
	const data = new Map([
		[manifest.path, JSON.stringify({ instance: 'https://school.example', course_id: '7' })],
		[metadata.path, JSON.stringify({ id: '7', title: 'Biology' })],
	]);
	const handlers = [];
	let opened;
	const view = Object.create(StrataSidebarView.prototype);
	view.plugin = { settings: { backupDirectory: 'Library' }, client: { hasToken: false } };
	view.controls = createControls();
	view.app = {
		vault: { getAbstractFileByPath: path => files.get(path), cachedRead: file => data.get(file.path) },
		workspace: { getLeaf: () => ({ openFile: file => { opened = file; return Promise.resolve(); } }) },
	};
	const list = createElement('div');
	await view.renderOfflineCourses(list);
	assert.ok(list.children.some(row => row.children?.some(element => element.text === 'Biology')));
	const openButton = list.children.flatMap(row => row.children ?? []).find(element => element.text === 'Open');
	const openHandler = view.offlineListControls.domEvents.find(handler => handler.element === openButton && handler.type === 'click');
	assert.ok(openHandler);
	openHandler.callback();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.equal(opened, index);
});

test('ignores an offline-list result after the sidebar controls have been replaced', async () => {
	const instance = new TFolder('Library/school.example');
	const course = new TFolder(`${instance.path}/Biology`);
	instance.children.push(course);
	const manifest = new TFile(`${course.path}/Data/manifest.json`);
	const index = new TFile(`${course.path}/Course.md`);
	let finishRead;
	const waiting = new Promise(resolve => { finishRead = resolve; });
	const oldControls = createControls();
	const newControls = createControls();
	const view = Object.create(StrataSidebarView.prototype);
	view.controls = oldControls;
	view.plugin = { settings: { backupDirectory: 'Library' } };
	view.app = { vault: {
		getAbstractFileByPath: path => new Map([['Library', new TFolder('Library', [instance])], [manifest.path, manifest], [index.path, index]]).get(path),
		cachedRead: async () => { await waiting; return JSON.stringify({ instance: 'https://school.example', course_id: '7' }); },
	} };
	const list = createElement('div');
	const pending = view.renderOfflineCourses(list, oldControls);
	view.controls = newControls;
	finishRead();
	await pending;
	assert.deepEqual(list.children, []);
	assert.equal(newControls.children.length, 0);
});

test('keeps offline backups reachable from the signed-out sidebar', async () => {
	const instance = new TFolder('Library/school.example');
	const course = new TFolder(`${instance.path}/Biology`);
	instance.children.push(course);
	const index = new TFile(`${course.path}/Course.md`);
	const manifest = new TFile(`${course.path}/Data/manifest.json`);
	const metadata = new TFile(`${course.path}/Data/course.json`);
	const files = new Map([
		['Library', new TFolder('Library', [instance])], [instance.path, instance], [course.path, course],
		[index.path, index], [manifest.path, manifest], [metadata.path, metadata],
	]);
	const contents = new Map([
		[manifest.path, JSON.stringify({ instance: 'https://school.example', course_id: '7' })],
		[metadata.path, JSON.stringify({ id: '7', title: 'Biology' })],
	]);
	let opened;
	const root = createElement('div');
	root.empty = function () { this.children = []; };
	root.querySelectorAll = () => [];
	const view = Object.create(StrataSidebarView.prototype);
	view.contentEl = root;
	view.controls = createControls();
	view.plugin = {
		settings: { instanceUrl: 'https://school.example', email: '', backupDirectory: 'Library', rememberDevice: false },
		client: { hasToken: false },
	};
	view.app = {
		vault: { getAbstractFileByPath: path => files.get(path), cachedRead: file => contents.get(file.path) },
		workspace: { getLeaf: () => ({ openFile: file => { opened = file; return Promise.resolve(); } }) },
	};
	fixtureState.requestCalls = 0;
	view.render();
	await new Promise(resolve => setTimeout(resolve, 0));
	const descendants = (element) => [element, ...(element.children ?? []).flatMap(descendants)];
	const all = descendants(root);
	const list = all.find(element => element.cls === 'stratalms-offline-list');
	assert.ok(list, 'the signed-out view renders offline courses');
	const courseButton = list.children.flatMap(row => row.children ?? []).find(element => element.text === 'Open');
	const openHandler = view.offlineListControls.domEvents.find(event => event.element === courseButton && event.type === 'click');
	openHandler.callback();
	await new Promise(resolve => setTimeout(resolve, 0));
	assert.equal(opened, index);
	assert.equal(fixtureState.requestCalls, 0);
});

test('disposes course-card listeners before rebuilding the filtered course list', () => {
	const elements = [];
	const root = {
		createDiv(options) {
			const element = createElement('div', options, elements);
			element.remove = () => { element.removed = true; };
			elements.push(element);
			return element;
		},
		querySelectorAll() { return elements.filter(element => element.cls === 'stratalms-course-list' && !element.removed); },
	};
	const parent = {
		children: [],
		addChild(child) { this.children.push(child); return child; },
		removeChild(child) {
			this.children = this.children.filter(candidate => candidate !== child);
			child.unloaded = true;
		},
	};
	const view = Object.create(StrataSidebarView.prototype);
	view.plugin = {
		courses: [{ id: '1', title: 'Biology' }, { id: '2', title: 'Chemistry' }],
		coursesLoaded: true,
		courseLoadError: undefined,
		activeBackupId: undefined,
	};
	view.filter = '';
	view.renderCourseList(root, parent);
	const firstControls = view.courseListControls;
	const firstListenerCount = firstControls.domEvents.length;
	assert.ok(firstListenerCount > 0);

	view.filter = 'chem';
	view.renderCourseList(root, parent);
	assert.equal(firstControls.unloaded, true);
	assert.equal(parent.children.length, 1);
	assert.equal(view.courseListControls.domEvents.length, 2);
	assert.equal(root.querySelectorAll('.stratalms-course-list').length, 1);
});

