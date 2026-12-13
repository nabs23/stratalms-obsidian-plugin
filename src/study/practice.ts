export interface PracticeQuestion {
	id: string;
	prompt: string;
	options: string[];
	correctIndex?: number;
}

export function normalizePractice(value: unknown): PracticeQuestion[] {
	if (!Array.isArray(value)) return [];
	return value.flatMap((raw, index) => {
		if (!raw || typeof raw !== 'object') return [];
		const item = raw as Record<string, unknown>;
		const prompt = item.prompt ?? item.question ?? item.text;
		if (typeof prompt !== 'string' || !prompt.trim()) return [];
		const rawOptions = Array.isArray(item.options) ? item.options : [];
		const normalizedOptions = rawOptions.flatMap(option => {
			if (typeof option === 'string' && option.trim()) return [{ text: option.trim(), id: undefined, correct: false }];
			if (option && typeof option === 'object') {
				const record = option as Record<string, unknown>;
				const label = record.label ?? record.text;
				const optionId = typeof record.id === 'string' || typeof record.id === 'number' ? String(record.id) : undefined;
				const correct = record.is_correct === true || record.isCorrect === true;
				return typeof label === 'string' && label.trim() ? [{ text: label.trim(), id: optionId, correct }] : [];
			}
			return [];
		});
		const options = normalizedOptions.map(option => option.text);
		const answerIds = Array.isArray(item.correct_option_ids)
			? item.correct_option_ids.filter((value): value is string | number => typeof value === 'string' || typeof value === 'number').map(String)
			: typeof item.correct_option_id === 'string' || typeof item.correct_option_id === 'number'
				? [String(item.correct_option_id)] : [];
		const markedCorrect = normalizedOptions.flatMap((option, optionIndex) => option.correct ? [optionIndex] : []);
		const idMatches = answerIds.length === 1
			? normalizedOptions.flatMap((option, optionIndex) => option.id === answerIds[0] ? [optionIndex] : []) : [];
		const correctIndex = answerIds.length === 1
			? idMatches.length === 1 ? idMatches[0] ?? -1 : -1
			: answerIds.length > 1 ? -1
				: markedCorrect.length === 1 ? markedCorrect[0] ?? -1
					: Number.isSafeInteger(item.correct_index) && Number(item.correct_index) >= 0 && Number(item.correct_index) < options.length
						? Number(item.correct_index) : -1;
		return [{ id: (typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id) : String(index + 1)), prompt: prompt.trim(), options, correctIndex: correctIndex >= 0 ? correctIndex : undefined }];
	});
}
