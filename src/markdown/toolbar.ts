import { MarkdownRenderChild, Platform, TFile } from 'obsidian';
import { readLocalDeck, readReviewState, recordReview } from '../study/local';
import { FLASHCARDS_VIEW, FlashcardsView } from '../views/flashcards';
import { PRACTICE_VIEW, PracticeView } from '../views/practice';
import { readLocalMindmap, readLocalPractice, readLocalSlides, readLocalVideo } from '../study/local';
import { readLocalHtmlSlides } from '../study/local';
import { MINDMAP_VIEW, MindmapView } from '../views/mindmap';
import { SLIDES_VIEW, SlidesView } from '../views/slides';
import { HTML_SLIDES_VIEW, HtmlSlidesView } from '../views/html-slides';
import { showError } from '../storage/vault';
import { backupDirectory } from '../storage/paths';
import { downloadVideo } from '../storage/video';
import { normalizeInstanceUrl } from '../api/client';
import { activityHeaderHash } from '../backup/merge';
import { addDownloadedVideoEmbed, removeDownloadedVideoEmbed } from '../converters/notes';
import type StrataLMSPlugin from '../main';
import { LEARNING_UI_VIEW, LearningUiView } from '../views/learning-ui';

export function registerStudyTools(plugin: StrataLMSPlugin): void {
	plugin.registerView(LEARNING_UI_VIEW, leaf => new LearningUiView(leaf));
	plugin.registerMarkdownCodeBlockProcessor('stratalms-learning-ui', (source, el, ctx) => {
		el.addClass('stratalms-activity-tool');
		const htmlPath = ctx.sourcePath.replace(/\/index\.md$/, '/learning-ui.html');
		const child = new MarkdownRenderChild(el);
		ctx.addChild(child);
		const button = el.createEl('button', { text: 'Open styled content', cls: 'stratalms-activity-tool-button' });
		child.registerDomEvent(button, 'click', () => {
			button.disabled = true;
			void (async () => {
				let html = plugin.app.vault.getAbstractFileByPath(htmlPath);
				const note = plugin.app.vault.getAbstractFileByPath(ctx.sourcePath);
				const meta = note instanceof TFile ? plugin.app.metadataCache.getFileCache(note)?.frontmatter : undefined;
				if (!(html instanceof TFile) && meta?.course_id && meta.activity_id && plugin.client.hasToken) {
					const data = await plugin.client.activity(String(meta.course_id), String(meta.activity_id));
					if (typeof data.learning_ui_html === 'string' && data.learning_ui_html.trim()) {
						await plugin.app.vault.create(htmlPath, data.learning_ui_html);
						html = plugin.app.vault.getAbstractFileByPath(htmlPath);
					}
				}
				if (!(html instanceof TFile)) throw new Error('Styled activity HTML is unavailable. Back up the course again while connected.');
				await plugin.app.workspace.getLeaf('tab').setViewState({ type: LEARNING_UI_VIEW, active: true, state: { path: htmlPath } });
			})().catch(error => { showError(error); }).finally(() => { button.disabled = false; });
		});
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-inline-video', async (_source, el, ctx) => {
		const note = plugin.app.vault.getAbstractFileByPath(ctx.sourcePath);
		if (!(note instanceof TFile)) return;
		try {
			const meta = plugin.app.metadataCache.getFileCache(note)?.frontmatter;
			const id = meta?.activity_id;
			if (typeof id !== 'string' && typeof id !== 'number') throw new Error('Activity ID is missing from this note.');
			const local = await readLocalVideo(plugin.app, ctx.sourcePath);
			if (local?.videoFile && !local.videoStale) {
				const markdown = await plugin.app.vault.cachedRead(note);
				if (removeDownloadedVideoEmbed(markdown, local.activityId) !== markdown) return;
			}
			const root = note.parent?.parent?.parent;
			if (!root) throw new Error('Activity backup folder could not be found.');
			const sourceFile = plugin.app.vault.getAbstractFileByPath(`${root.path}/Data/Activities/${id}.json`);
			if (!(sourceFile instanceof TFile)) throw new Error('Saved activity JSON is missing.');
			const data = JSON.parse(await plugin.app.vault.cachedRead(sourceFile)) as Record<string, unknown>;
			if (typeof data.url !== 'string') throw new Error('No video URL was saved for this activity.');
			const url = data.url;
			if (url.startsWith('mux://')) {
				const playbackId = url.slice('mux://'.length).split(/[?#]/)[0];
				if (!playbackId || !/^[\w-]+$/.test(playbackId)) throw new Error('The Mux playback ID is invalid.');
				const player = document.createElement('mux-player');
				player.classList.add('stratalms-inline-mux-player');
				el.appendChild(player);
				player.setAttribute('playback-id', playbackId);
				player.setAttribute('stream-type', 'on-demand');
				player.setAttribute('metadata-video-title', String(meta?.title ?? 'StrataLMS activity'));
				const scriptId = 'stratalms-mux-player-script';
				if (!document.getElementById(scriptId)) {
					const script = document.createElement('script');
					script.id = scriptId;
					script.src = 'https://cdn.jsdelivr.net/npm/@mux/mux-player@latest/dist/mux-player.js';
					script.defer = true;
					document.head.appendChild(script);
				}
			} else {
				const embedUrl = youtubeEmbedUrl(url);
				if (!embedUrl) throw new Error('This video URL cannot be embedded.');
				el.createEl('iframe', { cls: 'stratalms-inline-video-frame', attr: { src: embedUrl, title: 'Activity video', allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share', allowfullscreen: 'true', referrerpolicy: 'no-referrer' } });
			}
		} catch (error) { el.createEl('small', { text: error instanceof Error ? error.message : 'Could not render activity video.' }); }
	});
	plugin.registerView(MINDMAP_VIEW, leaf => new MindmapView(leaf));
	plugin.registerView(SLIDES_VIEW, leaf => new SlidesView(leaf));
	plugin.registerView(HTML_SLIDES_VIEW, leaf => new HtmlSlidesView(leaf));
	plugin.registerView(PRACTICE_VIEW, leaf => new PracticeView(leaf));
	plugin.registerView(FLASHCARDS_VIEW, leaf => new FlashcardsView(leaf));
	plugin.registerMarkdownCodeBlockProcessor('stratalms-mindmap', async (_source, el, ctx) => {
		el.addClass('stratalms-activity-tool');
		try {
			const map = await readLocalMindmap(plugin.app, ctx.sourcePath);
			if (!map) { el.createEl('small', { text: 'No local mindmap available.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: 'Open mindmap', cls: 'stratalms-activity-tool-button' });
			child.registerDomEvent(button, 'click', () => {
				const leaf = plugin.app.workspace.getLeaf('tab');
				void leaf.setViewState({ type: MINDMAP_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch { el.createEl('small', { text: 'Unable to read the local mindmap.' }); }
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-slides', async (_source, el, ctx) => {
		el.addClass('stratalms-activity-tool');
		try {
			const slides = await readLocalSlides(plugin.app, ctx.sourcePath);
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: `Open slides (${slides.length})`, cls: 'stratalms-activity-tool-button' });
			child.registerDomEvent(button, 'click', () => {
				void plugin.app.workspace.getLeaf('tab').setViewState({ type: SLIDES_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch (error) { el.createEl('small', { text: error instanceof Error ? error.message : 'Could not load saved slides.' }); }
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-html-slides', async (_source, el, ctx) => {
		el.addClass('stratalms-activity-tool');
		try {
			const slides = await readLocalHtmlSlides(plugin.app, ctx.sourcePath);
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: `Open HTML slides (${slides.length})`, cls: 'stratalms-activity-tool-button' });
			child.registerDomEvent(button, 'click', () => {
				void plugin.app.workspace.getLeaf('tab').setViewState({ type: HTML_SLIDES_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch (error) { el.createEl('small', { text: error instanceof Error ? error.message : 'Could not load HTML slides.' }); }
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-practice', async (_source, el, ctx) => {
		el.addClass('stratalms-activity-tool');
		try {
			const practice = await readLocalPractice(plugin.app, ctx.sourcePath);
			if (!practice) { el.createEl('small', { text: 'No local practice questions available.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: `Practice questions (${practice.questions.length})`, cls: 'stratalms-activity-tool-button' });
			child.registerDomEvent(button, 'click', () => {
				const leaf = Platform.isDesktopApp ? plugin.app.workspace.openPopoutLeaf() : plugin.app.workspace.getLeaf('tab');
				void leaf.setViewState({ type: PRACTICE_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch { el.createEl('small', { text: 'Unable to read local practice questions.' }); }
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-tools', async (_source, el, ctx) => {
		el.addClass('stratalms-activity-tool');
		try {
			const deck = await readLocalDeck(plugin.app, ctx.sourcePath);
			if (!deck) { el.createEl('small', { text: 'No flashcards were found in the saved ai_flashcards field.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: `Study flashcards (${deck.cards.length})`, cls: 'stratalms-activity-tool-button' });
			child.registerDomEvent(button, 'click', () => {
				void plugin.app.workspace.getLeaf('tab').setViewState({ type: FLASHCARDS_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch (error) { el.createEl('small', { text: error instanceof Error ? error.message : 'Could not render flashcards.' }); }
	});
	// Consume legacy image-control blocks so their old course/activity payload is never shown as code.
	plugin.registerMarkdownCodeBlockProcessor('stratalms-assets', () => {});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-video', async (_source, el, ctx) => {
		try {
			const local = await readLocalVideo(plugin.app, ctx.sourcePath);
			if (!local) { el.createEl('small', { text: 'Video controls are available in article notes with local activity data.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const status = el.createEl('small');
			const controls = el.createDiv();
			let controller: AbortController | undefined;
			child.register(() => controller?.abort());
			if (local.videoFile) {
				status.setText(local.videoStale
					? `Outdated video cached (${Math.ceil((local.videoFile.stat.size ?? 0) / 1024 / 1024)} MB).`
					: `Video downloaded (${Math.ceil((local.videoFile.stat.size ?? 0) / 1024 / 1024)} MB).`);
				const remove = controls.createEl('button', { text: local.videoStale ? 'Remove outdated video' : 'Remove downloaded video' });
				child.registerDomEvent(remove, 'click', () => {
					remove.disabled = true;
					void (async () => {
						try {
							await plugin.runCourseOperation(local.courseId, 'video removal', async () => {
								const current = await readLocalVideo(plugin.app, ctx.sourcePath);
								if (current?.videoFile?.path !== local.videoFile!.path) {
									throw new Error('The cached video changed. Reopen the note and try again.');
								}
								await plugin.app.vault.process(current.note, content => content.replace(new RegExp(`<!-- stratalms:video:start -->[\\s\\S]*?<!-- stratalms:video:end -->\\n?\\n?`), ''));
								await setVideoDownloaded(plugin, current.note, current.rootPath, current.courseId, current.activityId, false);
								await plugin.app.fileManager.trashFile(current.videoFile);
							}, false);
							status.setText('Downloaded video removed.');
						} catch (error) {
							showError(error);
							status.setText(error instanceof Error ? error.message : 'Could not remove the downloaded video.');
							remove.disabled = false;
						}
					})();
				});
				return;
			}
			let readyUrl: string | undefined;
			let failureStage: 'availability' | 'download' | 'save' = 'availability';
			const check = controls.createEl('button', { text: plugin.client.hasToken ? 'Check video availability' : 'Connect to download video' });
			if (!plugin.client.hasToken || normalizeInstanceUrl(plugin.settings.instanceUrl) !== normalizeInstanceUrl(local.instance)) {
						status.setText('Sign in to the connected instance to check video availability.');
				check.disabled = true;
				return;
			}
			child.registerDomEvent(check, 'click', () => {
				check.disabled = true;
				void (async () => {
					try {
						if (!readyUrl) {
							failureStage = 'availability';
							const result = await plugin.client.videoStatus(local.courseId, local.activityId);
						if (result.status === 'preparing') { status.setText('The video is still preparing. Check again later.'); return; }
						if (result.status === 'unavailable') { status.setText('This article video is unavailable for download.'); return; }
						readyUrl = result.url;
						check.setText('Download video');
						status.setText('The video is ready.');
						return;
						}
						check.setText('Downloading video…');
						failureStage = 'download';
						controller = new AbortController();
						const cancel = controls.createEl('button', { text: 'Cancel download' });
						child.registerDomEvent(cancel, 'click', () => controller?.abort());
						const result = await plugin.runCourseOperation(local.courseId, 'video download', async operationSignal => {
							const current = await readLocalVideo(plugin.app, ctx.sourcePath);
							if (!local.sourceHash || current?.sourceHash !== local.sourceHash) {
								throw new Error('This activity changed after the video status check. Reopen the note and try again.');
							}
							const abortDownload = () => controller?.abort();
							operationSignal.addEventListener('abort', abortDownload, { once: true });
							try {
								if (operationSignal.aborted) abortDownload();
								const download = await downloadVideo(plugin.app.vault, readyUrl!, current.videoPath, current.activityId, controller!.signal, (received, total) => {
									check.setText(total ? `Downloading video (${Math.floor(received / total * 100)}%)` : `Downloading video (${Math.ceil(received / 1024 / 1024)} MB)`);
								});
								failureStage = 'save';
								await plugin.app.vault.process(current.note, content => addDownloadedVideoEmbed(content, current.activityId));
								await setVideoDownloaded(plugin, current.note, current.rootPath, current.courseId, current.activityId, true, local.sourceHash);
								return download;
							} finally {
								operationSignal.removeEventListener('abort', abortDownload);
							}
						});
						status.setText(`Video downloaded (${Math.ceil(result.size / 1024 / 1024)} MB).`);
						check.remove();
					} catch (error) {
						if (!plugin.client.hasToken) await plugin.clearExpiredSession();
						const message = videoFailureMessage(error, failureStage);
						showError(new Error(message));
						status.setText(message);
						check.setText(failureStage === 'availability' ? 'Retry availability check' : failureStage === 'save' ? 'Retry saving video' : 'Retry video download');
					} finally {
						controls.querySelectorAll('button').forEach(button => { if (button.textContent === 'Cancel download') button.remove(); });
						check.disabled = false;
					}
				})();
			});
		} catch (error) { el.createEl('small', { text: error instanceof Error ? error.message : 'Unable to read the local video details.' }); }
	});
}

function videoFailureMessage(error: unknown, stage: 'availability' | 'download' | 'save'): string {
	const message = error instanceof Error ? error.message : 'Unknown error.';
	if (stage === 'save' && /Cannot read properties of null \(reading ['"]saving['"]\)/i.test(message)) {
		return 'The video downloaded, but Obsidian could not save the activity note or backup manifest. Retry saving video to reuse the downloaded file.';
	}
	const label = stage === 'availability' ? 'Video availability check failed' : stage === 'download' ? 'Video download failed' : 'The video downloaded, but saving it to the activity backup failed';
	return `${label}: ${message}`;
}

function youtubeEmbedUrl(raw: string): string | undefined {
	try {
		const url = new URL(raw);
		let id = url.hostname.endsWith('youtu.be') ? url.pathname.slice(1) : url.searchParams.get('v') ?? '';
		if (!id && url.pathname.startsWith('/embed/')) id = url.pathname.split('/')[2] ?? '';
		return /^[\w-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : undefined;
	} catch { return undefined; }
}

async function setVideoDownloaded(plugin: StrataLMSPlugin, note: TFile, rootPath: string, courseId: string, activityId: string, downloaded: boolean, expectedSourceHash?: string): Promise<void> {
	const path = `${rootPath}/Data/manifest.json`;
	const file = plugin.app.vault.getAbstractFileByPath(path);
	if (!(file instanceof TFile)) throw new Error('The course manifest is missing. Back up the course again.');
	const initial = JSON.parse(await plugin.app.vault.cachedRead(file)) as { course_id?: unknown; activities?: Record<string, { video_downloaded?: boolean; header_hash?: string; source_hash?: string; video_source_hash?: string }> };
	const current = initial.activities?.[activityId];
	if (String(initial.course_id) !== courseId || !current || (downloaded && (!expectedSourceHash || current.source_hash !== expectedSourceHash))) {
		throw new Error('The course activity changed during the video download. Back up the course again.');
	}
	const headerUntouched = current.header_hash === await activityHeaderHash(await plugin.app.vault.cachedRead(note));
	await plugin.app.vault.process(note, content => updateVideoFrontmatter(content, downloaded));
	const nextHeaderHash = headerUntouched ? await activityHeaderHash(await plugin.app.vault.cachedRead(note)) : current.header_hash;
	await plugin.app.vault.process(file, content => {
		const manifest = JSON.parse(content) as { course_id?: unknown; activities?: Record<string, { video_downloaded?: boolean; header_hash?: string; source_hash?: string; video_source_hash?: string }> };
		const entry = manifest.activities?.[activityId];
		if (String(manifest.course_id) !== courseId || !entry || (downloaded && entry.source_hash !== expectedSourceHash)) {
			throw new Error('The course manifest no longer matches this activity. Back up the course again.');
		}
		entry.video_downloaded = downloaded;
		if (downloaded) entry.video_source_hash = expectedSourceHash;
		else delete entry.video_source_hash;
		if (headerUntouched && nextHeaderHash) entry.header_hash = nextHeaderHash;
		return JSON.stringify(manifest, null, 2);
	});
}

function updateVideoFrontmatter(content: string, downloaded: boolean): string {
	const match = content.match(/^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/);
	if (!match?.[1] || match[2] === undefined || !match[3]) throw new Error('Activity note frontmatter is missing. Reopen the note and try again.');
	const line = `video_downloaded: ${downloaded}`;
	const frontmatter = /^video_downloaded\s*:/m.test(match[2])
		? match[2].replace(/^video_downloaded\s*:.*$/m, line)
		: `${match[2]}\n${line}`;
	return `${match[1]}${frontmatter}${match[3]}${content.slice(match[0].length)}`;
}
