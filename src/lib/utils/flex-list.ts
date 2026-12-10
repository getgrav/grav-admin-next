/**
 * State model for the generic Flex Objects list: filters, paging, sort and
 * search, how they map onto the list API's query params, and how they are
 * kept in the page URL so a view can be shared, bookmarked and restored with
 * Back.
 *
 * Kept free of Svelte and the API client so it can be unit tested.
 */

export type FlexFilterKind = 'boolean' | 'select' | 'date' | 'number' | 'text' | 'relation';

/** One active filter. Its kind follows the field's `filter` from the metadata. */
export type FlexFilter =
	| { kind: 'boolean'; value: boolean }
	| { kind: 'select'; values: string[] }
	/** Keys of a relation field's target (Flex Objects 2.0 relations); matches any of them. */
	| { kind: 'relation'; values: string[] }
	| { kind: 'date' | 'number'; from?: string; to?: string }
	| { kind: 'text'; contains: string };

export type FlexFilters = Record<string, FlexFilter>;

export interface FlexListState {
	page: number;
	perPage: number;
	sort: string | null;
	order: 'asc' | 'desc';
	search: string;
	filters: FlexFilters;
}

/** Field names the list API accepts: letters, digits, `_`, `-` and dots for nesting. */
const FIELD_NAME = /^[A-Za-z0-9_.-]+$/;

const FILTER_PARAM = /^filters\[([^\]]+)\](?:\[(in|from|to|contains)\])?$/;

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

/** Whether a filter actually narrows the list (an empty range or text box doesn't). */
export function isActiveFilter(filter: FlexFilter | undefined): boolean {
	if (!filter) return false;
	switch (filter.kind) {
		case 'boolean':
			return true;
		case 'select':
		case 'relation':
			return filter.values.length > 0;
		case 'date':
		case 'number':
			return !!(filter.from || filter.to);
		case 'text':
			return filter.contains.trim() !== '';
	}
}

/** The filters that narrow the list, dropping empty ones. */
export function activeFilters(filters: FlexFilters): FlexFilters {
	const out: FlexFilters = {};
	for (const [field, filter] of Object.entries(filters)) {
		if (FIELD_NAME.test(field) && isActiveFilter(filter)) out[field] = filter;
	}
	return out;
}

/**
 * The list API's `filters[...]` params for a set of filters (Flex Objects
 * 2.0 operators: exact, `in`, `from`/`to`, `contains`).
 */
export function filtersToParams(filters: FlexFilters): Record<string, string> {
	const params: Record<string, string> = {};
	for (const [field, filter] of Object.entries(activeFilters(filters))) {
		switch (filter.kind) {
			case 'boolean':
				params[`filters[${field}]`] = filter.value ? '1' : '0';
				break;
			case 'select':
			case 'relation':
				params[`filters[${field}][in]`] = filter.values.join(',');
				break;
			case 'date':
			case 'number':
				if (filter.from) params[`filters[${field}][from]`] = filter.from;
				if (filter.to) params[`filters[${field}][to]`] = filter.to;
				break;
			case 'text':
				params[`filters[${field}][contains]`] = filter.contains.trim();
				break;
		}
	}
	return params;
}

/**
 * Read filters back from query params. `kinds` maps each filterable field to
 * its kind; params for unknown fields, or that don't fit the field's kind, are
 * ignored, so a stale or hand-edited link can't break the list.
 */
export function paramsToFilters(
	params: URLSearchParams,
	kinds: Record<string, FlexFilterKind>,
): FlexFilters {
	const filters: FlexFilters = {};
	for (const [key, raw] of params.entries()) {
		const match = key.match(FILTER_PARAM);
		if (!match) continue;
		const [, field, op] = match;
		const kind = kinds[field];
		if (!kind) continue;
		const value = raw.trim();
		if (value === '') continue;

		if (kind === 'boolean' && !op) {
			const lower = value.toLowerCase();
			if (TRUE_VALUES.has(lower)) filters[field] = { kind, value: true };
			else if (FALSE_VALUES.has(lower)) filters[field] = { kind, value: false };
		} else if ((kind === 'select' || kind === 'relation') && (op === 'in' || !op)) {
			const values = [...new Set(value.split(',').map((v) => v.trim()).filter(Boolean))];
			if (values.length) filters[field] = { kind, values };
		} else if ((kind === 'date' || kind === 'number') && (op === 'from' || op === 'to')) {
			const prev = filters[field];
			const range = prev && (prev.kind === 'date' || prev.kind === 'number') ? prev : { kind };
			filters[field] = { ...range, [op]: value };
		} else if (kind === 'text' && op === 'contains') {
			filters[field] = { kind, contains: value };
		}
	}
	return filters;
}

/** Build a query string, leaving `[` and `]` readable in filter params. */
export function toQueryString(params: Record<string, string>): string {
	return Object.entries(params)
		.map(([k, v]) => `${encodeURIComponent(k).replace(/%5B/g, '[').replace(/%5D/g, ']')}=${encodeURIComponent(v)}`)
		.join('&');
}

/**
 * The URL params for a list state. Values equal to the directory's defaults
 * are left out so a plain list keeps a plain address.
 */
export function stateToParams(state: FlexListState, defaults: Pick<FlexListState, 'perPage' | 'sort' | 'order'>): Record<string, string> {
	const params: Record<string, string> = {};
	if (state.search.trim()) params.search = state.search.trim();
	if (state.page > 1) params.page = String(state.page);
	if (state.perPage !== defaults.perPage) params.per_page = String(state.perPage);
	if (state.sort && (state.sort !== defaults.sort || state.order !== defaults.order)) {
		params.sort = state.sort;
		params.order = state.order;
	}
	Object.assign(params, filtersToParams(state.filters));
	return params;
}

/** Read a list state from the URL, falling back to the directory's defaults. */
export function paramsToState(
	params: URLSearchParams,
	defaults: Pick<FlexListState, 'perPage' | 'sort' | 'order'>,
	kinds: Record<string, FlexFilterKind>,
): FlexListState {
	const page = Number.parseInt(params.get('page') ?? '', 10);
	const perPage = Number.parseInt(params.get('per_page') ?? '', 10);
	const rawSort = params.get('sort');
	const sort = rawSort && FIELD_NAME.test(rawSort) ? rawSort : null;
	const order = params.get('order');
	return {
		page: Number.isFinite(page) && page > 0 ? page : 1,
		perPage: Number.isFinite(perPage) && perPage > 0 && perPage <= 500 ? perPage : defaults.perPage,
		sort: sort ?? defaults.sort,
		// A sort that was ignored as invalid leaves the directory's own order alone.
		order: order === 'desc' || order === 'asc' ? order : sort ? 'asc' : defaults.order,
		search: params.get('search') ?? '',
		filters: paramsToFilters(params, kinds),
	};
}

/**
 * Query params for the export endpoint: the format plus the list's current
 * view (search, filters, sort) or, when rows are selected, just those keys.
 */
export function exportParams(
	format: string,
	state: Pick<FlexListState, 'search' | 'sort' | 'order' | 'filters'>,
	selectedKeys: string[] = [],
): Record<string, string> {
	const params: Record<string, string> = { format };
	if (selectedKeys.length > 0) {
		params.keys = selectedKeys.join(',');
	} else {
		if (state.search.trim()) params.search = state.search.trim();
		Object.assign(params, filtersToParams(state.filters));
	}
	if (state.sort) {
		params.sort = state.sort;
		params.order = state.order;
	}
	return params;
}

/**
 * Which columns to show, in order. `defaults` are the directory's configured
 * list columns; `available` every field the chooser offers; `saved` the
 * user's own choice, if any. Saved names that no longer exist are dropped,
 * and a saved choice that leaves nothing falls back to the defaults.
 */
export function resolveColumns(defaults: string[], available: string[], saved: string[] | null | undefined): string[] {
	if (!saved || saved.length === 0) return defaults;
	const known = new Set([...defaults, ...available]);
	const picked = saved.filter((name, i) => known.has(name) && saved.indexOf(name) === i);
	return picked.length > 0 ? picked : defaults;
}

/** Move an item one place up (-1) or down (+1) in a list, returning a new list. */
export function moveItem<T>(list: T[], index: number, delta: -1 | 1): T[] {
	const target = index + delta;
	if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
	const next = [...list];
	[next[index], next[target]] = [next[target], next[index]];
	return next;
}

/**
 * Field types that make no readable list column: files and media, editors and
 * long text blocks, nested lists and maps, and secrets. Everything else is
 * offered in the column chooser, whether or not the field can be filtered.
 */
const NO_COLUMN_TYPES = new Set([
	'file',
	'avatar',
	'pagemedia',
	'filepicker',
	'pagemediaselect',
	'media',
	'markdown',
	'editor',
	'frontmatter',
	'list',
	'array',
	'elements',
	'key-value',
	'password',
	'2fa_secret',
	'ignore',
	'value',
]);

/**
 * Whether the column chooser may offer a field that is not one of the
 * directory's list columns. A server that says whether the user can pick the
 * column (`selectable`) decides on its own. An older server sends nothing, so
 * the type rule applies, and nothing extra is offered to a user who may not
 * read the objects (`canRead === false`).
 */
export function isColumnCandidate(field: { type: string; list?: boolean; selectable?: boolean }, canRead?: boolean): boolean {
	if (field.list) return true;
	if (typeof field.selectable === 'boolean') return field.selectable;
	if (canRead === false) return false;
	return !NO_COLUMN_TYPES.has(field.type);
}

/** Field types whose value is a single choice, so a bulk "Set" makes sense. */
const SINGLE_CHOICE_TYPES = new Set(['toggle', 'checkbox', 'select', 'radio']);

/** Whether a field can be set for many objects at once from the bulk bar. */
export function isBulkSettable(field: { type: string; filter: FlexFilterKind | null; multiple?: boolean }): boolean {
	if (field.multiple) return false;
	if (field.filter === 'boolean') return true;
	return field.filter === 'select' && SINGLE_CHOICE_TYPES.has(field.type);
}

export type FlexTranslate = (key: string, params?: Record<string, string | number>) => string;

/**
 * Short text for an active filter, for its chip: "Yes", "Red, Blue +2",
 * "1 to 10", "contains “x”". Pass `i18n.t` as `t`.
 */
export function filterSummary(filter: FlexFilter, options: Record<string, string> | undefined, t: FlexTranslate): string {
	switch (filter.kind) {
		case 'boolean':
			return filter.value ? t('ADMIN_NEXT.YES') : t('ADMIN_NEXT.NO');
		case 'select':
		case 'relation': {
			const labels = filter.values.map((v) => options?.[v] ?? v);
			const shown = labels.slice(0, 2).join(', ');
			return labels.length > 2 ? `${shown} +${labels.length - 2}` : shown;
		}
		case 'date':
		case 'number':
			if (filter.from && filter.to) return t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.RANGE', { from: filter.from, to: filter.to });
			if (filter.from) return t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.AT_LEAST', { value: filter.from });
			return t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.AT_MOST', { value: filter.to ?? '' });
		case 'text':
			return t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.CONTAINS_VALUE', { value: filter.contains.trim() });
	}
}

/**
 * The `fields=` columns for a list request: the visible columns when any of
 * them is not one of the directory's own list columns, otherwise `undefined`
 * so the request stays as 1.4.x and the default list make it.
 */
export function listFieldsParam(visible: string[], defaults: string[]): string[] | undefined {
	const names = visible.filter((n, i) => FIELD_NAME.test(n) && visible.indexOf(n) === i);
	if (names.length === 0 || visible.every((n) => defaults.includes(n))) return undefined;
	return names;
}

/** Whether a row carries a value for a (possibly dotted) data field name, even a null one. */
function hasField(row: Record<string, unknown>, name: string): boolean {
	if (name in row) return true;
	let node: unknown = row;
	for (const part of name.split('.')) {
		if (typeof node !== 'object' || node === null || !(part in node)) return false;
		node = (node as Record<string, unknown>)[part];
	}
	return true;
}

/**
 * What to do with a loaded page of the list. A page past the end (rows were
 * deleted, a stale link) goes to the last page and loads again, or to page 1
 * when nothing is left at all, never back to the page that was asked for.
 */
export function settlePage(
	result: { page: number; total: number; totalPages: number; count: number },
	requested: number,
): { reloadAt: number | null; page: number } {
	if (result.total === 0) return { reloadAt: null, page: 1 };
	const last = Math.max(1, result.totalPages);
	if (result.count === 0 && requested > last) return { reloadAt: last, page: last };
	return { reloadAt: null, page: result.page };
}

/**
 * The extra columns that came back in no row, so the chooser can hide those
 * and keep the rest. With no rows there is nothing to tell. When none of the
 * requested columns came back, `all` is true: an older server ignores `fields=`.
 */
export function missingExtras(rows: Record<string, unknown>[], extras: string[]): { names: string[]; all: boolean } {
	if (rows.length === 0 || extras.length === 0) return { names: [], all: false };
	const names = extras.filter((name) => !rows.some((row) => hasField(row, name)));
	return { names, all: names.length === extras.length };
}

/** What the doctor found, by level. Notes (`info`) are listed but never counted as problems. */
export function doctorLevels(items: { level: string }[]): { errors: number; warnings: number; info: number } {
	const count = (level: string) => items.filter((i) => i.level === level).length;
	return { errors: count('error'), warnings: count('warning'), info: count('info') };
}
