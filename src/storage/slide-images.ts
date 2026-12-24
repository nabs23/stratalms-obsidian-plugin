import { requestUrl, TFile, TFolder, type Vault } from 'obsidian';
import { hashText } from '../backup/merge';

export interface SlideImageFile { url: string; path: string }

export async function readSlideImageFiles(app: import('obsidian').App, sourcePath: string): Promise<SlideImageFile[]> {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note?.parent?.parent?.parent;
	if (!(note instanceof TFile) || !root) throw new Error('Activity note is outside the course backup.');
	const meta = app.metadataCache.getFileCache(note)?.frontmatter;
	const id: unknown = meta?.activity_id;
	if (meta?.stratalms !== true || (typeof id !== 'string' && typeof id !== 'number')) throw new Error('Activity ID is missing from this note.');
	const json = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
	if (!(json instanceof TFile)) throw new Error('Saved activity JSON is missing. Enable Preserve activity JSON and update the course.');
	const data = JSON.parse(await app.vault.cachedRead(json)) as Record<string, unknown>;
	if (String(data.id) !== String(id)) throw new Error('Saved activity JSON does not match this activity.');
	const urls = new Set<string>();
	for (const key of ['slides', 'html_slides']) if (Array.isArray(data[key])) for (const slide of data[key]) {
		if (slide && typeof slide === 'object' && typeof (slide as Record<string, unknown>).image_url === 'string') urls.add(String((slide as Record<string, unknown>).image_url));
	}
	const files: SlideImageFile[] = [];
	for (const url of urls) {
		const digest = (await hashText(url)).slice(-24);
		files.push({ url, path: `${root.path}/Assets/Images/${id}-${digest}.img` });
	}
	return files;
}

export async function downloadSlideImages(vault: Vault, files: SlideImageFile[], progress: (done: number, total: number) => void): Promise<void> {
	for (let i = 0; i < files.length; i++) {
		const file = files[i]; if (!file) continue;
		const existing = vault.getAbstractFileByPath(file.path);
		if (existing instanceof TFile && existing.stat.size > 0) { progress(i + 1, files.length); continue; }
		if (existing) throw new Error(`Cannot save image because a folder occupies ${file.path}.`);
		const url = new URL(file.url);
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('A slide has an invalid image URL.');
		const response = await requestUrl({ url: url.href, throw: false });
		if (response.status < 200 || response.status >= 300 || !response.arrayBuffer.byteLength) throw new Error(`Could not download slide image (${response.status}).`);
		const folder = file.path.slice(0, file.path.lastIndexOf('/'));
		if (!(vault.getAbstractFileByPath(folder) instanceof TFolder)) await vault.createFolder(folder);
		await vault.createBinary(file.path, response.arrayBuffer);
		progress(i + 1, files.length);
	}
}
