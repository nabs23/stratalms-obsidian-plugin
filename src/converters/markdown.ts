import { redactSensitiveText } from '../storage/privacy';
import { transformOutsideMarkdownCode } from '../markdown/code';
import { selectHtmlImageSource } from '../markdown/images';

export function destination(raw: string | null, instance: string): string | undefined {
	if (!raw?.trim()) return;
	try {
		const url = new URL(redactSensitiveText(raw), instance.endsWith('/') ? instance : instance + '/');
		if (['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password) {
			return `<${url.href}>`;
		}
	} catch { /* Keep the label for malformed links. */ }
	return undefined;
}

export function markdownLabel(value: string): string {
	return redactSensitiveText(value).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
		.replace(/([\\`*_{}()#+.!|<>])/g, '\\$1').replaceAll('[', '\\[').replaceAll(']', '\\]');
}

/** Keep remote images as explicit links so opening a note never fetches them implicitly. */
export function remoteImageEmbedsAsLinks(value: string, instance?: string): string {
	return transformOutsideMarkdownCode(value, text => text.replace(
		/!\[([^\]]*)\]\(\s*(<([^>\n]+)>|([^\s)]+))(\s+(?:"[^"]*"|'[^']*'))?\s*\)/gi,
		(match, label: string, original: string, angled: string | undefined, bare: string | undefined, title: string | undefined) => {
			const raw = angled ?? bare ?? '';
			try {
				const base = instance ? (instance.endsWith('/') ? instance : instance + '/') : undefined;
				const url = new URL(redactSensitiveText(raw), base);
				if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return label;
				return `[${label}](<${url.href}>${title ?? ''})`;
			} catch {
				return `[${label}](${original}${title ?? ''})`;
			}
		},
	));
}

function fence(text: string, minimum: number): string {
	const longest = (text.match(/`+/g) ?? []).reduce((length, run) => Math.max(length, run.length), 0);
	return '`'.repeat(Math.max(minimum, longest + 1));
}

/** Convert a detached document so imported media and scripts stay inert. */
export function htmlToMarkdown(value: string, instance: string, parser?: DOMParser): string {
	if (!/^\s*<(?:!doctype|[a-z][\w-]*[\s/>])/i.test(value)) {
		return redactSensitiveText(convertEmbeddedImages(value, instance, parser));
	}
	const markup = `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"></head><body>${value}</body></html>`;
	const parsed = (parser ?? new DOMParser()).parseFromString(markup, 'text/html');

	function children(node: Node): string {
		return Array.from(node.childNodes, render).join('');
	}

	function render(node: Node): string {
		if (node.nodeType === 3) return redactSensitiveText(node.textContent ?? '').replace(/\s+/g, ' ')
			.replace(/([\\`*_[\]<>])/g, '\\$1');
		if (node.nodeType !== 1) return '';
		const el = node as Element;
		const tag = el.tagName.toLowerCase();
		if (['script', 'style', 'iframe', 'object', 'embed', 'svg', 'template', 'head', 'form'].includes(tag)) return '';
		if (tag === 'pre' || tag === 'code') {
			const text = redactSensitiveText(el.textContent ?? '');
			const ticks = fence(text, tag === 'pre' ? 3 : 1);
			return tag === 'pre' ? `\n\n${ticks}\n${text}\n${ticks}\n\n` : `${ticks} ${text} ${ticks}`;
		}
		if (tag === 'ol' || tag === 'ul') {
			let ordinal = Number(el.getAttribute('start') ?? 1);
			const items = Array.from(el.children).filter(child => child.tagName.toLowerCase() === 'li');
			return '\n\n' + items.map(item => {
				const marker = tag === 'ul' ? '- ' : `${ordinal++}. `;
				return marker + children(item).trim().replace(/\n+/g, '\n' + ' '.repeat(marker.length));
			}).join('\n') + '\n\n';
		}
		if (tag === 'table') {
			const rows = Array.from(el.querySelectorAll('tr')).filter(row => row.closest('table') === el)
				.map(row => Array.from(row.children, cell => children(cell).trim().replace(/\n+/g, ' ').replace(/\|/g, '\\|')));
			if (!rows.length) return '';
			const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
			if (!el.querySelector('tr')?.querySelector('th')) rows.unshift(Array<string>(columns).fill(''));
			rows.splice(1, 0, Array<string>(columns).fill('---'));
			return '\n\n' + rows.map(row => '| ' + Array.from({ length: columns }, (_, index) => row[index] ?? '').join(' | ') + ' |').join('\n') + '\n\n';
		}
		const content = children(el);
		if (tag === 'a' || tag === 'img') {
			const imageSource = tag === 'img' ? selectHtmlImageSource({
				src: el.getAttribute('src'),
				srcset: el.getAttribute('srcset'),
				'data-src': el.getAttribute('data-src'),
				'data-original': el.getAttribute('data-original'),
				'data-lazy-src': el.getAttribute('data-lazy-src'),
			}) ?? null : null;
			const url = destination(tag === 'img' ? imageSource : el.getAttribute('href'), instance);
			const label = tag === 'img' ? (el.getAttribute('alt') || 'Image').replace(/([\\[\]])/g, '\\$1') : content;
			const safeLabel = redactSensitiveText(label);
			return url ? `${tag === 'img' ? '!' : ''}[${safeLabel || 'Link'}](${url})` : safeLabel;
		}
		if (/^h[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${content.trim()}\n\n`;
		switch (tag) {
			case 'p': case 'div': case 'section': case 'article': return `\n\n${content.trim()}\n\n`;
			case 'strong': case 'b': return `**${content}**`;
			case 'em': case 'i': return `*${content}*`;
			case 'br': return '  \n';
			case 'blockquote': return '\n\n' + content.trim().split('\n').map(line => '> ' + line).join('\n') + '\n\n';
			default: return content;
		}
	}
	return children(parsed.body).trim();
}

function convertEmbeddedImages(value: string, instance: string, parser?: DOMParser): string {
	const convertImages = (text: string) => text.replace(/<(pre|code)\b([^>]*)>([\s\S]*?)<\/\1\s*>|<img\b[^>]*>/gi,
		(match, codeTag: string | undefined, attributes: string | undefined, contents: string | undefined) => {
			if (codeTag) {
				const literal = (contents ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
				return `<${codeTag}${attributes ?? ''}>${literal}</${codeTag}>`;
			}
			return htmlToMarkdown(match, instance, parser);
		});
	return transformOutsideMarkdownCode(value, convertImages);
}
