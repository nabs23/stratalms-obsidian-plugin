import { requestUrl, TFile, TFolder, type Vault } from 'obsidian';
import { hashText } from '../backup/merge';

export interface SlideAudioFile {
	url: string;
	path: string;
}

export async function readSlideAudioState(app: import('obsidian').App, sourcePath: string): Promise<{ files: SlideAudioFile[] }> {
	const note = app.vault.getAbstractFileByPath(sourcePath);
	const root = note?.parent?.parent?.parent;
	if (!(note instanceof TFile) || !root) throw new Error('Activity note is outside the course backup.');
	const metadata = app.metadataCache.getFileCache(note)?.frontmatter;
	const activityId: unknown = metadata?.activity_id;
	if (metadata?.stratalms !== true || (typeof activityId !== 'string' && typeof activityId !== 'number')) {
		throw new Error('Activity ID is missing from this note. Update the course backup.');
	}
	const json = app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${activityId}.json`);
	if (!(json instanceof TFile)) throw new Error('Saved activity JSON is missing. Enable Preserve activity JSON and update the course.');
	const data = JSON.parse(await app.vault.cachedRead(json)) as Record<string, unknown>;
	if (String(data.id) !== String(activityId)) throw new Error('Saved activity JSON does not match this activity.');
	const urls = new Set<string>();
	for (const key of ['slides', 'html_slides']) {
		if (!Array.isArray(data[key])) continue;
		for (const slide of data[key]) {
			if (slide && typeof slide === 'object' && typeof (slide as Record<string, unknown>).audio_url === 'string') {
				const raw = String((slide as Record<string, unknown>).audio_url).trim();
				if (/^https?:\/\//i.test(raw)) urls.add(raw);
			}
		}
	}
	const files: SlideAudioFile[] = [];
	for (const url of urls) {
		const digest = (await hashText(url)).slice(-24);
		const extension = (() => {
			try {
				const ext = new URL(url).pathname.split('.').pop()?.toLowerCase();
				return ext && /^[a-z\d]{2,5}$/.test(ext) ? ext : 'audio';
			} catch { return 'audio'; }
		})();
		files.push({ url, path: `${root.path}/Assets/Audio/${activityId}-${digest}.${extension}` });
	}
	return { files };
}

export async function downloadSlideAudios(vault: Vault, files: SlideAudioFile[], onProgress: (done: number, total: number) => void): Promise<void> {
	for (let index = 0; index < files.length; index++) {
		const file = files[index];
		if (!file) continue;
		const existing = vault.getAbstractFileByPath(file.path);
		if (existing instanceof TFile && existing.stat.size > 0) {
			onProgress(index + 1, files.length);
			continue;
		}
		if (existing) throw new Error(`Cannot save audio because a folder occupies ${file.path}.`);
		const url = new URL(file.url);
		if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('A slide has an invalid audio URL.');
		let response;
		try { response = await requestUrl({ url: url.href, throw: false }); }
		catch (error) { throw new Error(`Could not connect to the slide audio host ${url.hostname}: ${error instanceof Error ? error.message : 'request failed'}.`); }
		if (response.status < 200 || response.status >= 300) throw new Error(`Slide audio host ${url.hostname} returned HTTP ${response.status}.`);
		const bytes = response.arrayBuffer;
		if (!bytes.byteLength) throw new Error('The slide audio file is empty.');
		const folder = file.path.slice(0, file.path.lastIndexOf('/'));
		if (!(vault.getAbstractFileByPath(folder) instanceof TFolder)) {
			const parents = folder.split('/');
			let current = '';
			for (const part of parents) {
				current = current ? `${current}/${part}` : part;
				if (!vault.getAbstractFileByPath(current)) await vault.createFolder(current);
			}
		}
		try { await vault.createBinary(file.path, bytes); }
		catch (error) { throw new Error(`Could not save slide audio to ${file.path}: ${error instanceof Error ? error.message : 'vault write failed'}.`); }
		onProgress(index + 1, files.length);
	}
}
