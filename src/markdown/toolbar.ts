import { MarkdownRenderChild, Platform, TFile } from 'obsidian';
import { readLocalAssetState, readLocalDeck, readReviewState, recordReview } from '../study/local';
import { FLASHCARDS_VIEW, FlashcardsView } from '../views/flashcards';
import { PRACTICE_VIEW, PracticeView } from '../views/practice';
import { readLocalMindmap, readLocalPractice, readLocalVideo } from '../study/local';
import { MINDMAP_VIEW, MindmapView } from '../views/mindmap';
import { instanceFolder, showError } from '../storage/vault';
import { backupDirectory } from '../storage/paths';
import { downloadVideo } from '../storage/video';
import { normalizeInstanceUrl } from '../api/client';
import { activityHeaderHash } from '../backup/merge';
import type StrataLMSPlugin from '../main';
import { LEARNING_UI_VIEW, LearningUiView } from '../views/learning-ui';

export function registerStudyTools(plugin: StrataLMSPlugin): void {
	plugin.registerView(LEARNING_UI_VIEW, leaf => new LearningUiView(leaf));
	plugin.registerMarkdownCodeBlockProcessor('stratalms-learning-ui', (source, el, ctx) => {
		const htmlPath = ctx.sourcePath.replace(/\/index\.md$/, '/learning-ui.html');
		const child = new MarkdownRenderChild(el);
		ctx.addChild(child);
		const details = Object.fromEntries(source.split(/\r?\n/).map(line => line.split(':').map(part => part.trim())));
		const button = el.createEl('button', { text: 'Open styled content' });
		child.registerDomEvent(button, 'click', () => {
			button.disabled = true;
			void (async () => {
				let html = plugin.app.vault.getAbstractFileByPath(htmlPath);
				if (!(html instanceof TFile) && details.course && details.activity && plugin.client.hasToken) {
					const data = await plugin.client.activity(details.course, details.activity);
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
	plugin.registerView(MINDMAP_VIEW, leaf => new MindmapView(leaf));
	plugin.registerView(PRACTICE_VIEW, leaf => new PracticeView(leaf));
	plugin.registerView(FLASHCARDS_VIEW, leaf => new FlashcardsView(leaf));
	plugin.registerMarkdownCodeBlockProcessor('stratalms-mindmap', async (_source, el, ctx) => {
		try {
			const map = await readLocalMindmap(plugin.app, ctx.sourcePath);
			if (!map) { el.createEl('small', { text: 'No local mindmap available.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: 'Open mindmap' });
			child.registerDomEvent(button, 'click', () => {
				const leaf = Platform.isDesktopApp ? plugin.app.workspace.openPopoutLeaf() : plugin.app.workspace.getLeaf('tab');
				void leaf.setViewState({ type: MINDMAP_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch { el.createEl('small', { text: 'Unable to read the local mindmap.' }); }
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-practice', async (_source, el, ctx) => {
		try {
			const practice = await readLocalPractice(plugin.app, ctx.sourcePath);
			if (!practice) { el.createEl('small', { text: 'No local practice questions available.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: `Practice questions (${practice.questions.length})` });
			child.registerDomEvent(button, 'click', () => {
				const leaf = Platform.isDesktopApp ? plugin.app.workspace.openPopoutLeaf() : plugin.app.workspace.getLeaf('tab');
				void leaf.setViewState({ type: PRACTICE_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch { el.createEl('small', { text: 'Unable to read local practice questions.' }); }
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-tools', async (_source, el, ctx) => {
		try {
			const deck = await readLocalDeck(plugin.app, ctx.sourcePath);
			if (!deck) { el.createEl('small', { text: 'No flashcards were found in the saved ai_flashcards field.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const button = el.createEl('button', { text: `Study flashcards (${deck.cards.length})` });
			child.registerDomEvent(button, 'click', () => {
				void plugin.app.workspace.getLeaf('tab').setViewState({ type: FLASHCARDS_VIEW, active: true, state: { sourcePath: ctx.sourcePath } }).catch(showError);
			});
		} catch (error) { el.createEl('small', { text: error instanceof Error ? error.message : 'Could not render flashcards.' }); }
	});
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
			const embed = `![[../Assets/Videos/${local.activityId}.mp4]]`;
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
							const result = await plugin.client.videoStatus(local.courseId, local.activityId);
						if (result.status === 'preparing') { status.setText('The video is still preparing. Check again later.'); return; }
						if (result.status === 'unavailable') { status.setText('This article video is unavailable for download.'); return; }
						readyUrl = result.url;
						check.setText('Download video');
						status.setText('The video is ready.');
						return;
						}
						check.setText('Downloading video…');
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
								const download = await downloadVideo(plugin.app.vault, plugin.app.fileManager, readyUrl!, current.videoPath, current.activityId, controller!.signal, (received, total) => {
									check.setText(total ? `Downloading video (${Math.floor(received / total * 100)}%)` : `Downloading video (${Math.ceil(received / 1024 / 1024)} MB)`);
								});
								await plugin.app.vault.process(current.note, content => {
									if (content.includes('<!-- stratalms:video:start -->')) return content;
									return content.replace(/```stratalms-video[^\n]*\n[\s\S]*?```/, match => `<!-- stratalms:video:start -->\n${embed}\n<!-- stratalms:video:end -->\n\n${match}`);
								});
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
						showError(error);
						status.setText(error instanceof Error ? error.message : 'Video download failed.');
						check.setText('Retry video download');
					} finally {
						controls.querySelectorAll('button').forEach(button => { if (button.textContent === 'Cancel download') button.remove(); });
						check.disabled = false;
					}
				})();
			});
		} catch { el.createEl('small', { text: 'Unable to read the local video details.' }); }
	});
	plugin.registerMarkdownCodeBlockProcessor('stratalms-assets', async (_source, el, ctx) => {
		try {
			const local = await readLocalAssetState(plugin.app, ctx.sourcePath);
			if (!local) { el.createEl('small', { text: 'Image controls are available in imported activity notes.' }); return; }
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			const status = el.createEl('small');
			status.setText(local.failureCount
				? `${local.failureCount} image download${local.failureCount === 1 ? '' : 's'} failed in the latest backup.`
				: plugin.settings.autoDownloadImages ? 'No failed image downloads in the latest backup.' : 'Image downloads are disabled in settings.');
			const expectedRoot = `${backupDirectory(plugin.settings.backupDirectory)}/${instanceFolder(local.instance)}/`;
			const rootMatches = local.rootPath.startsWith(expectedRoot);
			const instanceMatches = plugin.client.hasToken
				&& normalizeInstanceUrl(plugin.settings.instanceUrl) === normalizeInstanceUrl(local.instance);
			if (local.failureCount && plugin.settings.autoDownloadImages) {
				if (!instanceMatches) status.appendText(' Sign in to the same instance to retry.');
				else if (!rootMatches) status.appendText(' Restore this backup directory in settings to retry these images.');
				else {
					const retry = el.createEl('button', { text: 'Update course and retry images' });
					child.registerDomEvent(retry, 'click', () => {
						retry.disabled = true;
						status.setText('Updating course and retrying failed image downloads…');
						void plugin.backupCourse(local.courseId).then(async () => {
							const next = await readLocalAssetState(plugin.app, ctx.sourcePath);
							status.setText(next?.failureCount
								? `${next.failureCount} image download${next.failureCount === 1 ? '' : 's'} still failed. See Data/backup-report.json.`
								: 'Image download retry finished.');
						}).catch(error => {
							showError(error);
							status.setText(error instanceof Error ? error.message : 'Image download retry failed.');
						}).finally(() => { retry.disabled = false; });
					});
				}
			}
			if (local.downloadedCount && rootMatches && local.hasSourceJson) {
				const remove = el.createEl('button', { text: `Remove ${local.downloadedCount} downloaded image${local.downloadedCount === 1 ? '' : 's'}` });
				child.registerDomEvent(remove, 'click', () => {
					remove.disabled = true;
					status.setText('Removing downloaded images…');
					void plugin.removeActivityImages(local.rootPath, local.courseId, local.activityId).then(result => {
						status.setText(`Unlinked ${result.unlinked} image${result.unlinked === 1 ? '' : 's'}; moved ${result.trashed} file${result.trashed === 1 ? '' : 's'} to trash.`);
						remove.remove();
					}).catch(error => {
						showError(error);
						status.setText(error instanceof Error ? error.message : 'Could not remove downloaded images.');
						remove.disabled = false;
					});
				});
			} else if (local.downloadedCount && !local.hasSourceJson) {
				status.appendText(' Preserve activity JSON to remove downloaded images safely.');
			} else if (local.downloadedCount && !rootMatches) {
				status.appendText(' Restore this backup directory in settings to manage these images.');
			}
		} catch { el.createEl('small', { text: 'Unable to read local image download status.' }); }
	});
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
		await plugin.app.fileManager.processFrontMatter(note, (frontmatter: Record<string, unknown>) => { frontmatter.video_downloaded = downloaded; });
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
