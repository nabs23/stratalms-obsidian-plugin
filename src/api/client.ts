import { fetchWithRetry, HttpError } from './retry';
import { normalizeAssessmentQuestions } from './assessment';
import { requestUrl } from 'obsidian';
import type { ApiPaginationMeta, AssessmentQuestionBackup, CourseTree, JsonObject, StrataActivity, StrataCourse, StrataUnit, VideoDownloadStatus } from '../types';

export interface SessionUser extends JsonObject {
	name?: string;
	email?: string;
}

export function normalizeInstanceUrl(value: string): string {
	let url: URL;
	try { url = new URL(value.trim()); } catch { throw new Error('Enter a valid StrataLMS instance URL.'); }
	if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
		throw new Error('Use an HTTP or HTTPS instance URL without credentials, query parameters, or a fragment.');
	}
	return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export class StrataLMSClient {
	private token = '';
	private supportsActivityBatch = true;
	private supportsSlideImageUrls = true;

	constructor(private readonly instanceUrl: string) {}

	setToken(token: string): void {
		this.token = token;
	}

	get hasToken(): boolean {
		return this.token.length > 0;
	}

	async login(email: string, password: string): Promise<{ token: string; user?: SessionUser }> {
		const response = await this.request('/api/v1/desktop/session', {
			method: 'POST',
			body: JSON.stringify({ email, password }),
		});
		const data = unwrap(response);
		const token = stringValue(data, 'token', 'access_token');
		if (!token) throw new Error('The StrataLMS response did not include a session token.');
		this.token = token;
		return { token, user: objectValue(data, 'user') };
	}

	async me(): Promise<SessionUser> {
		const data = unwrap(await this.get('/api/v1/desktop/me'));
		return objectValue(data, 'user') ?? data;
	}

	async logout(): Promise<void> {
		try {
			if (this.token) await this.request('/api/v1/desktop/session', { method: 'DELETE' });
		} finally {
			this.token = '';
		}
	}

	async courses(): Promise<StrataCourse[]> {
		const courses = new Map<string, StrataCourse>();
		let page = 1;
		while (true) {
			const response = await this.get(`/api/v1/desktop/courses?per_page=100&page=${page}&summary=1`);
			for (const course of arrayFrom(response, 'courses')) {
				const id = identifier(course, 'course');
				courses.set(id, { ...course, id, title: stringValue(course, 'title', 'name') ?? `Course ${id}` });
			}
			const meta = isObject(response) ? response.meta : undefined;
			if (meta === undefined) break;
			if (!isPaginationMeta(meta) || meta.current_page !== page) {
				throw new Error('Invalid course pagination from StrataLMS. Refresh the course list.');
			}
			if (page >= meta.last_page) break;
			page++;
		}
		return [...courses.values()];
	}

	async course(courseId: string, signal?: AbortSignal): Promise<StrataCourse> {
		const value = unwrap(await this.get(`/api/v1/desktop/courses/${encodeURIComponent(courseId)}`, signal));
		checkIdentity(value, 'course', courseId);
		return { ...value, id: courseId, title: stringValue(value, 'title', 'name') ?? `Course ${courseId}` };
	}

	async tree(courseId: string, signal?: AbortSignal): Promise<CourseTree> {
		const value = payload(await this.get(`/api/v1/desktop/courses/${encodeURIComponent(courseId)}/tree`, signal));
		const rawUnits = arrayFrom(isObject(value) ? value.units : value, 'units');
		const unitIds = new Set<string>();
		const activityIds = new Set<string>();
		const units: StrataUnit[] = rawUnits.map((unit, index) => {
			const unitId = identifier(unit, 'unit', unitIds);
			const activities: StrataActivity[] = arrayFrom(unit.activities ?? unit.activity ?? unit.children, `activities for unit ${unitId}`)
				.map((activity, activityIndex) => {
					const activityId = identifier(activity, 'activity', activityIds);
					return {
						...activity,
						id: activityId,
						title: stringValue(activity, 'title', 'name') ?? `Activity ${activityIndex + 1}`,
						order: numberValue(activity, 'order', `activity ${activityId}`) ?? activityIndex + 1,
						unitId,
						type: stringValue(activity, 'type', 'activity_type'),
					};
				});
			return {
				...unit,
				id: unitId,
				title: stringValue(unit, 'title', 'name') ?? `Unit ${index + 1}`,
				order: numberValue(unit, 'order', `unit ${unitId}`) ?? index + 1,
				activities,
			};
		});
		return { units: units.sort((a, b) => a.order - b.order) };
	}

	async activity(courseId: string, activityId: string, signal?: AbortSignal): Promise<JsonObject> {
		const path = `/api/v1/desktop/courses/${encodeURIComponent(courseId)}/activities/${encodeURIComponent(activityId)}/backup`;
		const data = unwrap(await this.get(path, signal));
		checkIdentity(data, 'activity', activityId);
		return data;
	}

	async activityBatch(courseId: string, ids: string[], signal?: AbortSignal, revisions = new Map<string, string>()): Promise<Map<string, JsonObject> | undefined> {
		if (!this.supportsActivityBatch) return;
		const query = new URLSearchParams();
		for (const id of ids) query.append('ids[]', id);
		query.set('include_questions', '1');
		for (const [id, revision] of revisions) query.set(`revisions[${id}]`, revision);
		let response: unknown;
		try {
			response = await this.get(`/api/v1/desktop/courses/${encodeURIComponent(courseId)}/activities/backup?${query}`, signal);
		} catch (error) {
			if (!(error instanceof HttpError)) throw error;
			if (error.status === 413) return;
			if (error.status !== 404 && error.status !== 405) throw error;
			this.supportsActivityBatch = false;
			return;
		}
		const requested = new Set(ids);
		const activities = new Map<string, JsonObject>();
		for (const activity of arrayFrom(response, 'backup activities')) {
			const id = identifier(activity, 'activity');
			if (!requested.has(id) || activities.has(id)) throw new Error('Invalid activity batch from StrataLMS.');
			if (activity.not_modified === true && (!revisions.has(id) || revisions.get(id) !== activity.backup_revision)) {
				throw new Error('StrataLMS returned an unexpected activity revision.');
			}
			activities.set(id, activity);
		}
		return activities;
	}

	async activityMedia(courseId: string, activityId: string, signal?: AbortSignal): Promise<JsonObject> {
		const path = `/api/v1/desktop/courses/${encodeURIComponent(courseId)}/activities/${encodeURIComponent(activityId)}`;
		if (this.supportsSlideImageUrls) {
			try {
				const data = unwrap(await this.get(`${path}/slides/images`, signal));
				checkIdentity(data, 'activity', activityId);
				return data;
			} catch (error) {
				if (!(error instanceof HttpError) || (error.status !== 404 && error.status !== 405)) throw error;
				this.supportsSlideImageUrls = false;
			}
		}
		const data = unwrap(await this.get(path, signal));
		checkIdentity(data, 'activity', activityId);
		return data;
	}

	async videoStatus(courseId: string, activityId: string, signal?: AbortSignal): Promise<VideoDownloadStatus> {
		const path = `/api/v1/desktop/courses/${encodeURIComponent(courseId)}/activities/${encodeURIComponent(activityId)}/video-download`;
		const data = unwrap(await this.get(path, signal));
		const status = data.status;
		if (typeof data.available !== 'boolean' || !isVideoStatus(status)) {
			throw new Error('Invalid video status from StrataLMS. Try again later or contact your administrator.');
		}
		if (status === 'ready') {
			if (data.available !== true || typeof data.url !== 'string') {
				throw new Error('StrataLMS marked a video ready without a download URL. Contact your administrator.');
			}
			let url: URL;
			try { url = new URL(data.url); } catch { throw new Error('StrataLMS returned an invalid video URL.'); }
			if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
				throw new Error('StrataLMS returned an unsafe video URL.');
			}
			return { available: true, status, url: url.href };
		}
		if ((status === 'unavailable' && data.available)
			|| (data.url !== undefined && data.url !== null)) {
			throw new Error('StrataLMS returned inconsistent video status. Try again later.');
		}
		return { available: false, status };
	}

	async assessmentQuestions(courseId: string, activityId: string, signal?: AbortSignal): Promise<AssessmentQuestionBackup> {
		const path = `/api/v1/desktop/courses/${encodeURIComponent(courseId)}/activities/${encodeURIComponent(activityId)}/questions/backup`;
		const data = unwrap(await this.get(path, signal));
		if (identifier({ id: data.activity_id }, 'activity') !== activityId
			|| typeof data.question_count !== 'number' || !Number.isSafeInteger(data.question_count) || data.question_count < 0
			|| !Array.isArray(data.questions) || data.question_count !== data.questions.length) {
			throw new Error('Invalid assessment question backup from StrataLMS. Check the backend response contract.');
		}
		const questions = normalizeAssessmentQuestions(data.questions);
		return { activity_id: activityId, question_count: questions.length, questions };
	}

	private async get(path: string, signal?: AbortSignal): Promise<unknown> {
		return fetchWithRetry(() => this.request(path), signal);
	}

	private async request(path: string, options: { method?: string; body?: string } = {}): Promise<unknown> {
		const instanceUrl = normalizeInstanceUrl(this.instanceUrl);
		const headers: Record<string, string> = { Accept: 'application/json' };
		if (options.body) headers['Content-Type'] = 'application/json';
		if (this.token) headers.Authorization = `Bearer ${this.token}`;
		try {
			const response = await requestUrl({
				url: `${instanceUrl}${path}`,
				method: options.method ?? 'GET',
				headers,
				body: options.body,
				throw: false,
			});
			if (response.status < 200 || response.status >= 300) {
				if (response.status === 401) this.token = '';
				const messages: Record<number, string> = {
					401: 'Sign in again.',
					403: 'Your account does not have access.',
					422: 'Check the submitted details.',
					429: 'Too many requests. Try again later.',
				};
				const retryAfter = Object.entries(response.headers ?? {}).find(([key]) => key.toLowerCase() === 'retry-after')?.[1];
				throw new HttpError(response.status, `StrataLMS request failed (${response.status}). ${messages[response.status] ?? 'Check the instance and try again.'}`, retryAfter);
			}
			if (response.status === 204 || (options.method === 'DELETE' && !response.text)) return null;
			try { return response.json; } catch {
				throw new Error('StrataLMS returned invalid JSON. Check the instance URL and try again.');
			}
		} catch (error) {
			if (error instanceof HttpError) throw error;
			if (error instanceof Error && error.message.startsWith('StrataLMS returned invalid JSON.')) throw error;
			throw new Error('Unable to reach StrataLMS. Check the instance URL and your connection.');
		}
	}
}

function isObject(value: unknown): value is JsonObject {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPaginationMeta(value: unknown): value is ApiPaginationMeta {
	return isObject(value) && typeof value.current_page === 'number' && Number.isSafeInteger(value.current_page)
		&& value.current_page >= 1 && typeof value.last_page === 'number' && Number.isSafeInteger(value.last_page)
		&& value.last_page >= value.current_page
		&& (value.per_page === undefined || (typeof value.per_page === 'number' && Number.isSafeInteger(value.per_page) && value.per_page > 0))
		&& (value.total === undefined || (typeof value.total === 'number' && Number.isSafeInteger(value.total) && value.total >= 0));
}

function isVideoStatus(value: unknown): value is VideoDownloadStatus['status'] {
	return value === 'ready' || value === 'preparing' || value === 'unavailable';
}

function payload(value: unknown): unknown {
	return isObject(value) && 'data' in value ? value.data : value;
}

function unwrap(value: unknown): JsonObject {
	const data = payload(value);
	if (!isObject(data)) throw new Error('Invalid StrataLMS response. Expected a JSON object.');
	return data;
}

function arrayFrom(value: unknown, label: string): JsonObject[] {
	const data = payload(value);
	if (!Array.isArray(data) || !data.every(isObject)) {
		throw new Error(`Invalid StrataLMS response. Expected a list of ${label}.`);
	}
	return data;
}

function identifier(value: JsonObject, kind: string, seen?: Set<string>): string {
	const raw = value.id ?? value.uuid ?? value[kind + '_id'];
	if ((typeof raw !== 'string' && !Number.isSafeInteger(raw)) || !/^[a-zA-Z0-9_-]+$/.test(String(raw))
		|| String(raw) in Object.prototype) {
		throw new Error(`Invalid StrataLMS ${kind} ID. Check the instance response.`);
	}
	const id = String(raw);
	if (seen?.has(id)) throw new Error(`Duplicate StrataLMS ${kind} ID: ${id}.`);
	seen?.add(id);
	return id;
}

function checkIdentity(data: JsonObject, kind: string, expected: string): void {
	if (identifier(data, kind) !== expected) throw new Error(`StrataLMS returned the wrong ${kind} for ID ${expected}.`);
}

function stringValue(value: JsonObject, ...keys: string[]): string | undefined {
	for (const key of keys) if (typeof value[key] === 'string' && value[key]) return value[key];
	return undefined;
}

function numberValue(value: JsonObject, key: string, label: string): number | undefined {
	const raw = value[key];
	if (raw === undefined || raw === null) return undefined;
	if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 0) {
		throw new Error(`Invalid StrataLMS order for ${label}. Check the instance course tree and try again.`);
	}
	return raw;
}

function objectValue(value: JsonObject, key: string): JsonObject | undefined {
	return value[key] && typeof value[key] === 'object' && !Array.isArray(value[key]) ? value[key] as JsonObject : undefined;
}
