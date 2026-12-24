import { setTimeout, clearTimeout } from 'node:timers';
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { respondWith } from './fixtures/desktop-api.mjs';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/desktop-api.mjs', import.meta.url)) },
});
const { StrataLMSClient, normalizeInstanceUrl } = await jiti.import('../src/api/client.ts');
const client = new StrataLMSClient('https://school.example');
const respond = (json) => respondWith(() => ({ status: 200, json }));

test('normalizes instance base URLs and rejects embedded secrets or URL parameters', () => {
	assert.equal(normalizeInstanceUrl(' https://school.example/tenant/ '), 'https://school.example/tenant');
	assert.equal(normalizeInstanceUrl('http://localhost:8080/'), 'http://localhost:8080');
	for (const value of ['javascript:alert(1)', 'https://user:secret@school.example', 'https://school.example/?token=secret', 'https://school.example/#secret', 'not a URL']) {
		assert.throws(() => normalizeInstanceUrl(value), /valid StrataLMS|HTTP or HTTPS/);
	}
});

test('lists both pages using the backend pagination envelope', async () => {
	const pages = [];
	respondWith(({ url }) => {
		const page = Number(new URL(url).searchParams.get('page'));
		pages.push(page);
		return { status: 200, json: { data: [{ id: page, title: 'Lesson' }], meta: { current_page: page, last_page: 2 } } };
	});
	assert.deepEqual((await client.courses()).map(course => course.id), ['1', '2']);
	assert.deepEqual(pages, [1, 2]);
});

test('rejects invalid pagination metadata instead of silently truncating courses', async () => {
	for (const meta of [
		{ current_page: 0, last_page: 2 },
		{ current_page: 1, last_page: 0 },
		{ current_page: 1, last_page: 2, per_page: 0 },
		{ current_page: 1, last_page: 2, total: -1 },
	]) {
		respond({ data: [], meta });
		await assert.rejects(client.courses(), /Invalid course pagination/);
	}
});

test('accepts explicit empty lists and normalizes course-tree identifiers', async () => {
	respond({ data: [] });
	assert.deepEqual(await client.tree('5'), { units: [] });
	respond({ data: [{ id: 1, title: 'Unit', activities: [{ id: 7, type: 'ARTICLE', title: 'Reading', order: 2 }] }] });
	const activity = (await client.tree('5')).units[0].activities[0];
	assert.deepEqual(activity, { id: '7', type: 'ARTICLE', title: 'Reading', order: 2, unitId: '1' });
});

test('retries throttled course and tree reads, and lets backup cancellation stop their retry waits', async t => {
	const previousWindow = global.window;
	global.window = { setTimeout: callback => { callback(); return 1; }, clearTimeout() {} };
	t.after(() => { global.window = previousWindow; });
	let courseCalls = 0;
	respondWith(() => ++courseCalls === 1
		? { status: 429, headers: { 'Retry-After': '0' } }
		: { status: 200, json: { data: { id: 9, title: 'Course' } } });
	assert.equal((await client.course('9')).title, 'Course');
	assert.equal(courseCalls, 2);
	let treeCalls = 0;
	respondWith(() => ++treeCalls === 1
		? { status: 503, headers: { 'Retry-After': '0' } }
		: { status: 200, json: { data: [] } });
	assert.deepEqual(await client.tree('9'), { units: [] });
	assert.equal(treeCalls, 2);
	const controller = new AbortController();
	respondWith(() => {
		controller.abort();
		return { status: 429, headers: { 'Retry-After': '0' } };
	});
	await assert.rejects(client.course('9', controller.signal), /cancelled/i);
});

test('rejects partial hierarchies before they reach the backup manager', async () => {
	for (const data of [null, {}, [null], [{ id: 1 }], [{ activities: [] }],
		[{ id: 1, activities: [{ unit_id: 1 }] }], [{ id: 1, activities: [{ id: 2 }, { id: 2 }] }]]) {
		respond({ data });
		await assert.rejects(client.tree('5'), /Invalid|Duplicate/);
	}
});

test('rejects invalid explicit unit and activity order values', async () => {
	for (const order of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
		respond({ data: [{ id: 1, order, activities: [{ id: 2, order: 1 }] }] });
		await assert.rejects(client.tree('5'), /Invalid StrataLMS order for unit 1/);
		respond({ data: [{ id: 1, activities: [{ id: 2, order }] }] });
		await assert.rejects(client.tree('5'), /Invalid StrataLMS order for activity 2/);
	}
	respond({ data: [{ id: 1, activities: [{ id: 2 }] }] });
	const normalized = await client.tree('5');
	assert.equal(normalized.units[0].order, 1);
	assert.equal(normalized.units[0].activities[0].order, 1);
});

test('checks backup identity before returning content to the writer', async () => {
	respond({ data: { id: 5, content: 'Reading' } });
	assert.equal((await client.activity('1', '5')).content, 'Reading');
	await assert.rejects(client.activity('1', '6'), /wrong activity/);
});

test('loads signed media URLs from the authorized activity endpoint', async () => {
	respondWith(({ url }) => {
		assert.equal(new URL(url).pathname, '/api/v1/desktop/courses/1/activities/5/slides/images');
		return { status: 200, json: { data: { id: 5, slides: [{ id: 8, image_url: 'https://storage.example/photo.jpg?signature=signed' }] } } };
	});
	assert.deepEqual(await client.activityMedia('1', '5'), {
		id: 5, slides: [{ id: 8, image_url: 'https://storage.example/photo.jpg?signature=signed' }],
	});
	respond({ data: { id: 6, slides: [] } });
	await assert.rejects(client.activityMedia('1', '5'), /wrong activity/);
});

test('normalizes video download states and rejects unsafe or inconsistent responses', async () => {
	respond({ data: { available: true, status: 'ready', url: 'https://stream.example/video.m3u8?token=signed' } });
	assert.deepEqual(await client.videoStatus('1', '5'), {
		available: true, status: 'ready', url: 'https://stream.example/video.m3u8?token=signed',
	});
	for (const [data, normalized] of [
		[{ available: false, status: 'preparing' }, { available: false, status: 'preparing' }],
		[{ available: true, status: 'preparing', url: null }, { available: false, status: 'preparing' }],
		[{ available: false, status: 'unavailable' }, { available: false, status: 'unavailable' }],
	]) {
		respond({ data });
		assert.deepEqual(await client.videoStatus('1', '5'), normalized);
	}
	for (const data of [
		{ available: true, status: 'ready' },
		{ available: true, status: 'ready', url: 'javascript:alert(1)' },
		{ available: true, status: 'unavailable' },
		{ available: false, status: 'unknown' },
	]) {
		respond({ data });
		await assert.rejects(client.videoStatus('1', '5'), /video|StrataLMS marked/);
	}
});

test('retries retryable video-status gateway failures', async t => {
	global.window = { setTimeout, clearTimeout };
	t.after(() => { delete global.window; });
	let calls = 0;
	respondWith(() => ++calls === 1
		? { status: 502, headers: { 'Retry-After': '0' }, text: 'Mux is preparing the rendition.' }
		: { status: 200, json: { available: true, status: 'ready', url: 'https://stream.example/video.mp4' } });
	assert.deepEqual(await client.videoStatus('1', '5'), {
		available: true, status: 'ready', url: 'https://stream.example/video.mp4',
	});
	assert.equal(calls, 2);
});

test('normalizes assessment backups with choice and written questions and discards answer keys', async () => {
	client.setToken('fixture-session');
	respondWith(({ url, headers }) => {
		assert.equal(new URL(url).pathname, '/api/v1/desktop/courses/4/activities/5/questions/backup');
		assert.equal(headers.Authorization, 'Bearer fixture-session');
		return { status: 200, json: { data: {
			activity_id: '5', question_count: 2,
			questions: [{ id: 9, type: 'multiple_choice', text: 'Choose one', points: 2,
				options: [{ id: 'a', text: 'First' }, { id: 'b', text: 'Second' }], correct_option_ids: ['b'] },
			{ id: 10, type: 'essay', text: 'Explain your choice', points: 5, options: [] }],
		} } };
	});
	const result = await client.assessmentQuestions('4', '5');
	assert.deepEqual(result, { activity_id: '5', question_count: 2, questions: [{
		id: '9', type: 'multiple_choice', text: 'Choose one', points: 2,
		options: [{ id: 'a', text: 'First' }, { id: 'b', text: 'Second' }],
	}, { id: '10', type: 'essay', text: 'Explain your choice', points: 5, options: [] }] });
	assert.equal(JSON.stringify(result).includes('correct_option_ids'), false);
	for (const data of [
		{ activity_id: '6', question_count: 0, questions: [] },
		{ activity_id: '5', question_count: 2, questions: [] },
		{ activity_id: '5', question_count: 1, questions: [{ id: 'q', type: 'multiple_choice', text: 'Q', points: -1, options: [] }] },
		{ activity_id: '5', question_count: 1, questions: [{ id: 'q', type: 'unknown', text: 'Q', points: 1, options: [] }] },
	]) {
		respond({ data });
		await assert.rejects(client.assessmentQuestions('4', '5'), /assessment|Invalid StrataLMS activity/);
	}
});

test('reports HTTP errors without including the response body', async () => {
	const previousWindow = global.window;
	global.window = { setTimeout: callback => { callback(); return 1; }, clearTimeout() {} };
	try {
	for (const status of [401, 403, 422, 429, 500]) {
		respondWith(() => ({ status, text: 'private details' }));
		await assert.rejects(client.courses(), error => error.message.includes(String(status)) && !error.message.includes('private details'));
	}
	} finally {
		if (previousWindow === undefined) delete global.window;
		else global.window = previousWindow;
	}
});

test('invalidates an expired in-memory session after an unauthorized request', async () => {
	client.setToken('expired-session');
	respondWith(() => ({ status: 401, text: 'private details' }));
	await assert.rejects(client.courses(), /Sign in again/);
	assert.equal(client.hasToken, false);
});

test('reports malformed JSON and network failures', async () => {
	respondWith(() => ({ status: 200, get json() { throw new SyntaxError(); } }));
	await assert.rejects(client.courses(), /invalid JSON/);
	respondWith(() => { throw new Error('Network disconnected'); });
	await assert.rejects(client.courses(), /Unable to reach StrataLMS.*instance URL.*connection/);
});

test('reads the nested profile and clears the token after a failed sign-out', async () => {
	respond({ token: 'test-session', user: { name: 'Instructor' } });
	await client.login('instructor@example.test', 'fixture');
	respondWith(({ headers }) => {
		assert.equal(headers.Authorization, 'Bearer test-session');
		return { status: 200, json: { user: { name: 'Instructor' }, capabilities: ['courses:read'] } };
	});
	assert.deepEqual(await client.me(), { name: 'Instructor' });
	respondWith(() => ({ status: 500 }));
	await assert.rejects(client.logout());
	assert.equal(client.hasToken, false);
});

test('retries a throttled activity download and respects a longer server retry interval', async (t) => {
	global.window = { setTimeout, clearTimeout };
	t.after(() => { delete global.window; });
	let calls = 0;
	respondWith(() => ++calls === 1
		? { status: 429, headers: { 'Retry-After': '0' } }
		: { status: 200, json: { data: { id: 7 } } });
	assert.equal((await client.activity('1', '7')).id, 7);
	assert.equal(calls, 2);
	calls = 0;
	respondWith(() => { calls++; return { status: 503, headers: { 'retry-after': '90' } }; });
	await assert.rejects(client.activity('1', '7'), /503/);
	assert.equal(calls, 1);
});
