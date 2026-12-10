import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	activeFilters,
	doctorLevels,
	missingExtras,
	listFieldsParam,
	exportParams,
	filtersToParams,
	isBulkSettable,
	moveItem,
	paramsToFilters,
	isColumnCandidate,
	paramsToState,
	resolveColumns,
	settlePage,
	stateToParams,
	toQueryString,
	type FlexFilterKind,
	type FlexListState,
} from '../src/lib/utils/flex-list.ts';

const kinds: Record<string, FlexFilterKind> = {
	published: 'boolean',
	tags: 'select',
	created: 'date',
	price: 'number',
	last_name: 'text',
	'address.city': 'text',
};

const defaults = { perPage: 15, sort: null, order: 'asc' as const };

function state(over: Partial<FlexListState> = {}): FlexListState {
	return { page: 1, perPage: 15, sort: null, order: 'asc', search: '', filters: {}, ...over };
}

test('each filter kind maps onto the 2.0 list operators', () => {
	assert.deepEqual(
		filtersToParams({
			published: { kind: 'boolean', value: false },
			tags: { kind: 'select', values: ['a', 'b'] },
			created: { kind: 'date', from: '2026-01-01', to: '2026-12-31' },
			price: { kind: 'number', to: '10' },
			last_name: { kind: 'text', contains: ' smi ' },
		}),
		{
			'filters[published]': '0',
			'filters[tags][in]': 'a,b',
			'filters[created][from]': '2026-01-01',
			'filters[created][to]': '2026-12-31',
			'filters[price][to]': '10',
			'filters[last_name][contains]': 'smi',
		},
	);
});

test('empty filters are dropped', () => {
	assert.deepEqual(
		activeFilters({
			tags: { kind: 'select', values: [] },
			created: { kind: 'date' },
			last_name: { kind: 'text', contains: '  ' },
			published: { kind: 'boolean', value: true },
		}),
		{ published: { kind: 'boolean', value: true } },
	);
});

test('filters survive a round trip through the URL', () => {
	const filters = {
		published: { kind: 'boolean' as const, value: true },
		tags: { kind: 'select' as const, values: ['Puce', 'Teal'] },
		created: { kind: 'date' as const, from: '2026-01-01' },
		'address.city': { kind: 'text' as const, contains: 'Paris' },
	};
	const qs = toQueryString(filtersToParams(filters));
	assert.ok(qs.includes('filters[tags][in]=Puce%2CTeal'), qs);
	assert.deepEqual(paramsToFilters(new URLSearchParams(qs), kinds), filters);
});

test('unknown fields and mismatched operators in a link are ignored', () => {
	const params = new URLSearchParams(
		'filters[nope]=1&filters[published][contains]=x&filters[last_name]=bob&filters[price][from]=5&filters[published]=maybe',
	);
	assert.deepEqual(paramsToFilters(params, kinds), { price: { kind: 'number', from: '5' } });
});

test('boolean links accept the usual spellings', () => {
	for (const [raw, value] of [['yes', true], ['on', true], ['TRUE', true], ['off', false], ['0', false]] as const) {
		assert.deepEqual(paramsToFilters(new URLSearchParams(`filters[published]=${raw}`), kinds), {
			published: { kind: 'boolean', value },
		});
	}
});

test('a plain list keeps a plain address', () => {
	assert.deepEqual(stateToParams(state(), defaults), {});
	assert.deepEqual(stateToParams(state({ sort: 'name', order: 'desc' }), { perPage: 15, sort: 'name', order: 'desc' }), {});
});

test('state that differs from the defaults goes into the URL', () => {
	assert.deepEqual(
		stateToParams(state({ page: 3, perPage: 50, sort: 'email', order: 'desc', search: ' bo ' }), defaults),
		{ search: 'bo', page: '3', per_page: '50', sort: 'email', order: 'desc' },
	);
});

test('reading the URL falls back to the defaults for bad values', () => {
	const s = paramsToState(new URLSearchParams('page=-2&per_page=9999&sort=bad%20field&order=sideways'), { perPage: 25, sort: 'updated', order: 'desc' }, kinds);
	assert.equal(s.page, 1);
	assert.equal(s.perPage, 25);
	assert.equal(s.sort, 'updated');
	// The sort was ignored, so the directory's own order stays (`updated desc`).
	assert.equal(s.order, 'desc');
});

test('a valid sort in the URL without an order starts ascending', () => {
	const s = paramsToState(new URLSearchParams('sort=title'), { perPage: 25, sort: 'updated', order: 'desc' }, kinds);
	assert.equal(s.sort, 'title');
	assert.equal(s.order, 'asc');
});

test('no sort in the URL keeps the directory default order', () => {
	const s = paramsToState(new URLSearchParams(''), { perPage: 25, sort: 'updated', order: 'desc' }, kinds);
	assert.equal(s.sort, 'updated');
	assert.equal(s.order, 'desc');
});

test('the column chooser offers scalar fields whether or not they can be filtered', () => {
	assert.equal(isColumnCandidate({ type: 'text' }), true);
	assert.equal(isColumnCandidate({ type: 'number' }), true);
	assert.equal(isColumnCandidate({ type: 'textarea' }), true);
	assert.equal(isColumnCandidate({ type: 'toggle' }), true);
});

test('the column chooser leaves out media, editors, lists and secrets', () => {
	for (const type of ['file', 'avatar', 'pagemedia', 'markdown', 'editor', 'list', 'array', 'key-value', 'password', '2fa_secret']) {
		assert.equal(isColumnCandidate({ type }), false, type);
	}
	// A directory's own list column is always offered.
	assert.equal(isColumnCandidate({ type: 'file', list: true }), true);
});

test('a page past the end goes to the last page and reloads, or to page 1 when nothing is left', () => {
	assert.deepEqual(settlePage({ page: 5, total: 20, totalPages: 2, count: 0 }, 5), { reloadAt: 2, page: 2 });
	assert.deepEqual(settlePage({ page: 3, total: 0, totalPages: 0, count: 0 }, 3), { reloadAt: null, page: 1 });
	assert.deepEqual(settlePage({ page: 1, total: 0, totalPages: 0, count: 0 }, 1), { reloadAt: null, page: 1 });
	assert.deepEqual(settlePage({ page: 2, total: 20, totalPages: 2, count: 5 }, 2), { reloadAt: null, page: 2 });
	// Never ask again for the page that just came back empty.
	assert.deepEqual(settlePage({ page: 2, total: 20, totalPages: 2, count: 0 }, 2), { reloadAt: null, page: 2 });
});

test('reading the URL restores what stateToParams wrote', () => {
	const original = state({
		page: 2,
		perPage: 50,
		sort: 'last_name',
		order: 'desc',
		search: 'day',
		filters: { published: { kind: 'boolean', value: true } },
	});
	const qs = toQueryString(stateToParams(original, defaults));
	assert.deepEqual(paramsToState(new URLSearchParams(qs), defaults, kinds), original);
});

test('export takes the current view, or only the selected keys', () => {
	const view = state({ search: 'day', sort: 'email', order: 'desc', filters: { published: { kind: 'boolean', value: true } } });
	assert.deepEqual(exportParams('csv', view), {
		format: 'csv',
		search: 'day',
		'filters[published]': '1',
		sort: 'email',
		order: 'desc',
	});
	assert.deepEqual(exportParams('json', view, ['a', 'b']), { format: 'json', keys: 'a,b', sort: 'email', order: 'desc' });
});

test('saved columns drop names that no longer exist and fall back when empty', () => {
	assert.deepEqual(resolveColumns(['a', 'b'], ['a', 'b', 'c'], null), ['a', 'b']);
	assert.deepEqual(resolveColumns(['a', 'b'], ['a', 'b', 'c'], ['c', 'a', 'gone', 'a']), ['c', 'a']);
	assert.deepEqual(resolveColumns(['a', 'b'], ['a', 'b', 'c'], ['gone']), ['a', 'b']);
});

test('moveItem swaps neighbours and ignores moves off either end', () => {
	assert.deepEqual(moveItem(['a', 'b', 'c'], 1, -1), ['b', 'a', 'c']);
	assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 1), ['a', 'b', 'c']);
});

test('only single-value boolean and choice fields can be set in bulk', () => {
	assert.equal(isBulkSettable({ type: 'toggle', filter: 'boolean' }), true);
	assert.equal(isBulkSettable({ type: 'select', filter: 'select' }), true);
	assert.equal(isBulkSettable({ type: 'select', filter: 'select', multiple: true }), false);
	assert.equal(isBulkSettable({ type: 'selectize', filter: 'select' }), false);
	assert.equal(isBulkSettable({ type: 'text', filter: 'text' }), false);
});

test('fields= is only requested when a visible column is outside the list columns', () => {
	const defaults = ['title', 'author'];
	assert.equal(listFieldsParam(['title', 'author'], defaults), undefined);
	assert.equal(listFieldsParam(['author'], defaults), undefined);
	assert.deepEqual(listFieldsParam(['title', 'price', 'address.city'], defaults), ['title', 'price', 'address.city']);
	assert.deepEqual(listFieldsParam(['price', 'price'], defaults), ['price']);
	assert.equal(listFieldsParam([], defaults), undefined);
});

test('names the API would reject are not sent in fields=', () => {
	assert.deepEqual(listFieldsParam(['title', 'a,b', 'price'], ['title']), ['title', 'price']);
});

test('a server that ignored fields= is told by the extra columns missing from every row', () => {
	const oldServer = [{ key: 'a', title: 'A' }, { key: 'b', title: 'B' }];
	assert.deepEqual(missingExtras(oldServer, ['price']), { names: ['price'], all: true });
	assert.deepEqual(missingExtras(oldServer, ['price', 'stock']), { names: ['price', 'stock'], all: true });
	const newServer = [{ key: 'a', title: 'A', price: null }, { key: 'b', title: 'B', price: 4 }];
	assert.deepEqual(missingExtras(newServer, ['price']), { names: [], all: false });
	assert.deepEqual(missingExtras([{ key: 'a', address: { city: 'Oslo' } }], ['address.city']), { names: [], all: false });
	assert.deepEqual(missingExtras([{ key: 'a', title: 'A' }], ['address.city']), { names: ['address.city'], all: true });
});

test('one column the server dropped is named on its own', () => {
	const rows = [{ key: 'a', title: 'A', price: 3 }, { key: 'b', title: 'B', price: null }];
	assert.deepEqual(missingExtras(rows, ['price', 'code']), { names: ['code'], all: false });
});

test('nothing to check counts as supported', () => {
	assert.deepEqual(missingExtras([], ['price']), { names: [], all: false });
	assert.deepEqual(missingExtras([{ key: 'a' }], []), { names: [], all: false });
});

test('the server saying a column is selectable decides, whatever the type', () => {
	assert.equal(isColumnCandidate({ type: 'text', selectable: false }), false);
	assert.equal(isColumnCandidate({ type: 'text', selectable: false }, true), false);
	assert.equal(isColumnCandidate({ type: 'markdown', selectable: true }), true);
	assert.equal(isColumnCandidate({ type: 'password', selectable: true }, false), true);
	// A list column stays whatever the flag says.
	assert.equal(isColumnCandidate({ type: 'text', list: true, selectable: false }), true);
});

test('without a selectable flag the type rule applies, and a user who can only list gets nothing extra', () => {
	assert.equal(isColumnCandidate({ type: 'text' }, true), true);
	assert.equal(isColumnCandidate({ type: 'text' }, undefined), true);
	assert.equal(isColumnCandidate({ type: 'text' }, false), false);
	assert.equal(isColumnCandidate({ type: 'text', list: true }, false), true);
	assert.equal(isColumnCandidate({ type: 'markdown' }, true), false);
});

test('doctor notes are listed but not counted as problems', () => {
	assert.deepEqual(doctorLevels([{ level: 'info' }, { level: 'info' }]), { errors: 0, warnings: 0, info: 2 });
	assert.deepEqual(doctorLevels([{ level: 'error' }, { level: 'warning' }, { level: 'warning' }, { level: 'info' }]), {
		errors: 1,
		warnings: 2,
		info: 1,
	});
	assert.deepEqual(doctorLevels([]), { errors: 0, warnings: 0, info: 0 });
});
