import type { AssessmentQuestion, AssessmentQuestionOption } from '../types';

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function id(value: unknown, label: string): string {
	if ((typeof value !== 'string' && !(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0))
		|| !/^[A-Za-z0-9_-]+$/.test(String(value))) {
		throw new Error(`Invalid ${label} identifier in the assessment question backup.`);
	}
	return String(value);
}

function text(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function normalizeAssessmentQuestions(value: unknown): AssessmentQuestion[] {
	if (!Array.isArray(value)) throw new Error('The assessment question list must be an array.');
	const seenQuestions = new Set<string>();
	return value.map((raw, questionIndex) => {
		const question = object(raw);
		if (!question) throw new Error(`Invalid assessment question ${questionIndex + 1}.`);
		const questionId = id(question.id, 'question');
		if (seenQuestions.has(questionId)) throw new Error(`Duplicate assessment question ID ${questionId}.`);
		seenQuestions.add(questionId);
		const type = text(question.type);
		const prompt = text(question.text);
		if (!type || !['multiple_choice', 'true_false', 'short_answer', 'essay'].includes(type) || !prompt
			|| typeof question.points !== 'number' || !Number.isFinite(question.points) || question.points < 0
			|| !Array.isArray(question.options)) {
			throw new Error(`Unsupported or invalid assessment question ${questionId}.`);
		}
		const seenOptions = new Set<string>();
		const options: AssessmentQuestionOption[] = question.options.map((rawOption, optionIndex) => {
			const option = object(rawOption);
			if (!option) throw new Error(`Invalid option ${optionIndex + 1} for assessment question ${questionId}.`);
			const optionId = id(option.id, 'option');
			if (seenOptions.has(optionId)) throw new Error(`Duplicate option ID ${optionId} for assessment question ${questionId}.`);
			seenOptions.add(optionId);
			const optionText = text(option.text);
			if (!optionText) throw new Error(`Invalid option ${optionId} for assessment question ${questionId}.`);
			const optionFeedback = text(option.feedback);
			const isCorrect = typeof option.is_correct === 'boolean' ? option.is_correct : undefined;
			return {
				id: optionId,
				text: optionText,
				...(optionFeedback ? { feedback: optionFeedback } : {}),
				...(isCorrect !== undefined ? { isCorrect } : {}),
			};
		});
		if ((type === 'multiple_choice' || type === 'true_false') && options.length < 2) {
			throw new Error(`Assessment question ${questionId} has fewer than two answer options.`);
		}
		return { id: questionId, type, text: prompt, points: question.points, options };
	});
}
