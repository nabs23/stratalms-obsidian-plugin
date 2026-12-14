import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { TFile, TFolder } from './fixtures/vault.mjs';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { findOfflineCourses } = await jiti.import('../src/storage/offline.ts');

test('discovers readable backups and skips damaged manifests in the same directory', async () => {
	const instance = new TFolder('Library/school');
	const files = new Map([['Library', new TFolder('Library', [instance])]]);
	const contents = new Map();
	for (const [name, manifestContent] of [
		['Biology', '{"course_id":"7","instance":"https://school"}'],
		['Biology (8)', '{"course_id":"8","instance":"https://school"}'], ['Partial', '{'],
	]) {
		const folder = new TFolder(instance.path + '/' + name);
		instance.children.push(folder);
		const index = new TFile(folder.path + '/Course.md');
		const manifest = new TFile(folder.path + '/Data/manifest.json');
		files.set(index.path, index);
		files.set(manifest.path, manifest);
		contents.set(manifest.path, manifestContent);
		if (name !== 'Partial') {
			const metadata = new TFile(folder.path + '/Data/course.json');
			files.set(metadata.path, metadata);
			contents.set(metadata.path, JSON.stringify({ id: name === 'Biology' ? '7' : '8', title: 'Biology' }));
		}
	}
	const vault = { getAbstractFileByPath: path => files.get(path), cachedRead: file => contents.get(file.path) };
	const courses = await findOfflineCourses(vault, 'Library/');
	assert.deepEqual(courses, [{
		title: 'Biology', courseId: '7', instance: 'https://school', rootPath: 'Library/school/Biology', index: files.get('Library/school/Biology/Course.md'),
	}, {
		title: 'Biology', courseId: '8', instance: 'https://school', rootPath: 'Library/school/Biology (8)', index: files.get('Library/school/Biology (8)/Course.md'),
	}]);
	assert.deepEqual(await findOfflineCourses(vault, 'Missing'), []);
});

test('limits mindmap related-note lookup to the course backup containing the source', async () => {
	const { localCourseMarkdownFiles } = await jiti.import('../src/study/local.ts');
	const root = new TFolder('Library/school/Course');
	const unit = new TFolder(root.path + '/01 - Unit');
	const notes = [new TFile(unit.path + '/01 - History.md'), new TFile(root.path + '/Course.md')];
	unit.children.push(notes[0]);
	root.children.push(unit, notes[1]);
	const source = notes[0];
	source.parent = unit;
	unit.parent = root;
	const unrelated = new TFile('Other course/History.md');
	const vault = {
		getAbstractFileByPath(path) { return path === source.path ? source : null; },
	};
	assert.deepEqual(localCourseMarkdownFiles({ vault }, source.path).map(file => file.path).sort(), notes.map(file => file.path).sort());
	assert.equal(localCourseMarkdownFiles({ vault }, unrelated.path).length, 0);
});

test('loads flashcards from the activity note and records reviews outside the imported JSON', async () => {
	const { readLocalDeck, readLocalPractice, readLocalVideo, recordReview, readReviewState, lastReview, recordPracticeSession } = await jiti.import('../src/study/local.ts');
	const path = 'Library/school/Course';
	const root = new TFolder(path);
	const unit = new TFolder(path + '/01 - Unit');
	unit.parent = root;
	root.children.push(unit);
	const note = new TFile(unit.path + '/01 - Reading.md');
	note.parent = unit;
	const source = new TFile(path + '/Data/Activities/7.json');
	const files = new Map([[note.path, note], [source.path, source]]);
	const original = JSON.stringify({ id: 7, assessment_time_limit_in_minutes: 20, self_check_questions: [
		{ id: 'q1', prompt: 'Pick one', options: ['A', 'B'] },
	], ai_flashcards: [
		{ id: 'a', front: 'Question?', back: 'Answer.' }, { question: 'Next?', answer: 'Yes.' }, { front: '' },
	] });
	const contents = new Map([[source.path, original]]);
	const app = {
		vault: {
			getAbstractFileByPath: key => files.get(key),
			cachedRead: file => contents.get(file.path),
			create(key, content) { files.set(key, new TFile(key)); contents.set(key, content); },
			process(file, transform) { contents.set(file.path, transform(contents.get(file.path))); },
		},
		metadataCache: { getFileCache: () => ({ frontmatter: { activity_id: '7', stratalms: true } }) },
	};
	const deck = await readLocalDeck(app, note.path);
	assert.equal(deck.cards.length, 2);
	assert.deepEqual(deck.cards[0], { id: 'a', question: 'Question?', answer: 'Answer.' });
	const videoNote = new TFile(unit.path + '/02 - Video.md');
	videoNote.parent = unit;
	const videoFile = new TFile(path + '/Assets/Videos/8.mp4');
	const courseManifest = new TFile(path + '/Data/manifest.json');
	files.set(videoNote.path, videoNote);
	files.set(videoFile.path, videoFile);
	files.set(courseManifest.path, courseManifest);
	contents.set(courseManifest.path, JSON.stringify({ course_id: '3', activities: { '8': {
		video_downloaded: true, source_hash: 'same-revision', video_source_hash: 'same-revision',
	} } }));
	app.metadataCache.getFileCache = file => file === videoNote ? { frontmatter: {
		stratalms: true, activity_type: 'ARTICLE', activity_id: '8', course_id: '3', instance: 'https://school.example',
	} } : { frontmatter: { activity_id: '7', stratalms: true } };
	assert.deepEqual(await readLocalVideo(app, videoNote.path), {
		note: videoNote, rootPath: path, courseId: '3', activityId: '8', instance: 'https://school.example',
		sourceHash: 'same-revision', videoPath: path + '/Assets/Videos/8.mp4', videoFile, videoStale: false,
	});
	contents.set(courseManifest.path, JSON.stringify({ course_id: '3', activities: { '8': {
		video_downloaded: true, source_hash: 'new-revision', video_source_hash: 'same-revision',
	} } }));
	assert.equal((await readLocalVideo(app, videoNote.path)).videoStale, true);
	assert.equal(await readLocalVideo(app, note.path), undefined);
	app.metadataCache.getFileCache = () => ({ frontmatter: { activity_id: '7', stratalms: true } });
	const practice = await readLocalPractice(app, note.path);
	assert.equal(practice.timeLimitSeconds, 1200);
	assert.equal(practice.questions.length, 1);
	assert.equal(contents.get(source.path), original);
	contents.set(source.path, JSON.stringify({ id: 7, self_check_questions: [], assessment_question_bank: [{
		id: 'qb1', type: 'multiple_choice', text: 'Pick one', points: 1, options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }],
	}] }));
	const bankPractice = await readLocalPractice(app, note.path);
	assert.equal(bankPractice.questions[0].correctIndex, undefined);
	assert.equal(bankPractice.questions[0].prompt, 'Pick one');
	for (const rating of ['Hard', 'Good']) await recordReview(app, deck.dataFolder, deck.activityId, 'a', rating);
	assert.equal(await lastReview(app, deck.dataFolder, deck.activityId), 'a');
	contents.set(source.path, original.replace('"assessment_time_limit_in_minutes":20', '"assessment_time_limit_in_minutes":-2'));
	assert.equal((await readLocalPractice(app, note.path)).timeLimitSeconds, undefined);
	contents.set(source.path, original);
	const history = contents.get(path + '/Data/Reviews-7.jsonl').trim().split('\n').map(line => JSON.parse(line));
	assert.deepEqual(history.map(review => review.rating), ['Hard', 'Good']);
	const reviewState = await readReviewState(app, deck.dataFolder, deck.activityId);
	assert.equal(reviewState.lastCardId, 'a');
	assert.equal(reviewState.ratings.get('a'), 'Good');
	await recordPracticeSession(app, deck.dataFolder, deck.activityId, { question_count: 4, scored_count: 3, correct_count: 2, timed_out: true });
	const session = JSON.parse(contents.get(path + '/Data/Attempts-7.jsonl').trim().split('\n').at(-1));
	assert.deepEqual([session.event, session.correct_count, session.timed_out, session.mode], ['session', 2, true, 'offline-practice']);
	contents.set(source.path, JSON.stringify({ id: 7, ai_flashcards: [{ id: 'a', question: 'Updated?', answer: 'Yes' }] }));
	assert.equal((await readLocalDeck(app, note.path)).cards[0].question, 'Updated?');
	assert.equal(contents.get(path + '/Data/Reviews-7.jsonl').trim().split('\n').length, 2);
});

test('reads per-activity image download failures from the local backup report', async () => {
	const { readLocalAssetState } = await jiti.import('../src/study/local.ts');
	const root = 'Library/school.example/Course';
	const rootFolder = new TFolder(root);
	const unit = new TFolder(`${root}/01 - Unit`);
	unit.parent = rootFolder;
	rootFolder.children.push(unit);
	const note = new TFile(`${unit.path}/01 - Lesson.md`);
	note.parent = unit;
	const report = new TFile(`${root}/Data/backup-report.json`);
	const contents = new Map([[report.path, JSON.stringify({ course_id: '3', asset_failures: [
		{ activity_id: '7', url: 'https://cdn.example/one.png', error: 'HTTP 503' },
		{ activity_id: '7', url: 'https://cdn.example/two.png', error: 'HTTP 404' },
		{ activity_id: '8', url: 'https://cdn.example/other.png', error: 'HTTP 404' },
	] })]]);
	const app = {
		vault: { getAbstractFileByPath: path => path === note.path ? note : path === report.path ? report : null, cachedRead: file => contents.get(file.path) },
		metadataCache: { getFileCache: () => ({ frontmatter: {
			stratalms: true, activity_id: '7', course_id: '3', instance: 'https://school.example',
		} }) },
	};
	assert.deepEqual(await readLocalAssetState(app, note.path), {
		activityId: '7', courseId: '3', instance: 'https://school.example', rootPath: root,
		downloadedCount: 0, hasSourceJson: false, failureCount: 2,
	});
});
