import { Notice, Plugin } from 'obsidian';
import { StrataLMSClient, SessionUser } from './api/client';
import { BackupManager } from './backup/manager';
import { DEFAULT_SETTINGS, StrataLMSSettings, StrataLMSSettingTab } from './settings';
import { BackupResult, StrataCourse } from './types';
import { VaultStore, showError } from './storage/vault';
import { STRATALMS_VIEW, StrataSidebarView } from './views/sidebar';

export default class StrataLMSPlugin extends Plugin {
	settings!: StrataLMSSettings;
	client!: StrataLMSClient;
	currentUser?: SessionUser;
	courses: StrataCourse[] = [];
	private backupManager!: BackupManager;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.client = new StrataLMSClient(this.settings.instanceUrl);
		if (this.settings.accessToken) this.client.setToken(this.settings.accessToken);
		this.backupManager = new BackupManager(this.client, new VaultStore(this.app.vault), this.settings);
		this.registerView(STRATALMS_VIEW, (leaf) => new StrataSidebarView(leaf, this));
		this.addRibbonIcon('graduation-cap', 'Open stratalms', () => void this.activateView());
		this.addCommand({ id: 'open', name: 'Open sidebar', callback: () => void this.activateView() });
		this.addCommand({ id: 'refresh-courses', name: 'Refresh courses', callback: () => void this.refreshCourses().catch(showError) });
		this.addCommand({ id: 'sign-out', name: 'Sign out', callback: () => void this.disconnect() });
		this.addSettingTab(new StrataLMSSettingTab(this.app, this));
		if (this.client.hasToken) {
			try { this.currentUser = await this.client.me(); } catch { await this.disconnect(false); }
		}
	}

	async connect(instanceUrl: string, email: string, password: string, rememberDevice: boolean): Promise<void> {
		const normalizedUrl = instanceUrl.trim().replace(/\/$/, '');
		if (!normalizedUrl || !email.trim() || !password) throw new Error('Enter an instance URL, email address, and password.');
		this.settings.instanceUrl = normalizedUrl;
		this.settings.email = email.trim();
		this.settings.rememberDevice = rememberDevice;
		this.client = new StrataLMSClient(normalizedUrl);
		const session = await this.client.login(this.settings.email, password);
		this.currentUser = session.user ?? await this.client.me();
		this.settings.accessToken = rememberDevice ? session.token : '';
		await this.saveSettings();
		this.backupManager = new BackupManager(this.client, new VaultStore(this.app.vault), this.settings);
		await this.refreshCourses();
		new Notice('Connected to stratalms.');
	}

	async disconnect(showNotice = true): Promise<void> {
		try { await this.client.logout(); } catch (error) { showError(error); }
		this.currentUser = undefined;
		this.courses = [];
		this.settings.accessToken = '';
		await this.saveSettings();
		if (showNotice) new Notice('Signed out of stratalms.');
	}

	async refreshCourses(): Promise<void> {
		this.courses = await this.client.courses();
		new Notice(`Loaded ${this.courses.length} course${this.courses.length === 1 ? '' : 's'}.`);
	}

	async backupCourse(courseId: string): Promise<BackupResult> {
		return this.backupManager.backupCourse(courseId);
	}

	async updateCourse(courseId: string): Promise<BackupResult> {
		return this.backupManager.backupCourse(courseId);
	}

	async activateView(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(STRATALMS_VIEW)[0];
		const leaf = existing ?? this.app.workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: STRATALMS_VIEW, active: true });
		void this.app.workspace.revealLeaf(leaf);
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) as Partial<StrataLMSSettings>);
	}

	async saveSettings(): Promise<void> { await this.saveData(this.settings); }
}
