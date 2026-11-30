/**
 * How long ago something happened, in the admin language: "just now",
 * "5m ago", "3h ago", "2d ago", and the date itself from a week on.
 * Translators own the wording through the ADMIN_NEXT.TIME.* keys (admin2#228).
 *
 * Pass `i18n.t` as `t`. It is a parameter rather than an import so this file
 * stays free of the store and can be unit tested.
 */
export type TimeAgoTranslate = (key: string, params?: { n: number }) => string;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function timeAgo(value: string | number | Date, t: TimeAgoTranslate, now: number = Date.now()): string {
	const date = new Date(value);
	const diff = now - date.getTime();
	if (diff < MINUTE) return t('ADMIN_NEXT.TIME.JUST_NOW');
	if (diff < HOUR) return t('ADMIN_NEXT.TIME.MINUTES_AGO', { n: Math.floor(diff / MINUTE) });
	if (diff < DAY) return t('ADMIN_NEXT.TIME.HOURS_AGO', { n: Math.floor(diff / HOUR) });
	if (diff < 7 * DAY) return t('ADMIN_NEXT.TIME.DAYS_AGO', { n: Math.floor(diff / DAY) });
	return date.toLocaleDateString();
}
