import { ItemView, TFile, type ViewStateResult } from 'obsidian';

export const LEARNING_UI_VIEW = 'stratalms-learning-ui';

export class LearningUiView extends ItemView {
	getViewType(): string { return LEARNING_UI_VIEW; }
	getDisplayText(): string { return 'Styled activity'; }
	getIcon(): string { return 'presentation'; }

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		this.contentEl.empty();
		const path = typeof state.path === 'string' ? state.path : '';
		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile) || !path.endsWith('/learning-ui.html')) {
			this.contentEl.createEl('p', { text: 'Styled activity HTML is unavailable.' });
			return;
		}
		const source = await this.app.vault.cachedRead(file);
		const frame = this.contentEl.createEl('iframe', { cls: 'stratalms-learning-ui-frame' });
		frame.setAttribute('sandbox', 'allow-same-origin');
		frame.setAttribute('title', 'Styled activity content');
		frame.srcdoc = source;
	}
}
