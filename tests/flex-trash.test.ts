import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	TRASH_CODES,
	batchTrashEntries,
	expiresAt,
	groupByType,
	mergeRestoreResults,
	mediaNames,
	readRestoreResult,
	readTrashDetail,
	readTrashItem,
	readTrashRefusal,
	readTrashSettings,
	relinkGroups,
	removedLabel,
	restoreLines,
	restoreNeedsConfirm,
	trashReferencesLines,
} from '../src/lib/utils/flex-trash.ts';

// Shapes copied from the live server (grav-flex2, flex-objects 286e06a83).
const ITEM = {
	id: 'cd9f731c-b2e6-473a-af5e-44a82a96ae03',
	key: 'hobbit',
	label: 'The Hobbit',
	deleted_at: 1796893575,
	deleted_by: 'flexdev',
	batch: '503f99fa-4369-4361-8744-7e50b110e838',
	root: true,
	depth: 0,
	batch_size: 3,
	batch_root: { type: 'books', key: 'hobbit', label: 'The Hobbit' },
	media: false,
};

const DETAIL = {
	...ITEM,
	object: { __label: 'The Hobbit', key: 'hobbit', title: 'The Hobbit', author: 'tolkien', genres: ['fantasy'] },
	batch_entries: [
		{ id: ITEM.id, type: 'books', key: 'hobbit', label: 'The Hobbit', root: true, depth: 0 },
		{ id: 'a1', type: 'reviews', key: 'hobbit-1', label: 'Review 1', root: false, depth: 1 },
		{ id: 'a2', type: 'reviews', key: 'hobbit-2', label: 'Review 2', root: false, depth: 1 },
	],
	batch_hidden: 0,
	nullified: [
		{ type: 'magazines', key: 'm1', relation: 'featured', removed: ['hobbit'] },
		{ type: 'magazines', key: 'm2', relation: 'featured', removed: ['hobbit'] },
	],
	lost: [{ type: 'notes', key: 'n1' }],
};

/** A translator that shows the key and its parameters, so tests read what was asked for. */
const i18n = {
	t: (key: string, params?: Record<string, string | number>) =>
		`${key.replace('ADMIN_NEXT.FLEX_OBJECTS.', '')}${params ? ` ${JSON.stringify(params)}` : ''}`,
};

test('readTrashSettings: null without a trash block (older servers) or when off', () => {
	assert.equal(readTrashSettings(undefined), null);
	assert.equal(readTrashSettings({ enabled: false, days: 30 }), null);
	assert.deepEqual(readTrashSettings({ enabled: true, days: 14, count: 3 }), { enabled: true, days: 14, count: 3 });
	assert.deepEqual(readTrashSettings({ enabled: true, days: 0 }), { enabled: true, days: 0 });
	assert.deepEqual(readTrashSettings({ enabled: true }), { enabled: true, days: 30 });
});

test('readTrashItem: keeps the server row, fills gaps, drops rows without id or key', () => {
	assert.deepEqual(readTrashItem(ITEM), ITEM);
	assert.equal(readTrashItem({ key: 'x' }), null);
	const sparse = readTrashItem({ id: 'i', key: 'k', deleted_by: null });
	assert.equal(sparse?.label, 'k');
	assert.equal(sparse?.deleted_by, null);
	assert.equal(sparse?.batch_size, 1);
	assert.deepEqual(sparse?.batch_root, { type: '', key: 'k', label: 'k' });
});

test('readTrashDetail: batch entries, nullified and lost', () => {
	const d = readTrashDetail(DETAIL);
	assert.ok(d);
	assert.equal(d.batch_entries.length, 3);
	assert.equal(d.batch_entries[1].depth, 1);
	assert.deepEqual(d.nullified[0], { type: 'magazines', key: 'm1', relation: 'featured', removed: ['hobbit'] });
	assert.deepEqual(d.lost, [{ type: 'notes', key: 'n1' }]);
	assert.equal(d.object.author, 'tolkien');
});

test('readRestoreResult: every list, with reasons and dangling keys', () => {
	const r = readRestoreResult({
		restored: [{ type: 'books', key: 'hobbit' }],
		relinked: [{ type: 'magazines', key: 'm1', relation: 'featured' }],
		skipped: [{ type: 'magazines', key: 'm2', relation: 'featured', reason: 'changed' }],
		dangling: [{ type: 'books', key: 'hobbit', relation: 'author', keys: ['tolkien'] }],
		lost: [],
	});
	assert.equal(r.restored.length, 1);
	assert.equal(r.relinked[0].relation, 'featured');
	assert.equal(r.skipped[0].reason, 'changed');
	assert.deepEqual(r.dangling[0].keys, ['tolkien']);
	assert.deepEqual(readRestoreResult(null), { restored: [], relinked: [], skipped: [], dangling: [], lost: [] });
});

test('readTrashRefusal: each trash code with its details; anything else is null', () => {
	const conflict = readTrashRefusal({ status: 409, code: 'flex_trash_conflict', detail: 'x', conflicts: [{ type: 'books', key: 'hobbit', label: 'The Hobbit' }] });
	assert.equal(conflict?.code, TRASH_CODES.conflict);
	assert.equal(conflict?.conflicts[0].label, 'The Hobbit');
	const dangling = readTrashRefusal({ status: 409, code: 'flex_trash_dangling', missing: [{ type: 'books', key: 'hobbit', relation: 'book' }] });
	assert.equal(dangling?.missing[0].relation, 'book');
	assert.deepEqual(readTrashRefusal({ status: 403, code: 'flex_trash_forbidden', types: ['reviews'] })?.types, ['reviews']);
	assert.deepEqual(readTrashRefusal({ status: 409, code: 'flex_trash_unavailable', types: ['notes'] })?.types, ['notes']);
	assert.equal(readTrashRefusal({ status: 500, code: 'flex_trash_restore_failed', restored: [{ type: 'books', key: 'a' }] })?.restored.length, 1);
	assert.equal(readTrashRefusal({ status: 503, code: 'flex_storage_migrating' })?.code, TRASH_CODES.migrating);
	assert.equal(readTrashRefusal({ status: 409, code: 'flex_restricted' }), null);
	assert.equal(readTrashRefusal('nope'), null);
});

test('expiresAt: deleted_at plus days, none when the trash keeps entries', () => {
	assert.equal(expiresAt(1000, 1), (1000 + 86400) * 1000);
	assert.equal(expiresAt(1000, 0), null);
	assert.equal(expiresAt(0, 30), null);
});

test('groupByType and relinkGroups keep first-seen order', () => {
	const groups = groupByType([{ type: 'b', k: 1 }, { type: 'a', k: 2 }, { type: 'b', k: 3 }]);
	assert.deepEqual(groups.map((g) => [g.type, g.items.length]), [['b', 2], ['a', 1]]);
	const relinks = relinkGroups(readTrashDetail(DETAIL)!.nullified);
	assert.equal(relinks.length, 1);
	assert.equal(relinks[0].items.length, 2);
});

test('trashReferencesLines: cascades move to the trash unless the target has none; nullify as before', () => {
	const refs = {
		blocked: false,
		writes: 4,
		relations: [
			{ relation: 'reviews', type: 'reviews', field: 'book', title: 'Reviews', on_delete: 'cascade', count: 2, items: [] },
			{ relation: 'notes', type: 'notes', field: 'book', title: 'Notes', on_delete: 'cascade', count: 1, items: [] },
			{ relation: 'magazines', type: 'magazines', field: 'featured', title: 'Magazines', on_delete: 'nullify', field_label: 'Featured', count: 3, items: [] },
			{ relation: 'x', type: 'x', field: 'x', title: 'X', on_delete: 'cascade', count: 0, items: [] },
		],
	};
	const lines = trashReferencesLines(refs, (type) => (type === 'notes' ? false : type === 'reviews' ? true : null), i18n);
	assert.deepEqual(lines, [
		'TRASH.ALSO_TRASHES {"count":2,"title":"Reviews"}',
		'TRASH.ALSO_DELETES_FOREVER {"count":1,"title":"Notes"}',
		'RELATIONS.CLEARS {"count":3,"title":"Magazines","field":"Featured"}',
	]);
	assert.deepEqual(trashReferencesLines(null, () => true, i18n), []);
});

test('restoreLines: one line per collection, re-links and what is lost', () => {
	const d = readTrashDetail(DETAIL)!;
	const titles: Record<string, string> = { books: 'Books', reviews: 'Reviews', magazines: 'Magazines', notes: 'Notes' };
	assert.deepEqual(restoreLines(d, (t) => titles[t] ?? t, i18n), [
		'TRASH.RESTORE_ITEM {"label":"The Hobbit","title":"Books"}',
		'TRASH.RESTORE_ITEMS {"count":2,"title":"Reviews"}',
		'TRASH.RELINK_ITEM {"count":2,"field":"Featured","title":"Magazines"}',
		'TRASH.LOST_ITEM {"count":1,"title":"Notes"}',
	]);
});

test('restoreNeedsConfirm: only when restoring does more than bring back one item', () => {
	const d = readTrashDetail(DETAIL)!;
	assert.equal(restoreNeedsConfirm(d), true);
	assert.equal(restoreNeedsConfirm({ ...d, batch_size: 1, batch_entries: d.batch_entries.slice(0, 1), nullified: [], lost: [] }), false);
	assert.equal(restoreNeedsConfirm({ ...d, batch_size: 1, nullified: [], lost: [{ type: 'notes', key: 'n1' }] }), true);
});

test('mediaNames: file fields as stored by Grav, lists and plain names', () => {
	assert.deepEqual(mediaNames({ 'user/data/flex-objects/authors/a/photo.jpg': { name: 'photo.jpg', type: 'image/jpeg' } }), ['photo.jpg']);
	assert.deepEqual(mediaNames([{ name: 'a.pdf' }, 'dir/b.png']), ['a.pdf', 'b.png']);
	assert.deepEqual(mediaNames(null), []);
});

test('batchTrashEntries: one id per batch from a batch delete', () => {
	assert.deepEqual(
		batchTrashEntries([
			{ ok: true, trash: 'a' },
			{ ok: true, trash: 'a' },
			{ ok: true, trash: 'b' },
			{ ok: false },
			{ ok: true },
		]),
		['a', 'b'],
	);
});

test('mergeRestoreResults: one report for the batches of a bulk Undo', () => {
	const merged = mergeRestoreResults([
		{ restored: [{ type: 'authors', key: 'a' }], relinked: [], skipped: [], dangling: [], lost: [{ type: 'notes', key: 'n1' }] },
		{
			restored: [{ type: 'authors', key: 'b' }, { type: 'books', key: 'x' }],
			relinked: [{ type: 'books', key: 'y', relation: 'editor' }],
			skipped: [{ type: 'books', key: 'z', relation: 'editor', reason: 'changed' }],
			dangling: [],
			lost: [],
		},
	]);
	assert.deepEqual(merged.restored.map((r) => r.key), ['a', 'b', 'x']);
	assert.equal(merged.relinked.length, 1);
	assert.equal(merged.skipped[0].reason, 'changed');
	assert.deepEqual(merged.lost, [{ type: 'notes', key: 'n1' }]);
	assert.deepEqual(mergeRestoreResults([]), { restored: [], relinked: [], skipped: [], dangling: [], lost: [] });
});

test('removedLabel: a key cleared further down a cascade finds its entry in another collection', () => {
	const entries = [
		{ type: 'authors', key: 'tolkien', label: 'J.R.R. Tolkien' },
		{ type: 'books', key: 'hobbit', label: 'The Hobbit' },
		{ type: 'books', key: 'same', label: 'Book same' },
		{ type: 'reviews', key: 'same', label: 'Review same' },
	];
	// authors → books → magazines.featured_book: the key is a book's.
	assert.equal(removedLabel(entries, 'hobbit', 'authors'), 'The Hobbit');
	assert.equal(removedLabel(entries, 'tolkien', 'authors'), 'J.R.R. Tolkien');
	// Two collections share the key: the preferred one wins, otherwise nothing is guessed.
	assert.equal(removedLabel(entries, 'same', 'reviews'), 'Review same');
	assert.equal(removedLabel(entries, 'same', 'authors'), null);
	assert.equal(removedLabel(entries, 'missing', 'authors'), null);
});
