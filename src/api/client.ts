import { requestUrl } from 'obsidian';
import type { CourseTree, JsonObject, StrataActivity, StrataCourse, StrataUnit } from '../types';

export interface SessionUser extends JsonObject {
	name?: string;
	email?: string;
}

export class StrataLMSClient {
	private token = '';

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
		return unwrap(await this.request('/api/v1/desktop/me'));
	}

	async logout(): Promise<void> {
		if (this.token) await this.request('/api/v1/desktop/session', { method: 'DELETE' });
		this.token = '';
	}

	async courses(): Promise<StrataCourse[]> {
		return arrayFrom(await this.request('/api/v1/desktop/courses')).map((course, index) => ({
			...course,
			id: identifier(course, index),
			title: stringValue(course, 'title', 'name') ?? `Course ${index + 1}`,
		}));
	}

	async course(courseId: string): Promise<StrataCourse> {
		const value = unwrap(await this.request(`/api/v1/desktop/courses/${encodeURIComponent(courseId)}`));
		return { ...value, id: courseId, title: stringValue(value, 'title', 'name') ?? `Course ${courseId}` };
	}

	async tree(courseId: string): Promise<CourseTree> {
		const value = unwrap(await this.request(`/api/v1/desktop/courses/${encodeURIComponent(courseId)}/tree`));
		const rawUnits = arrayFrom(value.units ?? value.data ?? value);
		const units: StrataUnit[] = rawUnits.map((unit, index) => {
			const unitId = identifier(unit, index);
			const activities: StrataActivity[] = arrayFrom(unit.activities ?? unit.activity ?? unit.children)
				.map((activity, activityIndex) => ({
					...activity,
					id: identifier(activity, activityIndex),
					title: stringValue(activity, 'title', 'name') ?? `Activity ${activityIndex + 1}`,
					order: numberValue(activity, 'order') ?? activityIndex + 1,
					unitId,
					type: stringValue(activity, 'type', 'activity_type'),
				}));
			return {
				...unit,
				id: unitId,
				title: stringValue(unit, 'title', 'name') ?? `Unit ${index + 1}`,
				order: numberValue(unit, 'order') ?? index + 1,
				activities,
			};
		});
		return { units: units.sort((a, b) => a.order - b.order) };
	}

	async activity(courseId: string, activityId: string): Promise<JsonObject> {
		return unwrap(await this.request(`/api/v1/desktop/courses/${encodeURIComponent(courseId)}/activities/${encodeURIComponent(activityId)}/backup`));
	}

	private async request(path: string, options: { method?: string; body?: string } = {}): Promise<unknown> {
		if (!this.instanceUrl) throw new Error('Set the StrataLMS instance URL before connecting.');
		const headers: Record<string, string> = { Accept: 'application/json' };
		if (options.body) headers['Content-Type'] = 'application/json';
		if (this.token) headers.Authorization = `Bearer ${this.token}`;
		try {
			const response = await requestUrl({
				url: `${this.instanceUrl.replace(/\/$/, '')}${path}`,
				method: options.method ?? 'GET',
				headers,
				body: options.body,
				throw: false,
			});
			if (response.status < 200 || response.status >= 300) {
				const detail = typeof response.text === 'string' ? response.text.slice(0, 300) : '';
				throw new Error(`StrataLMS request failed (${response.status})${detail ? `: ${detail}` : ''}`);
			}
			return response.json;
		} catch (error) {
			if (error instanceof Error) throw error;
			throw new Error('Unable to reach StrataLMS. Check the instance URL and your connection.');
		}
	}
}

function unwrap(value: unknown): JsonObject {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
	const object = value as JsonObject;
	return object.data && typeof object.data === 'object' && !Array.isArray(object.data)
		? object.data as JsonObject
		: object;
}

function arrayFrom(value: unknown): JsonObject[] {
	if (Array.isArray(value)) return value.filter((item): item is JsonObject => !!item && typeof item === 'object' && !Array.isArray(item));
	if (value && typeof value === 'object' && Array.isArray((value as JsonObject).data)) return arrayFrom((value as JsonObject).data);
	return [];
}

function identifier(value: JsonObject, fallback: number): string {
	const candidate = value.id ?? value.uuid ?? value.course_id ?? value.unit_id ?? value.activity_id;
	return typeof candidate === 'string' || typeof candidate === 'number' ? String(candidate) : String(fallback + 1);
}

function stringValue(value: JsonObject, ...keys: string[]): string | undefined {
	for (const key of keys) if (typeof value[key] === 'string' && value[key]) return value[key];
	return undefined;
}

function numberValue(value: JsonObject, key: string): number | undefined {
	return typeof value[key] === 'number' ? value[key] : undefined;
}

function objectValue(value: JsonObject, key: string): JsonObject | undefined {
	return value[key] && typeof value[key] === 'object' && !Array.isArray(value[key]) ? value[key] as JsonObject : undefined;
}
