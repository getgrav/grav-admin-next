/**
 * Readable summaries for Flex list column values.
 *
 * A Flex column can point at a field whose stored value is an array — a `list`
 * of rows, a key/value `array`, or a nested map like `{ EN: '…', FR: '…' }`.
 * Coercing those with `String(value)` produces `[object Object]` (or a bare
 * `a,b,c`), so this turns them into a short comma-separated line instead.
 *
 * Everything returned here is plain text that the caller renders through normal
 * Svelte interpolation — never HTML, so there is no escaping to get wrong.
 */

/**
 * Field types whose list cells show a thumbnail of the field's first image
 * (from the list API's `__media` previews) instead of the stored file map.
 */
export const FLEX_MEDIA_TYPES = new Set(['file', 'avatar', 'pagemedia', 'filepicker', 'pagemediaselect']);

/** Characters a summarized cell shows before it is cut off with an ellipsis. */
const MAX_LENGTH = 120;

/** How far down a nested structure we walk before collapsing to an ellipsis. */
const MAX_DEPTH = 3;

/** Separator between the entries of an object, and between scalar array items. */
const ITEM_SEPARATOR = ', ';

/** Separator between array items that are themselves composite values. */
const GROUP_SEPARATOR = ' · ';

const ELLIPSIS = '…';

export interface CellSummary {
	/** Display text, truncated to `MAX_LENGTH`. */
	text: string;
	/** The untruncated text, for a `title` tooltip. */
	full: string;
	/** Whether `text` was cut short. */
	truncated: boolean;
}

export interface SummarizeOptions {
	/** Static value→label map for the column, applied to scalar leaves. */
	options?: Record<string, string>;
	/** Translated label for `true`. */
	yes?: string;
	/** Translated label for `false`. */
	no?: string;
}

/** Whether a value renders as a single leaf rather than something to walk into. */
export function isScalar(value: unknown): boolean {
	return (
		value === null ||
		value === undefined ||
		typeof value === 'string' ||
		typeof value === 'number' ||
		typeof value === 'boolean'
	);
}

/** Whether a value is an array whose items can all render as individual pills. */
export function isScalarArray(value: unknown): value is Array<string | number | boolean> {
	return Array.isArray(value) && value.every((item) => isScalar(item));
}

/** Summarize any column value as plain text, ready to drop into a table cell. */
export function summarizeCellValue(value: unknown, opts: SummarizeOptions = {}): CellSummary {
	const full = stringify(value, opts, 0);
	if (full.length <= MAX_LENGTH) {
		return { text: full, full, truncated: false };
	}
	return { text: full.slice(0, MAX_LENGTH).trimEnd() + ELLIPSIS, full, truncated: true };
}

function stringify(value: unknown, opts: SummarizeOptions, depth: number): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return value ? (opts.yes ?? 'Yes') : (opts.no ?? 'No');
	if (typeof value === 'number') return String(value);
	if (typeof value === 'string') return opts.options?.[value] ?? value;

	if (typeof value !== 'object') return String(value);
	if (depth >= MAX_DEPTH) return ELLIPSIS;

	if (Array.isArray(value)) {
		const parts = value.map((item) => stringify(item, opts, depth + 1)).filter((part) => part !== '');
		const separator = value.every((item) => isScalar(item)) ? ITEM_SEPARATOR : GROUP_SEPARATOR;
		return parts.join(separator);
	}

	const entries = Object.entries(value as Record<string, unknown>);
	// A PHP list with gaps in its keys arrives as an object keyed "0", "2", … —
	// those keys carry no meaning, so render it as a plain list of values.
	const keysAreIndexes = entries.length > 0 && entries.every(([key]) => /^\d+$/.test(key));

	return entries
		.map(([key, item]) => {
			const part = stringify(item, opts, depth + 1);
			if (part === '') return '';
			return keysAreIndexes ? part : `${key}: ${part}`;
		})
		.filter((part) => part !== '')
		.join(ITEM_SEPARATOR);
}

/** Field types whose list cells show a formatted date. */
export const FLEX_DATE_TYPES = new Set(['date', 'datetime', 'datetime-local']);

/** Parse a stored date value: unix seconds, unix milliseconds or a date string. */
export function toCellDate(val: unknown): Date | null {
	let ms: number | null = null;
	if (typeof val === 'number') {
		ms = val < 1e11 ? val * 1000 : val;
	} else if (typeof val === 'string') {
		const trimmed = val.trim();
		if (trimmed === '') return null;
		if (/^\d+$/.test(trimmed)) {
			const n = Number(trimmed);
			ms = n < 1e11 ? n * 1000 : n;
		} else if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
			// A date-only value is a calendar day, not UTC midnight: read it in local time so
			// it doesn't show as the day before west of UTC.
			const [y, m, d] = trimmed.split('-').map(Number);
			ms = new Date(y, m - 1, d).getTime();
		} else {
			const parsed = Date.parse(trimmed);
			if (Number.isNaN(parsed)) return null;
			ms = parsed;
		}
	}
	if (ms === null) return null;
	const d = new Date(ms);
	return Number.isNaN(d.getTime()) ? null : d;
}

/** Format a date/datetime list cell. Empty stays empty; unparseable falls back to the raw value. */
export function formatDateCell(val: unknown, withTime: boolean): string {
	if (val === null || val === undefined || val === '') return '';
	const d = toCellDate(val);
	if (!d) return String(val);
	const opts: Intl.DateTimeFormatOptions = { year: 'numeric', month: '2-digit', day: '2-digit' };
	if (withTime) {
		opts.hour = '2-digit';
		opts.minute = '2-digit';
		opts.hour12 = false;
	}
	return d.toLocaleString(undefined, opts);
}

/** Whether a cell value is an absolute http(s) link. */
export function isUrlValue(val: unknown): boolean {
	return typeof val === 'string' && (val.startsWith('http://') || val.startsWith('https://'));
}

/** A column of a Flex list table. */
export interface FlexColumn {
	name: string;
	label: string;
	type: string;
	width?: number;
	link?: string;
	/** Image preview width for media columns, as a percentage of the column (`50%`). */
	thumbSize?: string | number;
	/** value→label map for select/checkbox/radio columns. */
	options?: Record<string, string>;
	sortable?: boolean;
}

/**
 * Whether a stored toggle value reads as on. Grav keeps toggles without
 * `validate.type: bool` as the strings '1' / '0', and '0' must read as off.
 */
export function isToggleOn(value: unknown): boolean {
	if (typeof value === 'string') return !['', '0', 'false', 'off', 'no'].includes(value.trim().toLowerCase());
	return !!value;
}

/** Read a column's value off a list row, following dots for nested fields. */
export function cellValue(obj: Record<string, unknown>, name: string): unknown {
	if (name in obj) return obj[name];
	if (!name.includes('.')) return undefined;
	let node: unknown = obj;
	for (const part of name.split('.')) {
		if (!node || typeof node !== 'object') return undefined;
		node = (node as Record<string, unknown>)[part];
	}
	return node;
}
