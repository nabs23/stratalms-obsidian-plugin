import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const { activityHeaderHash, mergeActivityHeader, mergeCourseHeader, mergeGeneratedNote, hashText } = await createJiti(import.meta.url).import('../src/backup/merge.ts');
const note = (body, personal = '') => `# Lesson\n<!-- stratalms:content:start -->\n${body}\n<!-- stratalms:content:end -->\n${personal}`;
const original = note('First');
const incoming = note('Second');
const initial = await mergeGeneratedNote(null, original, undefined, 'rev1');
const entry = { generated_hash: initial.generatedHash, source_hash: 'rev1' };

test('hashes content deterministically with SHA-256', async () => {
	assert.equal(await hashText('abc'), 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
	assert.equal(await hashText('abc'), await hashText('abc'));
	assert.notEqual(await hashText('abc'), await hashText('abcd'));
});

test('preserves the backup timestamp when generated frontmatter is otherwise unchanged', async () => {
	const old = `---\nactivity_id: "7"\nlast_backup: 2026-12-12T00:00:00.000Z\n---\n\n${note('First')}`;
	const next = `---\nactivity_id: "7"\nlast_backup: 2026-12-13T00:00:00.000Z\n---\n\n${note('First')}`;
	const result = await mergeActivityHeader(old, next, await activityHeaderHash(old));
	assert.equal(result.content, old);
});

test('updates untouched generated frontmatter but preserves user-edited properties', async () => {
	const old = `---\nactivity_id: "7"\ntitle: "Old title"\nlast_backup: 2026-12-12T00:00:00.000Z\n---\n\n${note('First')}`;
	const next = `---\nactivity_id: "7"\ntitle: "New title"\nlast_backup: 2026-12-13T00:00:00.000Z\n---\n\n${note('Second')}`;
	const baseline = await activityHeaderHash(old);
	const updated = await mergeActivityHeader(old, next, baseline);
	assert.ok(updated.content.startsWith('---\nactivity_id: "7"\ntitle: "New title"'));
	assert.ok(updated.content.includes('<!-- stratalms:content:start -->\nFirst'));

	const annotatedHeader = old.replace('title: "Old title"', 'title: "My title"');
	const preserved = await mergeActivityHeader(annotatedHeader, next, baseline);
	assert.equal(preserved.content, annotatedHeader);
	assert.equal(preserved.headerHash, baseline);
});

test('advances the course backup timestamp without replacing user-edited frontmatter', async () => {
	const old = `---\nstratalms: true\ncourse_id: "7"\nlast_backup: 2026-12-12T00:00:00.000Z\n---\n\n${note('Course contents')}`;
	const next = `---\nstratalms: true\ncourse_id: "7"\nlast_backup: 2026-12-13T00:00:00.000Z\n---\n\n${note('Course contents')}`;
	const initial = await mergeCourseHeader(old, old);
	const updated = await mergeCourseHeader(old, next, initial.headerHash);
	assert.equal(updated.content, next);
	assert.equal(updated.headerHash, initial.headerHash);

	const edited = old.replace('course_id: "7"', 'course_id: "My value"');
	const preserved = await mergeCourseHeader(edited, next, initial.headerHash);
	assert.equal(preserved.content, edited);
	assert.equal(preserved.headerHash, initial.headerHash);
});

test('updates the lesson while retaining personal annotations', async () => {
	const result = await mergeGeneratedNote(note('First', 'My summary'), incoming, entry, 'rev2');
	assert.equal(result.content, note('Second', 'My summary'));
	assert.equal(result.conflict, false);
});

test('retains local lesson edits when the source is unchanged', async () => {
	const local = note('Local revision');
	const result = await mergeGeneratedNote(local, original, entry, 'rev1');
	assert.equal(result.content, local);
	assert.equal(result.conflict, false);
});

for (const local of [note('Local revision'), 'Unmarked notes', '', original + original]) {
	test(`preserves a conflicting local note (${JSON.stringify(local)})`, async () => {
		const result = await mergeGeneratedNote(local, incoming, entry, 'rev2');
		assert.equal(result.content, local);
		assert.equal(result.conflict, true);
	});
}

test('upgrades an untouched note from a legacy manifest', async () => {
	const legacy = { local_hash: await hashText(original) };
	const result = await mergeGeneratedNote(original, incoming, legacy, 'rev2');
	assert.equal(result.conflict, false);
	assert.equal(result.content, incoming);
	assert.ok(result.generatedHash);
});
