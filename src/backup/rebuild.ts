import type { BackupManifest, StrataCourse, StrataUnit } from '../types';
import { textValue } from '../converters/activity';
import { markdownLabel, remoteImageEmbedsAsLinks } from '../converters/markdown';
import { activityMarkdown, addDownloadedVideoEmbed, courseMarkdown, removeDownloadedVideoEmbed, unitMarkdown } from '../converters/notes';
import { cachedActivityImageRewrites, embedDownloadedImages } from '../storage/assets';
import type { OfflineCourse } from '../storage/offline';
import { isActivityNotePath } from '../storage/paths';
import type { VaultStore } from '../storage/vault';
import { activityLink } from './activity-path';
import { mergeActivityHeader, mergeCourseHeader, mergeGeneratedNote } from './merge';

function readObject(value: string | null): Record<string, unknown> | undefined {
	if (!value) return undefined;
	try {
		const data: unknown = JSON.parse(value);
		if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
	} catch { /* An incomplete download may contain invalid JSON. */ }
	return undefined;
}

function savedId(value: unknown): string | undefined {
	if (typeof value !== 'string' && typeof value !== 'number') return undefined;
	const id = String(value);
	return /^[-\w]+$/.test(id) ? id : undefined;
}

function folderTitle(folder: string): string {
	return folder.replace(/^\d+ - /, '');
}

function byPath(a: string, b: string): number {
	return a.localeCompare(b, undefined, { numeric: true });
}

export async function rebuildOfflineCourse(store: VaultStore, backup: OfflineCourse): Promise<{ rebuilt: number; skipped: number; conflicts: number }> {
	const { rootPath: root, courseId, instance } = backup;
	const manifestPath = `${root}/Data/manifest.json`;
	const originalManifest = await store.read(manifestPath);
	const manifest = readObject(originalManifest) as BackupManifest | undefined;
	if (manifest?.schema_version !== 1 || manifest.course_id !== courseId || manifest.instance !== instance
		|| !savedId(courseId) || typeof manifest.last_backup !== 'string' || /[\r\n]/.test(manifest.last_backup)
		|| !manifest.activities || Array.isArray(manifest.activities) || typeof manifest.activities !== 'object'
		|| Object.entries(manifest.activities).some(([id, entry]) => !savedId(id) || !isActivityNotePath(entry?.path))) {
		throw new Error('Cannot read the course manifest. Check Data/manifest.json and try again.');
	}
	const metadata = readObject(await store.read(`${root}/Data/course.json`));
	if (!metadata || savedId(metadata.id) !== courseId) {
		throw new Error('Cannot rebuild this course without its saved Data/course.json.');
	}
	const course: StrataCourse = { ...metadata, id: courseId, title: textValue(metadata, 'title', 'name') ?? backup.title };
	const indexes = manifest.indexes ??= {};
	const unitFolders = manifest.units ? Object.keys(manifest.units) : Object.keys(indexes)
		.filter(path => path.endsWith('/Unit.md')).map(path => path.slice(0, -'/Unit.md'.length));
	const folders = new Set(unitFolders.filter(folder => isActivityNotePath(`${folder}/01 - Activity/index.md`)));
	const entries = Object.entries(manifest.activities).sort(([, a], [, b]) => byPath(a.path, b.path));
	if (!manifest.units) for (const [, entry] of entries) folders.add(entry.path.split('/')[0]!);

	const unitNotes = new Map<string, string | null>();
	for (const folder of folders) unitNotes.set(folder, await store.read(`${root}/${folder}/Unit.md`));
	const unitIds = new Map<string, string>();
	const links = new Map<string, string>();
	let rebuilt = 0;
	let skipped = 0;
	let conflicts = 0;
	const writeNote = async (path: string, existing: string | null, generated: string, content: string, conflict: boolean) => {
		if (conflict) {
			conflicts++;
			await store.write(`${root}/Data/Conflicts/${Date.now()}/${path}`, generated);
		}
		if (existing === content) return;
		const target = `${root}/${path}`;
		if (existing === null) {
			await store.create(target, content);
		} else {
			await store.process(target, current => {
				if (current !== existing) throw new Error(`The note changed during rebuild: ${path}. Try again.`);
				return content;
			});
		}
	};

	for (const [id, entry] of entries) {
		const [folder, activityFolder] = entry.path.split('/') as [string, string];
		const savedUnit = manifest.units?.[folder];
		const data = readObject(await store.read(`${root}/Data/Activities/${id}.json`));
		const title = (data && textValue(data, 'title', 'name')) ?? folderTitle(activityFolder);
		links.set(id, activityLink(root, entry.path, title));
		if (!data || savedId(data.id ?? data.uuid ?? data.activity_id) !== id
			|| (data.course_id != null && savedId(data.course_id) !== courseId)) {
			skipped++;
			continue;
		}
		const legacyUnitId = unitNotes.get(folder)?.match(/^unit_id: "([\w-]+)"$/m)?.[1];
		const unitId = savedId(savedUnit?.id) ?? legacyUnitId ?? savedId(data.unit_id ?? data.unitId) ?? '';
		if (unitId) unitIds.set(folder, unitId);
		const unit: StrataUnit = { id: unitId, title: savedUnit?.title ?? folderTitle(folder), order: Number.parseInt(folder), activities: [] };
		const order = typeof data.order === 'number' && Number.isFinite(data.order) ? data.order : Number.parseInt(activityFolder);
		const activity = { id, title, unitId, order, type: textValue(data, 'type', 'activity_type') };
		const videoDownloaded = !!entry.video_downloaded
			&& (!entry.video_source_hash || entry.video_source_hash === entry.source_hash)
			&& await store.exists(`${root}/Assets/Videos/${id}.mp4`);
		let generated = activityMarkdown(instance, root, `${root}/${folder}`, course, unit, activity, data, true, videoDownloaded);
		if (videoDownloaded) generated = addDownloadedVideoEmbed(generated, id);
		if (entry.assets) {
			const images = await cachedActivityImageRewrites(data, instance, root, store, entry.assets);
			generated = embedDownloadedImages(generated, images, entry.path);
		}
		generated = remoteImageEmbedsAsLinks(generated, instance);
		const existing = await store.read(`${root}/${entry.path}`);
		const merged = await mergeGeneratedNote(existing, generated, entry, undefined,
			entry.video_downloaded ? text => removeDownloadedVideoEmbed(text, id) : undefined);
		const mergedNote = await mergeActivityHeader(merged.content, generated, entry.header_hash);
		await writeNote(entry.path, existing, generated, mergedNote.content, merged.conflict);
		entry.generated_hash = merged.generatedHash;
		entry.header_hash = mergedNote.headerHash;
		const learningUiPath = `${root}/${folder}/${activityFolder}/learning-ui.html`;
		if (typeof data.learning_ui_html === 'string' && data.learning_ui_html && !await store.exists(learningUiPath)) {
			await store.create(learningUiPath, data.learning_ui_html);
		}
		if (!merged.conflict) rebuilt++;
	}

	const writeIndex = async (path: string, existing: string | null, generated: string) => {
		const previous = indexes[path];
		const merged = await mergeGeneratedNote(existing, generated, previous);
		const mergedNote = await mergeCourseHeader(merged.content, generated, previous?.header_hash);
		await writeNote(path, existing, generated, mergedNote.content, merged.conflict);
		indexes[path] = { generated_hash: merged.generatedHash, header_hash: mergedNote.headerHash };
	};
	const courseLinks: string[] = [];
	for (const folder of [...folders].sort(byPath)) {
		const saved = manifest.units?.[folder];
		const title = saved?.title ?? folderTitle(folder);
		courseLinks.push(`- [[${root}/${folder}/Unit|${markdownLabel(title)}]]`);
		const existing = unitNotes.get(folder) ?? null;
		// Older backups only saved the unit description in its Markdown note.
		if (!saved && existing !== null) continue;
		const unit: StrataUnit = {
			id: savedId(saved?.id) ?? unitIds.get(folder) ?? '', title, description: saved?.description,
			order: Number.parseInt(folder), activities: [],
		};
		const ids = saved?.activity_ids ?? entries.filter(([, entry]) => entry.path.startsWith(`${folder}/`)).map(([id]) => id);
		const unitLinks = ids.flatMap(id => links.get(id) ?? []);
		await writeIndex(`${folder}/Unit.md`, existing, unitMarkdown(root, course, unit, unitLinks, instance));
	}
	await writeIndex('Course.md', await store.read(`${root}/Course.md`), courseMarkdown(course, courseLinks, manifest.last_backup, instance));
	await store.process(manifestPath, current => {
		if (current !== originalManifest) throw new Error('The course manifest changed during rebuild. Try again.');
		return JSON.stringify(manifest, null, 2);
	});
	return { rebuilt, skipped, conflicts };
}
