/** Apply a text transform outside fenced and inline Markdown code spans. */
export function transformOutsideMarkdownCode(value: string, transform: (text: string) => string): string {
	let output = '';
	let fence: { marker: '`' | '~'; length: number; quoteDepth: number } | undefined;
	let indentedCodeQuoteDepth: number | undefined;
	for (const line of value.match(/[^\n]*(?:\n|$)/g) ?? []) {
		if (!line) continue;
		const content = line.replace(/\r?\n$/, '');
		const quotePrefix = content.match(/^(?: {0,3}>[ \t]?)+/)?.[0] ?? '';
		const quoteDepth = (quotePrefix.match(/>/g) ?? []).length;
		const body = content.slice(quotePrefix.length);
		if (fence) {
			if (quoteDepth >= fence.quoteDepth) {
				const closing = quoteDepth === fence.quoteDepth ? body.match(/^ {0,3}(`+|~+)[ \t]*$/)?.[1] : undefined;
				if (closing?.[0] === fence.marker && closing.length >= fence.length) fence = undefined;
				else { output += line; continue; }
			} else fence = undefined;
		}
		if (/^(?: {4,}|\t)/.test(body) || (indentedCodeQuoteDepth === quoteDepth && !body.trim())) {
			indentedCodeQuoteDepth = quoteDepth;
			output += line;
			continue;
		}
		indentedCodeQuoteDepth = undefined;
		const opening = body.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
		if (opening) {
			fence = { marker: opening[0] as '`' | '~', length: opening.length, quoteDepth };
			output += line;
			continue;
		}
		output += quotePrefix + transformInlineCode(body, transform) + line.slice(content.length);
	}
	return output;
}

function transformInlineCode(value: string, transform: (text: string) => string): string {
	const inlineCode = /(`+)(?!`)(.*?)\1(?!`)/g;
	let output = '';
	let cursor = 0;
	for (const match of value.matchAll(inlineCode)) {
		const index = match.index ?? cursor;
		output += transform(value.slice(cursor, index)) + match[0];
		cursor = index + match[0].length;
	}
	return output + transform(value.slice(cursor));
}
