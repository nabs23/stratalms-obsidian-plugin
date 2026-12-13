export interface Flashcard { id: string; question: string; answer: string }

export class FlashcardSession {
	cards: Flashcard[];
	private readonly reviewed = new Set<Flashcard>();
	private readonly missed = new Map<Flashcard, Flashcard>();

	constructor(cards: Flashcard[], previousRatings: ReadonlyMap<string, string> = new Map()) {
		this.cards = [...cards];
		for (const card of this.cards) {
			const rating = previousRatings.get(card.id);
			if (rating === undefined) continue;
			this.reviewed.add(card);
			if (rating === 'Again') this.missed.set(card, card);
		}
	}

	get reviewedCount(): number { return this.reviewed.size; }
	get remainingCount(): number { return Math.max(0, this.cards.length - this.reviewed.size); }
	get canReviewMissed(): boolean { return this.remainingCount === 0 && this.missed.size > 0; }

	rate(card: Flashcard, rating: string): void {
		this.reviewed.add(card);
		if (rating === 'Again') this.missed.set(card, card);
		else this.missed.delete(card);
	}

	reviewMissed(): Flashcard[] | undefined {
		if (!this.missed.size) return;
		this.cards = [...this.missed.values()];
		this.missed.clear();
		this.reviewed.clear();
		return this.cards;
	}
}

export function normalizeDeck(value: unknown): Flashcard[] {
	if (!Array.isArray(value)) return [];
	const cards: Flashcard[] = [];
	for (const raw of value as unknown[]) {
		if (!raw || typeof raw !== 'object') continue;
		const card = raw as Record<string, unknown>;
		const question = card.question || card.front;
		const answer = card.answer || card.back;
		if (typeof question !== 'string' || typeof answer !== 'string' || !question.trim() || !answer.trim()) continue;
		const id = typeof card.id === 'string' || typeof card.id === 'number'
			? String(card.id) : JSON.stringify([question.trim(), answer.trim()]);
		cards.push({ id, question: question.trim(), answer: answer.trim() });
	}
	return cards;
}
