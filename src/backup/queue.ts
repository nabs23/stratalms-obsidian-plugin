export const DEFAULT_DOWNLOADS = 4;
export const MAX_DOWNLOADS = 8;

export function downloadLimit(value: number): number {
	return Number.isFinite(value) ? Math.max(1, Math.min(MAX_DOWNLOADS, Math.floor(value))) : DEFAULT_DOWNLOADS;
}

/** Hold at most one batch of responses and deliver each batch in course order. */
export async function* fetchInBatches<T, R>(
	items: readonly T[], limit: number, fetchItem: (item: T) => Promise<R>, signal?: AbortSignal,
) {
	const size = downloadLimit(limit);
	for (let start = 0; start < items.length && !signal?.aborted; start += size) {
		const batch = items.slice(start, start + size);
		const responses = await Promise.allSettled(batch.map(async item => {
			if (signal?.aborted) throw new Error('Backup cancelled.');
			return fetchItem(item);
		}));
		for (const [offset, item] of batch.entries()) {
			const response = responses[offset];
			if (response) yield { item, index: start + offset, response };
			if (signal?.aborted) return;
		}
	}
}
