import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	activeFilters,
	doctorLevels,
	extrasSupported,
	listFieldsParam,
	exportParams,
	filtersToParams,
	isBulkSettable,
	moveItem,
	paramsToFilters,
	paramsToState,
	resolveColumns,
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
	assert.equal(s.order, 'asc');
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
	assert.equal(extrasSupported(oldServer, ['price']), false);
	const newServer = [{ key: 'a', title: 'A', price: null }, { key: 'b', title: 'B', price: 4 }];
	assert.equal(extrasSupported(newServer, ['price']), true);
	assert.equal(extrasSupported([{ key: 'a', address: { city: 'Oslo' } }], ['address.city']), true);
	assert.equal(extrasSupported([{ key: 'a', title: 'A' }], ['address.city']), false);
});

test('nothing to check counts as supported', () => {
	assert.equal(extrasSupported([], ['price']), true);
	assert.equal(extrasSupported([{ key: 'a' }], []), true);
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
