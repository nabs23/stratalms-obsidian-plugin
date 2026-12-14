import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { TFile, TFolder } from './fixtures/vault.mjs';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/vault.mjs', import.meta.url)) },
});
const { cleanupAbandonedVideoDownloads, downloadVideo } = await jiti.import('../src/storage/video.ts');

function makeVault() {
	const files = new Map();
	const contents = new Map();
	const vault = {
		files,
		contents,
		getAbstractFileByPath: path => files.get(path) ?? null,
		async createFolder(path) {
			const folder = new TFolder(path);
			files.set(path, folder);
			const parentPath = path.slice(0, path.lastIndexOf('/'));
			const parent = files.get(parentPath);
			if (parent instanceof TFolder && !parent.children.includes(folder)) parent.children.push(folder);
			return folder;
		},
		async createBinary(path, data) {
			const file = new TFile(path);
			file.stat = { size: data.byteLength };
			files.set(path, file);
			contents.set(path, new Uint8Array(data));
			const parentPath = path.slice(0, path.lastIndexOf('/'));
			const parent = files.get(parentPath);
			if (parent instanceof TFolder && !parent.children.includes(file)) parent.children.push(file);
			return file;
		},
		async appendBinary(file, data) {
			const previous = contents.get(file.path) ?? new Uint8Array();
			const next = new Uint8Array(previous.length + data.byteLength);
			next.set(previous);
			next.set(new Uint8Array(data), previous.length);
			contents.set(file.path, next);
			file.stat.size = next.length;
		},
		async rename(file, path) {
			files.delete(file.path);
			contents.set(path, contents.get(file.path));
			contents.delete(file.path);
			files.set(path, file);
			file.path = path;
		},
		async delete(file) { files.delete(file.path); contents.delete(file.path); },
	};
	vault.adapter = {
		list: async folder => ({
			files: [...files.keys()].filter(path => path.slice(0, path.lastIndexOf('/')) === folder && files.get(path) instanceof TFile),
		}),
		exists: async path => files.has(path),
		writeBinary: (path, data) => vault.createBinary(path, data),
		appendBinary: (path, data) => vault.appendBinary(files.get(path), data),
		rename: (path, destination) => vault.rename(files.get(path), destination),
		remove: path => vault.delete(files.get(path)),
	};
	return vault;
}

const mp4 = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]);

test('streams MP4 chunks to a temporary vault file and renames only after verification', async t => {
	const originalFetch = global.fetch;
	const originalWindow = global.window;
	t.after(() => { global.fetch = originalFetch; global.window = originalWindow; });
	let requested;
	global.fetch = async (url, options) => {
		requested = { url, options };
		return new Response(new ReadableStream({
			start(controller) {
				controller.enqueue(mp4.slice(0, 7));
				controller.enqueue(mp4.slice(7));
				controller.close();
			},
		}), { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(mp4.length) } });
	};
	global.window = { fetch: global.fetch };
	const vault = makeVault();
	const progress = [];
	const result = await downloadVideo(vault, 'https://stream.example/video.mp4?token=signed', 'Library/Biology/Assets/Videos/9.mp4', '9', undefined, (received, total) => progress.push([received, total]));
	assert.equal(requested.url, 'https://stream.example/video.mp4?token=signed');
	assert.deepEqual(Object.keys(requested.options), ['signal']);
	assert.equal('headers' in requested.options, false, 'the StrataLMS bearer token is not forwarded to the media host');
	assert.deepEqual(result, { path: 'Library/Biology/Assets/Videos/9.mp4', size: mp4.length, reused: false });
	assert.deepEqual([...vault.contents.get(result.path)], [...mp4]);
	assert.deepEqual(progress, [[7, mp4.length], [mp4.length, mp4.length]]);
	assert.deepEqual([...vault.files.keys()].filter(path => path.endsWith('.part')), []);
	assert.deepEqual(await downloadVideo(vault, 'https://stream.example/ignored.mp4', result.path, '9'), { ...result, reused: true });
});

test('removes partial files when an HTTP response, byte count, or MP4 signature is invalid', async t => {
	const originalFetch = global.fetch;
	const originalWindow = global.window;
	t.after(() => { global.fetch = originalFetch; global.window = originalWindow; });
	for (const response of [
		new Response('private body', { status: 503 }),
		new Response(mp4, { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(mp4.length + 1) } }),
		new Response(new Uint8Array(16), { status: 200, headers: { 'content-type': 'video/mp4' } }),
	]) {
		global.fetch = async () => response;
		global.window = { fetch: global.fetch };
		const vault = makeVault();
		await assert.rejects(downloadVideo(vault, 'https://stream.example/video.mp4', 'Library/Biology/Assets/Videos/9.mp4', '9'));
		assert.deepEqual([...vault.files.keys()].filter(path => path.endsWith('.part')), []);
		assert.equal(vault.getAbstractFileByPath('Library/Biology/Assets/Videos/9.mp4'), null);
	}
});

test('removes a partial vault file when a video download is cancelled', async t => {
	const originalFetch = global.fetch;
	const originalWindow = global.window;
	t.after(() => { global.fetch = originalFetch; global.window = originalWindow; });
	global.fetch = async () => new Response(new ReadableStream({
		start(controller) { controller.enqueue(mp4); },
	}), { status: 200, headers: { 'content-type': 'video/mp4' } });
	global.window = { fetch: global.fetch };
	const vault = makeVault();
	const controller = new AbortController();
	await assert.rejects(downloadVideo(vault, 'https://stream.example/video.mp4', 'Library/Biology/Assets/Videos/9.mp4', '9', controller.signal, () => controller.abort()), /cancelled/i);
	assert.deepEqual([...vault.files.keys()].filter(path => path.endsWith('.part')), []);
	assert.equal(vault.getAbstractFileByPath('Library/Biology/Assets/Videos/9.mp4'), null);
});

test('identifies a chunk write failure and removes the partial video', async t => {
	const originalWindow = global.window;
	t.after(() => { global.window = originalWindow; });
	global.window = { fetch: async () => new Response(mp4, { headers: { 'content-type': 'video/mp4' } }) };
	const vault = makeVault();
	const cause = new TypeError("Cannot read properties of null (reading 'saving')");
	vault.adapter.appendBinary = async () => { throw cause; };

	await assert.rejects(downloadVideo(vault, 'https://stream.example/video.mp4',
		'Library/Biology/Assets/Videos/9.mp4', '9'), error => {
		assert.match(error.message, /could not write video data to the temporary file/);
		assert.equal(error.cause, cause);
		return true;
	});
	assert.deepEqual([...vault.files.keys()].filter(path => path.endsWith('.part')), []);
});

test('removes an abandoned partial from a previously interrupted download before retrying', async t => {
	const originalFetch = global.fetch;
	const originalWindow = global.window;
	t.after(() => { global.fetch = originalFetch; global.window = originalWindow; });
	global.fetch = async () => new Response(mp4, { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(mp4.length) } });
	global.window = { fetch: global.fetch };
	const vault = makeVault();
	for (const path of ['Library', 'Library/Biology', 'Library/Biology/Assets', 'Library/Biology/Assets/Videos']) await vault.createFolder(path);
	const abandoned = '.9-550e8400-e29b-41d4-a716-446655440000.mp4.part';
	const abandonedPath = `Library/Biology/Assets/Videos/${abandoned}`;
	const partial = await vault.createBinary(abandonedPath, Uint8Array.from([0, 1]).buffer);
	const result = await downloadVideo(vault, 'https://stream.example/video.mp4',
		'Library/Biology/Assets/Videos/9.mp4', '9');
	assert.equal(result.reused, false);
	assert.equal(vault.getAbstractFileByPath(abandonedPath), null);
	assert.ok(vault.getAbstractFileByPath(result.path));
	assert.equal(partial.path, abandonedPath);
});

test('startup cleanup only removes plugin partials under the configured backup tree', async () => {
	const vault = makeVault();
	for (const path of ['Library', 'Library/school', 'Library/school/Course', 'Library/school/Course/Assets', 'Library/school/Course/Assets/Videos']) await vault.createFolder(path);
	const videoFolder = 'Library/school/Course/Assets/Videos';
	const partialPath = videoFolder + '/.9-550e8400-e29b-41d4-a716-446655440000.mp4.part';
	const unrelatedPath = videoFolder + '/my-notes.mp4.part';
	await vault.createBinary(partialPath, Uint8Array.from([1]).buffer);
	await vault.createBinary(unrelatedPath, Uint8Array.from([2]).buffer);
	const failures = await cleanupAbandonedVideoDownloads(vault, 'Library');
	assert.deepEqual(failures, []);
	assert.equal(vault.getAbstractFileByPath(partialPath), null);
	assert.ok(vault.getAbstractFileByPath(unrelatedPath));
});
