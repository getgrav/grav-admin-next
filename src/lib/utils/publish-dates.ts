import { getLocalTimeZone } from '@internationalized/date';
import { parseDateTimeValue } from './datetime-value.ts';

/** A header date as epoch milliseconds, or undefined when it is unset or unreadable. */
function headerTime(value: unknown): number | undefined {
	return parseDateTimeValue(value)?.toDate(getLocalTimeZone()).getTime();
}

/**
 * Whether the page's own `published:` setting stops its publish and unpublish
 * dates from doing what the dates say.
 *
 * Grav applies `publish_date` and `unpublish_date` only when the header has no
 * `published` key at all (Page::setPublishState(),
 * PageContentTrait::isPublishedByItself()). A draft with a future publish date
 * therefore never goes live, and a published page with one is live at once
 * (getgrav/grav-plugin-admin2#233).
 *
 * Says nothing when the dates would give the same result as the setting, now
 * and later: a published page whose publish date is behind it is the common
 * case and not worth a notice.
 *
 * Dates are read in the browser's time zone, while Grav reads them in
 * `system.timezone`, so within a few hours of a date the two can disagree on
 * whether it has passed.
 */
export function publishedOverridesDates(
	header: Record<string, unknown> | null | undefined,
	now: number = Date.now()
): boolean {
	// Core tests the key with isset(), so only null counts as unset.
	const raw = header?.published;
	if (raw === null || raw === undefined) return false;
	const published = Boolean(raw) && raw !== '0';

	const start = headerTime(header?.publish_date);
	const stop = headerTime(header?.unpublish_date);
	if (start === undefined && stop === undefined) return false;

	// A date still ahead would change the page's state when it arrives.
	if ((start !== undefined && start > now) || (stop !== undefined && stop > now)) return true;

	// Both dates are behind: the dates alone would leave the page live unless it has been unpublished.
	const byDates = stop === undefined;
	return byDates !== published;
}
