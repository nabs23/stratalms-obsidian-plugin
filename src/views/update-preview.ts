import { Modal, Setting, type App } from 'obsidian';
import type { UpdatePreview } from '../types';
import { showError } from '../storage/vault';

export class UpdatePreviewModal extends Modal {
	constructor(app: App, private readonly preview: UpdatePreview, private readonly apply: () => Promise<void>) {
		super(app);
	}

	onOpen(): void {
		this.setTitle('Course update preview');
		this.contentEl.createEl('p', { text: this.preview.coursePath });
		this.contentEl.createEl('p', { text: `${this.preview.unchanged} unchanged activities.` });
		if (this.preview.resuming) this.contentEl.createEl('p', { text: 'This update will finish an interrupted backup.' });
		if (this.preview.warnings.length) {
			const warnings = this.contentEl.createDiv({ cls: 'stratalms-update-warnings' });
			warnings.createEl('h3', { text: 'Warnings' });
			const list = warnings.createEl('ul');
			for (const warning of this.preview.warnings) list.createEl('li', { text: warning });
		}
		if (!this.preview.resuming && this.preview.changes.length === 0) {
			this.contentEl.createEl('p', { text: 'Your backup is up to date.' });
			return;
		}
		const list = this.contentEl.createEl('ul');
		for (const change of this.preview.changes) {
			const item = list.createEl('li');
			item.createEl('strong', { text: change.action });
			item.appendText(' ' + change.path);
			if (change.detail) item.appendText(' — ' + change.detail);
		}
		new Setting(this.contentEl).addButton(button => button.setButtonText('Update course').setCta().onClick(() => {
			this.close();
			void this.apply().catch(showError);
		}));
	}

	onClose(): void { this.contentEl.empty(); }
}
