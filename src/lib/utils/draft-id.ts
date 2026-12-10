/**
 * A random UUID v4 for a draft (media uploaded on a create screen before the
 * object exists). `crypto.randomUUID` needs a secure context, so plain-http
 * admins fall back to building one from `crypto.getRandomValues`.
 */
export function newDraftId(): string {
	if (typeof crypto.randomUUID === 'function') {
		try {
			return crypto.randomUUID();
		} catch {
			/* insecure context */
		}
	}
	const b = crypto.getRandomValues(new Uint8Array(16));
	b[6] = (b[6] & 0x0f) | 0x40;
	b[8] = (b[8] & 0x3f) | 0x80;
	const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
