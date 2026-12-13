import type { BackupProgress } from '../types';

export function formatBackupProgress(progress: BackupProgress): string {
	const count = `${progress.processed}/${progress.total} activit${progress.total === 1 ? 'y' : 'ies'}`;
	return `Backing up ${progress.courseTitle}: ${count}${progress.failed ? ` · ${progress.failed} failed` : ''}`;
}
