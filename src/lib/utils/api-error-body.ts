/** The first of these that is a string with something in it, trimmed. */
function firstText(...values: unknown[]): string {
	for (const value of values) {
		if (typeof value === 'string' && value.trim() !== '') return value.trim();
	}
	return '';
}

function asRecord(value: unknown): Record<string, unknown> {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * The title and detail of a failed response, never both empty.
 *
 * The API answers with `title` and `detail`, but a failed request can carry
 * JSON somebody else wrote: Grav's own error handler sends
 * `{ "error": { "type", "message" } }` when a plugin breaks before the API
 * runs, and a host's firewall sends `{ "message": … }`. Both used to pass for
 * API errors without any text, so the toast came up blank
 * (getgrav/grav-plugin-admin2#247).
 */
export function errorText(body: unknown, status: number, statusText = ''): { title: string; detail: string } {
	const record = asRecord(body);
	const title = firstText(record.title);
	const detail = firstText(record.detail);
	if (title || detail) return { title: title || statusText, detail };

	return {
		title: statusText,
		detail:
			firstText(asRecord(record.error).message, record.message, record.error) ||
			`Request failed with status ${status}`,
	};
}
