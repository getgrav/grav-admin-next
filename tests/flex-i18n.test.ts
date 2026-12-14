import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	blueprintTranslatable,
	collectionTranslation,
	createLanguageNote,
	directoryTranslation,
	ignoredFields,
	isSharedField,
	isTranslatablePath,
	isTranslationView,
	langParam,
	listLangParams,
	listTranslation,
	mergeListTranslation,
	normalizeStatusMap,
	objectLanguages,
	readTranslation,
	readUntranslated,
	sourceHints,
	STATUS_STYLE,
	translatableFields,
	statusBadges,
	translatedLangs,
	translationErrors,
	translationPatch,
} from '../src/lib/utils/flex-i18n.ts';
import {
	changeFieldType,
	emptyField,
	ensureTranslateSource,
	fieldProblems,
	hasTranslatable,
	hintChips,
	newField,
	RESERVED_NAMES,
	supportsTranslate,
} from '../src/lib/utils/flex-builder.ts';

const META = {
	type: 'books',
	key: 'b1',
	storageKey: 'b1',
	language: 'fr',
	source_language: 'en',
	translatable: ['title', 'summary', 'seo.description'],
	translations: { fr: 'partial', de: 'missing', it: 'complete' },
};

// ── Reading __meta ──

test('readTranslation reads a translatable object', () => {
	const info = readTranslation(META);
	assert.deepEqual(info, {
		language: 'fr',
		source: 'en',
		translatable: ['title', 'summary', 'seo.description'],
		translations: { fr: 'partial', de: 'missing', it: 'complete' },
	});
	assert.equal(isTranslationView(info), true);
});

test('readTranslation answers null for an older server or a collection that is not translatable', () => {
	assert.equal(readTranslation(undefined), null);
	assert.equal(readTranslation({ type: 'books', key: 'b1', storageKey: 'b1' }), null);
	// A non-translatable directory reports `translatable: []`.
	assert.equal(readTranslation({ ...META, translatable: [] }), null);
	assert.equal(readTranslation({ ...META, source_language: '' }), null);
	assert.equal(isTranslationView(null), false);
});

test('readTranslation falls back to the source language and drops bad statuses', () => {
	const info = readTranslation({ ...META, language: undefined, translations: { fr: 'done', de: 'partial', en: 'complete', '../x': 'complete' } });
	assert.equal(info?.language, 'en');
	assert.equal(isTranslationView(info), false);
	// The source language never appears in its own status map.
	assert.deepEqual(info?.translations, { de: 'partial' });
});

test('normalizeStatusMap keeps known statuses only', () => {
	assert.equal(normalizeStatusMap(null), null);
	assert.equal(normalizeStatusMap(['fr']), null);
	assert.deepEqual(normalizeStatusMap({ fr: 'complete', 'pt-BR': 'partial', de: 'nope' }), { fr: 'complete', 'pt-BR': 'partial' });
});

test('translatedLangs lists the source and every started translation for the switcher', () => {
	const info = readTranslation(META)!;
	assert.deepEqual(translatedLangs(info), ['en', 'fr', 'it']);
});

test('objectLanguages lists the source first and every other language, started or not', () => {
	const info = readTranslation(META)!;
	// `de` has no translation yet; it is still listed, since the item is deleted for it too.
	assert.deepEqual(objectLanguages(info), ['en', 'fr', 'de', 'it']);
});

// ── Which fields a translation locks ──

test('isTranslatablePath matches listed fields and what sits inside them', () => {
	const t = ['title', 'seo'];
	assert.equal(isTranslatablePath('title', t), true);
	assert.equal(isTranslatablePath('seo.description', t), true);
	assert.equal(isTranslatablePath('title_extra', t), false);
	assert.equal(isTranslatablePath('price', t), false);
});

test('isSharedField locks shared data fields only', () => {
	const t = ['title', 'seo.description', 'features'];
	assert.equal(isSharedField('price', t), true);
	assert.equal(isSharedField('author', t), true);
	assert.equal(isSharedField('title', t), false);
	// A list translated as one value, and its rows.
	assert.equal(isSharedField('features', t), false);
	assert.equal(isSharedField('features.0.label', t), false);
	// A field holding a translatable field is not locked as a whole.
	assert.equal(isSharedField('seo', t), false);
	assert.equal(isSharedField('seo.keywords', t), true);
	// UI choices are not data.
	assert.equal(isSharedField('_post_entries_save', t), false);
	assert.equal(isSharedField('', t), false);
});

// ── Saving a translation ──

test('translationPatch sends only the translatable fields that changed', () => {
	const original = { title: 'Blue Widget', summary: 'Nice', price: 19, seo: { description: 'Old', keywords: 'a' } };
	const data = { title: 'Widget bleu', summary: 'Nice', price: 25, seo: { description: 'Neu', keywords: 'b' } };
	assert.deepEqual(translationPatch(data, original, ['title', 'summary', 'seo.description']), {
		title: 'Widget bleu',
		seo: { description: 'Neu' },
	});
});

test('translationPatch sends a cleared field as an empty string and nothing when nothing changed', () => {
	const original = { title: 'Widget bleu', tags: ['a', 'b'] };
	assert.deepEqual(translationPatch({ title: '', tags: [] }, original, ['title', 'tags']), { title: '', tags: '' });
	assert.deepEqual(translationPatch({ title: null, tags: ['a', 'b'] }, original, ['title', 'tags']), { title: '' });
	assert.deepEqual(translationPatch({ ...original }, original, ['title', 'tags']), {});
	// Key order inside a value is not a change.
	assert.deepEqual(translationPatch({ meta: { b: 1, a: 2 } }, { meta: { a: 2, b: 1 } }, ['meta']), {});
});

test('translationPatch sends a field left blank with only spaces as not translated', () => {
	assert.deepEqual(translationPatch({ title: '   ' }, { title: 'Widget bleu' }, ['title']), { title: '' });
});

test('translationErrors: a translation is never blocked by a shared field or a cleared translatable one', () => {
	const t = ['title', 'notes', 'seo.description'];
	const errors = { title: 'Title is required', price: 'Price is required', notes: 'Row 1 needs a label', 'seo.description': 'Required' };
	// Shared `price` is locked and never sent; a cleared `title` falls back to the source value.
	const data = { title: '', price: null, notes: [{ label: '' }], seo: { description: '  ' } };
	assert.deepEqual(translationErrors(errors, data, t), { notes: 'Row 1 needs a label' });
	assert.deepEqual(translationErrors({}, data, t), {});
});

test('ignoredFields reads the PATCH answer from meta, then __meta', () => {
	assert.deepEqual(ignoredFields({ ignored: ['price', 'year'] }, undefined), ['price', 'year']);
	assert.deepEqual(ignoredFields(undefined, { ignored: ['price'] }), ['price']);
	assert.deepEqual(ignoredFields(undefined, { type: 'x' }), []);
	assert.deepEqual(ignoredFields({ ignored: ['a', 3] }), ['a']);
});

// ── Source hints ──

test('sourceHints gives the source value of each translatable field that has one', () => {
	const source = { title: 'Blue Widget', summary: '', tags: ['x', 'y'], seo: { description: 'Line 1\nLine 2' }, count: 0 };
	const hints = sourceHints(source, ['title', 'summary', 'tags', 'seo.description', 'missing', 'count']);
	assert.deepEqual(Object.keys(hints).sort(), ['count', 'seo.description', 'tags', 'title']);
	assert.deepEqual(hints.title, { text: 'Blue Widget', long: false });
	assert.deepEqual(hints.tags, { text: 'x, y', long: false });
	assert.equal(hints['seo.description'].long, true);
	assert.equal(hints.count.text, '0');
	assert.equal(sourceHints({ body: 'x'.repeat(200) }, ['body']).body.long, true);
	assert.deepEqual(sourceHints(null, ['title']), {});
});

test('sourceHints shows a list of rows as readable JSON', () => {
	const hints = sourceHints({ features: [{ label: 'Fast' }] }, ['features']);
	assert.match(hints.features.text, /"label": "Fast"/);
	assert.equal(hints.features.long, true);
});

// ── List ──

test('statusBadges orders languages as the site lists them', () => {
	assert.deepEqual(statusBadges({ it: 'complete', de: 'missing', fr: 'partial' }, ['en', 'fr', 'de']), [
		{ lang: 'fr', status: 'partial' },
		{ lang: 'de', status: 'missing' },
		{ lang: 'it', status: 'complete' },
	]);
	assert.deepEqual(statusBadges(undefined), []);
	// Every status has a style.
	for (const status of ['complete', 'partial', 'missing'] as const) assert.ok(STATUS_STYLE[status]);
});

test('listTranslation learns the languages from the rows, null when none has a status map', () => {
	assert.equal(listTranslation([{ key: 'a' }, { key: 'b', __meta: { type: 'x' } }]), null);
	const info = listTranslation([
		{ key: 'a', __meta: { translations: { fr: 'complete' } } },
		{ key: 'b', __meta: { translations: { fr: 'partial', de: 'missing' }, source_language: 'en', translatable: ['title'] } },
	]);
	assert.deepEqual(info, { languages: ['fr', 'de'], source: 'en', translatable: ['title'] });
});

test('mergeListTranslation keeps what an earlier page taught', () => {
	const known = { languages: ['fr'], source: 'en', translatable: ['title'] };
	assert.equal(mergeListTranslation(known, null), known);
	assert.deepEqual(mergeListTranslation(known, { languages: ['de', 'en'], source: null, translatable: null }), {
		languages: ['fr', 'de'],
		source: 'en',
		translatable: ['title'],
	});
	assert.deepEqual(mergeListTranslation(null, known), known);
});

test('directoryTranslation reads the metadata translate block, so an empty list still knows its languages', () => {
	assert.deepEqual(directoryTranslation({ source: 'en', fields: ['title', 'notes'] }, ['en', 'fr', 'de']), {
		languages: ['fr', 'de'],
		source: 'en',
		translatable: ['title', 'notes'],
	});
	// An older server, or a collection that isn't translatable, says nothing.
	assert.equal(directoryTranslation(undefined, ['en', 'fr']), null);
	assert.equal(directoryTranslation(null, ['en', 'fr']), null);
	assert.equal(directoryTranslation({ source: 'en', fields: [] }, ['en', 'fr']), null);
	assert.equal(directoryTranslation({ source: '', fields: ['title'] }, ['en', 'fr']), null);
	// Rows on the page add to it.
	const known = directoryTranslation({ source: 'en', fields: ['title'] }, ['en', 'fr']);
	assert.deepEqual(mergeListTranslation(known, listTranslation([])), known);
	assert.deepEqual(mergeListTranslation(known, listTranslation([{ __meta: { translations: { fr: 'partial', it: 'missing' } } }]))?.languages, ['fr', 'it']);
});

// Review round 2, finding 7: a caller who may read none of the translatable
// fields (each behind a `security@` rule they fail) gets an empty field list
// from the server. The list then shows no language tools, even though each
// row still carries a status map.
test('listTranslation skips rows that list no translatable field the caller may read', () => {
	assert.equal(listTranslation([{ __meta: { translations: { fr: 'missing', de: 'missing' }, source_language: 'en', translatable: [] } }]), null);
	// A row that doesn't list its fields at all (an older server) still counts.
	assert.deepEqual(listTranslation([{ __meta: { translations: { fr: 'missing' } } }])?.languages, ['fr']);
});

test('collectionTranslation: the metadata translate block decides when the server sends one', () => {
	const rows = { languages: ['fr', 'de'], source: 'en', translatable: ['title'] };
	// Translatable for this caller: the metadata, plus what the rows add.
	assert.deepEqual(collectionTranslation({ source: 'en', fields: ['title'] }, ['en', 'fr'], rows), {
		languages: ['fr', 'de'],
		source: 'en',
		translatable: ['title'],
	});
	// Nothing this caller may translate: no language tools, whatever the rows say.
	assert.equal(collectionTranslation({ source: 'en', fields: [] }, ['en', 'fr'], rows), null);
	assert.equal(collectionTranslation({ source: 'en' }, ['en', 'fr'], rows), null);
	// No block (an older server, metadata not loaded yet): the rows decide.
	assert.equal(collectionTranslation(undefined, ['en', 'fr'], rows), rows);
	assert.equal(collectionTranslation(null, ['en', 'fr'], rows), rows);
	assert.equal(collectionTranslation(undefined, ['en', 'fr'], null), null);
});

test('translatableFields: the create screen trusts the metadata list, even an empty one', () => {
	const blueprint = [{ name: 'title', type: 'text', translate: true }, { name: 'price', type: 'number' }];
	assert.deepEqual(translatableFields({ source: 'en', fields: ['title'] }, blueprint), ['title']);
	assert.deepEqual(translatableFields({ source: 'en', fields: [] }, blueprint), []);
	// Without a translate block, the blueprint's translate: true hints stand in.
	assert.deepEqual(translatableFields(undefined, blueprint), ['title']);
	assert.deepEqual(translatableFields(null, blueprint), ['title']);
});

test('request params: lang only when valid, untranslated from the address bar', () => {
	assert.deepEqual(langParam('fr'), { lang: 'fr' });
	assert.deepEqual(langParam('pt-BR'), { lang: 'pt-BR' });
	assert.deepEqual(langParam(''), {});
	assert.deepEqual(langParam(undefined), {});
	assert.deepEqual(langParam('fr;drop'), {});
	assert.deepEqual(listLangParams({ lang: 'fr', untranslated: 'de' }), { lang: 'fr', untranslated: 'de' });
	assert.deepEqual(listLangParams({ untranslated: '' }), {});
	assert.deepEqual(listLangParams({ untranslated: '<x>' }), {});
	assert.equal(readUntranslated(new URLSearchParams('untranslated=fr&page=2')), 'fr');
	assert.equal(readUntranslated(new URLSearchParams('untranslated=../../etc')), '');
	assert.equal(readUntranslated(new URLSearchParams('')), '');
});

// ── Create screen ──

test('blueprintTranslatable finds translate: true fields, nested in sections too', () => {
	const fields = [
		{ name: 'title', type: 'text', translate: true },
		{ name: 'price', type: 'number' },
		{ name: 'meta', type: 'section', fields: [{ name: 'summary', type: 'textarea', translate: true }, { name: 'genre', type: 'select', translate: false }] },
	];
	assert.deepEqual(blueprintTranslatable(fields), ['title', 'summary']);
	assert.deepEqual(blueprintTranslatable(null), []);
});

test('createLanguageNote shows only in a language other than the source', () => {
	const base = { translatable: ['title'], activeLang: 'fr', source: 'en', defaultLang: 'en', multilingual: true };
	assert.deepEqual(createLanguageNote(base), { source: 'en' });
	assert.equal(createLanguageNote({ ...base, activeLang: 'en' }), null);
	assert.equal(createLanguageNote({ ...base, translatable: [] }), null);
	assert.equal(createLanguageNote({ ...base, multilingual: false }), null);
	// Source unknown: the site's default stands in.
	assert.deepEqual(createLanguageNote({ ...base, source: null }), { source: 'en' });
	assert.equal(createLanguageNote({ ...base, source: null, activeLang: 'en' }), null);
	// A source other than the default is honoured.
	assert.equal(createLanguageNote({ ...base, source: 'fr' }), null);
});

// ── Builder ──

const TEXT_T = { type: 'text', props: ['label', 'required', 'default', 'placeholder', 'help', 'list', 'search', 'filter', 'index', 'translate'], media: false };
const TEXT_OLD = { type: 'text', props: ['label', 'required', 'default', 'placeholder', 'help', 'list', 'search', 'filter', 'index'], media: false };
const NUMBER = { type: 'number', props: ['label', 'required', 'default', 'placeholder', 'help', 'list', 'filter', 'index'], media: false };

test('the builder offers Translatable only when the server lists it', () => {
	assert.equal(supportsTranslate([TEXT_OLD, NUMBER]), false);
	assert.equal(supportsTranslate([TEXT_T, NUMBER]), true);
	assert.equal(newField(TEXT_T, 'title').translate, false);
	assert.equal('translate' in newField(TEXT_OLD, 'title'), false);
});

test('changeFieldType keeps Translatable where the new type allows it', () => {
	const field = { ...newField(TEXT_T, 'title'), translate: true };
	assert.equal(changeFieldType(field, TEXT_T).translate, true);
	assert.equal('translate' in changeFieldType(field, NUMBER), false);
});

test('a translatable field gets a chip and cannot be indexed', () => {
	const field = { ...newField(TEXT_T, 'title'), translate: true };
	assert.deepEqual(hintChips(field, TEXT_T.props).map((c) => c.kind), ['translate']);
	const problems = fieldProblems({ ...field, index: true }, TEXT_T.props, { otherNames: [], savedNames: [] });
	assert.deepEqual(problems.map((p) => p.key), ['TRANSLATE_INDEX']);
	assert.deepEqual(fieldProblems({ ...field, index: true }, TEXT_OLD.props, { otherNames: [], savedNames: [] }), []);
});

test('_translations is a reserved field name', () => {
	assert.ok(RESERVED_NAMES.includes('_translations'));
	const problems = fieldProblems(emptyField('_translations', 'text'), TEXT_T.props, { otherNames: [], savedNames: [] });
	assert.deepEqual(problems.map((p) => p.key), ['NAME_RESERVED']);
});

test('the first translatable field names the source language, once', () => {
	const model = {
		type: 'products', title: 'Products', description: null, icon: null, label: null, export: null, trash: null, storage: null,
		fields: [{ ...newField(TEXT_T, 'title') }], extra: {},
	} as Parameters<typeof ensureTranslateSource>[0];
	ensureTranslateSource(model, 'en');
	assert.equal(model.translate, undefined);
	assert.equal(hasTranslatable(model), false);
	model.fields[0].translate = true;
	ensureTranslateSource(model, 'en');
	assert.deepEqual(model.translate, { source: 'en' });
	ensureTranslateSource(model, 'de');
	assert.deepEqual(model.translate, { source: 'en' });
});
