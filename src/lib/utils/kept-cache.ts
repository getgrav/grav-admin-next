/**
 * Answers kept for a while, by key, for reads several screens ask for in a
 * row (directory metadata, the collections overview). Callers asking while
 * a load is out share it. A load that fails is not kept, so the next caller
 * tries again. `clear()` forgets everything, after a change that makes the
 * kept answers wrong.
 */
export interface KeptCache<T> {
	get(key: string, load: () => Promise<T>, maxAgeMs: number): Promise<T>;
	clear(): void;
}

export function keptCache<T>(now: () => number = Date.now): KeptCache<T> {
	const entries = new Map<string, { at: number; promise: Promise<T> }>();
	return {
		get(key, load, maxAgeMs) {
			const hit = entries.get(key);
			if (hit && now() - hit.at < maxAgeMs) return hit.promise;
			const entry = { at: now(), promise: load() };
			entries.set(key, entry);
			entry.promise.catch(() => {
				if (entries.get(key) === entry) entries.delete(key);
			});
			return entry.promise;
		},
		clear() {
			entries.clear();
		},
	};
}
