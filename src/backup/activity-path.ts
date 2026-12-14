import type { VaultStore } from '../storage/vault';
import { markdownLabel } from '../converters/markdown';

export function activityLink(root: string, relative: string, title: string): string {
	const target = relative.replace(/\/index\.md$/, '').replace(/\.md$/, '');
	return `- [[${root}/${target}|${markdownLabel(title)}]]`;
}

// Reserve old paths until the run finishes so a new activity cannot claim an archived note.
export async function resolveActivityPath(store: VaultStore, root: string, preferred: string,
	id: string, previous: string | undefined, owners: Map<string, string>): Promise<string> {
	let candidate = preferred;
	for (let index = 1; ; index++) {
		const owner = owners.get(candidate.toLowerCase());
		if (owner === undefined || owner === id) {
			if (candidate === previous) return candidate;
		const existing = await store.read(`${root}/${candidate}`);
			if (existing === null) return candidate;
			// Recover a rename completed before the manifest checkpoint.
			const frontmatter = existing.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
			if (frontmatter?.split(/\r?\n/).includes(`activity_id: "${id}"`)
				&& (!previous || await store.read(`${root}/${previous}`) === null)) return candidate;
		}
		const suffix = index === 1 ? id : `${id}-${index}`;
			candidate = `${preferred.replace(/\/index\.md$/, '')} (${suffix})/index.md`;
	}
}
