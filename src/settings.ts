import { DEFAULT_DOWNLOADS, MAX_DOWNLOADS, downloadLimit } from './backup/queue';
import { backupDirectory } from './storage/paths';
import { normalizeInstanceUrl } from './api/client';
import { App, PluginSettingTab, Setting } from 'obsidian';
import { showError } from './storage/vault';
import type StrataLMSPlugin from './main';

export interface StrataLMSSettings {
	theme: StrataTheme;
	instanceUrl: string;
	email: string;
	accessToken: string;
	rememberDevice: boolean;
	backupDirectory: string;
	autoDownloadImages: boolean;
	preserveActivityJson: boolean;
	archiveRemovedActivities: boolean;
	concurrentDownloads: number;
	hideNoteProperties: boolean;
	hideInlineTitle: boolean;
	enforceReadingView: boolean;
}

export type StrataTheme = 'default' | 'darcula' | 'nord' | 'obuntu';

export const STRATA_THEMES: { value: StrataTheme; label: string }[] = [
	{ value: 'default', label: 'Obsidian default' },
	{ value: 'darcula', label: 'Darcula' },
	{ value: 'nord', label: 'Obsidian Nord' },
	{ value: 'obuntu', label: 'Obuntu' },
];

export const DEFAULT_SETTINGS: StrataLMSSettings = {
	theme: 'default',
	instanceUrl: '', email: '', accessToken: '', rememberDevice: false,
	backupDirectory: 'StrataLMS', autoDownloadImages: false, preserveActivityJson: true,
	archiveRemovedActivities: true,
	concurrentDownloads: DEFAULT_DOWNLOADS,
	hideNoteProperties: true,
	hideInlineTitle: true,
	enforceReadingView: true,
};

export function normalizeSettings(value: unknown): StrataLMSSettings {
	const stored = value && typeof value === 'object' && !Array.isArray(value)
		? value as Partial<StrataLMSSettings> : {};
	let instanceUrl = '';
	if (typeof stored.instanceUrl === 'string' && stored.instanceUrl.trim()) {
		try { instanceUrl = normalizeInstanceUrl(stored.instanceUrl); } catch { /* Re-enter an invalid saved URL in settings. */ }
	}
	let backupPath = DEFAULT_SETTINGS.backupDirectory;
	if (typeof stored.backupDirectory === 'string') {
		try { backupPath = backupDirectory(stored.backupDirectory); } catch { /* Fall back to a safe vault-relative folder. */ }
	}
	const rememberDevice = stored.rememberDevice === true;
	const legacyThemes: Record<string, StrataTheme> = { ocean: 'nord', forest: 'obuntu', sunset: 'darcula' };
	const legacyTheme = typeof stored.theme === 'string' ? legacyThemes[stored.theme] : undefined;
	const theme: StrataTheme = legacyTheme
		?? (STRATA_THEMES.some(option => option.value === stored.theme) ? stored.theme as StrataTheme : DEFAULT_SETTINGS.theme);
	return {
		theme,
		instanceUrl,
		email: typeof stored.email === 'string' ? stored.email.trim() : '',
		accessToken: rememberDevice && typeof stored.accessToken === 'string' ? stored.accessToken : '',
		rememberDevice,
		backupDirectory: backupPath,
		autoDownloadImages: typeof stored.autoDownloadImages === 'boolean' ? stored.autoDownloadImages : DEFAULT_SETTINGS.autoDownloadImages,
		preserveActivityJson: typeof stored.preserveActivityJson === 'boolean' ? stored.preserveActivityJson : DEFAULT_SETTINGS.preserveActivityJson,
		archiveRemovedActivities: typeof stored.archiveRemovedActivities === 'boolean' ? stored.archiveRemovedActivities : DEFAULT_SETTINGS.archiveRemovedActivities,
		concurrentDownloads: downloadLimit(typeof stored.concurrentDownloads === 'number' ? stored.concurrentDownloads : Number.NaN),
		hideNoteProperties: typeof stored.hideNoteProperties === 'boolean' ? stored.hideNoteProperties : DEFAULT_SETTINGS.hideNoteProperties,
		hideInlineTitle: typeof stored.hideInlineTitle === 'boolean' ? stored.hideInlineTitle : DEFAULT_SETTINGS.hideInlineTitle,
		enforceReadingView: typeof stored.enforceReadingView === 'boolean' ? stored.enforceReadingView : DEFAULT_SETTINGS.enforceReadingView,
	};
}

export async function loadAndMigrateSettings(
	read: () => Promise<unknown>,
	write: (settings: StrataLMSSettings) => Promise<void>,
): Promise<StrataLMSSettings> {
	const stored = await read();
	const settings = normalizeSettings(stored);
	if (stored && typeof stored === 'object' && !Array.isArray(stored)
		&& JSON.stringify(stored) !== JSON.stringify(settings)) {
		await write(settings);
	}
	return settings;
}

export class StrataLMSSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: StrataLMSPlugin) { super(app, plugin); }

	getSettingDefinitions() {
		return [
			{
				type: 'group', heading: 'Connection', items: [
					{
						name: 'Instance URL',
						desc: 'Your email and password are sent to this instance when you connect.',
						control: { type: 'text', key: 'instanceUrl', placeholder: 'https://lms.example.edu', disabled: () => this.plugin.client.hasToken },
					},
					{
						name: 'Email address',
						desc: 'Save the email address to prefill the sign-in form. Your password is never stored.',
						control: { type: 'text', key: 'email', placeholder: 'name@example.com', disabled: () => this.plugin.client.hasToken },
					},
					{
						name: 'Remember this device',
						desc: 'Choose this at sign-in to save the session token on this device. Your password is never stored.',
						control: { type: 'toggle', key: 'rememberDevice', disabled: () => this.plugin.client.hasToken },
					},
				],
			},
			{
				type: 'group', heading: 'Backup', items: [
					{
						name: 'Backup directory',
						desc: 'Folder inside the vault for course backups.',
						render: (setting: Setting) => setting.addText(text => text
							.setValue(this.plugin.settings.backupDirectory)
							.onChange(async value => {
								try {
									this.plugin.settings.backupDirectory = backupDirectory(value.trim() || DEFAULT_SETTINGS.backupDirectory);
									text.inputEl.setCustomValidity('');
								} catch (error) {
									text.inputEl.setCustomValidity(error instanceof Error ? error.message : 'Invalid backup folder.');
									text.inputEl.reportValidity();
									return;
								}
								await this.plugin.saveSettings();
							})),
					},
					{
						name: 'Concurrent activity downloads',
						desc: 'Maximum activity requests per batch during backups and update checks.',
						control: { type: 'slider', key: 'concurrentDownloads', min: 1, max: MAX_DOWNLOADS, step: 1, defaultValue: DEFAULT_DOWNLOADS },
					},
					{
						name: 'Archive removed activities',
						desc: 'Move notes for removed activities into the course archive during an update.',
						control: { type: 'toggle', key: 'archiveRemovedActivities' },
					},
					{ name: 'Download article images', control: { type: 'toggle', key: 'autoDownloadImages' } },
					{
						name: 'Preserve activity JSON',
						desc: 'Keep original activity responses beside Markdown notes.',
						control: { type: 'toggle', key: 'preserveActivityJson' },
					},
				],
			},
			{
				type: 'group', heading: 'Appearance', items: [
					{
						name: 'Enforce reading view',
						desc: 'Open every Markdown note in reading view while this plugin is enabled.',
						control: { type: 'toggle', key: 'enforceReadingView' },
					},
					{
						name: 'Hide file titles',
						desc: 'Hide the filename heading above Markdown note content.',
						control: { type: 'toggle', key: 'hideInlineTitle' },
					},
				],
			},
		];
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		new Setting(containerEl).setName('Connection').setHeading();
		new Setting(containerEl).setName('Instance URL').setDesc('Your email and password are sent to this instance when you connect. Course requests use your session token. Sign out to change instances.').addText((text) => text
			.setDisabled(this.plugin.client.hasToken).setPlaceholder('https://lms.example.edu').setValue(this.plugin.settings.instanceUrl)
			.onChange(async (value) => {
				try {
					this.plugin.settings.instanceUrl = normalizeInstanceUrl(value);
					text.inputEl.setCustomValidity('');
				} catch (error) {
					text.inputEl.setCustomValidity(error instanceof Error ? error.message : 'Invalid instance URL.');
					text.inputEl.reportValidity();
					return;
				}
				await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Email address').setDesc('Save the email address to prefill the sign-in form. Your password is never stored.').addText(text => {
			text.inputEl.type = 'email';
			text.setDisabled(this.plugin.client.hasToken).setPlaceholder('name@example.com').setValue(this.plugin.settings.email)
				.onChange(async value => {
					this.plugin.settings.email = value.trim();
					await this.plugin.saveSettings();
				});
			return text;
		});
		new Setting(containerEl).setName('Backup directory').setDesc('Folder inside the vault for course backups.').addText((text) => text
			.setValue(this.plugin.settings.backupDirectory).onChange(async (value) => {
				try {
					this.plugin.settings.backupDirectory = backupDirectory(value.trim() || DEFAULT_SETTINGS.backupDirectory);
					text.inputEl.setCustomValidity('');
				} catch (error) {
					text.inputEl.setCustomValidity(error instanceof Error ? error.message : 'Invalid backup folder.');
					text.inputEl.reportValidity();
					return;
				}
				await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Remember this device').setDesc('Save the session token in plugin data on this device. Your password is never stored.').addToggle((toggle) => toggle
			.setDisabled(this.plugin.client.hasToken).setValue(this.plugin.settings.rememberDevice).onChange(async (value) => {
				this.plugin.settings.rememberDevice = value;
				if (!value) this.plugin.settings.accessToken = '';
				await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Concurrent activity downloads').setDesc('Maximum activity requests per batch during backups and update checks.').addSlider(slider => slider
			.setLimits(1, MAX_DOWNLOADS, 1).setValue(downloadLimit(this.plugin.settings.concurrentDownloads)).setDynamicTooltip()
			.onChange(async value => {
				this.plugin.settings.concurrentDownloads = value;
				await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Archive removed activities').setDesc('Move notes for removed activities into the course archive during an update.').addToggle((toggle) => toggle
			.setValue(this.plugin.settings.archiveRemovedActivities).onChange(async (value) => {
				this.plugin.settings.archiveRemovedActivities = value;
				await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Download article images').addToggle((toggle) => toggle
			.setValue(this.plugin.settings.autoDownloadImages).onChange(async (value) => {
				this.plugin.settings.autoDownloadImages = value; await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Preserve activity JSON').setDesc('Keep original activity responses beside Markdown notes.').addToggle((toggle) => toggle
			.setValue(this.plugin.settings.preserveActivityJson).onChange(async (value) => {
				this.plugin.settings.preserveActivityJson = value; await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Appearance').setHeading();
		new Setting(containerEl).setName('Enforce reading view').setDesc('Open every Markdown note in reading view while this plugin is enabled.').addToggle(toggle => toggle
			.setValue(this.plugin.settings.enforceReadingView).onChange(async value => {
				try { await this.plugin.setReadingViewEnforced(value); }
				catch (error) { toggle.setValue(!value); showError(error); }
			}));
		new Setting(containerEl).setName('Hide file titles').setDesc('Hide the filename heading above Markdown note content.').addToggle(toggle => toggle
			.setValue(this.plugin.settings.hideInlineTitle).onChange(async value => {
				try { await this.plugin.setInlineTitleHidden(value); }
				catch (error) { toggle.setValue(!value); showError(error); }
			}));
	}
}
