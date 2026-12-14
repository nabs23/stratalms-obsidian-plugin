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

function bullets(value: unknown): string {
	const items = Array.isArray(value) ? value : [value];
	return items
		.filter(
			(item): item is string => typeof item === 'string' && !!item.trim(),
		)
		.map((item) => '- ' + singleLine(item))
		.join('\n');
}

function singleLine(value: string): string {
	return value
		.replace(/[\r\n\t]+/g, ' ')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

function keyConcepts(value: unknown): string {
	const items = Array.isArray(value) ? value : [value];
	return items
		.filter(
			(item): item is string => typeof item === 'string' && !!item.trim(),
		)
		.map((item) => {
			const label = singleLine(item);
			const target = label
				.replace(/\[|\]|\||#|\^/g, ' ')
				.replace(/\s{2,}/g, ' ')
				.trim();
			return target ? `[[${target}]]` : '';
		})
		.filter(Boolean)
		.join(' · ');
}

function resource(label: string, value: unknown, instance: string): string {
	const url = typeof value === 'string' && destination(value, instance);
	return url ? `[${label}](${url})` : '';
}

function imageResource(
	label: string,
	value: unknown,
	instance: string,
): string {
	const url = typeof value === 'string' && destination(value, instance);
	return url ? `![${label}](${url})` : '';
}

function slideNotes(value: unknown, instance: string): string {
	if (!Array.isArray(value)) return '';
	const slides = value.filter(
		(slide): slide is JsonObject =>
			!!slide && typeof slide === 'object' && !Array.isArray(slide),
	);
	return slides
		.sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
		.map((slide, index) => {
			const content = textValue(slide, 'content', 'html');
			const title = textValue(slide, 'title') ?? `Slide ${index + 1}`;
			const subtitle = textValue(slide, 'subtitle');
			return [
				'### ' + markdownLabel(singleLine(title)),
				subtitle && markdownLabel(singleLine(subtitle)),
				content && htmlToMarkdown(content, instance),
				bullets(slide.summary_points),
				imageResource('Slide image', slide.image_url, instance),
				resource('Slide audio', slide.audio_url, instance),
			]
				.filter(Boolean)
				.join('\n\n');
		})
		.join('\n\n');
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
		type === 'ARTICLE' ? resource(labels[type] ?? 'Open resource', data.url, instance) : '',
		]
			.filter(Boolean)
			.join('\n\n'),
	);
	return (
		sections.join('\n\n') ||
		'No activity content was provided by StrataLMS.'
	);
}
