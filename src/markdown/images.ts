export interface HtmlImageAttributes {
	src?: string | null;
	srcset?: string | null;
	'data-src'?: string | null;
	'data-original'?: string | null;
	'data-lazy-src'?: string | null;
}

interface SourceSetCandidate {
	url: string;
	width?: number;
	density?: number;
}

/** Select one portable image source for conversion and offline asset discovery. */
export function selectHtmlImageSource(attributes: HtmlImageAttributes): string | undefined {
	let lazyPlaceholder: string | undefined;
	for (const key of ['data-src', 'data-original', 'data-lazy-src'] as const) {
		const candidate = attributes[key]?.trim();
		if (!candidate) continue;
		if (isSafeImageSource(candidate)) return candidate;
		if (/^data:/i.test(candidate)) lazyPlaceholder ??= candidate;
	}
	const src = attributes.src?.trim();
	if (src && isSafeImageSource(src)) return src;
	const responsive = selectSrcset(attributes.srcset);
	if (responsive) return responsive;
	return lazyPlaceholder ?? (src && /^data:/i.test(src) ? src : undefined);
}

export function htmlImageSourceFromTag(tag: string): string | undefined {
	const attributes = new Map([...tag.matchAll(/\b(src|srcset|data-src|data-original|data-lazy-src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
		.map(attribute => [(attribute[1] ?? '').toLowerCase(), attribute[2] ?? attribute[3] ?? attribute[4] ?? '']));
	return selectHtmlImageSource({
		src: attributes.get('src'),
		srcset: attributes.get('srcset'),
		'data-src': attributes.get('data-src'),
		'data-original': attributes.get('data-original'),
		'data-lazy-src': attributes.get('data-lazy-src'),
	});
}

function selectSrcset(value?: string | null): string | undefined {
	if (!value) return;
	const candidates: SourceSetCandidate[] = [];
	for (const part of value.split(',')) {
		const pieces = part.trim().split(/\s+/);
		const url = pieces[0];
		if (!url || /^data:/i.test(url) || !isImageUrl(url)) continue;
		const descriptor = pieces[1];
		const width = descriptor?.match(/^(\d+)w$/i);
		const density = descriptor?.match(/^(\d+(?:\.\d+)?)x$/i);
		candidates.push({ url, width: width ? Number(width[1]) : undefined, density: density ? Number(density[1]) : undefined });
	}
	if (!candidates.length) return;
	const widthCandidates = candidates.filter(candidate => candidate.width !== undefined);
	if (widthCandidates.length) return widthCandidates.reduce((best, candidate) => candidate.width! > best.width! ? candidate : best).url;
	return candidates.reduce((best, candidate) => (candidate.density ?? 1) > (best.density ?? 1) ? candidate : best).url;
}

function isImageUrl(value: string): boolean {
	return /^(?:https?:)?\/\//i.test(value) || /^(?:\/|\.\.?\/)/.test(value)
		|| /\.(?:png|jpe?g|gif|webp|avif)(?:[?#]|$)/i.test(value);
}

function isSafeImageSource(value: string): boolean {
	if (/^data:/i.test(value)) return false;
	if (/^[a-z][\w+.-]*:/i.test(value) || value.startsWith('//')) {
		try {
			const url = new URL(value, 'https://image-source.invalid/');
			return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
		} catch { return false; }
	}
	return true;
}
