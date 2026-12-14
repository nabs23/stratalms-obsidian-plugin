import type { JsonObject } from '../types';
import { destination, htmlToMarkdown, markdownLabel } from './markdown';

export function textValue(
	value: JsonObject,
	...keys: string[]
): string | undefined {
	for (const key of keys) {
		const field = value[key];
		if (typeof field === 'string' && field.trim()) return field.trim();
	}
	return undefined;
}

function singleLine(value: string): string {
	return value
		.replace(/[\r\n\t]+/g, ' ')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

function resource(label: string, value: unknown, instance: string): string {
	const url = typeof value === 'string' && destination(value, instance);
	return url ? `[${label}](${url})` : '';
}

export function activityBody(
	data: JsonObject,
	instance: string,
	type: string,
): string {
	const sections: string[] = [];
	const add = (heading: string, content: string | undefined) => {
		if (content?.trim()) sections.push(`## ${heading}\n\n${content}`);
	};
	const description = textValue(data, 'description');
	const body = textValue(
		data,
		'content',
	);
	if (body) sections.push(htmlToMarkdown(body, instance));

	if (type === 'ASSESSMENT') {
		const questions = Array.isArray(data.assessment_question_bank) ? data.assessment_question_bank : [];
		if (questions.length) {
			sections.push(questions.map((question, index) => {
				if (!question || typeof question !== 'object') return '';
				const item = question as Record<string, unknown>;
				const prompt = textValue(item, 'text', 'prompt', 'question');
				return prompt ? `### Question ${index + 1}\n\n${htmlToMarkdown(prompt, instance)}` : '';
			}).filter(Boolean).join('\n\n'));
		} else if (description) sections.push(htmlToMarkdown(description, instance));
		const fields: [string, unknown][] = [
			['Questions', data.assessment_questions_to_ask],
			['Time limit (minutes)', data.assessment_time_limit_in_minutes],
			['Allowed attempts', data.assessment_allowed_attempts],
			['Deadline', data.assessment_deadline],
		];
		const details = fields.filter(
			([, value]) =>
				typeof value === 'number' ||
				(typeof value === 'string' && value.trim()),
		);
		add(
			'Assessment details',
			details
				.map(
					([label, value]) =>
						`- ${label}: ${markdownLabel(singleLine(String(value)))}`,
				)
				.join('\n'),
		);
	}
	const labels: Record<string, string> = {
		VIDEO: 'Open video',
		FILE: 'Open file',
		EXTERNAL_LINK: 'Open website',
	};
	add(
		'Resources',
		[
		labels[type] ? resource(labels[type], data.url, instance) : '',
		]
			.filter(Boolean)
			.join('\n\n'),
	);
	return (
		sections.join('\n\n') ||
		'No activity content was provided by StrataLMS.'
	);
}
