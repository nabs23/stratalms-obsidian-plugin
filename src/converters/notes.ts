import { normalizePractice } from '../study/practice';
import { normalizeMindmap } from '../study/mindmap';
import { normalizeDeck } from '../study/deck';
import {
	htmlToMarkdown,
	markdownLabel,
	remoteImageEmbedsAsLinks,
} from './markdown';
import { activityBody, textValue } from './activity';
import { redactSensitiveText } from '../storage/privacy';
import type {
	JsonObject,
	StrataActivity,
	StrataCourse,
	StrataUnit,
} from '../types';

function hasArticleVideo(data: JsonObject): boolean {
	if (data.has_video === false) return false;
	if (data.has_video === true) return true;
	if (
		typeof data.url === 'string' &&
		data.url.trim().toLowerCase().startsWith('mux://')
	)
		return true;
	if (
		[
			'video_url',
			'video_download_url',
			'video_id',
			'video_asset_id',
			'mux_asset_id',
		].some((key) => typeof data[key] === 'string' && data[key].trim())
	)
		return true;
	return (
		!!data.video &&
		(typeof data.video === 'string' || typeof data.video === 'object')
	);
}

export function courseMarkdown(
	course: StrataCourse,
	links: string[],
	backupDate: string,
	instance: string,
): string {
	const description = remoteImageEmbedsAsLinks(
		htmlToMarkdown(textValue(course, 'description') ?? '', instance),
		instance,
	);
	return `---\nstratalms: true\ncourse_id: "${course.id}"\nlast_backup: ${backupDate}\n---\n\n<!-- stratalms:content:start -->\n\n# ${markdownLabel(course.title)}\n\n${description}\n\n## Course contents\n\n${links.join('\n')}\n\n<!-- stratalms:content:end -->\n\n## My notes\n`;
}

export function unitMarkdown(
	root: string,
	course: StrataCourse,
	unit: StrataUnit,
	links: string[],
	instance: string,
): string {
	const description = remoteImageEmbedsAsLinks(
		htmlToMarkdown(textValue(unit, 'description') ?? '', instance),
		instance,
	);
	return `---\nstratalms: true\ncourse_id: "${course.id}"\nunit_id: "${unit.id}"\n---\n\n<!-- stratalms:content:start -->\n\n# ${markdownLabel(unit.title)}\n\n[[${root}/Course|Back to course]]\n\n${description}\n\n## Activities\n\n${links.join('\n')}\n\n<!-- stratalms:content:end -->\n\n## My notes\n`;
}

export function activityMarkdown(
	instance: string,
	root: string,
	unitRoot: string,
	course: StrataCourse,
	unit: StrataUnit,
	activity: StrataActivity,
	data: JsonObject,
	preserveJson: boolean,
	videoDownloaded = false,
): string {
	const type = (
		activity.type ??
		textValue(data, 'type') ??
		'UNKNOWN'
	).toUpperCase();
	const hasVideo =
		type === 'ARTICLE' && (hasArticleVideo(data) || videoDownloaded);
	let body = activityBody(data, instance, type);
	const launchers: string[] = [];
	if (type === 'ARTICLE') launchers.push('stratalms-learning-ui');
	if (type === 'ARTICLE' && (preserveJson && hasVideo || videoDownloaded)) launchers.push('stratalms-video');
	const videoUrl =
		typeof data.url === 'string' &&
		/(?:youtube\.com|youtu\.be)/i.test(data.url)
			? data.url
			: undefined;
	const articleVideo: string[] = [];
	if (
		type === 'ARTICLE' &&
		(Array.isArray(data.slides) || Array.isArray(data.html_slides))
	) {
		launchers.push('stratalms-slide-audio');
		launchers.push('stratalms-slide-images');
	}
	if (videoUrl && !videoDownloaded) articleVideo.push('```stratalms-inline-video\n```');
	if (articleVideo.length) body = [...articleVideo, body].join('\n\n');
	if (normalizeDeck(data.ai_flashcards).length) {
		launchers.push('stratalms-tools');
	}
	if (Array.isArray(data.slides) && data.slides.length)
		launchers.push('stratalms-slides');
	if (Array.isArray(data.html_slides) && data.html_slides.length)
		launchers.push('stratalms-html-slides');
	if (normalizeMindmap(data.mindmap)) launchers.push('stratalms-mindmap');
	if (
		type === 'ASSESSMENT' &&
		preserveJson &&
		Array.isArray(data.assessment_question_bank) &&
		data.assessment_question_bank.length
	)
		launchers.push('stratalms-assessment', 'stratalms-assessment-pdf');
	else if (
		preserveJson &&
		(normalizePractice(data.self_check_questions).length ||
			normalizePractice(data.assessment_question_bank).length)
	)
		launchers.push('stratalms-practice');
	if (type === 'ARTICLE') launchers.push('stratalms-article-pdf');
	if (launchers.length)
		body = `## Activity tools\n\n\`\`\`stratalms-activity-tools\n${launchers.join('\n')}\n\`\`\`\n\n---\n\n${body}`;
	const toolProperties =
		type === 'ARTICLE'
			? `has_video: ${hasVideo}\nvideo_downloaded: ${videoDownloaded}\nhas_flashcards: ${normalizeDeck(data.ai_flashcards).length > 0}\nhas_mindmap: ${!!normalizeMindmap(data.mindmap)}\n`
			: '';
	return `---\nstratalms: true\ninstance: ${JSON.stringify(instance)}\ncourse_id: "${course.id}"\nunit_id: "${unit.id}"\nactivity_id: "${activity.id}"\nactivity_type: ${JSON.stringify(type)}\ntitle: ${JSON.stringify(redactSensitiveText(activity.title))}\norder: ${activity.order}\n${toolProperties}last_backup: ${new Date().toISOString()}\ntags:\n  - stratalms\n---\n\n# ${markdownLabel(activity.title)}\n\n[[${unitRoot}/Unit|${markdownLabel(unit.title)}]] / [[${root}/Course|${markdownLabel(course.title)}]]\n\n<!-- stratalms:content:start -->\n\n${body}\n\n<!-- stratalms:content:end -->\n\n## My notes\n\n<!-- Add personal annotations below this line. -->\n`;
}

export function addDownloadedVideoEmbed(
	markdown: string,
	activityId: string,
): string {
	if (!/^[\w-]+$/.test(activityId)) return markdown;
	const embed = `<!-- stratalms:video:start -->\n![[../../Assets/Videos/${activityId}.mp4]]\n<!-- stratalms:video:end -->`;
	if (markdown.includes('<!-- stratalms:video:start -->')) return markdown;
	const toolsEnd = markdown.match(/```stratalms-activity-tools\r?\n[\s\S]*?```\r?\n\r?\n---\r?\n\r?\n/);
	if (toolsEnd?.index !== undefined) {
		const insertion = toolsEnd.index + toolsEnd[0].length;
		return `${markdown.slice(0, insertion)}${embed}\n\n${markdown.slice(insertion)}`;
	}
	return markdown.replace(
		'<!-- stratalms:content:end -->',
		`${embed}\n\n<!-- stratalms:content:end -->`,
	);
}

export function removeDownloadedVideoEmbed(
	markdown: string,
	activityId: string,
): string {
	if (!/^[\w-]+$/.test(activityId)) return markdown;
	const embed = new RegExp(
		`^<!-- stratalms:video:start -->\\r?\\n!\\[\\[(?:\\.\\./){1,2}Assets/Videos/${activityId}\\.mp4\\]\\]\\r?\\n<!-- stratalms:video:end -->\\r?\\n\\r?\\n`,
		'm',
	);
	return markdown.replace(embed, '');
}
