/**
 * Helpers for the collection builder (Flex Objects 2.0): field names from
 * labels, new and duplicated fields, the live checks the field sheet runs
 * before the server's own, the hint chips of a field row, and comparing two
 * models for the dirty guard.
 *
 * Kept free of Svelte and the API client so it can be unit tested. The server
 * stays the judge: these checks only catch what can be caught while typing.
 */
import type { BuilderField, BuilderModel, BuilderPaletteType } from '$lib/api/endpoints/flexBuilder';

export const NAME_PATTERN = /^[a-z_][a-z0-9_]{0,63}$/;
export const TYPE_PATTERN = /^[a-z][a-z0-9-]{1,47}$/;
export const RESERVED_NAMES = ['key', 'storage_key', 'storage_timestamp', 'flex_key', 'created_timestamp', 'updated_timestamp', '__meta', '_translations'];

/** Field types whose values are a fixed list of options. */
export const CHOICE_TYPES = ['select', 'radio'];

/** Turn a label into a field name: `First name` → `first_name`. */
export function nameFromLabel(label: string): string {
	let name = label
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '');
	if (/^[0-9]/.test(name)) name = `f_${name}`;
	return name.slice(0, 64).replace(/_+$/, '');
}

/** Turn a title into a collection type: `Book Reviews` → `book-reviews`. */
export function typeFromTitle(title: string): string {
	let type = title
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	type = type.replace(/^[^a-z]+/, '');
	return type.slice(0, 48).replace(/-+$/, '');
}

/** An option value from its label: `Science fiction` → `science-fiction`. */
export function optionValueFromLabel(label: string): string {
	return label
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

/** `base`, or `base_2`, `base_3`... whichever isn't taken. */
export function uniqueName(base: string, taken: Iterable<string>): string {
	const used = new Set(taken);
	const root = base || 'field';
	if (!used.has(root)) return root;
	for (let i = 2; i < 1000; i++) {
		const candidate = `${root.slice(0, 60)}_${i}`;
		if (!used.has(candidate)) return candidate;
	}
	return `${root.slice(0, 50)}_${Date.now()}`;
}

/** A field with every setting at its default, as the server's `emptyField()` builds it. */
export function emptyField(name: string, type: string): BuilderField {
	return {
		name,
		type,
		label: '',
		required: false,
		default: null,
		help: '',
		placeholder: '',
		options: null,
		list: false,
		search: false,
		filter: true,
		index: false,
		relation: null,
		locked: false,
		extra: {},
	};
}

/** A new field of a palette type, with the settings that type needs filled in. */
export function newField(paletteType: BuilderPaletteType, name = ''): BuilderField {
	const field = emptyField(name, paletteType.type);
	if (paletteType.props.includes('options')) field.options = [];
	if (paletteType.props.includes('relation')) field.relation = { to: '', multiple: false, on_delete: 'restrict', inverse: null };
	if (paletteType.props.includes('translate')) field.translate = false;
	return field;
}

/**
 * Switch a field to another palette type, keeping what still applies (label,
 * help, hints the new type offers) and dropping what doesn't.
 */
export function changeFieldType(field: BuilderField, paletteType: BuilderPaletteType): BuilderField {
	const next = newField(paletteType, field.name);
	const props = paletteType.props;
	next.label = field.label;
	if (props.includes('required')) next.required = field.required;
	if (props.includes('help')) next.help = field.help;
	if (props.includes('placeholder')) next.placeholder = field.placeholder;
	if (props.includes('options') && Array.isArray(field.options)) next.options = field.options.map((o) => ({ ...o }));
	if (props.includes('relation') && field.relation) next.relation = { ...field.relation };
	if (props.includes('list')) next.list = field.list;
	if (props.includes('search')) next.search = field.search;
	if (props.includes('filter')) next.filter = field.filter;
	if (props.includes('index')) next.index = field.index;
	if (props.includes('translate') && field.translate !== undefined) next.translate = field.translate;
	next.extra = { ...field.extra };
	return next;
}

/** A copy of a field under a free name. */
export function duplicateField(field: BuilderField, taken: Iterable<string>): BuilderField {
	const copy = clone(field);
	copy.name = uniqueName(`${field.name}_copy`.slice(0, 64), taken);
	return copy;
}

export function moveItem<T>(list: T[], from: number, to: number): T[] {
	if (from === to || from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
	const next = [...list];
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved);
	return next;
}

export function clone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

/** JSON with object keys sorted, so two equal models compare equal whatever order their keys came in. */
export function canonicalJson(value: unknown): string {
	return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const key of Object.keys(value as Record<string, unknown>).sort()) {
			out[key] = sortKeys((value as Record<string, unknown>)[key]);
		}
		return out;
	}
	return value;
}

/** One problem the field sheet shows while typing: an i18n key under BUILDER.PROBLEM and its params. */
export interface FieldProblem {
	/** Which input it belongs to. */
	on: 'name' | 'label' | 'options' | 'relation' | 'default' | 'translate';
	key: string;
	params?: Record<string, string | number>;
	/** For options: which row. */
	row?: number;
}

export interface FieldCheckContext {
	/** Names of the other fields of the collection. */
	otherNames: string[];
	/** Names the stored file already has: a saved name is never re-checked against the rules. */
	savedNames: string[];
}

/** What's wrong with a field as it stands, for the sheet's live validation. */
export function fieldProblems(field: BuilderField, props: string[], ctx: FieldCheckContext): FieldProblem[] {
	const problems: FieldProblem[] = [];
	const name = field.name.trim();
	const saved = ctx.savedNames.includes(name);

	if (name === '') {
		problems.push({ on: 'name', key: 'NAME_EMPTY' });
	} else if (!saved && !NAME_PATTERN.test(name)) {
		problems.push({ on: 'name', key: 'NAME_INVALID' });
	} else if (!saved && RESERVED_NAMES.includes(name.toLowerCase())) {
		problems.push({ on: 'name', key: 'NAME_RESERVED', params: { name } });
	}
	if (name !== '' && ctx.otherNames.includes(name)) {
		problems.push({ on: 'name', key: 'NAME_TAKEN', params: { name } });
	}

	if (CHOICE_TYPES.includes(field.type) && props.includes('options') && Array.isArray(field.options)) {
		if (field.options.length === 0) {
			problems.push({ on: 'options', key: 'OPTIONS_EMPTY' });
		}
		const seen = new Set<string>();
		field.options.forEach((option, row) => {
			if (option.value.trim() === '') {
				problems.push({ on: 'options', key: 'OPTION_NO_VALUE', row });
			} else if (seen.has(option.value)) {
				problems.push({ on: 'options', key: 'OPTION_TWICE', params: { value: option.value }, row });
			}
			seen.add(option.value);
		});
		if (field.default !== null && field.default !== '' && field.options.length > 0 && !seen.has(String(field.default))) {
			problems.push({ on: 'default', key: 'DEFAULT_NOT_OPTION' });
		}
	}

	// Translated values can't be kept in the collection index (Flex Objects 2 Phase 5B).
	if (props.includes('translate') && field.translate === true && field.index === true) {
		problems.push({ on: 'translate', key: 'TRANSLATE_INDEX' });
	}

	if (field.type === 'relation' && field.relation) {
		if (!field.relation.to) {
			problems.push({ on: 'relation', key: 'RELATION_NO_TARGET' });
		}
		if (field.required && !field.relation.multiple && field.relation.on_delete === 'nullify') {
			problems.push({ on: 'relation', key: 'RELATION_REQUIRED_NULLIFY' });
		}
		const inverse = field.relation.inverse;
		if (typeof inverse === 'string' && inverse !== '' && !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(inverse)) {
			problems.push({ on: 'relation', key: 'RELATION_INVERSE_INVALID' });
		}
	}

	return problems;
}

/** A chip on a field row: what the field does in lists, search and filters. */
export interface HintChip {
	kind: 'link' | 'column' | 'search' | 'filter' | 'index' | 'relation' | 'required' | 'multiple' | 'translate';
	/** For a relation: the target's title. */
	target?: string;
}

/** The chips a field row shows, in a fixed order. */
export function hintChips(field: BuilderField, props: string[] | null, titles: Record<string, string> = {}): HintChip[] {
	if (field.locked || !props) return [];
	const chips: HintChip[] = [];
	if (field.required) chips.push({ kind: 'required' });
	if (field.type === 'relation' && field.relation?.to) {
		chips.push({ kind: 'relation', target: titles[field.relation.to] ?? field.relation.to });
		if (field.relation.multiple) chips.push({ kind: 'multiple' });
	}
	if (props.includes('list') && field.list === 'link') chips.push({ kind: 'link' });
	else if (props.includes('list') && field.list === 'column') chips.push({ kind: 'column' });
	if (props.includes('search') && field.search) chips.push({ kind: 'search' });
	// Filtering is on unless switched off, so it gets no chip; `filterOff()` marks the exception.
	if (props.includes('index') && field.index) chips.push({ kind: 'index' });
	if (props.includes('translate') && field.translate) chips.push({ kind: 'translate' });
	return chips;
}

// ── Translatable fields (Flex Objects 2 Phase 5B) ──────────────────────

/** Whether the server lets any field type be translatable (its palette lists `translate`). */
export function supportsTranslate(types: readonly BuilderPaletteType[]): boolean {
	return types.some((t) => t.props.includes('translate'));
}

/** Whether any field of the model is translatable. */
export function hasTranslatable(model: BuilderModel): boolean {
	return model.fields.some((f) => !f.locked && f.translate === true);
}

/**
 * Name the source language once a field becomes translatable, so changing
 * the site's default language later doesn't relabel the stored data. A
 * source already set is kept; with no translatable field nothing changes.
 */
export function ensureTranslateSource(model: BuilderModel, fallback: string): void {
	if (!hasTranslatable(model) || model.translate?.source || !fallback) return;
	model.translate = { ...(model.translate ?? {}), source: fallback };
}

/** Whether a field's filter hint is switched off (shown as a muted note on the row). */
export function filterOff(field: BuilderField, props: string[] | null): boolean {
	return !!props && props.includes('filter') && field.filter === false;
}

/** The `{{ object.<name> }}` token the label template uses for a field. */
export function labelToken(name: string): string {
	return `{{ object.${name} }}`;
}

/** Insert text into a string at a caret range; returns the new string and caret. */
export function insertAt(value: string, text: string, start: number | null, end: number | null): { value: string; caret: number } {
	const from = start ?? value.length;
	const to = end ?? from;
	const before = value.slice(0, from);
	const after = value.slice(to);
	const spacer = before && !/\s$/.test(before) && !after.startsWith(' ') ? ' ' : '';
	const next = before + spacer + text + after;
	return { value: next, caret: (before + spacer + text).length };
}

/** A label template for a new collection: its first text-like field. */
export function suggestLabel(model: BuilderModel): string {
	const first = model.fields.find((f) => !f.locked && ['text', 'email', 'tel', 'url'].includes(f.type) && f.name);
	return first ? labelToken(first.name) : '';
}

/** Names the stored file already has (they can't be renamed). */
export function savedNames(model: BuilderModel | null): string[] {
	return model ? model.fields.map((f) => f.name) : [];
}

/** Whether the model is worth reviewing: anything at all to write. */
export function hasContent(model: BuilderModel): boolean {
	return model.fields.length > 0 || !!model.title || !!model.type;
}

/**
 * Whether the blueprint file changed on disk since the builder opened it:
 * a preview answers with the hash of the file as it is now. Unknown (no hash
 * on either side, as for a new collection) is not a change.
 */
export function fileChangedSince(openedHash: string | null | undefined, currentHash: string | null | undefined): boolean {
	return !!openedHash && !!currentHash && openedHash !== currentHash;
}
