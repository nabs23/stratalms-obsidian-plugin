import { ItemView, Notice, WorkspaceLeaf } from 'obsidian';
import type StrataLMSPlugin from '../main';
import { showError } from '../storage/vault';

export const STRATALMS_VIEW = 'stratalms-sidebar';

export class StrataSidebarView extends ItemView {
	private filter = '';

	constructor(leaf: WorkspaceLeaf, private readonly plugin: StrataLMSPlugin) {
		super(leaf);
	}

	getViewType(): string { return STRATALMS_VIEW; }
	getDisplayText(): string { return 'Stratalms'; }
	getIcon(): string { return 'graduation-cap'; }

	async onOpen(): Promise<void> { this.render(); }
	async onClose(): Promise<void> { this.contentEl.empty(); }

	render(): void {
		const root = this.contentEl;
		root.empty();
		root.addClass('stratalms-sidebar');
		root.createEl('h2', { text: 'Stratalms' });
		if (!this.plugin.client.hasToken) this.renderLogin(root);
		else this.renderCourses(root);
	}

	private renderLogin(root: HTMLElement): void {
		root.createEl('p', { text: 'Connect to stratalms to browse and back up your courses.' });
		const instance = root.createEl('input', { type: 'url', placeholder: 'https://lms.example.edu' });
		instance.value = this.plugin.settings.instanceUrl;
		const email = root.createEl('input', { type: 'email', placeholder: 'Email address' });
		email.value = this.plugin.settings.email;
		const password = root.createEl('input', { type: 'password', placeholder: 'Password' });
		const remember = root.createEl('label');
		const checkbox = remember.createEl('input', { type: 'checkbox' });
		checkbox.checked = this.plugin.settings.rememberDevice;
		remember.appendText(' Remember this device');
		const button = root.createEl('button', { text: 'Connect to stratalms' });
		button.addEventListener('click', () => { void (async () => {
			button.disabled = true;
			try {
				await this.plugin.connect(instance.value, email.value, password.value, checkbox.checked);
				password.value = '';
				this.render();
			} catch (error) {
				password.value = '';
				showError(error);
				button.disabled = false;
			}
		})(); });
		root.createEl('button', { text: 'Browse offline courses' }).addEventListener('click', () => {
			new Notice('Offline course discovery will use local backup manifests.');
		});
	}

	private renderCourses(root: HTMLElement): void {
		const header = root.createDiv({ cls: 'stratalms-sidebar-header' });
		header.createEl('p', { text: this.plugin.currentUser?.name ?? this.plugin.settings.email });
		const refresh = header.createEl('button', { text: 'Refresh' });
		refresh.addEventListener('click', () => void this.refresh());
		const logout = header.createEl('button', { text: 'Sign out' });
		logout.addEventListener('click', () => void this.plugin.disconnect().then(() => this.render()));
		const search = root.createEl('input', { type: 'search', placeholder: 'Search courses...' });
		search.value = this.filter;
		search.addEventListener('input', () => { this.filter = search.value; this.renderCourseList(root); });
		root.createEl('h3', { text: 'My courses' });
		this.renderCourseList(root);
	}

	private renderCourseList(root: HTMLElement): void {
		root.querySelectorAll('.stratalms-course-list').forEach((element) => element.remove());
		const list = root.createDiv({ cls: 'stratalms-course-list' });
		const courses = this.plugin.courses.filter((course) => course.title.toLowerCase().includes(this.filter.toLowerCase()));
		if (!courses.length) { list.createEl('p', { text: 'No courses found. Select Refresh to load courses.' }); return; }
		for (const course of courses) {
			const card = list.createDiv({ cls: 'stratalms-course-card' });
			card.createEl('strong', { text: course.title });
			card.createEl('small', { text: `Course ${course.id}` });
			const backup = card.createEl('button', { text: 'Back up course' });
			backup.addEventListener('click', () => { void (async () => {
				backup.disabled = true;
				try { await this.plugin.backupCourse(course.id); } catch (error) { showError(error); } finally { backup.disabled = false; }
			})(); });
			const update = card.createEl('button', { text: 'Update course' });
			update.addEventListener('click', () => { void (async () => {
				update.disabled = true;
				try { await this.plugin.updateCourse(course.id); } catch (error) { showError(error); } finally { update.disabled = false; }
			})(); });
		}
	}

	private async refresh(): Promise<void> {
		try { await this.plugin.refreshCourses(); this.render(); } catch (error) { showError(error); }
	}
}
