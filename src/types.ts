export type JsonObject = Record<string, unknown>;

export interface StrataCourse extends JsonObject {
	id: string;
	title: string;
}

export interface StrataActivity extends JsonObject {
	id: string;
	title: string;
	order: number;
	unitId: string;
	type?: string;
}

export interface StrataUnit extends JsonObject {
	id: string;
	title: string;
	order: number;
	activities: StrataActivity[];
}

export interface CourseTree {
	units: StrataUnit[];
}

export interface BackupManifest {
	schema_version: 1;
	instance: string;
	course_id: string;
	last_backup: string;
	activities: Record<string, {
		path: string;
		status: 'complete' | 'failed';
		source_hash?: string;
		local_hash?: string;
		video_downloaded?: boolean;
		error?: string;
	}>;
}

export interface BackupResult {
	completed: number;
	failed: number;
	coursePath: string;
	conflicts?: number;
}
