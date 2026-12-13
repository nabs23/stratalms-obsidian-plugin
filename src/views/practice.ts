import { Component, ItemView, type ViewStateResult } from 'obsidian';
import { readLocalPractice, recordAttempt, recordPracticeSession } from '../study/local';
import { showError } from '../storage/vault';

export const PRACTICE_VIEW = 'stratalms-practice';

export class PracticeView extends ItemView {
	private sourcePath = '';
	private controls?: Component;
	getViewType(): string { return PRACTICE_VIEW; }
	getDisplayText(): string { return 'Offline practice'; }
	getIcon(): string { return 'check-square'; }
	getState() { return { sourcePath: this.sourcePath }; }

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		if (this.controls) this.removeChild(this.controls);
		const controls = this.addChild(new Component());
		this.controls = controls;
		this.sourcePath = typeof state.sourcePath === 'string' ? state.sourcePath : '';
		const root = this.contentEl;
		root.empty();
		const practice = await readLocalPractice(this.app, this.sourcePath).catch(showError);
		if (this.controls !== controls) return;
		if (!practice) { root.createEl('p', { text: 'No practice questions are available in this local backup.' }); return; }
		root.createEl('h2', { text: practice.title });
		root.createEl('p', { text: 'Offline practice only. These attempts do not affect official grades.' });
		const timer = practice.timeLimitSeconds ? root.createEl('p') : undefined;
		const questionEl = root.createEl('h3');
		const choices = root.createDiv();
		const feedback = root.createEl('p');
		const questions = [...practice.questions];
		for (let i = questions.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[questions[i], questions[j]] = [questions[j]!, questions[i]!];
		}
		let index = 0;
		let locked = false;
		let finished = false;
		let timerRunning = true;
		let correctCount = 0;
		let timerId: number | undefined;
		let pendingAnswer: Promise<void> = Promise.resolve();
		const incorrect: typeof questions = [];
		const deadline = practice.timeLimitSeconds ? Date.now() + practice.timeLimitSeconds * 1000 : undefined;
		const finishRound = (timedOut: boolean) => {
			if (finished) return;
			finished = true;
			timerRunning = false;
			if (timerId !== undefined) window.clearInterval(timerId);
			locked = true;
			const scored = questions.filter(item => item.correctIndex !== undefined).length;
			void pendingAnswer.then(() => recordPracticeSession(this.app, practice.dataFolder, practice.activityId, {
				question_count: questions.length, scored_count: scored, correct_count: correctCount, timed_out: timedOut,
			})).then(() => {
				choices.empty();
				questionEl.setText(timedOut ? 'Time is up' : 'Practice complete');
				feedback.setText(`Score: ${correctCount} of ${scored} scored questions. Results are saved locally and do not affect official grades.${timedOut ? ' The time limit expired.' : ''}`);
				if (timer) timer.setText('');
				const next = root.querySelector('button.stratalms-practice-next');
				next?.remove();
				if (incorrect.length && !timedOut) {
					const retry = root.createEl('button', { text: `Review ${incorrect.length} missed` });
					controls.registerDomEvent(retry, 'click', () => {
						questions.splice(0, questions.length, ...incorrect.splice(0));
						index = 0;
						correctCount = 0;
						locked = false;
						finished = false;
						render();
					});
				}
			}).catch(error => showError(error));
		};
		if (deadline && timer) {
			const updateTimer = () => {
				if (!timerRunning) return;
				const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
				timer.setText(`Time remaining: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`);
				if (remaining === 0) finishRound(true);
			};
			updateTimer();
			timerId = window.setInterval(updateTimer, 1000);
			controls.registerInterval(timerId);
		}
		const render = () => {
			if (finished) return;
			const question = questions[index];
			if (!question) return;
			questionEl.setText(question.prompt);
			choices.empty();
			feedback.setText(`Question ${index + 1} of ${questions.length}`);
			question.options.forEach((option, selected) => {
				const button = choices.createEl('button', { text: option });
				controls.registerDomEvent(button, 'click', () => {
					if (deadline && Date.now() >= deadline) { finishRound(true); return; }
					if (locked || finished) return;
					locked = true;
					const correct = question.correctIndex === undefined ? undefined : selected === question.correctIndex;
					pendingAnswer = recordAttempt(this.app, practice.dataFolder, practice.activityId, { question_id: question.id, selected, correct })
						.then(() => {
							if (correct === true) correctCount++;
							if (correct === false) incorrect.push(question);
							if (!finished) feedback.setText(correct === undefined ? 'Answer saved.' : correct ? 'Correct. Attempt saved.' : 'Incorrect. Attempt saved.');
						})
						.catch(error => { if (!finished) locked = false; showError(error); });
				});
			});
			const next = root.createEl('button', { text: index + 1 === questions.length ? 'Finish' : 'Next question' });
			next.addClass('stratalms-practice-next');
			controls.registerDomEvent(next, 'click', () => {
				if (!locked || finished) return;
				if (deadline && Date.now() >= deadline) { finishRound(true); return; }
				index++;
				if (index >= questions.length) {
					finishRound(false);
				} else { locked = false; render(); }
			});
		};
		render();
	}
}
