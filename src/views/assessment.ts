import { Component, ItemView, TFile, type ViewStateResult } from 'obsidian';
import { normalizeAssessmentQuestions } from '../api/assessment';

export const ASSESSMENT_VIEW = 'stratalms-assessment';

export class AssessmentView extends ItemView {
	private controls?: Component;
	getViewType(): string { return ASSESSMENT_VIEW; }
	getDisplayText(): string { return 'Assessment'; }
	getIcon(): string { return 'clipboard-check'; }

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		if (this.controls) this.removeChild(this.controls);
		const controls = this.addChild(new Component());
		this.controls = controls;
		const root = this.contentEl;
		root.empty();
		const sourcePath = typeof state.sourcePath === 'string' ? state.sourcePath : '';
		const note = this.app.vault.getAbstractFileByPath(sourcePath);
		if (!(note instanceof TFile)) {
			root.createEl('p', { text: 'Open an assessment activity from a StrataLMS course backup.' });
			return;
		}
		const frontmatter = this.app.metadataCache.getFileCache(note)?.frontmatter;
		const id = String(frontmatter?.activity_id ?? '');
		const courseRoot = note.parent?.parent?.parent;
		const dataFile = courseRoot && this.app.vault.getAbstractFileByPath(`${courseRoot.path}/Data/Activities/${id}.json`);
		if (!/^[\w-]+$/.test(id) || !(dataFile instanceof TFile)) {
			root.createEl('p', { text: 'Enable Preserve activity JSON and update the course backup to load this assessment.' });
			return;
		}
		let data: Record<string, unknown>;
		try { data = JSON.parse(await this.app.vault.cachedRead(dataFile)) as Record<string, unknown>; }
		catch { root.createEl('p', { text: 'The saved assessment data is invalid.' }); return; }
		if (this.controls !== controls) return;
		if (!Array.isArray(data.assessment_question_bank)) {
			root.createEl('p', { text: 'No question bank was saved. Update the course backup while connected.' });
			return;
		}
		let questions;
		try { questions = normalizeAssessmentQuestions(data.assessment_question_bank); }
		catch (error) { root.createEl('p', { text: error instanceof Error ? error.message : 'Could not read assessment questions.' }); return; }
		if (!questions.length) { root.createEl('p', { text: 'This assessment has no questions.' }); return; }
		const player = root.createDiv({ cls: 'stratalms-assessment-player' });
		const header = player.createDiv({ cls: 'stratalms-assessment-header' });
		header.createEl('h2', { text: String(frontmatter?.title ?? data.title ?? 'Assessment') });
		const progress = header.createDiv({
			cls: 'stratalms-assessment-progress',
			attr: { role: 'status' },
		});
		const form = player.createEl('form', { cls: 'stratalms-assessment-form' });
		const answers = new Map<string, string>();
		const updateProgress = () => {
			progress.setText(`${answers.size} of ${questions.length} answered · Offline attempt`);
		};
		const recordAnswer = (questionId: string, answer: string) => {
			if (answer) answers.set(questionId, answer);
			else answers.delete(questionId);
			updateProgress();
		};
		updateProgress();
		questions.forEach((question, index) => {
			const field = form.createDiv({ cls: 'stratalms-assessment-question' });
			const prompt = `${index + 1}. ${question.text}`;
			field.createEl('h3', { text: prompt });
			if (question.type === 'short_answer' || question.type === 'essay') {
				const response = field.createEl('textarea', {
					cls: 'stratalms-assessment-response',
					attr: { 'aria-label': prompt, rows: question.type === 'essay' ? '6' : '3' },
				});
				controls.registerDomEvent(response, 'input', () => recordAnswer(question.id, response.value.trim()));
				return;
			}
			const group = field.createDiv({
				cls: 'stratalms-assessment-options',
				attr: { role: 'radiogroup', 'aria-label': prompt },
			});
			for (const option of question.options) {
				const label = group.createEl('label', { cls: 'stratalms-assessment-option' });
				const input = label.createEl('input', { type: 'radio', attr: { name: `question-${question.id}`, value: option.id } });
				controls.registerDomEvent(input, 'change', () => recordAnswer(question.id, option.id));
				label.createSpan({ text: option.text });
			}
		});
		const actions = form.createDiv({ cls: 'stratalms-assessment-actions' });
		const submit = actions.createEl('button', { text: 'Submit answers', cls: 'mod-cta', attr: { type: 'submit' } });
		const feedback = actions.createDiv({ cls: 'stratalms-assessment-feedback', attr: { role: 'status' } });
		controls.registerDomEvent(form, 'submit', event => {
			event.preventDefault();
			if (submit.disabled) return;
			const unanswered = questions.length - answers.size;
			if (unanswered) { feedback.setText(`Answer all questions first. ${unanswered} remaining.`); return; }
			form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
				.forEach(input => { input.disabled = true; });
			submit.disabled = true;
			feedback.setText(`Attempt complete. ${questions.length} answers recorded for this session. No submission was sent to StrataLMS.`);
		});
	}
}
