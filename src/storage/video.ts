import { TFile, TFolder, type Vault } from 'obsidian';

const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
const activeDownloads = new Set<string>();

export interface VideoDownloadResult {
	path: string;
	size: number;
	reused: boolean;
}

const partialName = /^(?:\.|stratalms-download-)([\w-]+)-[\da-f-]{36}\.mp4\.part$/i;

async function cleanupPartials(vault: Vault, folder: string, activityId?: string): Promise<string[]> {
	const failures: string[] = [];
	for (const path of (await vault.adapter.list(folder)).files) {
		const id = partialName.exec(path.slice(path.lastIndexOf('/') + 1))?.[1];
		if (!id || (activityId !== undefined && id !== activityId)
			|| (activityId === undefined && activeDownloads.has(`${folder}/${id}.mp4`))) continue;
		try { await vault.adapter.remove(path); }
		catch { failures.push(path); }
	}
	return failures;
}

export async function cleanupAbandonedVideoDownloads(vault: Vault, backupDirectory: string): Promise<string[]> {
	const root = vault.getAbstractFileByPath(backupDirectory);
	if (!(root instanceof TFolder)) return [];
	const failures: string[] = [];
	for (const instance of root.children) {
		if (!(instance instanceof TFolder)) continue;
		for (const course of instance.children) {
			if (!(course instanceof TFolder)) continue;
			const folder = `${course.path}/Assets/Videos`;
			if (vault.getAbstractFileByPath(folder) instanceof TFolder) {
				failures.push(...await cleanupPartials(vault, folder));
			}
		}
	}
	return failures;
}

async function videoStep<T>(message: string, operation: () => Promise<T>): Promise<T> {
	try { return await operation(); }
	catch (cause) { throw Object.assign(new Error(message), { cause }); }
}

export async function downloadVideo(
	vault: Vault,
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
	if (typeof vault.adapter.appendBinary !== 'function') {
		throw new Error('This Obsidian version cannot stream video files. Update Obsidian to version 1.12.3 or newer.');
	}
	if (activeDownloads.has(destination)) throw new Error('This video is already downloading.');
	activeDownloads.add(destination);

	const folder = destination.slice(0, destination.lastIndexOf('/'));
	const tempPath = `${folder}/stratalms-download-${activityId}-${crypto.randomUUID()}.mp4.part`;
	let tempStarted = false;
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	try {
		await videoStep('Obsidian could not prepare the video folder. Check that the vault is writable.', async () => {
			let current = '';
			for (const part of folder.split('/')) {
				current = current ? `${current}/${part}` : part;
				if (!vault.getAbstractFileByPath(current)) await vault.createFolder(current);
			}
		});
		const abandoned = await videoStep('Obsidian could not inspect the video folder for incomplete downloads.',
			() => cleanupPartials(vault, folder, activityId));
		if (abandoned.length) throw new Error(`Could not remove an incomplete download at ${abandoned[0]}.`);
		const response = await videoStep('Could not connect to the video server. Check your connection and retry.',
			() => window.fetch(url.href, { signal }));
		reader = response.body?.getReader();
		if (!response.ok) throw new Error(`Video server returned HTTP ${response.status}.`);
		const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
		if (contentType !== 'video/mp4' && contentType !== 'application/octet-stream') {
			throw new Error('The video server did not return an MP4 file.');
		}
		const rawLength = response.headers.get('content-length');
		const total = rawLength && /^\d+$/.test(rawLength) ? Number(rawLength) : undefined;
		if (total === 0 || (total !== undefined && total > MAX_VIDEO_BYTES)) throw new Error('The video file is empty or exceeds the 2 GB limit.');
		if (!reader) throw new Error('The video server does not support streamed downloads.');
		tempStarted = true;
		await videoStep('Obsidian could not create the temporary video file. Check available space and vault permissions.',
			() => vault.adapter.writeBinary(tempPath, new ArrayBuffer(0)));
		let received = 0;
		const prefix: number[] = [];
		while (true) {
			if (signal?.aborted) throw new Error('Video download cancelled.');
			const { done, value } = await videoStep('The video stream was interrupted. Check your connection and retry.', () => reader!.read());
			if (done) break;
			if (!value?.byteLength) continue;
			received += value.byteLength;
			if (received > MAX_VIDEO_BYTES || (total !== undefined && received > total)) throw new Error('The video exceeds its expected size or the 2 GB limit.');
			for (const byte of value.subarray(0, Math.max(0, 12 - prefix.length))) prefix.push(byte);
			const chunk = value.slice().buffer;
			await videoStep('Obsidian could not write video data to the temporary file. Check available space and vault permissions.',
				() => vault.adapter.appendBinary(tempPath, chunk));
			onProgress(received, total);
		}
		if (received === 0 || (total !== undefined && received !== total)) throw new Error('The video download was incomplete. Try again.');
		if (prefix.length < 8 || String.fromCharCode(...prefix.slice(4, 8)) !== 'ftyp') throw new Error('The downloaded file is not a valid MP4 video.');
		if (signal?.aborted) throw new Error('Video download cancelled.');
		if (await vault.adapter.exists(destination)) throw new Error('A video file appeared at the destination. Remove it and try again.');
		await videoStep('Obsidian could not move the verified video into Assets/Videos. Check vault permissions and retry.',
			() => vault.adapter.rename(tempPath, destination));
		tempStarted = false;
		return { path: destination, size: received, reused: false };
	} catch (error) {
		if (tempStarted) {
			try {
				if (await vault.adapter.exists(tempPath)) await vault.adapter.remove(tempPath);
			} catch {
				const message = error instanceof Error ? error.message : 'Video download failed.';
				throw Object.assign(new Error(`${message} Obsidian could not remove the partial file at ${tempPath}.`), { cause: error });
			}
		}
		if (signal?.aborted) throw new Error('Video download cancelled.');
		throw error;
	} finally {
		void reader?.cancel().catch(() => {});
		activeDownloads.delete(destination);
	}
}
