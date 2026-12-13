import { requestUrl, type Vault } from 'obsidian';
import { hashText } from '../backup/merge';
import type { VaultStore } from './vault';
import { redactSensitiveText } from './privacy';
import { transformOutsideMarkdownCode } from '../markdown/code';
import { htmlImageSourceFromTag } from '../markdown/images';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export interface DownloadedImages {
	rewrites: Map<string, string>;
	assets: Record<string, string>;
	fallbackUsed: boolean;
}

export async function cachedActivityImageRewrites(data: unknown, instance: string, root: string, store: VaultStore, cachedAssets: Record<string, string>): Promise<Map<string, string>> {
	const rewrites = new Map<string, string>();
	for (const raw of activityImageUrls(data)) {
		let url: URL;
		try { url = new URL(raw, instance); } catch { continue; }
		if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
		const cacheKey = await hashText(redactSensitiveText(url.href));
		const path = cachedAssets[cacheKey] ?? cachedAssets[url.href];
		if (!path || !/^Assets\/[\w.-]+\.(?:png|jpg|gif|webp)$/.test(path) || !await store.exists(`${root}/${path}`)) continue;
		for (const key of [raw, redactSensitiveText(raw), redactSensitiveText(url.href)]) rewrites.set(key, path);
	}
	return rewrites;
}

export function activityImageUrls(value: unknown, output = new Set<string>(), imageContext = false): Set<string> {
	if (typeof value === 'string') {
		transformOutsideMarkdownCode(value, text => {
			const content = text.replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
			for (const match of content.matchAll(/<img\b[^>]*>/gi)) {
				const source = htmlImageSourceFromTag(match[0]);
				if (source) output.add(decodeHtmlUrl(source));
			}
			for (const match of content.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g)) {
				const url = match[1] ?? match[2];
				if (url) output.add(url);
			}
			return text;
		});
		return output;
	}
	if (Array.isArray(value)) { value.forEach(item => activityImageUrls(item, output, imageContext)); return output; }
	if (value && typeof value === 'object') {
		const record = value as Record<string, unknown>;
		const markedImage = imageContext || record.is_image === true
			|| [record.type, record.mime_type, record.media_type].some(type => typeof type === 'string' && (type.toLowerCase() === 'image' || type.toLowerCase().startsWith('image/')))
			|| (typeof record.alt === 'string' && typeof record.src === 'string');
		for (const [key, item] of Object.entries(value)) {
			if (key === 'image_url' && typeof item === 'string') output.add(item);
			else if (key === 'image_url' && Array.isArray(item)) item.forEach(url => { if (typeof url === 'string') output.add(url); });
			else if (key === 'src' && markedImage && typeof item === 'string') output.add(item);
			else if (key === 'src' && markedImage && Array.isArray(item)) item.forEach(url => { if (typeof url === 'string') output.add(url); });
			else activityImageUrls(item, output, key === 'image' || key === 'images' || key === 'image_assets' || markedImage);
		}
	}
	return output;
}

export function hasActivityImageReferences(value: unknown): boolean {
	return activityImageUrls(value).size > 0;
}

function decodeHtmlUrl(value: string): string {
	return value.replace(/&amp;|&#0*38;|&#x0*26;/gi, '&').replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'");
}

export async function downloadActivityImages(data: unknown, instance: string, root: string, vault: Vault, store: VaultStore, onFailure: (url: string, reason: string) => void = () => {}, cachedAssets: Record<string, string> = {}, fallbackAssets: Record<string, string> = {}) : Promise<DownloadedImages> {
	const images = new Map<string, string>();
	const downloaded = new Map<string, string>();
	const assets: Record<string, string> = {};
	let fallbackUsed = false;
	const reportFailure = (url: string, reason: string) => onFailure(redactSensitiveText(url), reason);
	const preserveFallback = async (raw: string, safeRaw: string, safeHref: string, cacheKey: string): Promise<void> => {
		const fallbackPath = fallbackAssets[cacheKey];
		if (!fallbackPath || !/^Assets\/[\w.-]+\.(?:png|jpg|gif|webp)$/.test(fallbackPath)
			|| !await store.exists(`${root}/${fallbackPath}`)) return;
		images.set(raw, fallbackPath);
		images.set(safeRaw, fallbackPath);
		images.set(safeHref, fallbackPath);
		assets[cacheKey] = fallbackPath;
		fallbackUsed = true;
	};
	for (const raw of activityImageUrls(data)) {
		let url: URL;
		try { url = new URL(raw, instance); } catch { reportFailure(raw, 'Invalid image URL.'); continue; }
		if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
			reportFailure(raw, 'Image URL scheme or credentials are not allowed.');
			continue;
		}
		const cacheKey = await hashText(redactSensitiveText(url.href));
		const safeRaw = redactSensitiveText(raw);
		const safeHref = redactSensitiveText(url.href);
		const prior = downloaded.get(url.href);
		if (prior) { images.set(raw, prior); images.set(safeRaw, prior); continue; }
		const cachedPath = cachedAssets[cacheKey] ?? cachedAssets[url.href];
		if (cachedPath && /^Assets\/[\w.-]+\.(?:png|jpg|gif|webp)$/.test(cachedPath)
			&& await store.exists(`${root}/${cachedPath}`)) {
			images.set(url.href, cachedPath);
			images.set(raw, cachedPath);
			images.set(safeHref, cachedPath);
			images.set(safeRaw, cachedPath);
			downloaded.set(url.href, cachedPath);
			assets[cacheKey] = cachedPath;
			continue;
		}
		let response;
		try { response = await requestUrl({ url: url.href, throw: false }); }
		catch {
			reportFailure(url.href, 'Image request failed. It will be retried on the next course update.');
			await preserveFallback(raw, safeRaw, safeHref, cacheKey);
			continue;
		}
		if (response.status < 200 || response.status >= 300 || response.arrayBuffer.byteLength === 0
			|| response.arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
			reportFailure(url.href, response.arrayBuffer.byteLength > MAX_IMAGE_BYTES ? 'Image exceeds the 20 MB limit.' : `Image request failed (${response.status}).`);
			await preserveFallback(raw, safeRaw, safeHref, cacheKey);
			continue;
		}
		const mime = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? '';
		const bytes = new Uint8Array(response.arrayBuffer, 0, Math.min(response.arrayBuffer.byteLength, 12));
		const png = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
		const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
		const gif = bytes.length >= 6 && String.fromCharCode(...bytes.slice(0, 6)).match(/^GIF8[79]a$/);
		const webp = bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
			&& String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
		const extension = mime === 'image/jpeg' && jpeg ? 'jpg'
			: mime === 'image/png' && png ? 'png'
			: mime === 'image/gif' && gif ? 'gif'
			: mime === 'image/webp' && webp ? 'webp' : '';
		if (!extension) {
			reportFailure(url.href, 'Unsupported or invalid image content.');
			await preserveFallback(raw, safeRaw, safeHref, cacheKey);
			continue;
		}
		const contentHash = await hashBytes(response.arrayBuffer);
		const relative = `Assets/${cacheKey.slice(7, 19)}-${contentHash.slice(7, 19)}.${extension}`;
		const path = `${root}/${relative}`;
		if (!(await store.exists(path))) {
			try { await vault.createBinary(path, response.arrayBuffer); } catch {
				if (!(await store.exists(path))) {
					reportFailure(url.href, `Could not save downloaded image ${url.hostname}.`);
					await preserveFallback(raw, safeRaw, safeHref, cacheKey);
					continue;
				}
			}
		}
		images.set(url.href, relative);
		images.set(raw, relative);
		images.set(safeHref, relative);
		images.set(safeRaw, relative);
		downloaded.set(url.href, relative);
		assets[cacheKey] = relative;
	}
	return { rewrites: images, assets, fallbackUsed };
}

async function hashBytes(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return `sha256:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function embedDownloadedImages(markdown: string, images: Map<string, string>, notePath?: string): string {
	let result = markdown;
	const assetPrefix = notePath
		? `${'../'.repeat(Math.max(0, notePath.split('/').length - 1))}Assets`
		: 'Assets';
	for (const [url, path] of images) {
		const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const destination = path.startsWith('Assets/') ? `${assetPrefix}${path.slice('Assets'.length)}` : path;
		result = transformOutsideMarkdownCode(result, text => {
			text = text.replace(new RegExp(`!\\[([^\\]]*)\\]\\(\\s*<?${escaped}>?(?:\\s+(?:"[^"]*"|'[^']*'))?\\s*\\)`, 'g'), `![[${destination}|$1]]`);
			return text.replace(new RegExp(`\\[([^\\]]*)\\]\\(<${escaped}>\\)`, 'g'), `![[${destination}|$1]]`);
		});
	}
	return result;
}
