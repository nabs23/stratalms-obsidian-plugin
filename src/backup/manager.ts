import { Notice } from 'obsidian';
import type { StrataLMSSettings } from '../settings';
import type { BackupManifest, BackupResult, JsonObject, StrataActivity, StrataCourse, StrataUnit } from '../types';
import { StrataLMSClient } from '../api/client';
import { instanceFolder, safeName, VaultStore } from '../storage/vault';

export class BackupManager {
	constructor(
		private readonly client: StrataLMSClient,
		private readonly store: VaultStore,
		private readonly settings: StrataLMSSettings,
	) {}

	async backupCourse(courseId: string): Promise<BackupResult> {
		const course = await this.client.course(courseId);
		const tree = await this.client.tree(courseId);
		const root = `${this.settings.backupDirectory}/${instanceFolder(this.settings.instanceUrl)}/${safeName(course.title, `Course ${courseId}`)}`;
		await this.store.ensureFolder(root);
		await this.store.write(`${root}/Data/course.json`, JSON.stringify(course, null, 2));
		const manifestPath = `${root}/Data/manifest.json`;
		const previousManifest = await this.readManifest(manifestPath);
		const manifest: BackupManifest = {
			schema_version: 1,
			instance: this.settings.instanceUrl,
			course_id: courseId,
			last_backup: new Date().toISOString(),
			activities: {},
		};
		let completed = 0;
		let failed = 0;
		let conflicts = 0;
		const seenActivities = new Set<string>();

		for (const [unitIndex, unit] of tree.units.entries()) {
			const unitFolder = `${String(unitIndex + 1).padStart(2, '0')} - ${safeName(unit.title, `Unit ${unitIndex + 1}`)}`;
			const unitRoot = `${root}/${unitFolder}`;
			await this.store.ensureFolder(unitRoot);
			const activityLinks: string[] = [];
			for (const [activityIndex, activity] of unit.activities.sort((a, b) => a.order - b.order).entries()) {
				seenActivities.add(activity.id);
				const activityName = `${String(activityIndex + 1).padStart(2, '0')} - ${safeName(activity.title, `Activity ${activity.id}`)}`;
				const relativePath = `${unitFolder}/${activityName}.md`;
				try {
					const data = await this.client.activity(courseId, activity.id);
					if (this.settings.preserveActivityJson) await this.store.write(`${root}/Data/Activities/${activity.id}.json`, JSON.stringify(data, null, 2));
					const generated = activityMarkdown(this.settings.instanceUrl, course, unit, activity, data);
					const activityPath = `${root}/${relativePath}`;
					const existing = await this.store.read(activityPath);
					const previous = previousManifest?.activities[activity.id];
					const merged = await mergeActivity(existing, generated, previous?.local_hash, async (localCopy) => {
						conflicts++;
						const conflictPath = `${root}/Data/Conflicts/${activity.id}-${Date.now()}.md`;
						await this.store.write(conflictPath, `# Conflict for ${activity.title}\n\n## Local copy\n\n${localCopy}\n\n## New StrataLMS copy\n\n${generated}`);
					});
					await this.store.write(activityPath, merged);
					manifest.activities[activity.id] = {
						path: relativePath,
						status: 'complete',
						source_hash: await hashText(JSON.stringify(data)),
						local_hash: await hashText(merged),
						video_downloaded: previous?.video_downloaded ?? false,
					};
					completed++;
					activityLinks.push(`- [[${activityName}|${activity.title}]]`);
				} catch (error) {
					failed++;
					manifest.activities[activity.id] = { path: relativePath, status: 'failed', error: error instanceof Error ? error.message : 'Unknown error' };
					activityLinks.push(`- ${activity.title} _(backup failed)_`);
				}
			}
			await this.store.write(`${unitRoot}/Unit.md`, unitMarkdown(course, unit, activityLinks));
		}

		if (previousManifest) {
			for (const [activityId, previous] of Object.entries(previousManifest.activities ?? {})) {
				if (seenActivities.has(activityId) || previous.status !== 'complete') continue;
				await this.store.move(
					`${root}/${previous.path}`,
					`${root}/Archive/${new Date().toISOString().replace(/[:.]/g, '-')}/${previous.path}`,
				);
			}
		}

		const courseLinks = tree.units.map((unit, index) => `- [[${String(index + 1).padStart(2, '0')} - ${safeName(unit.title, `Unit ${index + 1}`)}/Unit|${unit.title}]]`);
		await this.store.write(`${root}/Course.md`, courseMarkdown(course, courseLinks, manifest.last_backup));
		await this.store.write(manifestPath, JSON.stringify(manifest, null, 2));
		new Notice(`Backed up ${course.title}: ${completed} activities${failed ? `, ${failed} failed` : ''}${conflicts ? `, ${conflicts} conflict${conflicts === 1 ? '' : 's'}` : ''}.`);
		return { completed, failed, coursePath: root, conflicts };
	}

	private async readManifest(path: string): Promise<BackupManifest | null> {
		const content = await this.store.read(path);
		if (!content) return null;
		try { return JSON.parse(content) as BackupManifest; } catch { return null; }
	}
}

async function mergeActivity(existing: string | null, generated: string, previousHash: string | undefined, onConflict: (localCopy: string) => Promise<void>): Promise<string> {
	if (!existing) return generated;
	const currentHash = await hashText(existing);
	const localChanged = !!previousHash && currentHash !== previousHash;
	const start = '<!-- stratalms:content:start -->';
	const end = '<!-- stratalms:content:end -->';
	const generatedStart = generated.indexOf(start);
	const generatedEnd = generated.indexOf(end);
	const existingStart = existing.indexOf(start);
	const existingEnd = existing.indexOf(end);
	if (generatedStart < 0 || generatedEnd < 0 || existingStart < 0 || existingEnd < existingStart) return generated;
	if (localChanged) await onConflict(existing);
	const managed = generated.slice(generatedStart, generatedEnd + end.length);
	return `${existing.slice(0, existingStart)}${managed}${existing.slice(existingEnd + end.length)}`;
}

async function hashText(value: string): Promise<string> {
	const bytes = new TextEncoder().encode(value);
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function courseMarkdown(course: StrataCourse, links: string[], backupDate: string): string {
	return `---\nstratalms: true\ncourse_id: "${course.id}"\nlast_backup: ${backupDate}\n---\n\n# ${course.title}\n\n${textValue(course, 'description') ?? ''}\n\n## Course contents\n\n${links.join('\n')}\n`;
}

function unitMarkdown(course: StrataCourse, unit: StrataUnit, links: string[]): string {
	return `---\nstratalms: true\ncourse_id: "${course.id}"\nunit_id: "${unit.id}"\n---\n\n# ${unit.title}\n\n[[../Course|Back to course]]\n\n## Activities\n\n${links.join('\n')}\n`;
}

function activityMarkdown(instance: string, course: StrataCourse, unit: StrataUnit, activity: StrataActivity, data: JsonObject): string {
	const rawBody = textValue(data, 'content', 'body', 'description', 'text', 'html') ?? 'No activity content was provided by StrataLMS.';
	const body = htmlToMarkdown(rawBody);
	return `---\nstratalms: true\ninstance: "${instance}"\ncourse_id: "${course.id}"\nunit_id: "${unit.id}"\nactivity_id: "${activity.id}"\nactivity_type: ${activity.type ?? 'UNKNOWN'}\norder: ${activity.order}\nlast_backup: ${new Date().toISOString()}\ntags:\n  - stratalms\n---\n\n# ${activity.title}\n\n[[Unit|${unit.title}]] / [[../Course|${course.title}]]\n\n<!-- stratalms:content:start -->\n\n${body}\n\n<!-- stratalms:content:end -->\n\n## My notes\n\n<!-- Add personal annotations below this line. -->\n`;
}

function htmlToMarkdown(value: string): string {
	if (!/<[a-z][\s\S]*>/i.test(value)) return value;
	const document = new DOMParser().parseFromString(value, 'text/html');
	for (const image of Array.from(document.querySelectorAll('img'))) {
		image.replaceWith(document.createTextNode(`![${image.alt || 'Image'}](${image.getAttribute('src') ?? ''})`));
	}
	for (const heading of Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
		const level = Number(heading.tagName.substring(1));
		heading.replaceWith(document.createTextNode(`${'#'.repeat(level)} ${heading.textContent?.trim() ?? ''}`));
	}
	for (const item of Array.from(document.querySelectorAll('li'))) item.replaceWith(document.createTextNode(`- ${item.textContent?.trim() ?? ''}`));
	for (const paragraph of Array.from(document.querySelectorAll('p, div, br'))) paragraph.replaceWith(document.createTextNode(`${paragraph.textContent?.trim() ?? ''}\n\n`));
	return document.body.textContent?.replace(/\n{3,}/g, '\n\n').trim() ?? value;
}

function textValue(value: JsonObject, ...keys: string[]): string | undefined {
	for (const key of keys) if (typeof value[key] === 'string' && value[key]) return value[key];
	return undefined;
}
