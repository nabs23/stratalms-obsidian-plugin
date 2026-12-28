import { Component, ItemView, type ViewStateResult } from 'obsidian';
import { readLocalAssessment } from '../study/local';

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
		const assessment = await readLocalAssessment(this.app, sourcePath).catch((error: unknown) => {
			if (this.controls === controls) {
				root.createEl('p', { text: error instanceof Error ? error.message : 'Could not read assessment questions.' });
			}
		});
		if (!assessment || this.controls !== controls) return;
		const { questions, title } = assessment;
		const player = root.createDiv({ cls: 'stratalms-assessment-player' });
		const header = player.createDiv({ cls: 'stratalms-assessment-header' });
		header.createEl('h2', { text: title });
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
			const scoredQuestions = questions.filter(question => question.options.some(option => option.isCorrect !== undefined));
			const possiblePoints = scoredQuestions.reduce((total, question) => total + question.points, 0);
			const earnedPoints = scoredQuestions.reduce((total, question) => {
				const selected = answers.get(question.id);
				return total + (question.options.find(option => option.id === selected)?.isCorrect ? question.points : 0);
			}, 0);
			const scoreText = scoredQuestions.length
				? `Score: ${earnedPoints} of ${possiblePoints} points across ${scoredQuestions.length} scored questions.`
				: 'A score is unavailable because this question bank has no answer key.';
			feedback.setText(`Attempt complete. ${scoreText} No submission was sent to StrataLMS.`);
			const results = player.createDiv({ cls: 'stratalms-assessment-results' });
			results.createEl('h3', { text: 'Answer feedback' });
			questions.forEach((question, index) => {
				const result = results.createDiv({ cls: 'stratalms-assessment-result' });
				result.createEl('h4', { text: `${index + 1}. ${question.text}` });
				const selectedId = answers.get(question.id);
				const selectedOption = question.options.find(option => option.id === selectedId);
				if (selectedOption) {
					const correct = selectedOption.isCorrect;
					result.createEl('p', { text: `Your answer: ${selectedOption.text}${correct === undefined ? '' : correct ? ' · Correct' : ' · Incorrect'}` });
				} else {
					result.createEl('p', { text: `Your answer: ${answers.get(question.id)}` });
				}
				if (question.options.some(option => option.feedback)) {
					result.createEl('h5', { text: 'Choices Rationalization' });
				}
				for (const option of question.options) {
					if (!option.feedback) continue;
					const selected = option.id === selectedId;
					const correct = option.isCorrect === true;
					const selectedStatus = selected && option.isCorrect !== undefined
						? option.isCorrect ? ' · Your answer is correct' : ' · Your answer is incorrect'
						: '';
					const detail = result.createDiv({
						cls: `stratalms-assessment-option-feedback${selected ? ' is-selected' : ''}${correct ? ' is-correct' : ''}`,
					});
					detail.createEl('span', { cls: 'stratalms-assessment-option-feedback-choice', text: option.text });
					if (correct) detail.createEl('span', { cls: 'stratalms-assessment-correct-label', text: 'Correct answer' });
					if (selected) detail.createEl('span', {
						cls: `stratalms-assessment-selected-label${selected && !option.isCorrect && option.isCorrect !== undefined ? ' is-incorrect' : ''}`,
						text: `Your choice${selectedStatus}`,
					});
					detail.createEl('p', { text: option.feedback });
				}
			});
		});
	}
}
