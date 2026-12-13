import { normalizePractice } from '../study/practice';
import { normalizeMindmap } from '../study/mindmap';
import { normalizeDeck } from '../study/deck';
import { htmlToMarkdown, markdownLabel, remoteImageEmbedsAsLinks } from './markdown';
import { activityBody, textValue } from './activity';
import { hasActivityImageReferences } from '../storage/assets';
import { redactSensitiveText } from '../storage/privacy';
import type { JsonObject, StrataActivity, StrataCourse, StrataUnit } from '../types';

function hasArticleVideo(data: JsonObject): boolean {
	if (data.has_video === false) return false;
	if (data.has_video === true) return true;
	if (typeof data.url === 'string' && data.url.trim().toLowerCase().startsWith('mux://')) return true;
	if (['video_url', 'video_download_url', 'video_id', 'video_asset_id', 'mux_asset_id'].some(key =>
		typeof data[key] === 'string' && data[key].trim())) return true;
	return !!data.video && (typeof data.video === 'string' || typeof data.video === 'object');
}

export function courseMarkdown(course: StrataCourse, links: string[], backupDate: string, instance: string): string {
	const description = remoteImageEmbedsAsLinks(htmlToMarkdown(textValue(course, 'description') ?? '', instance), instance);
	return `---\nstratalms: true\ncourse_id: "${course.id}"\nlast_backup: ${backupDate}\n---\n\n<!-- stratalms:content:start -->\n\n# ${markdownLabel(course.title)}\n\n${description}\n\n## Course contents\n\n${links.join('\n')}\n\n<!-- stratalms:content:end -->\n\n## My notes\n`;
}

export function unitMarkdown(root: string, course: StrataCourse, unit: StrataUnit, links: string[], instance: string): string {
	const description = remoteImageEmbedsAsLinks(htmlToMarkdown(textValue(unit, 'description') ?? '', instance), instance);
	return `---\nstratalms: true\ncourse_id: "${course.id}"\nunit_id: "${unit.id}"\n---\n\n<!-- stratalms:content:start -->\n\n# ${markdownLabel(unit.title)}\n\n[[${root}/Course|Back to course]]\n\n${description}\n\n## Activities\n\n${links.join('\n')}\n\n<!-- stratalms:content:end -->\n\n## My notes\n`;
}

export function activityMarkdown(instance: string, root: string, unitRoot: string, course: StrataCourse, unit: StrataUnit, activity: StrataActivity, data: JsonObject, preserveJson: boolean, videoDownloaded = false): string {
	const type = (activity.type ?? textValue(data, 'type') ?? 'UNKNOWN').toUpperCase();
	const hasVideo = type === 'ARTICLE' && (hasArticleVideo(data) || videoDownloaded);
	let body = activityBody(data, instance, type);
	if (preserveJson && normalizeDeck(data.ai_flashcards).length) {
		body += '\n\n```stratalms-tools\ncourse: ' + course.id + '\nactivity: ' + activity.id + '\n```';
	}
	if (preserveJson && normalizeMindmap(data.mindmap)) body += '\n\n```stratalms-mindmap\ncourse: ' + course.id + '\nactivity: ' + activity.id + '\n```';
	const selfCheckQuestions = normalizePractice(data.self_check_questions);
	const questionBank = normalizePractice(data.assessment_question_bank);
	if (preserveJson && (selfCheckQuestions.length || questionBank.length)) body += '\n\n```stratalms-practice\ncourse: ' + course.id + '\nactivity: ' + activity.id + '\n```';
	if (preserveJson && hasVideo) body += '\n\n```stratalms-video\ncourse: ' + course.id + '\nactivity: ' + activity.id + '\n```';
	if (hasActivityImageReferences(data)) body += '\n\n```stratalms-assets\ncourse: ' + course.id + '\nactivity: ' + activity.id + '\n```';
	const toolProperties = type === 'ARTICLE'
		? `has_video: ${hasVideo}\nvideo_downloaded: ${videoDownloaded}\nhas_flashcards: ${normalizeDeck(data.ai_flashcards).length > 0}\nhas_mindmap: ${!!normalizeMindmap(data.mindmap)}\n`
		: '';
	return `---\nstratalms: true\ninstance: ${JSON.stringify(instance)}\ncourse_id: "${course.id}"\nunit_id: "${unit.id}"\nactivity_id: "${activity.id}"\nactivity_type: ${JSON.stringify(type)}\ntitle: ${JSON.stringify(redactSensitiveText(activity.title))}\norder: ${activity.order}\n${toolProperties}last_backup: ${new Date().toISOString()}\ntags:\n  - stratalms\n---\n\n# ${markdownLabel(activity.title)}\n\n[[${unitRoot}/Unit|${markdownLabel(unit.title)}]] / [[${root}/Course|${markdownLabel(course.title)}]]\n\n<!-- stratalms:content:start -->\n\n${body}\n\n<!-- stratalms:content:end -->\n\n## My notes\n\n<!-- Add personal annotations below this line. -->\n`;
}

export function addDownloadedVideoEmbed(markdown: string, activityId: string): string {
	if (!/^[\w-]+$/.test(activityId)) return markdown;
	const embed = `<!-- stratalms:video:start -->\n![[../Assets/Videos/${activityId}.mp4]]\n<!-- stratalms:video:end -->`;
	if (markdown.includes('<!-- stratalms:video:start -->')) return markdown;
	const fence = String.fromCharCode(96).repeat(3);
	const controls = `\n\n${fence}stratalms-video\nactivity: ${activityId}\n${fence}`;
	const videoBlock = markdown.match(/```stratalms-video[^\n]*\n[\s\S]*?```/);
	if (videoBlock) return markdown.replace(videoBlock[0], `${embed}\n\n${videoBlock[0]}`);
	return markdown.replace('<!-- stratalms:content:end -->', `${embed}${controls}\n\n<!-- stratalms:content:end -->`);
}
