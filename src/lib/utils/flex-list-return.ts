import { scopedKey } from './scopedStorage.ts';

/**
 * Where each Flex list was left, so the back button, After Save and the trash
 * page return to the same page, filters and sort, with the edited row in view
 * (flex-objects#252). Kept per tab in sessionStorage, like the Pages views.
 */

const VIEW_KEY = 'grav_admin_flex_views';
const FOCUS_KEY = 'grav_admin_flex_focus';

function read(key: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(sessionStorage.getItem(scopedKey(key)) ?? 'null');
		return parsed && typeof parsed === 'object' ? parsed : {};
	} catch {
		return {};
	}
}

function write(key: string, value: Record<string, unknown>): void {
	try {
		sessionStorage.setItem(scopedKey(key), JSON.stringify(value));
	} catch {
		/* quota exceeded or storage disabled: the list opens at its defaults */
	}
}

/** Keep a list's current query string (without `?`); empty for the default view. */
export function rememberFlexView(type: string, query: string): void {
	write(VIEW_KEY, { ...read(VIEW_KEY), [type]: query });
}

/** The query to add to a link back to the list: `?page=2&…`, or nothing. */
export function flexViewQuery(type: string): string {
	const query = read(VIEW_KEY)[type];
	return typeof query === 'string' && query ? `?${query}` : '';
}

/** Note the object about to be opened from its list. */
export function rememberFlexFocus(type: string, key: string): void {
	write(FOCUS_KEY, { type, key });
}

/** The object last opened from this list, once: a later visit starts at the top. */
export function takeFlexFocus(type: string): string | null {
	const focus = read(FOCUS_KEY);
	write(FOCUS_KEY, {});
	return focus.type === type && typeof focus.key === 'string' ? focus.key : null;
}
