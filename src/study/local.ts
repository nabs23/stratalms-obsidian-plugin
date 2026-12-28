import { TFile, TFolder, type App } from 'obsidian';
import { isActivityNotePath } from '../storage/paths';
import { normalizeDeck } from './deck';
import { normalizeAssessmentQuestions } from '../api/assessment';
import { activityBody } from '../converters/activity';
import { markdownLabel, remoteImageEmbedsAsLinks } from '../converters/markdown';
import type { JsonObject } from '../types';

export async function readLocalArticle(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) throw new Error('This note is not in the StrataLMS activity backup layout.');
	const meta = app.metadataCache.getFileCache(note)?.frontmatter;
	const noteText = await app.vault.cachedRead(note);
	const rawFrontmatter = noteText.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? '';
	const rawValue = (key: string): string | undefined => rawFrontmatter.match(new RegExp(`^${key}:\\s*(.*?)\\s*$`, 'm'))?.[1];
	const parseScalar = (value: unknown): string | undefined => {
		if (typeof value !== 'string') return typeof value === 'number' ? String(value) : undefined;
		const trimmed = value.trim();
		if (trimmed.startsWith('"')) {
			try { const parsed: unknown = JSON.parse(trimmed); if (typeof parsed === 'string') return parsed; } catch { /* Use the plain scalar below. */ }
		}
		return trimmed.replace(/^['"]|['"]$/g, '');
	};
	const id = parseScalar(meta?.activity_id ?? rawValue('activity_id'));
	const instance = parseScalar(meta?.instance ?? rawValue('instance'));
	const activityType = parseScalar(meta?.activity_type ?? rawValue('activity_type'))?.toUpperCase();
	const isStrataNote = meta?.stratalms === true || rawValue('stratalms')?.trim() === 'true';
	if (!isStrataNote || activityType !== 'ARTICLE' || !id || !/^[\w-]+$/.test(id) || !instance) {
		throw new Error('Article metadata is missing or invalid. Regenerate the course backup.');
	}
	const file = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
	if (!(file instanceof TFile)) throw new Error(`Activity JSON for ${id} is missing. Enable Preserve activity JSON and update the course.`);
	let data: JsonObject;
	try { data = JSON.parse(await app.vault.cachedRead(file)) as JsonObject; }
	catch { throw new Error(`Activity JSON for ${id} is invalid.`); }
	if (!data || String(data.id) !== id) throw new Error('Saved activity JSON does not match this article. Update the course backup.');
	const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : String(meta?.title ?? note.basename);
	const body = remoteImageEmbedsAsLinks(`# ${markdownLabel(title)}\n\n${activityBody(data, instance, 'ARTICLE')}`, instance);
	return { body, title, activityId: id, dataFolder: `${root.path}/Data` };
}

export async function readLocalDeck(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) throw new Error('This note is not in the StrataLMS activity backup layout.');
	const rawMeta: unknown = app.metadataCache.getFileCache(note)?.frontmatter;
	if (!rawMeta || typeof rawMeta !== 'object') throw new Error('Activity metadata is missing from this note. Regenerate the course backup.');
	const meta = rawMeta as Record<string, unknown>;
	const id = meta.activity_id;
	if (meta.stratalms !== true || typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('Activity ID is missing or invalid in this note. Regenerate the course backup.');
	const file = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
	if (!(file instanceof TFile)) throw new Error(`Activity JSON was not saved at Data/Activities/${id}.json. Enable Preserve activity JSON and update the course.`);
	let data: JsonObject | null;
	try { data = JSON.parse(await app.vault.cachedRead(file)) as JsonObject | null; }
	catch { throw new Error(`Activity JSON at Data/Activities/${id}.json is invalid.`); }
	if (!data || String(data.id) !== id) throw new Error('Saved activity JSON does not match this activity. Update the course backup.');
	if (!Array.isArray(data.ai_flashcards)) throw new Error('No ai_flashcards field was found in the saved activity JSON. Update the course backup.');
	const cards = normalizeDeck(data.ai_flashcards);
	if (cards.length) return { cards, title: note.basename, activityId: id, dataFolder: `${root.path}/Data` };
	throw new Error(`ai_flashcards is present (${data.ai_flashcards.length} entries), but none have a usable question/front and answer/back. Check the saved card shape.`);
}

export async function recordReview(app: App, folder: string, activityId: string, cardId: string, rating: string) {
	const path = `${folder}/Reviews-${activityId}.jsonl`;
	const line = JSON.stringify({ card_id: cardId, rating, reviewed_at: new Date().toISOString() }) + '\n';
	let file = app.vault.getAbstractFileByPath(path);
	if (!file) {
		try { await app.vault.create(path, line); return; } catch (error) {
			file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) throw error;
		}
	}
	if (!(file instanceof TFile)) throw new Error('The flashcard review history path is occupied by a folder.');
	await app.vault.process(file, previous => previous + line);
}

export async function lastReview(app: App, folder: string, activityId: string): Promise<string | undefined> {
	return (await readReviewState(app, folder, activityId)).lastCardId;
}

export async function readReviewState(app: App, folder: string, activityId: string): Promise<{ lastCardId?: string; ratings: Map<string, string> }> {
	const file = app.vault.getAbstractFileByPath(`${folder}/Reviews-${activityId}.jsonl`);
	if (!(file instanceof TFile)) return { ratings: new Map() };
	const state: { lastCardId?: string; ratings: Map<string, string> } = { ratings: new Map() };
	for (const line of (await app.vault.cachedRead(file)).split(/\r?\n/)) {
		if (!line.trim()) continue;
		try {
			const event = JSON.parse(line) as { card_id?: unknown; rating?: unknown } | null;
			if (typeof event?.card_id !== 'string' || typeof event.rating !== 'string') continue;
			state.lastCardId = event.card_id;
			state.ratings.set(event.card_id, event.rating);
		} catch { /* Ignore malformed history lines and keep the remaining progress. */ }
	}
	return state;
}

export async function readLocalPractice(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) return;
	const rawMeta: unknown = app.metadataCache.getFileCache(note)?.frontmatter;
	if (!rawMeta || typeof rawMeta !== 'object') return;
	const meta = rawMeta as Record<string, unknown>;
	const id = meta.activity_id;
	if (meta?.stratalms !== true || typeof id !== 'string' || !/^[\w-]+$/.test(id)) return;
	const file = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
	if (!(file instanceof TFile)) return;
	const data = JSON.parse(await app.vault.cachedRead(file)) as JsonObject | null;
	if (!data || String(data.id) !== id) return;
	const { normalizePractice } = await import('./practice');
	const selfCheckQuestions = normalizePractice(data.self_check_questions);
	const questions = selfCheckQuestions.length ? selfCheckQuestions : normalizePractice(data.assessment_question_bank);
	const timeLimit = Number(data.assessment_time_limit_in_minutes);
	const timeLimitSeconds = Number.isFinite(timeLimit) && timeLimit > 0 ? Math.floor(timeLimit * 60) : undefined;
	return questions.length ? { questions, title: note.basename, activityId: id, dataFolder: `${root.path}/Data`, timeLimitSeconds } : undefined;
}

export async function readLocalAssessment(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root) throw new Error('Open an assessment activity from a course backup.');
	const frontmatter = app.metadataCache.getFileCache(note)?.frontmatter;
	const activityId = String(frontmatter?.activity_id ?? '');
	const dataFolder = `${root.path}/Data`;
	const file = /^[\w-]+$/.test(activityId)
		? app.vault.getAbstractFileByPath(`${dataFolder}/Activities/${activityId}.json`)
		: undefined;
	if (!(file instanceof TFile)) {
		throw new Error('Enable preserve activity JSON and update the course backup to load this assessment.');
	}
	let data: unknown;
	try { data = JSON.parse(await app.vault.cachedRead(file)); }
	catch { throw new Error('The saved assessment data is invalid.'); }
	if (!isRecord(data) || !Array.isArray(data.assessment_question_bank)) {
		throw new Error('No question bank was saved. Update the course backup while connected.');
	}
	const questions = normalizeAssessmentQuestions(data.assessment_question_bank);
	if (!questions.length) throw new Error('This assessment has no questions.');
	const timeLimit = Number(data.assessment_time_limit_in_minutes);
	const title = String(frontmatter?.title ?? data.title ?? 'Assessment');
	return { questions, title, activityId, dataFolder, timeLimit: Number.isFinite(timeLimit) && timeLimit > 0 ? timeLimit : undefined };
}

async function appendPracticeEvent(app: App, folder: string, activityId: string, event: Record<string, unknown>) {
	const path = `${folder}/Attempts-${activityId}.jsonl`;
	const line = JSON.stringify({ ...event, attempted_at: new Date().toISOString(), mode: 'offline-practice' }) + '\n';
	let file = app.vault.getAbstractFileByPath(path);
	if (!file) {
		try { await app.vault.create(path, line); return; } catch (error) {
			file = app.vault.getAbstractFileByPath(path);
			if (!(file instanceof TFile)) throw error;
		}
	}
	if (!(file instanceof TFile)) throw new Error('The practice history path is occupied by a folder.');
	await app.vault.process(file, previous => previous + line);
}

export async function recordAttempt(app: App, folder: string, activityId: string, result: { question_id: string; selected: number; correct?: boolean }) {
	await appendPracticeEvent(app, folder, activityId, { event: 'answer', ...result });
}

export async function recordPracticeSession(app: App, folder: string, activityId: string, result: { question_count: number; scored_count: number; correct_count: number; timed_out?: boolean }) {
	await appendPracticeEvent(app, folder, activityId, { event: 'session', ...result });
}

export async function readLocalMindmap(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) return;
	const meta = app.metadataCache.getFileCache(note)?.frontmatter;
	const id = meta?.activity_id as unknown;
	if (meta?.stratalms !== true || typeof id !== 'string' || !/^[\w-]+$/.test(id)) return;
	const file = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
	if (!(file instanceof TFile)) return;
	const data = JSON.parse(await app.vault.cachedRead(file)) as JsonObject | null;
	if (!data || String(data.id) !== id) return;
	const { normalizeMindmap } = await import('./mindmap');
	const tree = normalizeMindmap(data.mindmap);
	const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : note.basename;
	return tree ? { tree, title, dataFolder: `${root.path}/Data`, activityId: id } : undefined;
}

export async function readLocalSlides(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) throw new Error('This note is not in the StrataLMS activity backup layout.');
	const cachedMeta = app.metadataCache.getFileCache(note)?.frontmatter;
	const noteText = await app.vault.cachedRead(note);
	const frontmatter = noteText.match(/^---\r?\n([\s\S]*?)\r?\n---/m)?.[1] ?? '';
	const cachedId: unknown = cachedMeta?.activity_id;
	const parsedId = frontmatter.match(/^activity_id:\s*["']?([^"'\r\n]+)["']?\s*$/m)?.[1];
	const idValue = cachedId ?? parsedId;
	const id = typeof idValue === 'string' || typeof idValue === 'number' ? String(idValue) : '';
	if ((cachedMeta?.stratalms !== true && !/^stratalms:\s*true\s*$/m.test(frontmatter)) || !/^[\w-]+$/.test(id)) throw new Error('Activity ID is missing from this note. Regenerate the course backup.');
	const file = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
	if (!(file instanceof TFile)) throw new Error(`Activity JSON for ${id} is missing. Enable Preserve activity JSON and update the course.`);
	const data = JSON.parse(await app.vault.cachedRead(file)) as JsonObject;
	if (String(data.id) !== id || !Array.isArray(data.slides) || !data.slides.length) throw new Error('No slides were found in the saved activity JSON.');
	return data.slides.filter((slide): slide is JsonObject => !!slide && typeof slide === 'object' && !Array.isArray(slide));
}

export async function readLocalHtmlSlides(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) throw new Error('This note is not in the StrataLMS activity backup layout.');
	const cachedMeta = app.metadataCache.getFileCache(note)?.frontmatter;
	const noteText = await app.vault.cachedRead(note);
	const frontmatter = noteText.match(/^---\r?\n([\s\S]*?)\r?\n---/m)?.[1] ?? '';
	const cachedId: unknown = cachedMeta?.activity_id;
	const parsedId = frontmatter.match(/^activity_id:\s*["']?([^"'\r\n]+)["']?\s*$/m)?.[1];
	const rawId = cachedId ?? parsedId;
	const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId) : '';
	if ((cachedMeta?.stratalms !== true && !/^stratalms:\s*true\s*$/m.test(frontmatter)) || !/^[\w-]+$/.test(id)) throw new Error('Activity ID is missing from this note.');
	const file = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
	if (!(file instanceof TFile)) throw new Error(`Activity JSON for ${id} is missing. Enable Preserve activity JSON and update the course.`);
	const data = JSON.parse(await app.vault.cachedRead(file)) as JsonObject;
	if (String(data.id) !== id || !Array.isArray(data.html_slides) || !data.html_slides.length) throw new Error('No HTML slides were found in the saved activity JSON.');
	return data.html_slides.filter((slide): slide is JsonObject => !!slide && typeof slide === 'object' && !Array.isArray(slide));
}

/** Find note names for related-link matching inside this backup only. */
export function localCourseMarkdownFiles(app: App, sourcePath: string): TFile[] {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !(root instanceof TFolder)) return [];
	const files: TFile[] = [];
	const pending = [...root.children];
	while (pending.length) {
		const entry = pending.pop();
		if (entry instanceof TFolder) pending.push(...entry.children);
		else if (entry instanceof TFile && /\.md$/i.test(entry.path)) files.push(entry);
	}
	return files;
}

export async function readLocalVideo(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) return;
	const rawMeta: unknown = app.metadataCache.getFileCache(note)?.frontmatter;
	if (!rawMeta || typeof rawMeta !== 'object') return;
	const meta = rawMeta as Record<string, unknown>;
	const id = meta?.activity_id;
	const courseId = meta?.course_id;
	const instance = meta?.instance;
	if (meta?.stratalms !== true || meta?.activity_type !== 'ARTICLE'
		|| typeof id !== 'string' || !/^[\w-]+$/.test(id)
		|| (typeof courseId !== 'string' && typeof courseId !== 'number')
		|| typeof instance !== 'string') return;
	const videoPath = `${root.path}/Assets/Videos/${id}.mp4`;
	const videoFile = app.vault.getAbstractFileByPath(videoPath);
	const manifestFile = app.vault.getAbstractFileByPath(`${root.path}/Data/manifest.json`);
	let videoStale = videoFile instanceof TFile;
	let sourceHash: string | undefined;
	if (manifestFile instanceof TFile) {
		try {
			const manifest = JSON.parse(await app.vault.cachedRead(manifestFile)) as { course_id?: unknown; activities?: Record<string, { video_downloaded?: boolean; source_hash?: string; video_source_hash?: string }> };
			const entry = manifest.activities?.[id];
			if (String(manifest.course_id) === String(courseId) && entry) {
				sourceHash = entry.source_hash;
				if (entry.video_downloaded) {
					const videoSourceHash = entry.video_source_hash ?? entry.source_hash;
					videoStale = videoFile instanceof TFile && !!entry.source_hash && !!videoSourceHash && entry.source_hash !== videoSourceHash;
				}
			}
		} catch { /* Treat an unreadable manifest as stale so cached media is never misrepresented. */ }
	}
	return { note, rootPath: root.path, courseId: String(courseId), activityId: id, instance, sourceHash, videoPath, videoFile: videoFile instanceof TFile ? videoFile : undefined, videoStale };
}

export async function readLocalAssetState(app: App, sourcePath: string) {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note instanceof TFile ? activityBackupRoot(note, sourcePath) : undefined;
	if (!(note instanceof TFile) || !root || !isActivityNotePath(sourcePath.slice(root.path.length + 1))) return;
	const rawMeta: unknown = app.metadataCache.getFileCache(note)?.frontmatter;
	if (!rawMeta || typeof rawMeta !== 'object') return;
	const meta = rawMeta as Record<string, unknown>;
	const activityId = meta.activity_id;
	const courseId = meta.course_id;
	const instance = meta.instance;
	if (meta.stratalms !== true || typeof activityId !== 'string' || !/^[\w-]+$/.test(activityId)
		|| (typeof courseId !== 'string' && typeof courseId !== 'number') || typeof instance !== 'string') return;
	const context = { activityId, courseId: String(courseId), instance, rootPath: root.path };
	let downloadedCount = 0;
	let hasSourceJson = false;
	const manifest = app.vault.getAbstractFileByPath(`${root.path}/Data/manifest.json`);
	if (manifest instanceof TFile) {
		try {
			const value: unknown = JSON.parse(await app.vault.cachedRead(manifest));
			if (isRecord(value) && String(value.course_id) === context.courseId && value.instance === instance
				&& isRecord(value.activities) && isRecord(value.activities[activityId])) {
				const entry = value.activities[activityId];
				if (isRecord(entry.assets)) {
					const paths = new Set(Object.values(entry.assets).filter((path): path is string => typeof path === 'string'
						&& /^Assets\/[\w.-]+\.(?:png|jpg|gif|webp)$/.test(path)));
					for (const path of paths) {
						if (app.vault.getAbstractFileByPath(`${root.path}/${path}`) instanceof TFile) downloadedCount++;
					}
				}
			}
		} catch { /* Incomplete manifest data disables local removal controls. */ }
	}
	const source = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${activityId}.json`);
	if (source instanceof TFile) {
		try {
			const value: unknown = JSON.parse(await app.vault.cachedRead(source));
			hasSourceJson = isRecord(value) && String(value.id) === activityId;
		} catch { /* Invalid source data disables local removal controls. */ }
	}
	const localState = { ...context, downloadedCount, hasSourceJson };
	const report = app.vault.getAbstractFileByPath(`${root.path}/Data/backup-report.json`);
	if (!(report instanceof TFile)) return { ...localState, failureCount: 0 };
	try {
		const raw: unknown = JSON.parse(await app.vault.cachedRead(report));
		if (!isRecord(raw) || String(raw.course_id) !== context.courseId || !Array.isArray(raw.asset_failures)) {
			return { ...localState, failureCount: 0 };
		}
		const failureCount = raw.asset_failures.filter((item: unknown) => isRecord(item)
			&& typeof item.activity_id === 'string' && item.activity_id === activityId).length;
		return { ...localState, failureCount };
	} catch { return { ...localState, failureCount: 0 }; }
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function activityBackupRoot(note: TFile, sourcePath: string) {
	for (let folder = note.parent; folder; folder = folder.parent) {
		if (!sourcePath.startsWith(`${folder.path}/`)) continue;
		if (isActivityNotePath(sourcePath.slice(folder.path.length + 1))) return folder;
	}
	return undefined;
}
