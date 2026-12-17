/**
 * The field errors of a refused save, keyed by field path, for a form's inline
 * errors: the `errors` list a 422 from the API carries (`{field, message}`).
 * Anything else (no body, no list, an entry without a field) gives no entry,
 * so the caller's toast is all the user sees.
 */
export function apiFieldErrors(err: unknown): Record<string, string> {
	const list = (err as { error?: { errors?: unknown } } | null)?.error?.errors;
	if (!Array.isArray(list)) return {};

	const out: Record<string, string> = {};
	for (const entry of list) {
		const field = (entry as { field?: unknown } | null)?.field;
		const message = (entry as { message?: unknown } | null)?.message;
		if (typeof field !== 'string' || field === '' || field in out) continue;
		out[field] = typeof message === 'string' && message.trim() !== '' ? message.trim() : field;
	}

	return out;
}
