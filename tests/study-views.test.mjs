import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { TFile, TFolder, fixtureState } from './fixtures/vault.mjs';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { FlashcardsView } = await jiti.import('../src/views/flashcards.ts');
const { PracticeView } = await jiti.import('../src/views/practice.ts');
const { readLocalMindmap } = await jiti.import('../src/study/local.ts');

class Element {
	constructor(tag = 'div', options = {}) {
		this.tag = tag;
		Object.assign(this, options);
		this.children = [];
		this.style = { setProperty() {} };
		this.dataset = {};
	}
	createEl(tag, options = {}) { const child = new Element(tag, options); this.children.push(child); return child; }
	createDiv(options = {}) { return this.createEl('div', options); }
	createSpan(options = {}) { return this.createEl('span', options); }
	setText(text) { this.text = text; }
	appendText(text) { this.text = (this.text ?? '') + text; }
	empty() { this.children = []; }
	addClass(value) { this.className = value; }
	hide() { this.hidden = true; }
	toggle(value) { this.hidden = !value; }
	focus() {}
	querySelector() { return null; }
	querySelectorAll(selector) { return selector === 'details' ? this.children.flatMap(child => [child, ...child.querySelectorAll(selector)]).filter(child => child.tag === 'details') : []; }
	scrollTo() {}
}

function buildLocalApp() {
	const root = new TFolder('Library/school.example/Course');
	const unit = new TFolder(`${root.path}/01 - Unit`);
	unit.parent = root;
	root.children.push(unit);
	const note = new TFile(`${unit.path}/01 - Lesson.md`);
	note.parent = unit;
	unit.children.push(note);
	const source = new TFile(`${root.path}/Data/Activities/7.json`);
	const contents = new Map([[source.path, JSON.stringify({
		id: '7', ai_flashcards: [{ id: 'c1', front: 'Question from vault?', back: 'Vault answer.' }],
		mindmap: { name: 'Local root', children: [{ name: 'Local branch' }] },
		self_check_questions: [{ id: 'q1', prompt: 'Local practice question?', options: ['A', 'B'] }],
	})]]);
	const files = new Map([[root.path, root], [unit.path, unit], [note.path, note], [source.path, source]]);
	const app = {
		vault: {
			getAbstractFileByPath: path => files.get(path),
			cachedRead: file => contents.get(file.path),
			getMarkdownFiles: () => [note],
			create: async (path, content) => { const file = new TFile(path); files.set(path, file); contents.set(path, content); },
			process: async (file, transform) => contents.set(file.path, transform(contents.get(file.path) ?? '')),
		},
		metadataCache: { getFileCache: () => ({ frontmatter: { stratalms: true, activity_id: '7' } }) },
		workspace: { openLinkText: async () => {} },
	};
	return { app, note, contents, source };
}

function makeView(View, app) {
	const view = Object.create(View.prototype);
	view.app = app;
	view.contentEl = new Element();
	view.addChild = child => child;
	view.removeChild = () => {};
	return view;
}

test('flashcard and practice views load local activity JSON, and mindmaps normalize without requests', async () => {
	const { app, note } = buildLocalApp();
	fixtureState.requestCalls = 0;
	const flashcards = makeView(FlashcardsView, app);
	await flashcards.setState({ sourcePath: note.path }, {});
	assert.ok(JSON.stringify(flashcards.contentEl.children, (_, value) => typeof value === 'function' ? undefined : value).includes('Question from vault?'));

	const mindmap = await readLocalMindmap(app, note.path);
	assert.equal(mindmap.tree.children[0].label, 'Local branch');

	const practice = makeView(PracticeView, app);
	await practice.setState({ sourcePath: note.path }, {});
	assert.ok(JSON.stringify(practice.contentEl.children, (_, value) => typeof value === 'function' ? undefined : value).includes('Local practice question?'));
	assert.equal(fixtureState.requestCalls, 0);
});

test('normalizes a long mindmap iteratively from the local activity backup', async () => {
	const { app, note, contents, source } = buildLocalApp();
	const count = 12000;
	const nodes = Array.from({ length: count }, (_, index) => ({ id: String(index), label: `Concept ${index}` }));
	const edges = Array.from({ length: count - 1 }, (_, index) => ({ source: String(index), target: String(index + 1) }));
	contents.set(source.path, JSON.stringify({ id: '7', mindmap: { nodes, edges } }));
	fixtureState.requestCalls = 0;
	const mindmap = await readLocalMindmap(app, note.path);
	let rows = 0;
	const pending = [mindmap.tree];
	while (pending.length) {
		const current = pending.pop();
		if (!current) continue;
		rows++;
		pending.push(...current.children);
	}
	assert.equal(rows, count);
	assert.equal(fixtureState.requestCalls, 0);
});

test('practice timeout rejects answers clicked after the deadline before the timer tick', async t => {
	const { app, note, contents, source } = buildLocalApp();
	const activity = JSON.parse(contents.get(source.path));
	activity.assessment_time_limit_in_minutes = 1;
	activity.self_check_questions[0].options = [{ id: 'a', text: 'A', is_correct: true }, { id: 'b', text: 'B' }];
	contents.set(source.path, JSON.stringify(activity));
	let now = 1_000;
	let timerCallback;
	const oldNow = Date.now;
	const oldWindow = global.window;
	Date.now = () => now;
	global.window = {
		setInterval(callback) { timerCallback = callback; return 1; },
		clearInterval() {},
	};
	t.after(() => { Date.now = oldNow; global.window = oldWindow; });
	const practice = makeView(PracticeView, app);
	await practice.setState({ sourcePath: note.path }, {});
	const answer = practice.controls.domEvents.find(event => event.element.text === 'A');
	assert.ok(answer);
	now = 61_000;
	answer.callback();
	await new Promise(resolve => setTimeout(resolve, 0));
	const history = contents.get(`${source.path.slice(0, source.path.indexOf('/Data/Activities/'))}/Data/Attempts-7.jsonl`);
	const events = history.trim().split('\n').map(line => JSON.parse(line));
	assert.equal(events.length, 1);
	assert.equal(events[0].event, 'session');
	assert.equal(events[0].timed_out, true);
	assert.equal(events[0].correct_count, 0);
	assert.equal(practice.contentEl.children.find(element => element.tag === 'h3').text, 'Time is up');
	assert.equal(typeof timerCallback, 'function');
});

test('practice finish action records a timeout when clicked at the deadline', async t => {
	const { app, note, contents, source } = buildLocalApp();
	const activity = JSON.parse(contents.get(source.path));
	activity.assessment_time_limit_in_minutes = 1;
	activity.self_check_questions[0].options = [{ id: 'a', text: 'A', is_correct: true }, { id: 'b', text: 'B' }];
	contents.set(source.path, JSON.stringify(activity));
	let now = 1_000;
	const oldNow = Date.now;
	const oldWindow = global.window;
	Date.now = () => now;
	global.window = { setInterval: () => 1, clearInterval() {} };
	t.after(() => { Date.now = oldNow; global.window = oldWindow; });
	const practice = makeView(PracticeView, app);
	await practice.setState({ sourcePath: note.path }, {});
	practice.controls.domEvents.find(event => event.element.text === 'A').callback();
	await new Promise(resolve => setTimeout(resolve, 0));
	now = 61_000;
	practice.controls.domEvents.find(event => event.element.text === 'Finish').callback();
	await new Promise(resolve => setTimeout(resolve, 0));
	const root = source.path.slice(0, source.path.indexOf('/Data/Activities/'));
	const events = contents.get(`${root}/Data/Attempts-7.jsonl`).trim().split('\n').map(line => JSON.parse(line));
	assert.equal(events.at(-1).event, 'session');
	assert.equal(events.at(-1).timed_out, true);
	assert.equal(practice.contentEl.children.find(element => element.tag === 'h3').text, 'Time is up');
});

test('practice timeout waits for an in-flight answer write and preserves its final score', async t => {
	const { app, note, contents, source } = buildLocalApp();
	const activity = JSON.parse(contents.get(source.path));
	activity.assessment_time_limit_in_minutes = 1;
	activity.self_check_questions[0].options = [{ id: 'a', text: 'A', is_correct: true }, { id: 'b', text: 'B' }];
	contents.set(source.path, JSON.stringify(activity));
	let now = 1_000;
	let timerCallback;
	let finishCreate;
	let createStarted;
	const started = new Promise(resolve => { createStarted = resolve; });
	const createGate = new Promise(resolve => { finishCreate = resolve; });
	const originalCreate = app.vault.create.bind(app.vault);
	app.vault.create = async (path, content) => {
		if (path.endsWith('/Attempts-7.jsonl')) {
			createStarted();
			await createGate;
		}
		return originalCreate(path, content);
	};
	const oldNow = Date.now;
	const oldWindow = global.window;
	Date.now = () => now;
	global.window = {
		setInterval(callback) { timerCallback = callback; return 1; },
		clearInterval() {},
	};
	t.after(() => { Date.now = oldNow; global.window = oldWindow; });
	const practice = makeView(PracticeView, app);
	await practice.setState({ sourcePath: note.path }, {});
	const answer = practice.controls.domEvents.find(event => event.element.text === 'A');
	assert.ok(answer);
	answer.callback();
	await started;
	now = 61_000;
	timerCallback();
	assert.equal(contents.has(`${source.path.slice(0, source.path.indexOf('/Data/Activities/'))}/Data/Attempts-7.jsonl`), false);
	finishCreate();
	await new Promise(resolve => setTimeout(resolve, 0));
	const history = contents.get(`${source.path.slice(0, source.path.indexOf('/Data/Activities/'))}/Data/Attempts-7.jsonl`);
	const events = history.trim().split('\n').map(line => JSON.parse(line));
	assert.deepEqual(events.map(event => event.event), ['answer', 'session']);
	assert.equal(events[1].correct_count, 1);
	assert.equal(events[1].timed_out, true);
	const feedback = practice.contentEl.children.find(element => element.tag === 'p' && element.text?.startsWith('Score:'));
	assert.match(feedback.text, /1 of 1 scored questions/);
});

test('formats a printable assessment with escaped prompts and blank responses', async () => {
	const { assessmentPdfMarkdown } = await jiti.import('../src/markdown/assessment-pdf.ts');
	const document = assessmentPdfMarkdown({
		title: 'Logic & reasoning',
		timeLimit: 25,
		questions: [
			{ id: '1', type: 'multiple_choice', text: 'Which number is < 2?', points: 1,
				options: [{ id: 'a', text: 'One', isCorrect: true, feedback: 'Answer-key feedback' },
					{ id: 'b', text: 'Three', isCorrect: false }] },
			{ id: '2', type: 'essay', text: 'Show your work.', points: 4, options: [] },
		],
	});
	assert.match(document, /Logic &amp; reasoning/);
	assert.match(document, /2 questions.*5 points.*25 minutes/);
	assert.match(document, /Which number is &lt; 2\?/);
	assert.match(document, />One<\/li>/);
	assert.match(document, />Three<\/li>/);
	assert.match(document, /Show your work/);
	assert.equal(document.match(/height:1\.65em/g).length, 6);
	assert.doesNotMatch(document, /Answer-key feedback|isCorrect/);
});
