import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const { fetchWithRetry, HttpError } = await createJiti(import.meta.url).import('../src/api/retry.ts');

test('cancels a retry when the signal aborts during listener registration', async t => {
	const originalWindow = global.window;
	t.after(() => { global.window = originalWindow; });
	let cleared = 0;
	global.window = { setTimeout: () => 1, clearTimeout: () => { cleared++; } };
	let aborted = false;
	const signal = {
		get aborted() { return aborted; },
		addEventListener() { aborted = true; },
		removeEventListener() {},
	};
	await assert.rejects(fetchWithRetry(async () => { throw new HttpError(429, 'Throttled', '0'); }, signal), /cancelled/i);
	assert.equal(cleared, 1);
});
