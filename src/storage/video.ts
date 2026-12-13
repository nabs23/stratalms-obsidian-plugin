import { TFile, TFolder, type FileManager, type Vault } from 'obsidian';

const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
const activeDownloads = new Set<string>();

export interface VideoDownloadResult {
	path: string;
	size: number;
	reused: boolean;
}

export async function cleanupAbandonedVideoDownloads(vault: Vault, fileManager: FileManager, backupDirectory: string): Promise<string[]> {
	const root = vault.getAbstractFileByPath(backupDirectory);
	if (!(root instanceof TFolder)) return [];
	const failures: string[] = [];
	for (const instance of root.children) {
		if (!(instance instanceof TFolder)) continue;
		for (const course of instance.children) {
			if (!(course instanceof TFolder)) continue;
			const videos = vault.getAbstractFileByPath(`${course.path}/Assets/Videos`);
			if (!(videos instanceof TFolder)) continue;
			for (const entry of videos.children) {
				if (!(entry instanceof TFile) || !/^\.[\w-]+-[\da-f-]{36}\.mp4\.part$/i.test(entry.path.slice(entry.path.lastIndexOf('/') + 1))) continue;
				try { await fileManager.trashFile(entry); }
				catch { failures.push(entry.path); }
			}
		}
	}
	return failures;
}

export async function downloadVideo(
	vault: Vault,
	fileManager: FileManager,
	urlValue: string,
	destination: string,
	activityId: string,
	signal?: AbortSignal,
	onProgress: (received: number, total?: number) => void = () => {},
): Promise<VideoDownloadResult> {
	let url: URL;
	try { url = new URL(urlValue); } catch { throw new Error('StrataLMS returned an invalid video URL.'); }
	if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
		throw new Error('StrataLMS returned an unsafe video URL.');
	}
	if (!/^[\w-]+$/.test(activityId) || !destination.endsWith(`/Assets/Videos/${activityId}.mp4`)) {
		throw new Error('The video destination is invalid.');
	}
	const existing = vault.getAbstractFileByPath(destination);
	if (existing instanceof TFile) return { path: destination, size: existing.stat?.size ?? 0, reused: true };
	if (existing) throw new Error('A folder occupies the video destination. Move it and try again.');
	if (signal?.aborted) throw new Error('Video download cancelled.');
	if (typeof vault.appendBinary !== 'function') {
		throw new Error('This Obsidian version cannot stream video files. Update Obsidian to version 1.12.3 or newer.');
	}
	if (activeDownloads.has(destination)) throw new Error('This video is already downloading.');
	activeDownloads.add(destination);

	const folder = destination.slice(0, destination.lastIndexOf('/'));
	const tempPath = `${folder}/.${activityId}-${crypto.randomUUID()}.mp4.part`;
	let tempFile: TFile | undefined;
	try {
		const folders = folder.split('/');
		let current = '';
		for (const part of folders) {
			current = current ? `${current}/${part}` : part;
			if (!vault.getAbstractFileByPath(current)) await vault.createFolder(current);
		}
		const videoFolder = vault.getAbstractFileByPath(folder);
		if (videoFolder instanceof TFolder) {
			const prefix = `.${activityId}-`;
			for (const entry of videoFolder.children) {
				if (!(entry instanceof TFile)) continue;
				const name = entry.path.slice(entry.path.lastIndexOf('/') + 1);
				const uuid = name.startsWith(prefix) && name.endsWith('.mp4.part')
					? name.slice(prefix.length, -'.mp4.part'.length) : '';
				if (!/^[\da-f-]{36}$/i.test(uuid)) continue;
				try { await fileManager.trashFile(entry); }
				catch { throw new Error(`Could not remove an incomplete video file at ${entry.path}. Move it to trash, then retry.`); }
			}
		}
		const response = await window.fetch(url.href, { signal });
		if (!response.ok) throw new Error(`Video server returned HTTP ${response.status}.`);
		const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
		if (contentType !== 'video/mp4' && contentType !== 'application/octet-stream') {
			throw new Error('The video server did not return an MP4 file.');
		}
		const rawLength = response.headers.get('content-length');
		const total = rawLength && /^\d+$/.test(rawLength) ? Number(rawLength) : undefined;
		if (total === 0 || (total !== undefined && total > MAX_VIDEO_BYTES)) throw new Error('The video file is empty or exceeds the 2 GB limit.');
		if (!response.body) throw new Error('The video server does not support streamed downloads.');
		tempFile = await vault.createBinary(tempPath, new ArrayBuffer(0));
		const reader = response.body.getReader();
		let received = 0;
		const prefix: number[] = [];
		while (true) {
			if (signal?.aborted) throw new Error('Video download cancelled.');
			const { done, value } = await reader.read();
			if (done) break;
			if (!value?.byteLength) continue;
			received += value.byteLength;
			if (received > MAX_VIDEO_BYTES || (total !== undefined && received > total)) throw new Error('The video exceeds its expected size or the 2 GB limit.');
			for (const byte of value.subarray(0, Math.max(0, 12 - prefix.length))) prefix.push(byte);
			const chunk = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
			await vault.appendBinary(tempFile, chunk);
			onProgress(received, total);
		}
		if (received === 0 || (total !== undefined && received !== total)) throw new Error('The video download was incomplete. Try again.');
		if (prefix.length < 8 || String.fromCharCode(...prefix.slice(4, 8)) !== 'ftyp') throw new Error('The downloaded file is not a valid MP4 video.');
		if (vault.getAbstractFileByPath(destination)) throw new Error('A video file appeared at the destination. Remove it and try again.');
		await vault.rename(tempFile, destination);
		tempFile = undefined;
		return { path: destination, size: received, reused: false };
	} catch (error) {
		if (tempFile) {
			try { await fileManager.trashFile(tempFile); }
			catch {
				try { await fileManager.trashFile(tempFile); }
				catch {
					throw new Error(`Could not remove the incomplete video file at ${tempFile.path}. Move it to trash in the vault, then retry.`);
				}
			}
		}
		if (signal?.aborted) throw new Error('Video download cancelled.');
		throw error;
	} finally {
		activeDownloads.delete(destination);
	}
}
