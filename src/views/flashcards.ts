import { Component, ItemView, type ViewStateResult } from 'obsidian';
import { readLocalDeck, readReviewState, recordReview } from '../study/local';
import { FlashcardSession } from '../study/deck';
import { showError } from '../storage/vault';

export const FLASHCARDS_VIEW = 'stratalms-flashcards';

export class FlashcardsView extends ItemView {
	private sourcePath = '';
	private controls?: Component;

	getViewType(): string { return FLASHCARDS_VIEW; }
	getDisplayText(): string { return 'Flashcards'; }
	getIcon(): string { return 'layers'; }
	getState() { return { sourcePath: this.sourcePath }; }

	async setState(state: Record<string, unknown>, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		if (this.controls) this.removeChild(this.controls);
		const controls = this.addChild(new Component());
		this.controls = controls;
		this.sourcePath = typeof state.sourcePath === 'string' ? state.sourcePath : '';
		const root = this.contentEl;
		root.empty();
		root.addClass('stratalms-flashcards-view');
		let deck: Awaited<ReturnType<typeof readLocalDeck>>;
		try { deck = await readLocalDeck(this.app, this.sourcePath); }
		catch (error) {
			root.createEl('p', { text: error instanceof Error ? error.message : 'Could not load local flashcards.' });
			return;
		}
		if (this.controls !== controls) return;
		const previous = await readReviewState(this.app, deck.dataFolder, deck.activityId).catch(error => { showError(error); return undefined; });
		if (this.controls !== controls) return;
		root.tabIndex = 0;
		const layout = root.createDiv({ cls: 'stratalms-flashcards-layout' });
		if (deck.title.toLowerCase() !== 'index') {
			layout.createEl('h2', { text: deck.title, cls: 'stratalms-flashcards-title' });
		}
		const panel = layout.createDiv({ cls: 'stratalms-flashcards' });
		const header = panel.createDiv({ cls: 'stratalms-flashcards-header' });
		header.createEl('strong', { text: 'Flashcards' });
		const count = header.createEl('span');
		const card = panel.createDiv({ cls: 'stratalms-flashcard' });
		const question = card.createEl('div', { cls: 'stratalms-flashcard-prompt' });
		const answer = card.createEl('div', { cls: 'stratalms-flashcard-answer' });
		const session = new FlashcardSession(deck.cards, previous?.ratings);
		let cards = session.cards;
		let position = (cards.findIndex(card => card.id === previous?.lastCardId) + 1) % cards.length;
		let revealed = false;
		let saving = false;
		const button = (label: string, action: () => void = () => {}, parent = root) => {
			const element = parent.createEl('button', { text: label });
			controls.registerDomEvent(element, 'click', action);
			return element;
		};
		const move = (delta: number) => {
			if (saving) return;
			position = (position + delta + cards.length) % cards.length;
			revealed = false;
			render();
		};
		const flip = () => { revealed = !revealed; render(); };
		const actions = panel.createDiv({ cls: 'stratalms-flashcards-actions' });
		const reveal = button('Reveal answer', flip, actions);
		button('Previous', () => move(-1), actions);
		button('Next', () => move(1), actions);
		button('Shuffle', () => {
			if (saving) return;
			for (let i = cards.length - 1; i > 0; i--) {
				const j = Math.floor(Math.random() * (i + 1));
				const a = cards[i], b = cards[j];
				if (a && b) { cards[i] = b; cards[j] = a; }
			}
			position = 0;
			move(0);
		}, actions);
		const reviewMissed = button('Review missed', () => {
			if (saving) return;
			cards = session.reviewMissed() ?? cards;
			position = 0;
			revealed = false;
			reviewMissed.hide();
			render();
		}, actions);
		reviewMissed.hide();
		const ratings = panel.createDiv({ cls: 'stratalms-flashcards-actions' });
		for (const rating of ['Again', 'Hard', 'Good', 'Easy']) {
				button(rating, () => {
				const card = cards[position];
				if (!card || saving) return;
				saving = true;
				void recordReview(this.app, deck.dataFolder, deck.activityId, card.id, rating)
					.then(() => {
						saving = false;
						session.rate(card, rating);
						reviewMissed.toggle(session.canReviewMissed);
						move(1);
					})
					.catch(error => { saving = false; showError(error); });
				}, ratings);
		}
		function render() {
			const card = cards[position];
			if (!deck || !card) return;
			count.setText(`Card ${position + 1} of ${cards.length} · ${session.reviewedCount} reviewed · ${session.remainingCount} remaining`);
			question.setText(card.question);
			answer.setText(revealed ? card.answer : '');
			ratings.toggle(revealed);
			reveal.setText(revealed ? 'Hide answer' : 'Reveal answer');
		}
		controls.registerDomEvent(root, 'keydown', event => {
			if (event.key === 'ArrowRight') move(1);
			else if (event.key === 'ArrowLeft') move(-1);
			else if (event.key === ' ' && event.target === root) flip();
			else return;
			event.preventDefault();
		});
		layout.createEl('small', {
			cls: 'stratalms-flashcards-hint',
			text: 'Use the arrow keys to navigate and space to flip.',
		});
		render();
		root.focus();
	}
}
