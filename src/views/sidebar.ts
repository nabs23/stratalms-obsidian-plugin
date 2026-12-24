import { Component, ItemView, Modal, Notice, setIcon, WorkspaceLeaf } from 'obsidian';
import type StrataLMSPlugin from '../main';
import { rebuildOfflineCourse } from '../backup/rebuild';
import { findOfflineCourses } from '../storage/offline';
import { formatBackupProgress } from '../backup/progress';
import { showError, VaultStore } from '../storage/vault';
import type { BackupProgress } from '../types';

export const STRATALMS_VIEW = 'stratalms-sidebar';

class StrataLoginModal extends Modal {
	constructor(app: import('obsidian').App, private readonly plugin: StrataLMSPlugin, private readonly onConnected: () => void) { super(app); }

	onOpen(): void {
		this.titleEl.setText('Connect to StrataLMS');
		this.modalEl.addClass('stratalms-login-modal');
		const form = this.contentEl.createDiv({ cls: 'stratalms-login stratalms-login-card' });
		const intro = form.createDiv({ cls: 'stratalms-login-intro' });
		intro.createDiv({ cls: 'stratalms-login-mark', text: 'S' });
		const copy = intro.createDiv();
		copy.createEl('h3', { text: 'Connect your learning space' });
		copy.createEl('p', { text: 'Sign in to browse courses and create local backups.' });
		const instanceLabel = form.createEl('label', { text: 'Instance URL', cls: 'stratalms-login-field' });
		const instance = instanceLabel.createEl('input', { type: 'url', placeholder: 'https://lms.example.edu' });
		instance.value = this.plugin.settings.instanceUrl;
		instance.setAttribute('aria-label', 'Instance URL');
		const emailLabel = form.createEl('label', { text: 'Email address', cls: 'stratalms-login-field' });
		const email = emailLabel.createEl('input', { type: 'email', placeholder: 'name@example.edu' });
		email.value = this.plugin.settings.email;
		const passwordLabel = form.createEl('label', { text: 'Password', cls: 'stratalms-login-field' });
		const password = passwordLabel.createEl('input', { type: 'password', placeholder: 'Enter your password' });
		const remember = form.createEl('label', { cls: 'stratalms-remember-device' });
		const checkbox = remember.createEl('input', { type: 'checkbox' });
		checkbox.checked = this.plugin.settings.rememberDevice;
		remember.appendText(' Remember this device');
		const button = form.createEl('button', { text: 'Connect to StrataLMS', cls: 'stratalms-login-submit' });
		button.addClass('mod-cta');
		button.addEventListener('click', () => {
			button.disabled = true;
			void this.plugin.connect(instance.value, email.value, password.value, checkbox.checked)
				.then(() => { password.value = ''; this.close(); this.onConnected(); })
				.catch(error => { password.value = ''; showError(error); button.disabled = false; });
		});
		instance.focus();
	}

	onClose(): void { this.contentEl.empty(); }
}

export class StrataSidebarView extends ItemView {
	private filter = '';
	private controls?: Component;
	private courseListControls?: Component;
	private offlineListControls?: Component;
	private backupProgressEl?: HTMLElement;
	private backupProgressBar?: HTMLProgressElement;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: StrataLMSPlugin,
	) {
		super(leaf);
	}

	getViewType(): string {
		return STRATALMS_VIEW;
	}
	getDisplayText(): string {
		return 'StrataLMS';
	}
	getIcon(): string {
		return 'graduation-cap';
	}

	async onOpen(): Promise<void> {
		this.render();
	}
	async onClose(): Promise<void> {
		if (this.controls) this.removeChild(this.controls);
		this.controls = undefined;
		this.courseListControls = undefined;
		this.offlineListControls = undefined;
		this.backupProgressEl = undefined;
		this.contentEl.empty();
	}

	updateBackupProgress(progress: BackupProgress): void {
		this.backupProgressEl?.setText(formatBackupProgress(progress));
		if (this.backupProgressBar) {
			this.backupProgressBar.max = Math.max(progress.total, 1);
			this.backupProgressBar.value = progress.processed;
		}
	}

	render(): void {
		if (this.controls) this.removeChild(this.controls);
		this.courseListControls = undefined;
		this.offlineListControls = undefined;
		const controls = this.addChild(new Component());
		this.controls = controls;
		const root = this.contentEl;
		root.empty();
		this.backupProgressEl = undefined;
		this.backupProgressBar = undefined;
		root.addClass('stratalms-sidebar');
		root.createEl('h2', { text: 'StrataLMS' });
		if (!this.plugin.client.hasToken) this.renderLogin(root, controls);
		else this.renderCourses(root, controls);
		const offlineSection = root.createEl('details', {
			cls: 'stratalms-sidebar-section stratalms-offline-section',
		});
		this.addSectionTitle(offlineSection, controls, 'Offline courses', 'archive');
		const list = offlineSection.createDiv({ cls: 'stratalms-offline-list' });
		controls.registerDomEvent(offlineSection, 'toggle', () => {
			this.updateDisclosureIcon(offlineSection);
			if (offlineSection.open && !list.dataset.loaded) {
				list.dataset.loaded = 'true';
				void this.renderOfflineCourses(list, controls).catch((error) => {
					delete list.dataset.loaded;
					showError(error);
				});
			}
		});
		offlineSection.open = true;
		list.dataset.loaded = 'true';
		void this.renderOfflineCourses(list, controls).catch((error) => {
			delete list.dataset.loaded;
			showError(error);
		});
		const settings = root.createEl('details', {
			cls: 'stratalms-sidebar-settings stratalms-sidebar-section',
		});
		this.addSectionTitle(settings, controls, 'Settings', 'settings');
		const themeSetting = settings.createDiv({ cls: 'stratalms-sidebar-theme' });
		themeSetting.createEl('label', { text: 'Theme', attr: { for: 'stratalms-theme-select' } });
		const themeSelect = themeSetting.createEl('select', {
			attr: { id: 'stratalms-theme-select', 'aria-label': 'StrataLMS sidebar theme' },
		});
		[
			{ value: 'default', label: 'Obsidian default' },
			{ value: 'darcula', label: 'Darcula' },
			{ value: 'nord', label: 'Obsidian Nord' },
			{ value: 'obuntu', label: 'Obuntu' },
		].forEach(theme => themeSelect.createEl('option', { value: theme.value, text: theme.label }));
		themeSelect.value = this.plugin.settings.theme;
		controls.registerDomEvent(themeSelect, 'change', () => {
			void this.plugin.setTheme(themeSelect.value as typeof this.plugin.settings.theme)
				.catch(error => { themeSelect.value = this.plugin.settings.theme; showError(error); });
		});
		const readingViewButton = this.iconButton(settings, {
			text: this.plugin.settings.enforceReadingView ? 'Allow editing' : 'Enforce reading view',
		}, 'book-open');
		controls.registerDomEvent(readingViewButton, 'click', () => {
			readingViewButton.disabled = true;
			const requested = !this.plugin.settings.enforceReadingView;
			void this.plugin.setReadingViewEnforced(requested)
				.then(() => readingViewButton.setText(requested ? 'Allow editing' : 'Enforce reading view'))
				.catch(showError)
				.finally(() => { readingViewButton.disabled = false; });
		});
		const toggleProperties = this.iconButton(settings, {
			text: this.plugin.settings.hideNoteProperties ? 'Show note metadata' : 'Hide note metadata',
		}, 'eye-off');
		controls.registerDomEvent(toggleProperties, 'click', () => {
			toggleProperties.disabled = true;
			void this.plugin.toggleNotePropertyVisibility()
				.then(hidden => toggleProperties.setText(hidden ? 'Show note metadata' : 'Hide note metadata'))
				.catch(showError)
				.finally(() => { toggleProperties.disabled = false; });
		});
		const toggleInlineTitle = this.iconButton(settings, {
			text: this.plugin.settings.hideInlineTitle ? 'Show file titles' : 'Hide file titles',
		}, 'heading-1');
		controls.registerDomEvent(toggleInlineTitle, 'click', () => {
			toggleInlineTitle.disabled = true;
			const hidden = !this.plugin.settings.hideInlineTitle;
			void this.plugin.setInlineTitleHidden(hidden)
				.then(() => toggleInlineTitle.setText(hidden ? 'Show file titles' : 'Hide file titles'))
				.catch(showError)
				.finally(() => { toggleInlineTitle.disabled = false; });
		});
	}

	private async renderOfflineCourses(
		list: HTMLElement,
		controls = this.controls,
	): Promise<void> {
		const courses = await findOfflineCourses(
			this.app.vault,
			this.plugin.settings.backupDirectory,
		);
		if (!controls || this.controls !== controls) return;
		if (this.offlineListControls)
			controls.removeChild(this.offlineListControls);
		const offlineControls = controls.addChild(new Component());
		this.offlineListControls = offlineControls;
		list.empty();
		if (!courses.length)
			list.createEl('p', {
				text: 'No course backups found in the configured backup directory.',
			});
		for (const course of courses) {
			const row = list.createDiv({ cls: 'stratalms-course-card' });
			row.createEl('h4', {
				cls: 'stratalms-course-title',
				text: course.title,
			});
			row.createEl('small', {
				text: `Course ${course.courseId} · ${course.instance}`,
			});
			const index = course.index;
			if (index) {
				const open = this.iconButton(row, { text: 'Open' }, 'folder-open');
				offlineControls?.registerDomEvent(open, 'click', () =>
					void this.app.workspace.getLeaf(false).openFile(index).catch(showError));
			}
			const rebuild = this.iconButton(row, { text: 'Rebuild' }, 'refresh-cw');
			rebuild.disabled = this.plugin.activeBackupId !== undefined;
			offlineControls?.registerDomEvent(rebuild, 'click', () => {
				rebuild.disabled = true;
				const store = new VaultStore(this.app.vault, this.app.fileManager);
				void this.plugin.runCourseOperation(course.courseId, 'rebuild', async () => {
					const result = await rebuildOfflineCourse(store, course);
					new Notice(`Rebuilt ${course.title}. ${result.rebuilt} activities rebuilt, ${result.skipped} missing saved data, ${result.conflicts} note conflicts.`);
				}, false).catch(showError).finally(() => { rebuild.disabled = false; });
			});
		}
	}

	private renderLogin(root: HTMLElement, controls: Component): void {
		const button = this.iconButton(root, { text: 'Connect to StrataLMS' }, 'log-in');
		controls.registerDomEvent(button, 'click', () => new StrataLoginModal(this.app, this.plugin, () => this.render()).open());
	}

	private renderCourses(root: HTMLElement, controls: Component): void {
		const header = root.createDiv({ cls: 'stratalms-sidebar-header' });
		header.createEl('p', {
			cls: 'stratalms-account-name',
			text: this.plugin.currentUser?.name ?? this.plugin.settings.email,
		});
		const actions = header.createDiv({ cls: 'stratalms-account-actions' });
		const refresh = this.iconButton(actions, { text: 'Refresh' }, 'refresh-cw');
		controls.registerDomEvent(refresh, 'click', () => void this.refresh());
		const logout = this.iconButton(actions, { text: 'Sign out' }, 'log-out');
		controls.registerDomEvent(
			logout,
			'click',
			() => void this.plugin.disconnect().catch(showError),
		);
		const courseSection = root.createEl('details', {
			cls: 'stratalms-sidebar-section stratalms-course-section',
		});
		courseSection.open = true;
		this.addSectionTitle(courseSection, controls, 'My courses', 'library');
		const search = courseSection.createEl('input', {
			cls: 'stratalms-course-search',
			type: 'search',
			placeholder: 'Search courses...',
		});
		search.value = this.filter;
		controls.registerDomEvent(search, 'input', () => {
			this.filter = search.value;
			this.renderCourseList(courseSection, controls);
		});
		this.renderCourseList(courseSection, controls);
	}

	private renderCourseList(root: HTMLElement, controls: Component): void {
		if (this.courseListControls)
			controls.removeChild(this.courseListControls);
		const listControls = controls.addChild(new Component());
		this.courseListControls = listControls;
		root.querySelectorAll('.stratalms-course-list').forEach((element) =>
			element.remove(),
		);
		const list = root.createDiv({ cls: 'stratalms-course-list' });
		if (this.plugin.courseLoadError)
			list.createEl('p', {
				text: `Could not refresh courses: ${this.plugin.courseLoadError}`,
			});
		if (!this.plugin.coursesLoaded && !this.plugin.courses.length) {
			list.createEl('p', {
				text: 'Select refresh to load courses. Saved backups remain available offline.',
			});
			return;
		}
		const courses = this.plugin.courses.filter((course) =>
			course.title.toLowerCase().includes(this.filter.toLowerCase()),
		);
		if (!courses.length) {
			list.createEl('p', {
				text: this.filter
					? 'No matching courses.'
					: 'No courses are available for this account.',
			});
			return;
		}
		for (const course of courses) {
			const card = list.createDiv({ cls: 'stratalms-course-card' });
			card.createEl('strong', {
				cls: 'stratalms-course-title',
				text: course.title,
			});
			if (this.plugin.activeBackupId === course.id) {
				this.backupProgressEl = card.createEl('small', {
					cls: 'stratalms-course-progress',
					text: this.plugin.activeBackupProgress
						? formatBackupProgress(this.plugin.activeBackupProgress)
						: `Preparing ${this.plugin.activeOperationName}…`,
				});
				this.backupProgressBar = card.createEl('progress', {
					cls: 'stratalms-course-progress-bar',
				});
				this.backupProgressBar.max = Math.max(this.plugin.activeBackupProgress?.total ?? 0, 1);
				this.backupProgressBar.value = this.plugin.activeBackupProgress?.processed ?? 0;
				if (this.plugin.activeOperationCancellable) {
					const cancel = this.iconButton(card, {
						cls: 'stratalms-course-cancel',
						text: `Cancel ${this.plugin.activeOperationName}`,
					}, 'x');
					listControls.registerDomEvent(cancel, 'click', () => {
						cancel.disabled = true;
						this.plugin.cancelActiveOperation();
					});
				}
				continue;
			}
			const actions = card.createDiv({ cls: 'stratalms-course-actions' });
			const backup = actions.createEl('button', {
				cls: 'stratalms-course-action',
				text: 'Back up course',
			});
			this.addIcon(backup, 'download');
			backup.disabled = this.plugin.activeBackupId !== undefined;
			listControls.registerDomEvent(backup, 'click', () => {
				void (async () => {
					backup.disabled = true;
					try {
						await this.plugin.backupCourse(course.id);
					} catch (error) {
						showError(error);
					} finally {
						backup.disabled = false;
					}
				})();
			});
			const update = actions.createEl('button', {
				cls: 'stratalms-course-action',
				text: 'Check for updates',
			});
			this.addIcon(update, 'git-compare-arrows');
			update.disabled = this.plugin.activeBackupId !== undefined;
			listControls.registerDomEvent(update, 'click', () => {
				void (async () => {
					update.disabled = true;
					try {
						await this.plugin.checkForUpdates(course.id);
					} catch (error) {
						showError(error);
					} finally {
						update.disabled = false;
					}
				})();
			});
		}
	}

	private async refresh(): Promise<void> {
		try {
			await this.plugin.refreshCourses();
		} catch (error) {
			showError(error);
		}
	}

	private iconButton(parent: HTMLElement, options: { text: string; cls?: string }, icon: string): HTMLButtonElement {
		const button = parent.createEl('button', options);
		this.addIcon(button, icon);
		return button;
	}

	private addIcon(element: HTMLElement, icon: string): void {
		const label = element.textContent ?? '';
		element.empty();
		const iconEl = element.createSpan({ cls: 'stratalms-sidebar-icon', attr: { 'aria-hidden': 'true' } });
		setIcon(iconEl, icon);
		element.createSpan({ text: label });
	}

	private addSectionTitle(section: HTMLDetailsElement, controls: Component, label: string, icon: string): void {
		const summary = section.createEl('summary', { text: label });
		this.addIcon(summary, icon);
		const disclosure = summary.createSpan({
			cls: 'stratalms-sidebar-disclosure',
			attr: { 'aria-hidden': 'true' },
		});
		setIcon(disclosure, section.open ? 'chevron-down' : 'chevron-right');
		controls.registerDomEvent(section, 'toggle', () => this.updateDisclosureIcon(section));
	}

	private updateDisclosureIcon(section: HTMLDetailsElement): void {
		const disclosure = section.querySelector<HTMLElement>('.stratalms-sidebar-disclosure');
		if (disclosure) setIcon(disclosure, section.open ? 'chevron-down' : 'chevron-right');
	}
}
