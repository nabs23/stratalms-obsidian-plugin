import { redactSensitiveText } from './privacy';

// Obsidian link delimiters and reserved filename characters cannot appear in generated paths.
const reserved = /[\\/:*?"<>|#^[\]]/g;
const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function cleanComponent(value: string): string {
	let result = '';
	let bytes = 0;
	const encoder = new TextEncoder();
	for (const character of value.trim().replace(reserved, '').replace(/\s+/g, ' ')) {
		const code = character.codePointAt(0) ?? 0;
		if (code < 32 || code === 127) continue;
		bytes += encoder.encode(character).length;
		if (bytes > 180) break;
		result += character;
	}
	result = result.replace(/^\.+|[. ]+$/g, '').trim();
	return device.test(result) ? '_' + result : result;
}

export function safeName(value: string, fallback: string): string {
	return cleanComponent(redactSensitiveText(value)) || cleanComponent(redactSensitiveText(fallback)) || 'Untitled';
}

function validComponent(part: string): boolean {
	return part.length > 0 && part === part.trim() && !part.startsWith('.') && !part.endsWith('.')
		&& !device.test(part) && !part.match(reserved)
		&& Array.from(part).every(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127);
}

export function backupDirectory(value: string): string {
	const directory = value.trim().replace(/\/+$/, '');
	if (!directory || !directory.split('/').every(validComponent)) {
		throw new Error('Enter a vault-relative backup folder, such as StrataLMS or Courses/StrataLMS.');
	}
	return directory;
}

export function isActivityNotePath(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const parts = value.split('/');
	if (parts.length === 2) {
		return validComponent(parts[0] ?? '') && /^\d+ - .+/.test(parts[0] ?? '')
			&& /^\d+ - .+\.md$/.test(parts[1] ?? '') && validComponent(parts[1] ?? '');
	}
	if (parts.length !== 3 || !parts.slice(0, 2).every(part => validComponent(part) && /^\d+ - .+/.test(part))) return false;
	// Read activity notes from older backups that used flat Markdown files.
	return parts[2] === 'index.md' || (/^\d+ - .+\.md$/.test(parts[2] ?? '') && validComponent(parts[2] ?? ''));
}
