import type { BackupManifest } from '../types';

type Entry = Pick<BackupManifest['activities'][string], 'generated_hash' | 'source_hash' | 'local_hash'>;

const start = '<!-- stratalms:content:start -->';
const end = '<!-- stratalms:content:end -->';

function region(note: string) {
	const from = note.indexOf(start);
	const to = note.indexOf(end);
	if (from < 0 || to < from || from !== note.lastIndexOf(start) || to !== note.lastIndexOf(end)) return null;
	const after = to + end.length;
	return { from, after, text: note.slice(from, after) };
}

export async function mergeGeneratedNote(existing: string | null, generated: string, previous: Entry | undefined, sourceHash?: string, removeManagedEmbed?: (text: string) => string) {
	const incoming = region(generated);
	if (!incoming) throw new Error('The imported content contains ambiguous StrataLMS markers.');
	const generatedHash = await hashText(incoming.text);
	if (existing === null) return { content: generated, generatedHash, conflict: false };
	const local = region(existing);
	if (local?.text === incoming.text) return { content: existing, generatedHash, conflict: false };
	const baseline = previous?.generated_hash;
	if (local && baseline === generatedHash) return { content: existing, generatedHash, conflict: false };
	if (local && !baseline && sourceHash !== undefined && previous?.source_hash === sourceHash) {
		return { content: existing, generatedHash, conflict: false };
	}
	const untouched = local && (baseline
		? baseline === await hashText(local.text)
			|| (removeManagedEmbed && baseline === await hashText(removeManagedEmbed(local.text)))
		: previous?.local_hash === await hashText(existing));
	if (!local || !untouched) return { content: existing, generatedHash: baseline, conflict: true };
	return {
		content: existing.slice(0, local.from) + incoming.text + existing.slice(local.after),
		generatedHash,
		conflict: false,
	};
}

export async function hashText(value: string): Promise<string> {
	const bytes = new TextEncoder().encode(value);
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

// A separate baseline lets a title, unit, or order change without replacing user-edited properties.
export async function mergeActivityHeader(content: string, generated: string, baseline?: string) {
	const offset = content.indexOf(start);
	const header = content.slice(0, offset);
	const next = generated.slice(0, generated.indexOf(start));
	const withoutTimestamp = (value: string) => value.replace(/^last_backup: [^\n]+$/m, 'last_backup:');
	const nextHash = await hashText(withoutTimestamp(next));
	if (offset < 0) return { content, headerHash: baseline };
	const currentHash = await hashText(withoutTimestamp(header));
	if (currentHash === nextHash) return { content, headerHash: nextHash };
	if (baseline !== currentHash) return { content, headerHash: baseline };
	return { content: next + content.slice(offset), headerHash: nextHash };
}

export function activityHeaderHash(content: string): Promise<string> {
	const offset = content.indexOf(start);
	if (offset < 0) return Promise.resolve('');
	const header = content.slice(0, offset).replace(/^last_backup: [^\n]+$/m, 'last_backup:');
	return hashText(header);
}

export async function mergeCourseHeader(content: string, generated: string, baseline?: string) {
	const offset = content.indexOf(start);
	const generatedOffset = generated.indexOf(start);
	if (offset < 0 || generatedOffset < 0) return { content, headerHash: baseline };
	const header = content.slice(0, offset);
	const nextHeader = generated.slice(0, generatedOffset);
	const normalize = (value: string) => value.replace(/^last_backup: [^\n]+$/m, 'last_backup:');
	const currentHash = await hashText(normalize(header));
	const nextHash = await hashText(normalize(nextHeader));
	if (currentHash === nextHash || baseline === currentHash) {
		return { content: nextHeader + content.slice(offset), headerHash: nextHash };
	}
	return { content, headerHash: baseline };
}
