import assert from 'node:assert/strict';
import test from 'node:test';
import { DOMParser } from 'linkedom';
import { createJiti } from 'jiti';

const { htmlToMarkdown, markdownLabel } = await createJiti(import.meta.url).import('../src/converters/markdown.ts');
const { remoteImageEmbedsAsLinks } = await createJiti(import.meta.url).import('../src/converters/markdown.ts');
const parser = new DOMParser();
const convert = html => htmlToMarkdown(html, 'https://school.example', parser);

test('retains article structure, relative links, and renderable image references', () => {
	const text = convert('<article><h2>Study</h2><p>Read <a href="/one">chapter <em>one</em></a>.</p><img src="/photo.jpg" alt="Sample"></article>');
	assert.match(text, /## Study/);
	assert.ok(text.includes('Read [chapter *one*](<https://school.example/one>).'));
	assert.ok(text.includes('![Sample](<https://school.example/photo.jpg>)'));
});

test('converts nested lists and table cells', () => {
	const text = convert('<ol start="4"><li>Study<ul><li>Read</li></ul></li></ol><table><tr><th>Topic</th></tr><tr><td>A|B</td></tr></table>');
	assert.ok(text.includes('4. Study\n   - Read'));
	assert.ok(text.includes('| Topic |\n| --- |\n| A\\|B |'));
});

test('retains literal code and drops active elements and unsafe link destinations', () => {
	const text = convert('<pre>```\n\n\nconst a = 1;</pre><script>unwanted()</script><a href="javascript:bad()">Read</a>');
	assert.ok(text.includes('````\n```\n\n\nconst a = 1;\n````'));
	assert.ok(text.includes('Read'));
	assert.doesNotMatch(text, /unwanted|javascript/);
});

test('keeps native Markdown with fenced HTML examples intact', () => {
	const source = '# Example\n\n```html\n<p>Hello</p>\n```';
	assert.equal(convert(source), source);
});

test('converts embedded HTML images in mixed Markdown without rewriting code examples', () => {
	const source = 'Keep **this text** and literal `<img src="/inline-example.png">`. <img src="/photo.png" alt="Field photo">\n\n```html\n<img src="/example.png">\n```';
	const text = convert(source);
	assert.ok(text.startsWith('Keep **this text** and literal `<img src="/inline-example.png">`. ![Field photo](<https://school.example/photo.png>)'));
	assert.ok(text.includes('```html\n<img src="/example.png">\n```'));
	assert.ok(!text.includes('https://school.example/inline-example.png'));
	assert.ok(!text.includes('https://school.example/example.png'));
});

test('keeps HTML code-tag image examples inert inside mixed Markdown', () => {
	const source = 'Example: <code><img src="https://cdn.example/example.png"></code> and <pre><img src="https://cdn.example/block.png"></pre> <img src="https://cdn.example/live.png">';
	const text = convert(source);
	assert.ok(text.includes('<code>&lt;img src="https://cdn.example/example.png"&gt;</code>'));
	assert.ok(text.includes('<pre>&lt;img src="https://cdn.example/block.png"&gt;</pre>'));
	assert.ok(text.includes('![Image](<https://cdn.example/live.png>)'));
	assert.ok(!text.includes('![Image](<https://cdn.example/example.png>)'));
});

test('keeps imported titles on one safe Markdown line', () => {
	assert.equal(markdownLabel('Nursing\n\n[[Private]] <script>'), 'Nursing \\[\\[Private\\]\\] \\<script\\>');
});

test('keeps failed titled remote images as explicit links', () => {
	assert.equal(remoteImageEmbedsAsLinks('![Figure](<https://cdn.example/figure.png> "anatomy")'), '[Figure](<https://cdn.example/figure.png> "anatomy")');
	assert.equal(remoteImageEmbedsAsLinks('![Figure](https://cdn.example/figure.png "anatomy")'), '[Figure](<https://cdn.example/figure.png> "anatomy")');
	assert.equal(remoteImageEmbedsAsLinks('![Relative](/images/figure.png)', 'https://school.example/base'), '[Relative](<https://school.example/images/figure.png>)');
	assert.equal(remoteImageEmbedsAsLinks('![Relative](images/figure.png)', 'https://school.example/base'), '[Relative](<https://school.example/base/images/figure.png>)');
	const code = '![Live](https://cdn.example/live.png)\n\n```markdown\n![Example](https://cdn.example/live.png)\n```';
	const converted = remoteImageEmbedsAsLinks(code);
	assert.ok(converted.startsWith('[Live](<https://cdn.example/live.png>)'));
	assert.ok(converted.includes('```markdown\n![Example](https://cdn.example/live.png)\n```'));
	assert.equal(remoteImageEmbedsAsLinks('```markdown\n![Example](https://cdn.example/live.png)\n````'), '```markdown\n![Example](https://cdn.example/live.png)\n````');
	assert.equal(remoteImageEmbedsAsLinks('    ![Example](https://cdn.example/live.png)'), '    ![Example](https://cdn.example/live.png)');
	assert.equal(remoteImageEmbedsAsLinks('> ```markdown\n> ![Example](https://cdn.example/code.png)\n> ````\n![Live](https://cdn.example/live.png)'),
		'> ```markdown\n> ![Example](https://cdn.example/code.png)\n> ````\n[Live](<https://cdn.example/live.png>)');
});

test('redacts signed query parameters from content and generated external links', () => {
	const content = convert('<p><a href="https://cdn.example/lesson?token=private&chapter=2">Open</a></p>');
	assert.ok(content.includes('token=REDACTED'));
	assert.ok(content.includes('chapter=2'));
	assert.ok(!content.includes('private'));
});

test('renders key concepts as safe native links and keeps structured text within its section', async () => {
	const { activityBody } = await createJiti(import.meta.url).import('../src/converters/activity.ts');
	const body = activityBody({
		keywords: ['Florence Nightingale', 'Unit | [[Injected]]\n## Evil'],
		suggested_learning_prompts: ['Consider this question\n## Injected heading'],
		slides: [{ title: 'Lesson\n## Injected slide', subtitle: 'Subtitle\n# Injected', summary_points: ['Point\n## Injected point'], image_url: '/slide.jpg' }],
	}, 'https://school.example', 'ARTICLE');
	assert.ok(body.includes('[[Florence Nightingale]]'));
	assert.ok(body.includes('[[Unit Injected Evil]]'));
	assert.doesNotMatch(body, /^## Injected|^# Injected|^## Injected heading|^## Injected point$/m);
	assert.match(body, /^### Lesson \\#\\# Injected slide$/m);
	assert.match(body, /!\[Slide image\]\(<https:\/\/school\.example\/slide\.jpg>\)/);
});
