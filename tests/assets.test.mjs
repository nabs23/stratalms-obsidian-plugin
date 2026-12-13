import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { DOMParser } from 'linkedom';
import { respondWith } from './fixtures/desktop-api.mjs';

const jiti = createJiti(import.meta.url, {
	alias: { obsidian: fileURLToPath(new URL('./fixtures/desktop-api.mjs', import.meta.url)) },
});
const { activityImageUrls, cachedActivityImageRewrites, downloadActivityImages, embedDownloadedImages } = await jiti.import('../src/storage/assets.ts');
const { htmlToMarkdown } = await jiti.import('../src/converters/markdown.ts');

function pngResponse(status = 200, contentType = 'image/png', arrayBuffer = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0]).buffer) {
	return { status, headers: { 'content-type': contentType }, arrayBuffer };
}

test('downloads deduplicated valid images and rewrites HTML image links to vault embeds', async () => {
	let requests = 0;
	const files = new Map();
	const paths = [];
	respondWith(() => { requests++; return pngResponse(); });
	const store = { exists: path => files.has(path) };
	const vault = { createBinary: (path, data) => { paths.push(path); files.set(path, data); } };
	const data = { content: '<img src="/image.png" alt="Field"> ![Field](/image.png)', slides: [{ image_url: 'https://school.example/image.png' }] };
	const result = await downloadActivityImages(data, 'https://school.example', 'Library/Course', vault, store);
	assert.equal(requests, 1);
	assert.equal(paths.length, 1);
	assert.ok(paths[0].startsWith('Library/Course/Assets/'));
	assert.ok(Object.keys(result.assets).every(key => /^sha256:[a-f0-9]{64}$/.test(key)));
	assert.ok(!JSON.stringify(result.assets).includes('school.example'));
	const markdown = embedDownloadedImages('![Field](<https://school.example/image.png>) ![Field](/image.png)', result.rewrites, '01 - Unit/02 - Article.md');
	assert.match(markdown, /^!\[\[\.\.\/Assets\/[\w.-]+\.png\|Field\]\] !\[\[\.\.\/Assets\/[\w.-]+\.png\|Field\]\]$/);
	const titled = embedDownloadedImages('![Field](/image.png "Field reference")', result.rewrites, '01 - Unit/02 - Article.md');
	assert.equal(titled, markdown.split(' ')[0]);
	const reused = await downloadActivityImages(data, 'https://school.example', 'Library/Course', vault, store, () => {}, result.assets);
	assert.equal(requests, 1);
	assert.deepEqual(reused.assets, result.assets);
	const previewRewrites = await cachedActivityImageRewrites(data, 'https://school.example', 'Library/Course', store, result.assets);
	assert.equal(embedDownloadedImages('![Field](/image.png)', previewRewrites, '01 - Unit/02 - Article.md'), markdown.split(' ')[0]);
});

test('converts downloaded HTML images into local Obsidian embeds', async () => {
	respondWith(() => pngResponse());
	const files = new Map();
	const content = '<p>Lesson image</p><img src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" data-src="/lesson.png" alt="Lesson diagram">';
	const markdown = htmlToMarkdown(content, 'https://school.example', new DOMParser());
	assert.match(markdown, /!\[Lesson diagram\]\(<https:\/\/school\.example\/lesson\.png>\)/);
	const assets = await downloadActivityImages({ content }, 'https://school.example', 'Library/Course',
		{ createBinary: (path, bytes) => files.set(path, bytes) }, { exists: path => files.has(path) });
	const note = embedDownloadedImages(markdown, assets.rewrites, '01 - Unit/01 - Lesson.md');
	assert.match(note, /!\[\[\.\.\/Assets\/[\w.-]+\.png\|Lesson diagram\]\]/);
});

test('selects the highest-resolution srcset candidate consistently for conversion and backup', async () => {
	let requested = '';
	respondWith(({ url }) => { requested = url; return pngResponse(); });
	const html = '<img src="data:image/gif;base64,placeholder" srcset="/small.png 1x, /large.png 2x">';
	const markdown = htmlToMarkdown(html, 'https://school.example', new DOMParser());
	assert.equal(markdown, '![Image](<https://school.example/large.png>)');
	assert.deepEqual([...activityImageUrls({ content: html })], ['/large.png']);
	const assets = await downloadActivityImages({ content: html }, 'https://school.example', 'Library/Course',
		{ createBinary() {} }, { exists: () => false });
	assert.equal(requested, 'https://school.example/large.png');
	assert.ok(assets.rewrites.has('/large.png'));
});

test('skips data URI lazy placeholders when a later image source is available', () => {
	const html = '<img data-src="data:image/gif;base64,placeholder" data-original="/lesson.png" alt="Lesson">';
	assert.equal(htmlToMarkdown(html, 'https://school.example', new DOMParser()), '![Lesson](<https://school.example/lesson.png>)');
	assert.deepEqual([...activityImageUrls({ content: html })], ['/lesson.png']);
});

test('skips unsafe lazy image schemes and uses a safe source fallback', () => {
	const html = '<img data-src="javascript:alert(1)" data-original="https://user:pass@cdn.example/tracker.png" src="/lesson.png" alt="Lesson">';
	assert.equal(htmlToMarkdown(html, 'https://school.example', new DOMParser()), '![Lesson](<https://school.example/lesson.png>)');
	assert.deepEqual([...activityImageUrls({ content: html })], ['/lesson.png']);
	const mixed = `Lesson image: ${html}`;
	assert.match(htmlToMarkdown(mixed, 'https://school.example', new DOMParser()), /!\[Lesson\]\(<https:\/\/school\.example\/lesson\.png>\)/);
	assert.deepEqual([...activityImageUrls({ content: mixed })], ['/lesson.png']);
	assert.ok(!htmlToMarkdown(mixed, 'https://school.example', new DOMParser()).includes('user:pass'));
});

test('does not discover or rewrite images inside Markdown or HTML code examples', () => {
	const url = 'https://school.example/photo.png';
	const source = `![Live](${url})\n\n\`![Inline](${url})\`\n\n\`\`\`markdown\n![Example](${url})\n<img src="/photo.png">\n\`\`\`\n<pre><img src="/photo.png"></pre><code><img src="/photo.png"></code>`
		+ `\n\`\`\`markdown\n![Long fence](${url})\n\`\`\`\``;
	assert.deepEqual([...activityImageUrls({ content: source })], [url]);
	const rewritten = embedDownloadedImages(source, new Map([[url, 'Assets/photo.png'], ['/photo.png', 'Assets/photo.png']]), '01 - Unit/01 - Article.md');
	assert.ok(rewritten.startsWith('![[../Assets/photo.png|Live]]'));
	assert.ok(rewritten.includes(`\`![Inline](${url})\``));
	assert.ok(rewritten.includes(`![Example](${url})\n<img src="/photo.png">`));
	assert.ok(rewritten.includes(`\`\`\`markdown\n![Long fence](${url})\n\`\`\`\``));
	assert.ok(rewritten.includes('<pre><img src="/photo.png"></pre><code><img src="/photo.png"></code>'));
	const indented = `![Live](${url})\n\n    ![Example](https://school.example/indented.png)`;
	assert.deepEqual([...activityImageUrls({ content: indented })], [url]);
	assert.equal(embedDownloadedImages(indented, new Map([[url, 'Assets/photo.png'], ['https://school.example/indented.png', 'Assets/indented.png']]), '01 - Unit/01 - Article.md'),
		`![[../Assets/photo.png|Live]]\n\n    ![Example](https://school.example/indented.png)`);
	const quoted = `> \`\`\`markdown\n> ![Example](https://school.example/quoted.png)\n> \`\`\`\`\n![Live](${url})`;
	assert.deepEqual([...activityImageUrls({ content: quoted })], [url]);
	assert.equal(embedDownloadedImages(quoted, new Map([[url, 'Assets/photo.png'], ['https://school.example/quoted.png', 'Assets/quoted.png']]), '01 - Unit/01 - Article.md'),
		`> \`\`\`markdown\n> ![Example](https://school.example/quoted.png)\n> \`\`\`\`\n![[../Assets/photo.png|Live]]`);
});

test('stores changed image bytes at a new path for the same source URL', async () => {
	let requests = 0;
	respondWith(() => {
		requests++;
		const bytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, requests, 0, 0]);
		return pngResponse(200, 'image/png', bytes.buffer);
	});
	const files = new Map();
	const vault = { createBinary: (path, bytes) => files.set(path, bytes) };
	const store = { exists: path => files.has(path) };
	const one = await downloadActivityImages({ image_url: '/image.png' }, 'https://school.example', 'Library/Course', vault, store);
	const two = await downloadActivityImages({ image_url: '/image.png' }, 'https://school.example', 'Library/Course', vault, store);
	assert.equal(requests, 2);
	assert.notEqual(Object.values(one.assets)[0], Object.values(two.assets)[0]);
	assert.equal(files.size, 2);
});

test('keeps the previous local image embedded when a changed source fails to refresh', async () => {
	const files = new Map();
	const vault = { createBinary: (path, bytes) => files.set(path, bytes) };
	const store = { exists: path => files.has(path) };
	respondWith(() => pngResponse());
	const first = await downloadActivityImages({ image_url: '/photo.png' }, 'https://school.example', 'Library/Course', vault, store);
	const oldPath = Object.values(first.assets)[0];
	respondWith(() => pngResponse(503));
	const failures = [];
	const next = await downloadActivityImages({ image_url: '/photo.png' }, 'https://school.example', 'Library/Course', vault, store, (url, reason) => failures.push({ url, reason }), {}, first.assets);
	assert.equal(next.fallbackUsed, true);
	assert.equal(Object.values(next.assets)[0], oldPath);
	assert.equal(files.has('Library/Course/' + oldPath), true);
	assert.equal(failures.length, 1);
	const markdown = embedDownloadedImages('![Photo](/photo.png)', next.rewrites, '01 - Unit/01 - Note.md');
	assert.match(markdown, /!\[\[\.\.\/Assets\/[\w.-]+\.png\|Photo\]\]/);
});

test('hashes signed image URLs, reuses rotated signatures, and rewrites their redacted links locally', async () => {
	let requests = 0;
	respondWith(() => { requests++; return pngResponse(); });
	const files = new Map();
	const vault = { createBinary: (path, bytes) => files.set(path, bytes) };
	const store = { exists: path => files.has(path) };
	const first = await downloadActivityImages({ content: '<img src="https://school.example/image.png?token=first-secret&amp;size=1">' }, 'https://school.example', 'Library/Course', vault, store);
	const second = await downloadActivityImages({ image_url: 'https://school.example/image.png?token=rotated-secret&size=1' }, 'https://school.example', 'Library/Course', vault, store, () => {}, first.assets);
	assert.equal(requests, 1);
	assert.ok(!JSON.stringify(first.assets).includes('secret'));
	assert.deepEqual(second.assets, first.assets);
	const markdown = embedDownloadedImages('![Image](https://school.example/image.png?token=REDACTED&size=1)', second.rewrites, '01 - Unit/02 - Article.md');
	assert.match(markdown, /^!\[\[\.\.\/Assets\/[\w.-]+\.png\|Image\]\]$/);
	const failures = [];
	respondWith(() => pngResponse(403));
	await downloadActivityImages({ image_url: 'https://school.example/private.png?access_token=report-secret' }, 'https://school.example', 'Library/Course', vault, store, (url, reason) => failures.push({ url, reason }));
	assert.equal(failures.length, 1);
	assert.ok(failures[0].url.includes('access_token=REDACTED'));
	assert.ok(!failures[0].url.includes('report-secret'));
});

test('ignores unsafe URLs, failed responses, oversized files, active SVG, and mismatched image bytes', async () => {
	const responses = [
		pngResponse(404), pngResponse(200, 'image/png', new ArrayBuffer(20 * 1024 * 1024 + 1)),
		pngResponse(200, 'image/svg+xml', new TextEncoder().encode('<svg onload="alert(1)">').buffer),
		pngResponse(200, 'image/png', new TextEncoder().encode('not an image').buffer),
	];
	let requests = 0;
	respondWith(() => responses[requests++] ?? pngResponse());
	const files = new Map();
	const failures = [];
	const result = await downloadActivityImages({
		images: { type: 'image', src: ['javascript:alert(1)', 'https://user:pass@school.example/image.png', '/missing.png', '/large.png', '/active.svg', '/wrong.png'] },
	}, 'https://school.example', 'Library/Course', { createBinary: (path, bytes) => files.set(path, bytes) }, { exists: path => files.has(path) }, (url, error) => failures.push({ url, error }));
	assert.equal(result.rewrites.size, 0);
	assert.equal(Object.keys(result.assets).length, 0);
	assert.equal(files.size, 0);
	assert.equal(requests, 4);
	assert.equal(failures.length, 6);
	assert.ok(failures.every(failure => !failure.url.includes('user:pass')));
});

test('downloads only explicitly identified structured image sources', async () => {
	const requested = [];
	respondWith(({ url }) => { requested.push(url); return pngResponse(); });
	const files = new Map();
	await downloadActivityImages({
		video: { src: 'https://media.example/lecture.mp4' },
		attachment: { src: 'https://files.example/worksheet.pdf' },
		images: [{ src: 'https://school.example/photo.png', alt: 'Field photo' }],
		thumbnail: { type: 'image/png', src: 'https://school.example/thumbnail.png' },
	}, 'https://school.example', 'Library/Course', { createBinary: (path, bytes) => files.set(path, bytes) }, { exists: path => files.has(path) });
	assert.deepEqual(requested.sort(), ['https://school.example/photo.png', 'https://school.example/thumbnail.png']);
});
