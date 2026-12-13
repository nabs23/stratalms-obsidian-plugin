import { backupDirectory } from './paths';
import { normalizePath, TFile, TFolder, type Vault } from 'obsidian';

export interface OfflineCourse {
	title: string;
	courseId: string;
	instance: string;
	index: TFile;
}

export async function findOfflineCourses(vault: Vault, directory: string): Promise<OfflineCourse[]> {
	const root = vault.getAbstractFileByPath(normalizePath(backupDirectory(directory)));
	if (!(root instanceof TFolder)) return [];
	const courses: OfflineCourse[] = [];
	for (const instance of root.children) {
		if (!(instance instanceof TFolder)) continue;
		for (const folder of instance.children) {
			if (!(folder instanceof TFolder)) continue;
			const index = vault.getAbstractFileByPath(folder.path + '/Course.md');
			const manifest = vault.getAbstractFileByPath(folder.path + '/Data/manifest.json');
			if (!(index instanceof TFile) || !(manifest instanceof TFile)) continue;
			const content = await vault.cachedRead(manifest);
			try {
				const data: unknown = JSON.parse(content);
				if (data && typeof data === 'object' && 'instance' in data && typeof data.instance === 'string'
					&& 'course_id' in data && typeof data.course_id === 'string') {
					let title = folder.name;
					const courseFile = vault.getAbstractFileByPath(folder.path + '/Data/course.json');
					if (courseFile instanceof TFile) {
						try {
							const metadata: unknown = JSON.parse(await vault.cachedRead(courseFile));
						if (metadata && typeof metadata === 'object' && 'id' in metadata && String(metadata.id) === data.course_id
							&& 'title' in metadata && typeof metadata.title === 'string' && metadata.title.trim()) {
							title = metadata.title.trim();
						}
						} catch { /* Show the readable folder name if metadata is incomplete. */ }
					}
					courses.push({ title, courseId: data.course_id, instance: data.instance, index });
				}
			} catch {
				// An incomplete manifest should not hide other readable backups.
			}
		}
	}
	return courses.sort((a, b) => a.title.localeCompare(b.title) || a.instance.localeCompare(b.instance) || a.courseId.localeCompare(b.courseId));
}
