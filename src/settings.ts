import { App, PluginSettingTab, Setting } from 'obsidian';
import type StrataLMSPlugin from './main';

export interface StrataLMSSettings {
	instanceUrl: string;
	email: string;
	accessToken: string;
	rememberDevice: boolean;
	backupDirectory: string;
	autoDownloadImages: boolean;
	preserveActivityJson: boolean;
	generateIndexes: boolean;
	preserveLocalModifications: boolean;
	archiveRemovedActivities: boolean;
	concurrentDownloads: number;
}

export const DEFAULT_SETTINGS: StrataLMSSettings = {
	instanceUrl: '', email: '', accessToken: '', rememberDevice: false,
	backupDirectory: 'StrataLMS', autoDownloadImages: true, preserveActivityJson: true,
	generateIndexes: true, preserveLocalModifications: true, archiveRemovedActivities: true,
	concurrentDownloads: 4,
};

export class StrataLMSSettingTab extends PluginSettingTab {
	constructor(app: App, private readonly plugin: StrataLMSPlugin) { super(app, plugin); }

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		new Setting(containerEl).setName('Connection').setHeading();
		new Setting(containerEl).setName('Instance URL').setDesc('The stratalms deployment to connect to.').addText((text) => text
			.setPlaceholder('https://lms.example.edu').setValue(this.plugin.settings.instanceUrl)
			.onChange(async (value) => { this.plugin.settings.instanceUrl = value.trim().replace(/\/$/, ''); await this.plugin.saveSettings(); }));
		new Setting(containerEl).setName('Backup directory').setDesc('Folder inside the vault for course backups.').addText((text) => text
			.setValue(this.plugin.settings.backupDirectory).onChange(async (value) => {
				this.plugin.settings.backupDirectory = value.trim() || DEFAULT_SETTINGS.backupDirectory;
				await this.plugin.saveSettings();
			}));
		new Setting(containerEl).setName('Remember this device').setDesc('Remember the session token. Your password is never stored.').addToggle((toggle) => toggle
			.setValue(this.plugin.settings.rememberDevice).onChange(async (value) => {
				this.plugin.settings.rememberDevice = value;
				if (!value) this.plugin.settings.accessToken = '';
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
	}
}
