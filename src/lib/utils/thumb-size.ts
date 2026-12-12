/**
 * Reads a blueprint `thumb_size` option: the width of an image preview as a
 * percentage of its list column or form field, e.g. `thumb_size: 50%` (a bare
 * number means the same). Returns null when the option is unset or unreadable,
 * so the caller keeps its compact default.
 */
export function thumbSizePercent(value: unknown): number | null {
	let n: number;
	if (typeof value === 'number') {
		n = value;
	} else if (typeof value === 'string') {
		const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*%?$/);
		if (!match) return null;
		n = parseFloat(match[1]);
	} else {
		return null;
	}
	if (!Number.isFinite(n) || n <= 0) return null;
	return Math.min(100, n);
}
