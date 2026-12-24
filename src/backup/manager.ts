
import { activityImageUrls, cachedActivityImageRewrites, downloadActivityImages, embedDownloadedImages } from '../storage/assets';
import { Notice } from 'obsidian';
import type { StrataLMSSettings } from '../settings';
import type { BackupManifest, BackupProgress, BackupResult, UpdatePreview } from '../types';
import type { StrataLMSClient } from '../api/client';
import { activityLink, resolveActivityPath } from './activity-path';
import { hashText, mergeActivityHeader, mergeCourseHeader, mergeGeneratedNote } from './merge';
import { activityMarkdown, addDownloadedVideoEmbed, courseMarkdown, removeDownloadedVideoEmbed, unitMarkdown } from '../converters/notes';
import { markdownLabel, remoteImageEmbedsAsLinks } from '../converters/markdown';
import { textValue } from '../converters/activity';
import { normalizeAssessmentQuestions } from '../api/assessment';
import { downloadLimit } from './queue';
import { instanceFolder, VaultStore } from '../storage/vault';
import { safeName } from '../storage/paths';
import { backupDirectory, isActivityNotePath } from '../storage/paths';
import { redactSensitiveText, sanitizeAssessmentForStorage, sanitizeForStorage } from '../storage/privacy';

type BackupClient = Pick<StrataLMSClient, 'course' | 'tree' | 'activity'>
	& Partial<Pick<StrataLMSClient, 'assessmentQuestions' | 'activityMedia' | 'activityBatch'>>;

export class BackupManager {
	constructor(
		private readonly client: BackupClient,
		private readonly store: VaultStore,
		private readonly settings: StrataLMSSettings,
		private readonly rendererVersion = '1',
	) {}

	async backupCourse(courseId: string, signal?: AbortSignal, onProgress?: (progress: BackupProgress) => void): Promise<BackupResult> {
		return this.run(courseId, signal, undefined, onProgress);
	}

	async previewUpdate(courseId: string, signal?: AbortSignal): Promise<UpdatePreview> {
		const preview: UpdatePreview = { coursePath: '', changes: [], warnings: [], unchanged: 0, resuming: false };
		const result = await this.run(courseId, signal, preview);
		preview.coursePath = result.coursePath;
		return preview;
	}

	async removeActivityImages(rootPath: string, courseId: string, activityId: string): Promise<{ unlinked: number; trashed: number; retained: number }> {
		const root = rootPath.replace(/\\/g, '/').replace(/\/+$/, '');
		const expectedRoot = `${backupDirectory(this.settings.backupDirectory)}/${instanceFolder(this.settings.instanceUrl)}/`;
		const courseFolder = root.startsWith(expectedRoot) ? root.slice(expectedRoot.length) : '';
		if (!courseFolder || courseFolder.includes('/') || safeName(courseFolder, '') !== courseFolder
			|| !/^[\w-]+$/.test(courseId) || !/^[\w-]+$/.test(activityId)) {
			throw new Error('The activity is outside the configured StrataLMS backup.');
		}
		const manifestPath = `${root}/Data/manifest.json`;
		const manifest = await this.readManifest(manifestPath);
		if (!manifest || manifest.instance !== this.settings.instanceUrl || manifest.course_id !== courseId) {
			throw new Error('The course manifest no longer matches this activity.');
		}
		const entry = manifest.activities[activityId];
		if (!entry?.assets || !entry.generated_hash) throw new Error('No safely managed downloaded images were found for this activity.');
		const normalizedAssets = await normalizeAssetKeys(entry.assets) ?? {};
		const normalizedManifestAssets = new Map<string, Record<string, string> | undefined>();
		for (const [id, snapshot] of Object.entries(manifest.activities)) {
			normalizedManifestAssets.set(id, await normalizeAssetKeys(snapshot.assets));
		}
		const sourceText = await this.store.read(`${root}/Data/Activities/${activityId}.json`);
		if (!sourceText) throw new Error('The preserved activity JSON is required to remove downloaded images safely.');
		let source: unknown;
		try { source = JSON.parse(sourceText); } catch { throw new Error('The activity JSON is invalid. Restore it before removing downloaded images.'); }
		if (!isRecord(source) || String(source.id) !== activityId) throw new Error('The activity JSON does not match this activity.');
		const pathToUrl = new Map<string, string>();
		for (const raw of activityImageUrls(source)) {
			let url: URL;
			try { url = new URL(raw, manifest.instance); } catch { continue; }
			if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
			const key = await hashText(redactSensitiveText(url.href));
			const path = normalizedAssets[key] ?? normalizedAssets[url.href];
			if (path) pathToUrl.set(path, redactSensitiveText(url.href));
		}
		if (!pathToUrl.size) throw new Error('No downloaded image URLs match the activity JSON.');
		const notePath = `${root}/${entry.path}`;
		const originalNote = await this.store.read(notePath);
		if (!originalNote || !originalNote.includes(`activity_id: "${activityId}"`)) {
			throw new Error('The activity note no longer matches its course manifest.');
		}
		const start = '<!-- stratalms:content:start -->';
		const end = '<!-- stratalms:content:end -->';
		const from = originalNote.indexOf(start);
		const to = originalNote.indexOf(end, from + start.length);
		if (from < 0 || to < 0 || from !== originalNote.lastIndexOf(start) || to !== originalNote.lastIndexOf(end)) {
			throw new Error('The activity note has ambiguous imported-content markers. Resolve the note before removing images.');
		}
		const regionEnd = to + end.length;
		const region = originalNote.slice(from, regionEnd);
		if (await hashText(region) !== entry.generated_hash) {
			throw new Error('The imported content has local edits. Resolve the update conflict before removing images.');
		}
		const unlinkedPaths = new Set<string>();
		const nextRegion = region.replace(/!\[\[(?:\.\.\/)?Assets\/([^|\]]+)(?:\|([^\]]*))?\]\]/g, (embed, name: string, alias?: string) => {
			const path = `Assets/${name}`;
			const url = pathToUrl.get(path);
			if (!url) return embed;
			unlinkedPaths.add(path);
			const label = (alias || 'Image').replace(/[\r\n\]]/g, ' ').replace(/\[/g, '\\[').trim() || 'Image';
			return `[${label}](<${url}>)`;
		});
		if (!unlinkedPaths.size) throw new Error('No local image embeds were found in the imported activity content.');
		const nextNote = originalNote.slice(0, from) + nextRegion + originalNote.slice(regionEnd);
		const nextHash = await hashText(nextRegion);
		await this.store.process(notePath, current => {
			if (current !== originalNote) throw new Error('The activity note changed during image removal. Try again.');
			return nextNote;
		});
		const removedAssets = Object.entries(normalizedAssets).filter(([, path]) => unlinkedPaths.has(path));
		try {
			await this.store.process(manifestPath, current => {
				const latest = JSON.parse(current) as BackupManifest;
				const latestEntry = latest.activities?.[activityId];
				if (latest.course_id !== courseId || latest.instance !== this.settings.instanceUrl || !latestEntry
					|| latestEntry.generated_hash !== entry.generated_hash
					|| JSON.stringify(latestEntry.assets) !== JSON.stringify(entry.assets)) {
					throw new Error('The course manifest changed during image removal. Try again.');
				}
				for (const [id, snapshot] of Object.entries(manifest.activities)) {
					const latestActivity = latest.activities?.[id];
					if (!latestActivity || JSON.stringify(latestActivity.assets) !== JSON.stringify(snapshot.assets)) {
						throw new Error('The course manifest changed during image removal. Try again.');
					}
					latestActivity.assets = normalizedManifestAssets.get(id);
				}
				const remaining = Object.fromEntries(Object.entries(latestEntry.assets ?? {}).filter(([, path]) => !unlinkedPaths.has(path)));
				if (Object.keys(remaining).length) latestEntry.assets = remaining;
				else { delete latestEntry.assets; delete latestEntry.assets_source_hash; }
				latestEntry.generated_hash = nextHash;
				return JSON.stringify(latest, null, 2);
			});
		} catch (error) {
			await this.store.process(notePath, current => current === nextNote ? originalNote : current).catch(() => {});
			throw error;
		}
		const filenames = new Set([...unlinkedPaths].map(path => path.slice('Assets/'.length)));
		const references = new Set<string>();
		const referencesAsset = (content: string, name: string) => {
			const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			const wikiLink = new RegExp(`!?\\[\\[(?:[^\\]]*\\/)?${escaped}(?:\\|[^\\]]*)?\\]\\]`);
			const markdownLink = new RegExp(`\\]\\(<?[^):]*${escaped}(?:[?#][^)]*)?>?(?:\\s+["'][^"']*["'])?\\)`);
			return wikiLink.test(content) || markdownLink.test(content);
		};
		if (filenames.size) {
			for (const name of filenames) if (referencesAsset(nextNote, name)) references.add(name);
			for (const file of this.store.vault.getMarkdownFiles()) {
				if (file.path === notePath) continue;
				const content = await this.store.vault.cachedRead(file);
				for (const name of filenames) if (referencesAsset(content, name)) references.add(name);
			}
		}
		let trashed = 0;
		for (const path of new Set(removedAssets.map(([, assetPath]) => assetPath))) {
			const name = path.slice('Assets/'.length);
			if (references.has(name)) continue;
			if (await this.store.trash(`${root}/${path}`)) trashed++;
		}
		return { unlinked: unlinkedPaths.size, trashed, retained: references.size };
	}

	private async fetchActivities(courseId: string, ids: string[], limit: number, signal: AbortSignal | undefined, revisions: Map<string, string>): Promise<Map<string, PromiseSettledResult<Record<string, unknown>>>> {
		const fetched = new Map<string, PromiseSettledResult<Record<string, unknown>>>();
		try {
			const batch = await this.client.activityBatch?.(courseId, ids, signal, revisions);
			for (const [id, value] of batch ?? []) fetched.set(id, { status: 'fulfilled', value });
		} catch (reason) {
			for (const id of ids) fetched.set(id, { status: 'rejected', reason });
			return fetched;
		}
		const missing = ids.filter(id => !fetched.has(id));
		for (let start = 0; start < missing.length && !signal?.aborted; start += limit) {
			const group = missing.slice(start, start + limit);
			const responses = await Promise.allSettled(group.map(async id => this.client.activity(courseId, id, signal)));
			group.forEach((id, index) => {
				const response = responses[index];
				if (response) fetched.set(id, response);
			});
		}
		return fetched;
	}

	private async hasSavedActivityFiles(root: string, id: string, entry: BackupManifest['activities'][string] | undefined): Promise<boolean> {
		if (entry?.status !== 'complete' || !this.store.exists || !await this.store.exists(`${root}/${entry.path}`)) return false;
		if (this.settings.preserveActivityJson && !await this.store.exists(`${root}/Data/Activities/${id}.json`)) return false;
		return !entry.learning_ui_saved || await this.store.exists(`${root}/${entry.path.replace(/\/index\.md$/, '/learning-ui.html')}`);
	}

	private async run(courseId: string, signal?: AbortSignal, preview?: UpdatePreview, onProgress?: (progress: BackupProgress) => void): Promise<BackupResult> {
		const directory = backupDirectory(this.settings.backupDirectory);
		const course = await this.client.course(courseId, signal);
		const tree = await this.client.tree(courseId, signal);
		const courseBase = `${directory}/${instanceFolder(this.settings.instanceUrl)}/${safeName(course.title, `Course ${courseId}`)}`;
		let root = courseBase;
		let manifestPath = `${root}/Data/manifest.json`;
		let previous: BackupManifest | null = null;
		let foundSafeRoot = false;
		const courseSuffix = safeName(courseId, 'course');
		for (let attempt = 0; attempt < 1000; attempt++) {
			root = attempt === 0 ? courseBase : `${courseBase} (${courseSuffix}${attempt === 1 ? '' : `-${attempt}`})`;
			manifestPath = `${root}/Data/manifest.json`;
			previous = await this.readManifest(manifestPath);
			if (previous?.course_id === courseId && previous.instance === this.settings.instanceUrl) { foundSafeRoot = true; break; }
			const rootOccupied = this.store.hasEntry
				? await this.store.hasEntry(root)
				: !!(await this.store.read(`${root}/Course.md`)) || !!(await this.store.read(`${root}/Data/course.json`));
			if (!previous && !rootOccupied) { foundSafeRoot = true; break; }
			previous = null;
		}
		if (!foundSafeRoot) {
			throw new Error('Could not find a safe folder for this course backup. Rename the conflicting folder and try again.');
		}
		if (previous) {
			for (const entry of Object.values(previous.activities)) entry.assets = await normalizeAssetKeys(entry.assets);
		}
		const treeHash = await hashText(JSON.stringify([tree, this.settings.preserveActivityJson, this.settings.autoDownloadImages, this.rendererVersion]));
		const resumableRun = !preview && previous?.pending_run?.tree_hash === treeHash ? previous.pending_run : undefined;
		const run = resumableRun ?? { id: crypto.randomUUID(), tree_hash: treeHash };
		if (preview) preview.resuming = !!previous?.pending_run;
		const manifest: BackupManifest = {
			schema_version: 1, instance: this.settings.instanceUrl, course_id: courseId,
			last_backup: new Date().toISOString(), activities: { ...previous?.activities },
			indexes: { ...previous?.indexes }, pending_run: run,
		};
		const checkpoint = async () => { if (!preview) await this.store.write(manifestPath, JSON.stringify(manifest, null, 2)); };
		if (!preview) {
			await this.store.write(`${root}/Data/course.json`, JSON.stringify(sanitizeForStorage(course), null, 2));
			await this.store.ensureFolder(`${root}/Personal Notes`);
			await this.store.ensureFolder(`${root}/Assets`);
		}
		await checkpoint();
		const completed: string[] = [];
		const failed: { id: string; error: string }[] = [];
		const assessmentFailures: { activity_id: string; error: string }[] = [];
		const skipped: string[] = [];
		const totalActivities = tree.units.reduce((total, unit) => total + unit.activities.length, 0);
		let processedActivities = 0;
		const reportProgress = () => {
			try {
				onProgress?.({ courseTitle: course.title, processed: processedActivities, total: totalActivities, failed: failed.length });
			} catch { /* Progress display failures must not interrupt a backup. */ }
		};
		if (onProgress) reportProgress();
		const assetFailures: { activity_id: string; url: string; error: string }[] = [];
		let conflicts = 0;
		const owners = new Map(Object.entries(manifest.activities).map(([id, item]) => [item.path.toLowerCase(), id]));
		const writeGenerated = async (path: string, generated: string) => {
			const old = await this.store.read(`${root}/${path}`);
			const merged = await mergeGeneratedNote(old, generated, previous?.indexes?.[path]);
			const note = await mergeCourseHeader(merged.content, generated, previous?.indexes?.[path]?.header_hash);
			if (merged.conflict) {
				conflicts++;
				if (preview) preview.changes.push({ action: 'Conflict', path });
				else await this.store.write(`${root}/Data/Conflicts/${Date.now()}/${path}`, generated);
			}
			if (note.content !== old) {
				if (preview) preview.changes.push({ action: old === null ? 'Create' : 'Update', path });
				else await this.store.write(`${root}/${path}`, note.content);
			}
			if (!preview) manifest.indexes![path] = { generated_hash: merged.generatedHash, header_hash: note.headerHash };
		};
		for (const [ui, unit] of tree.units.entries()) {
			if (signal?.aborted) throw new Error('Backup cancelled.');
			const unitFolder = `${String(ui + 1).padStart(2, '0')} - ${safeName(unit.title, 'Unit')}`;
			const unitRoot = `${root}/${unitFolder}`;
			if (!preview) await this.store.ensureFolder(unitRoot);
			const links: string[] = [];
			const sorted = unit.activities.slice().sort((a, b) => a.order - b.order);
			const backupContext = await hashText(JSON.stringify([
				this.rendererVersion, root, course.title, unit.id, unit.title, unitRoot, this.settings.preserveActivityJson,
				sorted.map(item => [item.id, item.title, item.type, item.order]),
			]));
			const limit = this.settings.concurrentDownloads === undefined ? 1 : downloadLimit(this.settings.concurrentDownloads);
			const batchSize = this.client.activityBatch ? 20 : limit;
			let fetched = new Map<string, PromiseSettledResult<Record<string, unknown>>>();
			for (const [ai, activity] of sorted.entries()) {
				if (ai % batchSize === 0) {
					const ids: string[] = [];
					const revisions = new Map<string, string>();
					for (const item of sorted.slice(ai, ai + batchSize)) {
						const saved = previous?.activities[item.id];
						const localFilesPresent = saved?.run_id === run.id || saved?.backup_context === backupContext
							? await this.hasSavedActivityFiles(root, item.id, saved) : false;
						if (localFilesPresent && saved?.run_id === run.id) continue;
						ids.push(item.id);
						if (localFilesPresent && !this.settings.autoDownloadImages && !saved?.video_downloaded
							&& saved?.backup_context === backupContext && typeof saved.backup_revision === 'string'
							&& /^[a-f0-9]{64}$/.test(saved.backup_revision)) {
							revisions.set(item.id, saved.backup_revision);
						}
					}
					fetched = ids.length ? await this.fetchActivities(courseId, ids, limit, signal, revisions) : new Map<string, PromiseSettledResult<Record<string, unknown>>>();
				}
				if (signal?.aborted) { await checkpoint(); throw new Error('Backup cancelled. Back up the course again to resume.'); }
				const id = activity.id;
				const old = previous?.activities[id];
				const preferred = `${unitFolder}/${String(ai + 1).padStart(2, '0')} - ${safeName(activity.title, 'Activity')}/index.md`;
				const path = await resolveActivityPath(this.store, root, preferred, id, old?.path, owners);
				owners.set(path.toLowerCase(), id);
				const link = activityLink(root, path, activity.title);
				links.push(link);
				try {
					if (old?.run_id === run.id && old.path === path && await this.hasSavedActivityFiles(root, id, old)) {
						skipped.push(id);
						processedActivities++;
						reportProgress();
						continue;
					}
					const response = fetched.get(id);
					if (response?.status === 'rejected') throw response.reason;
					const batchData = response?.value;
					if (batchData?.not_modified === true && old?.path === path && old.backup_revision === batchData.backup_revision
						&& await this.hasSavedActivityFiles(root, id, old)) {
						skipped.push(id);
						processedActivities++;
						reportProgress();
						continue;
					}
					let data = batchData && batchData.not_modified !== true ? batchData : await this.client.activity(courseId, id, signal);
					const { backup_revision: revision, assessment_question_bank: bundledQuestions, ...activityData } = data;
					const backupRevision = typeof revision === 'string' && /^[a-f0-9]{64}$/.test(revision) ? revision : undefined;
					if (backupRevision) data = activityData;
					if (this.settings.autoDownloadImages && this.client.activityMedia && hasSlideImageUrls(data)) {
						try {
							data = mergeResolvedSlideImages(data, await this.client.activityMedia(courseId, id, signal));
						} catch {
							if (signal?.aborted) throw new Error('Backup cancelled. Back up the course again to resume.');
							/* Keep raw media URLs; the asset downloader will report any inaccessible images. */
						}
					}
					const activityType = (activity.type ?? textValue(data, 'type', 'activity_type') ?? '').toUpperCase();
					if (activityType === 'ASSESSMENT') {
						data = sanitizeAssessmentForStorage(data) as Record<string, unknown>;
						delete data.assessment_question_bank;
						try {
							if (backupRevision && Array.isArray(bundledQuestions)) {
								data = { ...data, assessment_question_bank: normalizeAssessmentQuestions(bundledQuestions) };
							} else {
								if (!this.client.assessmentQuestions) throw new Error('Question backup endpoint is unavailable.');
								const bank = await this.client.assessmentQuestions(courseId, id, signal);
								data = { ...data, assessment_question_bank: normalizeAssessmentQuestions(bank.questions) };
							}
						} catch (error) {
							if (signal?.aborted) throw new Error('Backup cancelled. Back up the course again to resume.');
							const message = error instanceof Error ? error.message : 'Question bank unavailable.';
							assessmentFailures.push({ activity_id: id, error: message });
							if (preview) preview.warnings.push(`Assessment ${id}: ${message}`);
							if (this.settings.preserveActivityJson) {
								const saved = await this.readSavedAssessmentQuestions(root, id);
								if (saved.length) data = { ...data, assessment_question_bank: saved };
							}
						}
					}
					const safeData = sanitizeForStorage(data) as Record<string, unknown>;
					const sourceHash = await hashText(JSON.stringify(safeData));
					if (this.settings.preserveActivityJson) {
						const jsonPath = `${root}/Data/Activities/${id}.json`;
						const json = JSON.stringify(safeData, null, 2);
						if (await this.store.read(jsonPath) !== json) {
							if (preview) preview.changes.push({ action: old ? 'Update' : 'Create', path: `Data/Activities/${id}.json` });
							else await this.store.write(jsonPath, json);
						}
					}
					const videoPath = `${root}/Assets/Videos/${id}.mp4`;
					const videoFileExists = !!this.store.exists && await this.store.exists(videoPath);
					const oldVideoSourceHash = old?.video_source_hash ?? (old?.video_downloaded ? old.source_hash : undefined);
					const staleVideo = videoFileExists && !!old?.video_downloaded && !!oldVideoSourceHash && oldVideoSourceHash !== sourceHash;
					const videoDownloaded = videoFileExists && !staleVideo && !!old?.video_downloaded;
					let generated = activityMarkdown(this.settings.instanceUrl, root, unitRoot, course, unit, activity, safeData, this.settings.preserveActivityJson, videoDownloaded);
					if (videoDownloaded) {
						generated = addDownloadedVideoEmbed(generated, id);
					}
					let assets = old?.assets;
					let assetsSourceHash = old?.assets_source_hash;
					if (preview && old?.assets_source_hash === sourceHash && old.assets) {
						const cachedImages = await cachedActivityImageRewrites(data, this.settings.instanceUrl, root, this.store, old.assets);
							generated = embedDownloadedImages(generated, cachedImages, path);
					}
					if (!preview && this.settings.autoDownloadImages) {
						try {
							const cachedAssets = old?.assets_source_hash === sourceHash ? old.assets : undefined;
							const images = await downloadActivityImages(data, this.settings.instanceUrl, root, this.store.vault, this.store, (url, error) => assetFailures.push({ activity_id: id, url, error }), cachedAssets, old?.assets);
							generated = embedDownloadedImages(generated, images.rewrites, path);
							assets = images.assets;
							assetsSourceHash = images.fallbackUsed ? old?.assets_source_hash : sourceHash;
						} catch { /* Keep image URLs in the readable note if a download fails. */ }
					}
					generated = remoteImageEmbedsAsLinks(generated, this.settings.instanceUrl);
					const learningUiPath = path.replace(/\/index\.md$/, '/learning-ui.html');
					const learningUiHtml = typeof safeData.learning_ui_html === 'string' ? safeData.learning_ui_html : '';
					const existingLearningUi = await this.store.read(`${root}/${learningUiPath}`);
					if (preview && learningUiHtml && existingLearningUi !== learningUiHtml) {
						preview.changes.push({ action: existingLearningUi ? 'Update' : 'Create', path: learningUiPath });
					}
					const oldPath = old ? `${root}/${old.path}` : `${root}/${path}`;
					const existing = await this.store.read(old && old.path !== path ? oldPath : `${root}/${path}`);
					if (old && old.path !== path) {
						if (preview) preview.changes.push({ action: 'Move', path: old.path, detail: path });
						else await this.store.move(oldPath, `${root}/${path}`);
					}
					const merged = await mergeGeneratedNote(existing, generated, old, sourceHash,
						old?.video_downloaded ? text => removeDownloadedVideoEmbed(text, id) : undefined);
					if (preview && staleVideo) preview.warnings.push(merged.conflict
						? `Activity ${id}: the cached video is outdated; a local note conflict prevents automatic replacement.`
						: `Activity ${id}: downloaded video is outdated and will be archived.`);
					if (merged.conflict) {
						conflicts++;
						if (preview) preview.changes.push({ action: 'Conflict', path });
						else await this.store.write(`${root}/Data/Conflicts/${id}-${Date.now()}.md`, `# Conflict for ${markdownLabel(activity.title)}\n\n## Local copy\n\n${existing}\n\n## New copy\n\n${generated}`);
					}
					const note = await mergeActivityHeader(merged.content, generated, old?.header_hash);
					if (preview) { if (existing !== note.content) preview.changes.push({ action: existing ? 'Update' : 'Create', path }); }
					let staleVideoArchivePath: string | undefined;
					if (!preview && staleVideo && !merged.conflict) {
						staleVideoArchivePath = `${root}/Assets/Videos/Archive/${id}-${Date.now()}.mp4`;
						await this.store.move(videoPath, staleVideoArchivePath);
						if (this.store.exists && !await this.store.exists(staleVideoArchivePath)) {
							throw new Error('Could not archive the outdated video. The existing note and video were preserved.');
						}
					}
					try {
						if (!preview && existing !== note.content) await this.store.write(`${root}/${path}`, note.content);
						if (!preview && learningUiHtml && existingLearningUi !== learningUiHtml) await this.store.write(`${root}/${learningUiPath}`, learningUiHtml);
					} catch (error) {
						if (staleVideoArchivePath) await this.store.move(staleVideoArchivePath, videoPath).catch(() => {});
						throw error;
					}
					const keepConflictedVideo = staleVideo && merged.conflict;
					manifest.activities[id] = {
						path, status: 'complete', run_id: run.id, source_hash: sourceHash,
						generated_hash: merged.generatedHash, header_hash: note.headerHash, assets,
						backup_revision: !merged.conflict && !this.settings.autoDownloadImages ? backupRevision : undefined,
						backup_context: backupContext,
						learning_ui_saved: !!learningUiHtml,
						assets_source_hash: assetsSourceHash,
						video_downloaded: videoDownloaded || !!keepConflictedVideo,
						video_source_hash: videoDownloaded ? (oldVideoSourceHash ?? sourceHash) : keepConflictedVideo ? oldVideoSourceHash : undefined,
					};
					if (!preview && existing === note.content && old?.source_hash === sourceHash) skipped.push(id);
					else completed.push(id);
					await checkpoint();
					processedActivities++;
					reportProgress();
				} catch (error) {
					if (signal?.aborted) {
						await checkpoint();
						throw new Error('Backup cancelled. Back up the course again to resume.');
					}
					const message = error instanceof Error ? error.message : 'Unknown error';
					failed.push({ id, error: message });
					if (preview && old?.path !== path) {
						preview.changes = preview.changes.filter(change => !(change.action === 'Move' && change.path === old?.path && change.detail === path));
					}
					if (preview) preview.changes.push({ action: 'Failed', path, detail: message });
					const previousPath = old?.path && await this.store.read(`${root}/${old.path}`) !== null ? old.path : path;
					if (links.length) links[links.length - 1] = activityLink(root, previousPath, activity.title);
					manifest.activities[id] = { ...old, path: previousPath, status: 'failed', error: message };
					processedActivities++;
					reportProgress();
				}
			}
			await writeGenerated(`${unitFolder}/Unit.md`, unitMarkdown(root, course, unit, links, this.settings.instanceUrl));
		}
		const current = new Set(tree.units.flatMap(unit => unit.activities.map(item => item.id)));
		for (const [id, old] of Object.entries(previous?.activities ?? {})) {
			if (current.has(id)) continue;
			if (this.settings.archiveRemovedActivities) {
				if (preview) preview.changes.push({ action: 'Archive', path: old.path });
				else await this.store.move(`${root}/${old.path}`, `${root}/Archive/${Date.now()}/${old.path}`);
				delete manifest.activities[id];
			} else if (preview) preview.changes.push({ action: 'Retain', path: old.path });
		}
		const courseLinks = tree.units.map((unit, i) => `- [[${root}/${String(i + 1).padStart(2, '0')} - ${safeName(unit.title, 'Unit')}/Unit|${markdownLabel(unit.title)}]]`);
		await writeGenerated('Course.md', courseMarkdown(course, courseLinks, manifest.last_backup, this.settings.instanceUrl));
		if (preview) { preview.unchanged = skipped.length; return { completed: completed.length, failed: failed.length, coursePath: root, conflicts }; }
		delete manifest.pending_run;
		await checkpoint();
		await this.store.write(`${root}/Data/backup-report.json`, JSON.stringify({ course_id: courseId, completed, skipped, failed, asset_failures: assetFailures, assessment_failures: assessmentFailures, conflicts }, null, 2));
		new Notice(`Backed up ${course.title}: ${completed.length} activities, ${failed.length} failed.`);
		return { completed: completed.length, failed: failed.length, coursePath: root, conflicts };
	}

	private async readManifest(path: string): Promise<BackupManifest | null> {
		const value = await this.store.read(path);
		if (!value) return null;
		try {
			const result = JSON.parse(value) as BackupManifest;
			if (result.schema_version === 1 && result.activities && Object.values(result.activities).every(item =>
				isActivityNotePath(item.path) && (!item.assets || Object.entries(item.assets).every(([key, path]) =>
					(/^(?:sha256:)?[a-f0-9]{64}$/i.test(key) || isLegacyAssetUrl(key))
					&& /^Assets\/[\w.-]+\.(?:png|jpg|gif|webp)$/.test(path))))) return result;
		} catch { /* malformed data */ }
		throw new Error('Cannot read the course manifest. Restore Data/manifest.json and try again.');
	}

	private async readSavedAssessmentQuestions(root: string, activityId: string) {
		const value = await this.store.read(`${root}/Data/Activities/${activityId}.json`);
		if (!value) return [];
		try {
			const source: unknown = JSON.parse(value);
			if (!source || typeof source !== 'object' || Array.isArray(source)) return [];
			const record = source as Record<string, unknown>;
			if (String(record.id) !== activityId || !Array.isArray(record.assessment_question_bank)) return [];
			return normalizeAssessmentQuestions(record.assessment_question_bank);
		} catch { return []; }
	}
}

function hasSlideImageUrls(data: Record<string, unknown>): boolean {
	return Array.isArray(data.slides) && data.slides.some((slide: unknown) => isRecord(slide)
		&& typeof slide.image_url === 'string' && !!slide.image_url);
}

function mergeResolvedSlideImages(backup: Record<string, unknown>, media: Record<string, unknown>): Record<string, unknown> {
	if (!Array.isArray(backup.slides) || !Array.isArray(media.slides)) return backup;
	const resolvedById = new Map<string, string>();
	for (const slide of media.slides as unknown[]) {
		if (isRecord(slide) && (typeof slide.id === 'string' || typeof slide.id === 'number')
			&& typeof slide.image_url === 'string') resolvedById.set(String(slide.id), slide.image_url);
	}
	if (!resolvedById.size) return backup;
	return {
		...backup,
		slides: (backup.slides as unknown[]).map((slide: unknown) => {
			if (!isRecord(slide)) return slide;
			const id = typeof slide.id === 'string' || typeof slide.id === 'number' ? String(slide.id) : '';
			const resolved = resolvedById.get(id);
			return resolved ? { ...slide, image_url: resolved } : slide;
		}),
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isLegacyAssetUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
	} catch { return false; }
}

async function normalizeAssetKeys(assets?: Record<string, string>): Promise<Record<string, string> | undefined> {
	if (!assets) return undefined;
	const normalized: Record<string, string> = {};
	for (const [key, path] of Object.entries(assets)) if (!isLegacyAssetUrl(key)) normalized[key] = path;
	for (const [key, path] of Object.entries(assets)) {
		if (!isLegacyAssetUrl(key)) continue;
		const normalizedKey = await hashText(redactSensitiveText(key));
		if (!(normalizedKey in normalized)) normalized[normalizedKey] = path;
	}
	return normalized;
}
