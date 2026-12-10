import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	canonicalJson,
	changeFieldType,
	duplicateField,
	emptyField,
	fieldProblems,
	fileChangedSince,
	filterOff,
	hintChips,
	insertAt,
	moveItem,
	nameFromLabel,
	newField,
	optionValueFromLabel,
	suggestLabel,
	typeFromTitle,
	uniqueName,
} from '../src/lib/utils/flex-builder.ts';

const TEXT = { type: 'text', props: ['label', 'required', 'default', 'placeholder', 'help', 'list', 'search', 'filter', 'index'], media: false };
const SELECT = { type: 'select', props: ['label', 'required', 'default', 'help', 'options', 'list', 'search', 'filter', 'index'], media: false };
const RELATION = { type: 'relation', props: ['label', 'required', 'help', 'relation', 'list', 'search', 'filter'], media: false };
const TEXTAREA = { type: 'textarea', props: ['label', 'required', 'default', 'placeholder', 'help', 'list', 'search'], media: false };

test('nameFromLabel makes a valid field name', () => {
	assert.equal(nameFromLabel('First name'), 'first_name');
	assert.equal(nameFromLabel('  Café Société! '), 'cafe_societe');
	assert.equal(nameFromLabel('2nd line'), 'f_2nd_line');
	assert.equal(nameFromLabel('---'), '');
	assert.ok(nameFromLabel('x'.repeat(100)).length <= 64);
});

test('typeFromTitle makes a valid collection type', () => {
	assert.equal(typeFromTitle('Book Reviews'), 'book-reviews');
	assert.equal(typeFromTitle('42 Things'), 'things');
	assert.equal(typeFromTitle('Ünïcode  Items'), 'unicode-items');
	assert.ok(typeFromTitle('a'.repeat(80)).length <= 48);
});

test('optionValueFromLabel slugs a label', () => {
	assert.equal(optionValueFromLabel('Science fiction'), 'science-fiction');
	assert.equal(optionValueFromLabel(''), '');
});

test('uniqueName skips taken names', () => {
	assert.equal(uniqueName('title', []), 'title');
	assert.equal(uniqueName('title', ['title']), 'title_2');
	assert.equal(uniqueName('title', ['title', 'title_2']), 'title_3');
	assert.equal(uniqueName('', []), 'field');
});

test('newField fills what the type needs', () => {
	assert.deepEqual(newField(SELECT).options, []);
	assert.equal(newField(TEXT).options, null);
	assert.deepEqual(newField(RELATION).relation, { to: '', multiple: false, on_delete: 'restrict', inverse: null });
	assert.equal(newField(TEXT).filter, true);
});

test('changeFieldType keeps what still applies', () => {
	const field = { ...newField(SELECT, 'genre'), label: 'Genre', search: true, index: true, options: [{ value: 'a', label: 'A' }] };
	const text = changeFieldType(field, TEXT);
	assert.equal(text.type, 'text');
	assert.equal(text.label, 'Genre');
	assert.equal(text.name, 'genre');
	assert.equal(text.options, null);
	assert.equal(text.index, true);
	const area = changeFieldType(field, TEXTAREA);
	assert.equal(area.index, false, 'textarea has no index hint');
	assert.equal(area.search, true);
});

test('duplicateField copies under a free name', () => {
	const field = { ...newField(TEXT, 'title'), label: 'Title' };
	const copy = duplicateField(field, ['title', 'title_copy']);
	assert.equal(copy.name, 'title_copy_2');
	assert.equal(copy.label, 'Title');
	copy.label = 'Changed';
	assert.equal(field.label, 'Title', 'a deep copy');
});

test('moveItem moves and ignores out-of-range moves', () => {
	assert.deepEqual(moveItem(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
	assert.deepEqual(moveItem(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
	const list = ['a', 'b'];
	assert.equal(moveItem(list, 0, 5), list);
});

test('canonicalJson ignores key order', () => {
	assert.equal(canonicalJson({ a: 1, b: { d: 2, c: 3 } }), canonicalJson({ b: { c: 3, d: 2 }, a: 1 }));
	assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
});

test('fieldProblems checks names', () => {
	const ctx = { otherNames: ['title'], savedNames: [] as string[] };
	const keys = (f: ReturnType<typeof emptyField>, props = TEXT.props, c = ctx) => fieldProblems(f, props, c).map((p) => p.key);
	assert.deepEqual(keys(emptyField('', 'text')), ['NAME_EMPTY']);
	assert.deepEqual(keys(emptyField('Bad Name', 'text')), ['NAME_INVALID']);
	assert.deepEqual(keys(emptyField('storage_key', 'text')), ['NAME_RESERVED']);
	assert.deepEqual(keys(emptyField('title', 'text')), ['NAME_TAKEN']);
	assert.deepEqual(keys(emptyField('summary', 'text')), []);
	// A name the file already has is never re-checked against the rules.
	assert.deepEqual(keys(emptyField('Legacy-Name', 'text'), TEXT.props, { otherNames: [], savedNames: ['Legacy-Name'] }), []);
});

test('fieldProblems checks options and defaults', () => {
	const ctx = { otherNames: [], savedNames: [] };
	const field = newField(SELECT, 'genre');
	assert.deepEqual(fieldProblems(field, SELECT.props, ctx).map((p) => p.key), ['OPTIONS_EMPTY']);
	field.options = [{ value: 'a', label: 'A' }, { value: '', label: 'B' }, { value: 'a', label: 'C' }];
	const problems = fieldProblems(field, SELECT.props, ctx);
	assert.deepEqual(problems.map((p) => [p.key, p.row]), [['OPTION_NO_VALUE', 1], ['OPTION_TWICE', 2]]);
	field.options = [{ value: 'a', label: 'A' }];
	field.default = 'z';
	assert.deepEqual(fieldProblems(field, SELECT.props, ctx).map((p) => p.key), ['DEFAULT_NOT_OPTION']);
	field.default = 'a';
	assert.deepEqual(fieldProblems(field, SELECT.props, ctx), []);
});

test('fieldProblems checks relations', () => {
	const ctx = { otherNames: [], savedNames: [] };
	const field = newField(RELATION, 'author');
	assert.deepEqual(fieldProblems(field, RELATION.props, ctx).map((p) => p.key), ['RELATION_NO_TARGET']);
	field.relation = { to: 'authors', multiple: false, on_delete: 'nullify', inverse: 'Bad Name' };
	field.required = true;
	assert.deepEqual(fieldProblems(field, RELATION.props, ctx).map((p) => p.key), ['RELATION_REQUIRED_NULLIFY', 'RELATION_INVERSE_INVALID']);
	field.relation = { to: 'authors', multiple: true, on_delete: 'nullify', inverse: false };
	assert.deepEqual(fieldProblems(field, RELATION.props, ctx), [], 'a multiple relation may be cleared');
});

test('hintChips lists what a field does in the list', () => {
	const field = { ...newField(TEXT, 'title'), required: true, list: 'link' as const, search: true, index: true };
	assert.deepEqual(hintChips(field, TEXT.props).map((c) => c.kind), ['required', 'link', 'search', 'index']);
	const rel = { ...newField(RELATION, 'genres'), relation: { to: 'genres', multiple: true, on_delete: 'nullify', inverse: null }, list: 'column' as const };
	assert.deepEqual(hintChips(rel, RELATION.props, { genres: 'Genres' }), [{ kind: 'relation', target: 'Genres' }, { kind: 'multiple' }, { kind: 'column' }]);
	assert.deepEqual(hintChips({ ...field, locked: true }, TEXT.props), []);
	assert.deepEqual(hintChips(field, null), []);
	// A hint the type doesn't offer gets no chip.
	assert.deepEqual(hintChips({ ...newField(TEXTAREA, 'notes'), index: true }, TEXTAREA.props), []);
	assert.equal(filterOff({ ...field, filter: false }, TEXT.props), true);
	assert.equal(filterOff({ ...field, filter: false }, TEXTAREA.props), false);
});

test('insertAt inserts at the caret with a separating space', () => {
	assert.deepEqual(insertAt('', '{{ object.a }}', 0, 0), { value: '{{ object.a }}', caret: 14 });
	assert.deepEqual(insertAt('By', '{{ object.a }}', 2, 2), { value: 'By {{ object.a }}', caret: 17 });
	assert.deepEqual(insertAt('ab', 'X', null, null), { value: 'ab X', caret: 4 });
	assert.deepEqual(insertAt('a b', 'X', 1, 2), { value: 'a Xb', caret: 3 });
});

test('suggestLabel uses the first text-like field', () => {
	const model = {
		type: 'x', title: '', description: '', icon: '', label: '', export: false, trash: { enabled: true, days: 30 }, storage: 'files', extra: {},
		fields: [newField(SELECT, 'genre'), newField(TEXT, 'title')],
	};
	assert.equal(suggestLabel(model), '{{ object.title }}');
	assert.equal(suggestLabel({ ...model, fields: [newField(SELECT, 'genre')] }), '');
});

test('fileChangedSince: a preview hash other than the opened one means the file changed', () => {
	assert.equal(fileChangedSince('h1', 'h1'), false);
	assert.equal(fileChangedSince('h1', 'h2'), true);
	// A new collection has no file yet, and an older answer may carry no hash.
	assert.equal(fileChangedSince('', null), false);
	assert.equal(fileChangedSince('h1', null), false);
	assert.equal(fileChangedSince(null, 'h2'), false);
});
