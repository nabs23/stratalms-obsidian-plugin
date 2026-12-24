export type JsonObject = Record<string, unknown>;

export interface ApiPaginationMeta {
	current_page: number;
	last_page: number;
	per_page?: number;
	total?: number;
}

export interface ApiEnvelope<T> {
	data: T;
	meta?: ApiPaginationMeta;
}

export interface ApiErrorPayload extends JsonObject {
	message?: string;
	errors?: Record<string, string[]>;
}

export interface ApiRequestError {
	status: number;
	message: string;
	retryAfter?: string;
}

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

export interface VideoDownloadStatus {
	available: boolean;
	status: 'ready' | 'preparing' | 'unavailable';
	url?: string;
}

export interface AssessmentQuestionOption {
	id: string;
	text: string;
	feedback?: string;
	isCorrect?: boolean;
}

export interface AssessmentQuestion {
	id: string;
	type: string;
	text: string;
	points: number;
	options: AssessmentQuestionOption[];
}

export interface AssessmentQuestionBackup {
	activity_id: string;
	question_count: number;
	questions: AssessmentQuestion[];
}

export interface BackupManifest {
	schema_version: 1;
	instance: string;
	course_id: string;
	last_backup: string;
	pending_run?: { id: string; tree_hash: string };
	indexes?: Record<string, { generated_hash?: string; header_hash?: string }>;
	units?: Record<string, { id: string; title: string; description?: string; activity_ids: string[] }>;
	activities: Record<string, {
		path: string;
		status: 'complete' | 'failed';
		run_id?: string;
		header_hash?: string;
		source_hash?: string;
		backup_revision?: string;
		backup_context?: string;
		learning_ui_saved?: boolean;
		local_hash?: string;
		generated_hash?: string;
		video_downloaded?: boolean;
		video_source_hash?: string;
		error?: string;
		assets?: Record<string, string>;
		assets_source_hash?: string;
	}>;
}

export interface BackupResult {
	completed: number;
	failed: number;
	coursePath: string;
	conflicts?: number;
}

export interface BackupProgress {
	courseTitle: string;
	processed: number;
	total: number;
	failed: number;
}

export interface UpdatePreview {
	coursePath: string;
	changes: { action: 'Create' | 'Update' | 'Move' | 'Retain' | 'Archive' | 'Conflict' | 'Failed'; path: string; detail?: string }[];
	warnings: string[];
	unchanged: number;
	resuming: boolean;
}
