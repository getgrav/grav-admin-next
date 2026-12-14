import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	applyPrefill,
	findFormField,
	blockersFromReferences,
	forwardRelationFor,
	humanizeField,
	inversePanelTitles,
	isFixedOptions,
	labelsFromRows,
	moveKey,
	normalizeReferences,
	normalizeRelated,
	normalizeRelations,
	objectHref,
	parsePrefill,
	prefillHref,
	readForbidden,
	readRestricted,
	readTooLarge,
	referencesLines,
	sharedInverseSources,
	relationKeys,
	relationValue,
	stubLabels,
	visibleChips,
	withoutServerKeys,
} from '../src/lib/utils/flex-relations.ts';
import { filtersToParams, paramsToFilters, filterSummary, isActiveFilter, toQueryString } from '../src/lib/utils/flex-list.ts';

// Fixtures copied from phase-2-spec.md (3.1, 3.6, 3.7).
const RELATED = {
	author: { key: 'tolkien', label: 'J.R.R. Tolkien' },
	genres: [
		{ key: 'fantasy', label: 'Fantasy' },
		{ key: 'gone', missing: true },
	],
};

const RESTRICTED = {
	status: 409,
	title: 'Conflict',
	code: 'flex_restricted',
	detail: "Tolkien can't be deleted while other items point to it.",
	blockers: [
		{ relation: 'books', type: 'books', field: 'author', title: 'Books', count: 3, items: [{ key: 'hobbit', label: 'The Hobbit' }] },
	],
};

const RELATIONS = {
	forward: [
		{ name: 'author', to: 'authors', to_title: 'Authors', multiple: false, on_delete: 'restrict', inverse: 'books', can: { list: true, read: true, create: false } },
	],
	inverse: [
		{
			name: 'books', from: 'books', from_title: 'Books', field: 'author', multiple: false, on_delete: 'restrict',
			can: { list: true, create: true },
			panel: { enabled: true, title: 'Books', limit: 10, relation: { type: 'books', local_key: 'key', foreign_key: 'author' }, fields: { title: { link: 'edit' } } },
		},
	],
};

const t = (key: string, params?: Record<string, string | number>) => `${key.split('.').pop()}${params ? ' ' + JSON.stringify(params) : ''}`;

// ── values ──

test('relationKeys reads strings, comma lists and arrays in stored order', () => {
	assert.deepEqual(relationKeys('tolkien', false), ['tolkien']);
	assert.deepEqual(relationKeys(' a , b,a,, c', true), ['a', 'b', 'c']);
	assert.deepEqual(relationKeys(['b', 'a', '', 'b', 3], true), ['b', 'a', '3']);
	assert.deepEqual(relationKeys(['x', 'y'], false), ['x']);
	assert.deepEqual(relationKeys(null, true), []);
	assert.deepEqual(relationKeys(undefined, false), []);
	assert.deepEqual(relationKeys({ a: 1 }, true), []);
	// A single relation never splits on commas: a key may hold one.
	assert.deepEqual(relationKeys('a,b', false), ['a,b']);
});

test('relationValue emits a list, or one key or null', () => {
	assert.deepEqual(relationValue(['a', 'b'], true), ['a', 'b']);
	assert.deepEqual(relationValue([], true), []);
	assert.equal(relationValue(['a'], false), 'a');
	assert.equal(relationValue([], false), null);
});

test('moveKey moves one key and leaves the input alone', () => {
	const keys = ['a', 'b', 'c', 'd'];
	assert.deepEqual(moveKey(keys, 0, 2), ['b', 'c', 'a', 'd']);
	assert.deepEqual(moveKey(keys, 3, 0), ['d', 'a', 'b', 'c']);
	assert.equal(moveKey(keys, 1, 1), keys);
	assert.equal(moveKey(keys, 1, 9), keys);
	assert.deepEqual(keys, ['a', 'b', 'c', 'd']);
});

test('visibleChips caps at 100 and counts the rest', () => {
	const keys = Array.from({ length: 130 }, (_, i) => `k${i}`);
	const { shown, more } = visibleChips(keys);
	assert.equal(shown.length, 100);
	assert.equal(more, 30);
	assert.deepEqual(visibleChips(['a']), { shown: ['a'], more: 0 });
});

// ── __related ──

test('normalizeRelated turns the spec example into lists of stubs', () => {
	const related = normalizeRelated(RELATED);
	assert.deepEqual(related, {
		author: [{ key: 'tolkien', label: 'J.R.R. Tolkien' }],
		genres: [{ key: 'fantasy', label: 'Fantasy' }, { key: 'gone', missing: true }],
	});
});

test('normalizeRelated keeps key-only stubs, drops junk and reads absence as null', () => {
	assert.equal(normalizeRelated(undefined), null);
	assert.equal(normalizeRelated([]), null);
	assert.equal(normalizeRelated({}), null);
	assert.deepEqual(normalizeRelated({ author: { key: 'x' }, bad: 'str', genres: [{ nokey: 1 }, { key: 2, label: '' }] }), {
		author: [{ key: 'x' }],
		genres: [{ key: '2' }],
	});
	assert.deepEqual(normalizeRelated({ author: null }), { author: [] });
	const withObject = normalizeRelated({ author: { key: 'a', label: 'A', object: { name: 'A' } } });
	assert.deepEqual(withObject?.author[0].object, { name: 'A' });
});

test('stubLabels and labelsFromRows build the picker label cache', () => {
	assert.deepEqual(stubLabels(normalizeRelated(RELATED)?.genres), {
		fantasy: { label: 'Fantasy', missing: undefined },
		gone: { label: undefined, missing: true },
	});
	assert.deepEqual(labelsFromRows([{ key: 'a', __label: 'Alpha' }, { key: 'b' }], ['a', 'b', 'c']), {
		a: { label: 'Alpha' },
		b: { label: undefined },
		c: { missing: true },
	});
});

// ── metadata relations ──

test('normalizeRelations reads the spec metadata', () => {
	const rel = normalizeRelations(RELATIONS);
	assert.ok(rel);
	assert.deepEqual(rel.forward[0], {
		name: 'author', to: 'authors', to_title: 'Authors', multiple: false, on_delete: 'restrict', inverse: 'books',
		can: { list: true, read: true, create: false },
	});
	assert.equal(rel.inverse[0].from, 'books');
	assert.equal(rel.inverse[0].field, 'author');
	assert.deepEqual(rel.inverse[0].can, { list: true, create: true });
	assert.equal(rel.inverse[0].panel?.relation.foreign_key, 'author');
	assert.equal(rel.inverse[0].panel?.relation.local_key, 'key');
	assert.equal(rel.inverse[0].panel?.enabled, true);
});

test('normalizeRelations tells an older server from a directory with no relations', () => {
	assert.equal(normalizeRelations(undefined), null);
	assert.equal(normalizeRelations([]), null);
	assert.deepEqual(normalizeRelations({}), { forward: [], inverse: [] });
	const partial = normalizeRelations({
		forward: [{ name: 'x' }, { name: 'tags', to: 'tags', multiple: true }],
		inverse: [{ name: 'y', from: 'z' }, { name: 'members', from: 'user-accounts', field: 'groups', panel: { relation: {} } }],
	});
	assert.equal(partial?.forward.length, 1);
	assert.deepEqual(partial?.forward[0].can, { list: false, read: false, create: false });
	assert.equal(partial?.forward[0].to_title, 'tags');
	assert.equal(partial?.inverse.length, 1);
	assert.equal(partial?.inverse[0].panel, null);
});

test('forwardRelationFor prefers relations.forward, then the field info', () => {
	const rel = normalizeRelations(RELATIONS);
	assert.deepEqual(forwardRelationFor('author', rel), { to: 'authors', multiple: false, can: { list: true, read: true, create: false } });
	assert.deepEqual(forwardRelationFor('genres', rel, [{ name: 'genres', relation: { to: 'genres', multiple: true } }]), { to: 'genres', multiple: true, can: null });
	assert.equal(forwardRelationFor('title', rel, [{ name: 'title' }]), null);
	assert.equal(forwardRelationFor('author', null), null);
});

// ── deletes ──

test('readRestricted reads the 409 body and a batch result', () => {
	const r = readRestricted(RESTRICTED);
	assert.ok(r);
	assert.equal(r.detail, "Tolkien can't be deleted while other items point to it.");
	assert.deepEqual(r.blockers, [
		{ relation: 'books', type: 'books', field: 'author', title: 'Books', count: 3, items: [{ key: 'hobbit', label: 'The Hobbit' }] },
	]);
	const batch = readRestricted({ key: 'tolkien', ok: false, code: 'flex_restricted', error: 'Blocked', blockers: [{ relation: 'books', type: 'books', field: 'author', title: 'Books', count: 2 }] });
	assert.equal(batch?.detail, 'Blocked');
	assert.deepEqual(batch?.blockers[0].items, []);
	assert.equal(readRestricted({ status: 409, code: 'conflict' }), null);
	assert.equal(readRestricted(null), null);
});

test('readRestricted caps items at 10 and never counts fewer than it lists', () => {
	const items = Array.from({ length: 14 }, (_, i) => ({ key: `b${i}` }));
	const r = readRestricted({ code: 'flex_restricted', blockers: [{ type: 'books', items }] });
	assert.equal(r?.blockers[0].items.length, 10);
	assert.equal(r?.blockers[0].count, 10);
	assert.equal(r?.blockers[0].items[0].label, 'b0');
});

test('readTooLarge and readForbidden', () => {
	assert.deepEqual(readTooLarge({ code: 'flex_delete_too_large', detail: 'Too many', writes: 812 }), { detail: 'Too many', writes: 812 });
	assert.deepEqual(readTooLarge({ code: 'flex_delete_too_large', count: '600' }), { detail: '', writes: 600 });
	assert.equal(readTooLarge({ code: 'flex_restricted' }), null);
	assert.deepEqual(
		readForbidden({ code: 'flex_delete_forbidden', detail: 'No', directories: [{ type: 'reviews', action: 'delete' }, { type: 'books', action: 'update', title: 'Books' }, { action: 'x' }] }),
		{ detail: 'No', directories: [{ type: 'reviews', action: 'delete', title: 'reviews' }, { type: 'books', action: 'update', title: 'Books' }] },
	);
	assert.equal(readForbidden({ code: 'nope' }), null);
});

test('references: blockers and the confirmation lines', () => {
	const refs = normalizeReferences({
		data: {
			blocked: false,
			writes: 6,
			relations: [
				{ relation: 'reviews', type: 'reviews', field: 'book', title: 'Reviews', on_delete: 'cascade', count: 3, items: [] },
				{ relation: 'quotes', type: 'quotes', field: 'header.main_book', title: 'Quotes', on_delete: 'nullify', count: 2, items: [] },
				{ relation: 'shelves', type: 'shelves', field: 'books', title: 'Shelves', on_delete: 'nullify', count: 0, items: [] },
				{ relation: 'loans', type: 'loans', field: 'book', title: 'Loans', on_delete: 'restrict', count: 0, items: [] },
			],
		},
	});
	assert.ok(refs);
	assert.equal(refs.blocked, false);
	assert.equal(refs.writes, 6);
	assert.deepEqual(referencesLines(refs, t), [
		'ALSO_DELETES {"count":3,"title":"Reviews"}',
		'CLEARS {"count":2,"title":"Quotes","field":"Main book"}',
	]);
	assert.deepEqual(blockersFromReferences(refs), []);
	assert.deepEqual(referencesLines(null, t), []);
	assert.equal(normalizeReferences({ data: { blocked: true } }), null);
});

test('references: a blocked answer lists its restrict relations', () => {
	const refs = normalizeReferences({ blocked: true, writes: 0, relations: [
		{ relation: 'books', type: 'books', field: 'author', title: 'Books', on_delete: 'restrict', count: 3, items: [{ key: 'hobbit', label: 'The Hobbit' }] },
		{ relation: 'reviews', type: 'reviews', field: 'author', title: 'Reviews', on_delete: 'cascade', count: 1, items: [] },
	] });
	assert.equal(refs?.blocked, true);
	assert.deepEqual(blockersFromReferences(refs!), [
		{ relation: 'books', type: 'books', field: 'author', title: 'Books', count: 3, items: [{ key: 'hobbit', label: 'The Hobbit' }] },
	]);
	// A field label from the server wins over the humanised name.
	const labelled = normalizeReferences({ relations: [{ type: 'b', field: 'x_y', title: 'B', on_delete: 'nullify', count: 1, field_label: 'Writer' }] });
	assert.deepEqual(referencesLines(labelled, t), ['CLEARS {"count":1,"title":"B","field":"Writer"}']);
});

test('referencesLines: with hasTrash, a cascade into a collection with a trash moves there', () => {
	const refs = normalizeReferences({ relations: [
		{ type: 'reviews', field: 'book', title: 'Reviews', on_delete: 'cascade', count: 1 },
		{ type: 'notes', field: 'book', title: 'Notes', on_delete: 'cascade', count: 2 },
		{ type: 'odd', field: 'book', title: 'Odd', on_delete: 'cascade', count: 3 },
		{ type: 'quotes', field: 'book', title: 'Quotes', on_delete: 'nullify', count: 1, field_label: 'Book' },
	] });
	const hasTrash = (type: string) => (type === 'reviews' ? true : type === 'notes' ? false : null);
	assert.deepEqual(referencesLines(refs, t, hasTrash), [
		'ALSO_TRASHES {"count":1,"title":"Reviews"}',
		'ALSO_DELETES {"count":2,"title":"Notes"}',
		// Not known: says deleted, the safer reading for a delete that skips the trash.
		'ALSO_DELETES {"count":3,"title":"Odd"}',
		'CLEARS {"count":1,"title":"Quotes","field":"Book"}',
	]);
	// Without hasTrash (a permanent delete) every cascade is a delete.
	assert.deepEqual(referencesLines(refs, t).slice(0, 1), ['ALSO_DELETES {"count":1,"title":"Reviews"}']);
});

test('inversePanelTitles: the field label only when one source has several relations here', () => {
	const rels = normalizeRelations({ inverse: [
		{ name: 'books', from: 'books', from_title: 'Books', field: 'author' },
		{ name: 'books_translator', from: 'books', from_title: 'Books', field: 'translator' },
		{ name: 'reviews', from: 'reviews', from_title: 'Reviews', field: 'reviewer' },
		{ name: 'quotes', from: 'quotes', from_title: 'Quotes', field: 'said_by', field_label: 'Said by' },
	] })!;
	assert.equal(rels.inverse[3].field_label, 'Said by');
	assert.equal(rels.inverse[0].field_label, undefined);
	assert.deepEqual(sharedInverseSources(rels.inverse), ['books']);
	const labels: Record<string, string> = { 'books.translator': 'Translated by' };
	assert.deepEqual(inversePanelTitles(rels.inverse, (r) => r.field_label || labels[`${r.from}.${r.field}`] || '', t), {
		// No label known: the humanized field name.
		books: 'PANEL_TITLE_FIELD {"title":"Books","field":"Author"}',
		books_translator: 'PANEL_TITLE_FIELD {"title":"Books","field":"Translated by"}',
		reviews: 'Reviews',
		quotes: 'Quotes',
	});
	assert.deepEqual(inversePanelTitles([], () => '', t), {});
});

test('humanizeField and objectHref', () => {
	assert.equal(humanizeField('author'), 'Author');
	assert.equal(humanizeField('header.main_author'), 'Main author');
	assert.equal(objectHref('books', 'the hobbit'), '/flex-objects/books/the%20hobbit');
	assert.equal(objectHref('user-accounts', 'admin'), '/users/admin');
	assert.equal(objectHref('user-groups', 'editors'), '/users/groups/editors');
});

// ── prefill ──

test('prefillHref and parsePrefill round-trip, brackets readable', () => {
	const href = prefillHref('books', 'author', 'J R&R');
	assert.equal(href, '/flex-objects/books/new?prefill[author]=J%20R%26R');
	const params = new URL(`https://x.test${href}`).searchParams;
	assert.deepEqual(parsePrefill(params), { author: ['J R&R'] });
});

test('parsePrefill collects repeats, [] params and nested names, and skips junk', () => {
	const params = new URLSearchParams('prefill[genres][]=a&prefill[genres][]=b&prefill[genres]=a&prefill[header.author]=x&prefill[bad name]=y&prefill[empty]=&other=1&prefill[x][y]=z');
	assert.deepEqual(parsePrefill(params), { genres: ['a', 'b'], 'header.author': ['x'] });
});

test('applyPrefill writes known fields only, lists for multiple fields', () => {
	const fields: Record<string, { multiple: boolean }> = { author: { multiple: false }, genres: { multiple: true }, 'header.author': { multiple: false } };
	const data = { title: 'T', header: { year: 2001 } };
	const out = applyPrefill(data, { author: ['a', 'b'], genres: ['x', 'y'], 'header.author': ['h'], nope: ['z'] }, (n) => fields[n] ?? null);
	assert.deepEqual(out, { title: 'T', header: { year: 2001, author: 'h' }, author: 'a', genres: ['x', 'y'] });
	// The seed itself is left alone.
	assert.deepEqual(data, { title: 'T', header: { year: 2001 } });
});

test('withoutServerKeys drops what the API adds', () => {
	assert.deepEqual(withoutServerKeys({ key: 'k', __meta: {}, __label: 'L', __related: {}, title: 'T', author: 'a' }), { title: 'T', author: 'a' });
});

test('withoutServerKeys drops a translation overlay', () => {
	assert.deepEqual(withoutServerKeys({ key: 'k', title: 'T', _translations: { fr: { title: 'Titre' } } }), { title: 'T' });
});

// ── relation filters ──

test('a relation filter sends filters[field][in] and reads back from the URL', () => {
	const params = filtersToParams({ author: { kind: 'relation', values: ['tolkien', 'le-guin'] }, genres: { kind: 'relation', values: [] } });
	assert.deepEqual(params, { 'filters[author][in]': 'tolkien,le-guin' });
	assert.equal(toQueryString(params), 'filters[author][in]=tolkien%2Cle-guin');
	const back = paramsToFilters(new URLSearchParams('filters[author][in]=tolkien,le-guin,tolkien&filters[genres]=fantasy&filters[x][from]=1'), {
		author: 'relation',
		genres: 'relation',
		x: 'relation',
	});
	assert.deepEqual(back, { author: { kind: 'relation', values: ['tolkien', 'le-guin'] }, genres: { kind: 'relation', values: ['fantasy'] } });
	assert.equal(isActiveFilter({ kind: 'relation', values: [] }), false);
});

test('a relation filter chip shows labels when known', () => {
	const tt = (k: string) => k;
	assert.equal(filterSummary({ kind: 'relation', values: ['a', 'b', 'c'] }, { a: 'Alpha', b: 'Beta' }, tt), 'Alpha, Beta +1');
	assert.equal(filterSummary({ kind: 'relation', values: ['zz'] }, undefined, tt), 'zz');
});

test('findFormField walks containers but not list rows', () => {
	const fields = [
		{ name: 'tabs', type: 'tabs', fields: [
			{ name: 'main', type: 'tab', fields: [{ name: 'header.author', type: 'relation' }] },
		] },
		{ name: 'items', type: 'list', fields: [{ name: 'book', type: 'relation' }] },
		{ name: 'title', type: 'text' },
	];
	assert.equal(findFormField(fields, 'header.author')?.type, 'relation');
	assert.equal(findFormField(fields, 'title')?.type, 'text');
	assert.equal(findFormField(fields, 'book'), null);
	assert.equal(findFormField(fields, 'main'), null);
	assert.equal(findFormField(undefined, 'x'), null);
});

test('a relation field with an options list, even an empty one, picks from it and never searches Flex', () => {
	// A site without user groups sends `options: []` on the account groups field (to: user-groups).
	assert.equal(isFixedOptions([]), true);
	assert.equal(isFixedOptions([{ value: 'editors', label: 'Editors' }]), true);
	assert.equal(isFixedOptions(null), false);
	assert.equal(isFixedOptions(undefined), false);
	assert.equal(isFixedOptions({}), false);
});
