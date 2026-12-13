import type { ApiRequestError } from '../types';

export class HttpError extends Error implements ApiRequestError {
	constructor(readonly status: number, message: string, readonly retryAfter?: string) {
		super(message);
	}
}

function wait(milliseconds: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) { reject(new Error('Backup cancelled.')); return; }
		const timer = window.setTimeout(() => {
			signal?.removeEventListener('abort', cancel);
			resolve();
		}, milliseconds);
		function cancel() {
			window.clearTimeout(timer);
			reject(new Error('Backup cancelled.'));
		}
		signal?.addEventListener('abort', cancel, { once: true });
		if (signal?.aborted) cancel();
	});
}

export async function fetchWithRetry<T>(fetch: () => Promise<T>, signal?: AbortSignal): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		if (signal?.aborted) throw new Error('Backup cancelled.');
		try { return await fetch(); } catch (error) {
			if (!(error instanceof HttpError) || ![429, 502, 503, 504].includes(error.status) || attempt >= 2) throw error;
			const header = error.retryAfter?.trim();
			const requestedDelay = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - Date.now();
			const delay = Math.max(500 * 2 ** attempt, Number.isNaN(requestedDelay) ? 0 : requestedDelay);
			if (delay > 60_000) throw error;
			await wait(delay, signal);
		}
	}
}
