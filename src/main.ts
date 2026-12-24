import { registerStudyTools } from './markdown/toolbar';
import { UpdatePreviewModal } from './views/update-preview';
import { MarkdownView, Notice, Plugin, WorkspaceLeaf } from 'obsidian';
import { StrataLMSClient, normalizeInstanceUrl, SessionUser } from './api/client';
import { BackupManager } from './backup/manager';
import { loadAndMigrateSettings, StrataLMSSettings, StrataLMSSettingTab, StrataTheme } from './settings';
import { BackupProgress, BackupResult, StrataCourse } from './types';
import { VaultStore, showError } from './storage/vault';
import { cleanupAbandonedVideoDownloads } from './storage/video';
import { STRATALMS_VIEW, StrataSidebarView } from './views/sidebar';

export default class StrataLMSPlugin extends Plugin {
	settings!: StrataLMSSettings;
	client!: StrataLMSClient;
	currentUser?: SessionUser;
	courses: StrataCourse[] = [];
	coursesLoaded = false;
	courseLoadError?: string;
	private backupController?: AbortController;
	activeBackupId?: string;
	activeBackupProgress?: BackupProgress;
	activeOperationName = 'backup';
	activeOperationCancellable = true;
	private backupManager!: BackupManager;
	private sessionGeneration = 0;
	private readingViewUpdates = new WeakSet<WorkspaceLeaf>();

	async onload(): Promise<void> {
		await this.loadSettings();
		this.applyTheme();
		this.applyNotePropertyVisibility();
		this.register(() => {
			if (typeof document !== 'undefined') {
				document.body.classList.remove('stratalms-theme-darcula', 'stratalms-theme-nord', 'stratalms-theme-obuntu');
				document.body.classList.remove('stratalms-hide-note-properties');
				document.body.classList.remove('stratalms-hide-inline-title');
			}
		});
		this.registerEvent(this.app.workspace.on('file-open', () => this.enforceReadingView()));
		this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => this.enforceReadingView(leaf)));
		this.registerEvent(this.app.workspace.on('layout-change', () => this.enforceReadingView()));
		this.app.workspace.onLayoutReady(() => this.enforceReadingView());
		let unloading = false;
		this.app.workspace.onLayoutReady(() => {
			if (unloading) return;
			void cleanupAbandonedVideoDownloads(this.app.vault, this.settings.backupDirectory)
				.then(paths => { if (paths.length) showError(new Error(`Could not remove incomplete video files: ${paths.join(', ')}`)); })
				.catch(showError);
		});
		this.register(() => { unloading = true; this.cancelActiveOperation(); });
		this.client = new StrataLMSClient(this.settings.instanceUrl);
		if (this.settings.accessToken) this.client.setToken(this.settings.accessToken);
		this.backupManager = new BackupManager(this.client, new VaultStore(this.app.vault, this.app.fileManager), this.settings, this.manifest.version);
		registerStudyTools(this);
		this.registerView(STRATALMS_VIEW, (leaf) => new StrataSidebarView(leaf, this));
		this.addRibbonIcon('graduation-cap', 'Open StrataLMS', () => void this.activateView());
		this.addCommand({ id: 'open', name: 'Open course browser', callback: () => void this.activateView() });
		this.addCommand({ id: 'refresh-courses', name: 'Refresh courses', callback: () => void this.refreshCourses().catch(showError) });
		this.addCommand({ id: 'sign-out', name: 'Sign out', callback: () => void this.disconnect().catch(showError) });
		this.addSettingTab(new StrataLMSSettingTab(this.app, this));
	}

	async connect(instanceUrl: string, email: string, password: string, rememberDevice: boolean): Promise<void> {
		const normalizedUrl = normalizeInstanceUrl(instanceUrl);
		if (!normalizedUrl || !email.trim() || !password) throw new Error('Enter an instance URL, email address, and password.');
		const client = new StrataLMSClient(normalizedUrl);
		const session = await client.login(email.trim(), password);
		const user = session.user ?? await client.me();
		this.sessionGeneration++;
		this.client = client;
		this.currentUser = user;
		this.courses = [];
		this.coursesLoaded = false;
		this.courseLoadError = undefined;
		this.settings.instanceUrl = normalizedUrl;
		this.settings.email = email.trim();
		this.settings.rememberDevice = rememberDevice;
		this.settings.accessToken = rememberDevice ? session.token : '';
		await this.saveSettings();
		this.backupManager = new BackupManager(this.client, new VaultStore(this.app.vault, this.app.fileManager), this.settings, this.manifest.version);
		await this.refreshCourses().catch(showError);
		new Notice('Connected to StrataLMS.');
	}

	async disconnect(showNotice = true): Promise<void> {
		this.sessionGeneration++;
		this.cancelActiveOperation();
		try { await this.client.logout(); } catch (error) { showError(error); }
		this.currentUser = undefined;
		this.courses = [];
		this.coursesLoaded = false;
		this.courseLoadError = undefined;
		this.settings.accessToken = '';
		await this.saveSettings();
		this.renderSidebars();
		for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
			if (leaf.view instanceof MarkdownView && leaf.view.getMode() === 'preview') {
				leaf.view.previewMode.rerender(true);
			}
		}
		if (showNotice) new Notice('Signed out of StrataLMS.');
	}

	async refreshCourses(): Promise<void> {
		const client = this.client;
		const generation = this.sessionGeneration;
		try {
			const courses = await client.courses();
			if (client !== this.client || generation !== this.sessionGeneration) return;
			this.courses = courses;
			this.coursesLoaded = true;
			this.courseLoadError = undefined;
			this.renderSidebars();
			new Notice(`Loaded ${this.courses.length} course${this.courses.length === 1 ? '' : 's'}.`);
		} catch (error) {
			if (client !== this.client || generation !== this.sessionGeneration) return;
			this.courseLoadError = error instanceof Error ? error.message : 'Could not load courses.';
			await this.clearExpiredSession();
			this.renderSidebars();
			throw error;
		}
	}

	async backupCourse(courseId: string): Promise<BackupResult> {
		try {
			return await this.withCourseOperation(courseId, 'backup', signal => this.backupManager.backupCourse(courseId, signal, progress => {
				this.activeBackupProgress = progress;
				for (const leaf of this.app.workspace.getLeavesOfType(STRATALMS_VIEW)) {
					if (leaf.view instanceof StrataSidebarView) leaf.view.updateBackupProgress(progress);
				}
			}));
		} finally {
			this.activeBackupProgress = undefined;
		}
	}

	async removeActivityImages(rootPath: string, courseId: string, activityId: string): Promise<{ unlinked: number; trashed: number; retained: number }> {
		return this.withCourseOperation(courseId, 'image removal', () => this.backupManager.removeActivityImages(rootPath, courseId, activityId), false);
	}

	async runCourseOperation<T>(courseId: string, operationName: string, operation: (signal: AbortSignal) => Promise<T>, cancellable = true): Promise<T> {
		return this.withCourseOperation(courseId, operationName, operation, cancellable);
	}

	private async withCourseOperation<T>(courseId: string, operationName: string, operation: (signal: AbortSignal) => Promise<T>, cancellable = true): Promise<T> {
		if (this.backupController) throw new Error(`A course ${this.activeOperationName} is already running.`);
		const controller = new AbortController();
		this.backupController = controller;
		this.activeBackupId = courseId;
		this.activeOperationName = operationName;
		this.activeOperationCancellable = cancellable;
		this.renderSidebars();
		try {
			return await operation(controller.signal);
		} finally {
			this.backupController = undefined;
			this.activeBackupId = undefined;
			this.activeOperationName = 'backup';
			this.activeOperationCancellable = true;
			this.activeBackupProgress = undefined;
			await this.clearExpiredSession();
			this.renderSidebars();
		}
	}

	async clearExpiredSession(): Promise<void> {
		if (this.client.hasToken) return;
		const hadSavedToken = !!this.settings.accessToken;
		const hadSession = !!this.currentUser || hadSavedToken;
		this.currentUser = undefined;
		this.settings.accessToken = '';
		if (hadSession) this.renderSidebars();
		if (hadSavedToken) await this.saveSettings();
	}

	cancelActiveOperation(): void {
		this.backupController?.abort();
	}

	async checkForUpdates(courseId: string): Promise<void> {
		const client = this.client;
		const generation = this.sessionGeneration;
		const directory = this.settings.backupDirectory;
		const preview = await this.withCourseOperation(courseId, 'update check', signal => this.backupManager.previewUpdate(courseId, signal));
		if (this.client !== client || this.sessionGeneration !== generation || !client.hasToken
			|| this.settings.backupDirectory !== directory) {
			throw new Error('The connection or backup directory changed. Check for updates again.');
		}
		const modal = new UpdatePreviewModal(this.app, preview, async () => {
			if (this.client !== client || this.sessionGeneration !== generation || !client.hasToken
				|| this.settings.backupDirectory !== directory) {
				throw new Error('The connection or backup directory changed. Check for updates again.');
			}
			await this.backupCourse(courseId);
		});
		modal.open();
	}

	private renderSidebars(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(STRATALMS_VIEW)) {
			if (leaf.view instanceof StrataSidebarView) leaf.view.render();
		}
	}

	async activateView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(STRATALMS_VIEW)[0];
		const leaf = existing ?? this.app.workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: STRATALMS_VIEW, active: true });
		void this.app.workspace.revealLeaf(leaf);
	}

	async loadSettings(): Promise<void> {
		this.settings = await loadAndMigrateSettings(() => this.loadData(), settings => this.saveData(settings));
	}

	async saveSettings(): Promise<void> { await this.saveData(this.settings); }

	async setTheme(theme: StrataTheme): Promise<void> {
		const previous = this.settings.theme;
		this.settings.theme = theme;
		this.applyTheme();
		try { await this.saveSettings(); }
		catch (error) {
			this.settings.theme = previous;
			this.applyTheme();
			throw error;
		}
	}

	async toggleNotePropertyVisibility(): Promise<boolean> {
		const previous = this.settings.hideNoteProperties;
		this.settings.hideNoteProperties = !previous;
		this.applyNotePropertyVisibility();
		try { await this.saveSettings(); }
		catch (error) {
			this.settings.hideNoteProperties = previous;
			this.applyNotePropertyVisibility();
			throw error;
		}
		return this.settings.hideNoteProperties;
	}

	async setReadingViewEnforced(enforced: boolean): Promise<void> {
		const previous = this.settings.enforceReadingView;
		this.settings.enforceReadingView = enforced;
		try { await this.saveSettings(); }
		catch (error) {
			this.settings.enforceReadingView = previous;
			throw error;
		}
		if (enforced) this.enforceReadingView();
	}

	async setInlineTitleHidden(hidden: boolean): Promise<void> {
		const previous = this.settings.hideInlineTitle;
		this.settings.hideInlineTitle = hidden;
		this.applyInlineTitleVisibility();
		try { await this.saveSettings(); }
		catch (error) {
			this.settings.hideInlineTitle = previous;
			this.applyInlineTitleVisibility();
			throw error;
		}
	}

	private applyNotePropertyVisibility(): void {
		if (typeof document === 'undefined') return;
		document.body.classList.toggle('stratalms-hide-note-properties', this.settings.hideNoteProperties);
		this.applyInlineTitleVisibility();
	}

	private applyTheme(): void {
		if (typeof document === 'undefined') return;
		document.body.classList.remove('stratalms-theme-darcula', 'stratalms-theme-nord', 'stratalms-theme-obuntu');
		if (this.settings.theme !== 'default')
			document.body.classList.add(`stratalms-theme-${this.settings.theme}`);
	}

	private applyInlineTitleVisibility(): void {
		if (typeof document === 'undefined') return;
		document.body.classList.toggle('stratalms-hide-inline-title', this.settings.hideInlineTitle);
	}

	private enforceReadingView(leaf?: WorkspaceLeaf | null): void {
		if (!this.settings.enforceReadingView) return;
		const leaves = leaf ? [leaf] : this.app.workspace.getLeavesOfType('markdown');
		for (const candidate of leaves) {
			if (this.readingViewUpdates.has(candidate) || !(candidate.view instanceof MarkdownView)
				|| candidate.view.getMode() === 'preview' || !candidate.view.file) continue;
			this.readingViewUpdates.add(candidate);
			void candidate.setViewState({
				type: 'markdown',
				state: { file: candidate.view.file.path, mode: 'preview' },
			}).catch(showError).finally(() => this.readingViewUpdates.delete(candidate));
		}
	}
}
