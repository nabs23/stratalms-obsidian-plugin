import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const { normalizePractice } = await createJiti(import.meta.url).import('../src/study/practice.ts');

test('normalizes supported self-check prompts and local options', () => {
	const questions = normalizePractice([
		{ id: 4, prompt: 'Which is observed?', options: [{ label: 'A field', is_correct: true }, { text: 'A chart' }] },
		{ question: 'Explain why?', options: ['Because', 'Another reason'] },
		{ prompt: '  ', options: [] },
	]);
	assert.deepEqual(questions, [
		{ id: '4', prompt: 'Which is observed?', options: ['A field', 'A chart'], correctIndex: 0 },
		{ id: '2', prompt: 'Explain why?', options: ['Because', 'Another reason'], correctIndex: undefined },
	]);
});

test('scores self-check answers by explicit option IDs or indexes only when unambiguous', () => {
	const questions = normalizePractice([
		{ id: 'id-based', prompt: 'Choose B', correct_option_ids: ['b'], options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] },
		{ id: 'camel-case', prompt: 'Choose A', options: [{ id: 'a', text: 'A', isCorrect: true }, { id: 'b', text: 'B' }] },
		{ id: 'index-based', prompt: 'Choose B', correct_index: 1, options: ['A', 'B'] },
		{ id: 'ambiguous', prompt: 'Choose both', correct_option_ids: ['a', 'b'], options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] },
		{ id: 'duplicate-id', prompt: 'Choose A', correct_option_id: 'a', options: [{ id: 'a', text: 'A1' }, { id: 'a', text: 'A2' }] },
	]);
	assert.deepEqual(questions.map(question => question.correctIndex), [1, 0, 1, undefined, undefined]);
});

test('tracks flashcard progress and gathers cards rated Again for another pass', async () => {
	const { FlashcardSession, normalizeDeck } = await createJiti(import.meta.url).import('../src/study/deck.ts');
	const cards = normalizeDeck([
		{ id: 'remember', front: 'Question one', back: 'Answer one' },
		{ id: 'learn', question: 'Question two', answer: 'Answer two' },
	]);
	const session = new FlashcardSession(cards);
	session.rate(cards[0], 'Again');
	assert.deepEqual([session.reviewedCount, session.remainingCount, session.canReviewMissed], [1, 1, false]);
	session.rate(cards[1], 'Good');
	assert.deepEqual([session.reviewedCount, session.remainingCount, session.canReviewMissed], [2, 0, true]);
	assert.deepEqual(session.reviewMissed(), [cards[0]]);
	assert.deepEqual([session.reviewedCount, session.remainingCount, session.canReviewMissed], [0, 1, false]);
	session.rate(cards[0], 'Good');
	assert.equal(session.canReviewMissed, false);
	const resumed = new FlashcardSession(cards, new Map([['remember', 'Again']]));
	assert.deepEqual([resumed.reviewedCount, resumed.remainingCount, resumed.canReviewMissed], [1, 1, false]);
	resumed.rate(cards[1], 'Hard');
	assert.equal(resumed.canReviewMissed, true);
});

test('normalizes nested mindmaps and flat node edge payloads', async () => {
	const { normalizeMindmap, fitMindmapZoom, matchingMindmapNodes } = await createJiti(import.meta.url).import('../src/study/mindmap.ts');
	const nested = normalizeMindmap({ name: 'Root', children: [{ name: 'Branch', children: [{ name: 'Leaf' }] }] });
	assert.equal(nested.children[0].children[0].label, 'Leaf');
	const flat = normalizeMindmap({ nodes: [{ id: 'r', label: 'Root' }, { id: 'c', label: 'Child' }], edges: [{ source: 'r', target: 'c' }] });
	assert.equal(flat.children[0].label, 'Child');
	const disconnected = normalizeMindmap({ nodes: [
		{ id: 'one', label: 'First concept' }, { id: 'two', label: 'Second concept' }, { id: 'three', label: 'Third concept' },
	], edges: [] });
	assert.equal(disconnected.label, 'Mindmap');
	assert.deepEqual(disconnected.children.map(node => node.label), ['First concept', 'Second concept', 'Third concept']);
	const cyclic = normalizeMindmap({ nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], edges: [
		{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'c', target: 'a' },
	] });
	const visited = new Set();
	const visit = node => { assert.ok(!visited.has(node.id)); visited.add(node.id); node.children.forEach(visit); };
	visit(cyclic);
	assert.deepEqual([...visited].sort(), ['a', 'b', 'c']);
	assert.equal(fitMindmapZoom(500, 400, 900, 600), 476 / 900);
	assert.equal(fitMindmapZoom(500, 400, 10000, 10000), 0.1);
	assert.equal(fitMindmapZoom(1000, 800, 400, 300), 1);
	assert.equal(fitMindmapZoom(0, 800, 400, 300), 1);
	let deep = { id: 'last', label: 'Target concept', children: [] };
	for (let index = 0; index < 12000; index++) deep = { id: String(index), label: `Concept ${index}`, children: [deep] };
	const matches = matchingMindmapNodes(deep, 'target concept');
	assert.equal(matches.size, 12001);
	assert.equal(matches.get(deep), true);
});
