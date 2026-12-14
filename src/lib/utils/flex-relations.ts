/**
 * Relations between Flex Objects directories (Flex Objects 2.0, phase 2):
 * reading the server's `__related` stubs, the metadata `relations` block,
 * the references and 409/403 delete answers, relation field values, and the
 * `prefill[...]` params of a create link.
 *
 * Every reader takes `unknown` and returns a clean value or `null`, so an
 * older server that sends none of this (Flex Objects 1.4.x, or a phase 1
 * build) leaves the relation UI switched off instead of breaking it.
 *
 * Kept free of Svelte and the API client so it can be unit tested.
 */

/** One related object as the server describes it in `__related`. */
export interface FlexRelatedStub {
	key: string;
	/** The target's label; absent when the caller may not list the target. */
	label?: string;
	/** The key points at nothing (sent only when the caller may list the target). */
	missing?: boolean;
	/** The target serialized as `show` would, for fields named in `include=`. */
	object?: Record<string, unknown>;
}

/** `__related` per field name, always as a list (a single relation is a list of one). */
export type FlexRelatedMap = Record<string, FlexRelatedStub[]>;

export interface FlexRelationCan {
	list: boolean;
	read: boolean;
	create: boolean;
}

/** A relation field of this directory (`relations.forward[]`). */
export interface FlexForwardRelation {
	name: string;
	to: string;
	to_title: string;
	multiple: boolean;
	on_delete: string;
	inverse: string | null;
	can: FlexRelationCan;
}

/** The `admin.list.detail`-style config the server builds for an inverse relation. */
export interface FlexRelationPanel {
	enabled: boolean;
	title?: string;
	label?: string;
	limit?: number;
	can_edit?: boolean;
	can_delete?: boolean;
	relation: { type: string; local_key: string; foreign_key: string; sort?: { by?: string; dir?: 'asc' | 'desc' } };
	fields: Record<string, unknown>;
	field_types?: Record<string, string>;
	field_options?: Record<string, Record<string, string>>;
	[key: string]: unknown;
}

/** Another directory's relation field pointing at this one (`relations.inverse[]`). */
export interface FlexInverseRelation {
	name: string;
	from: string;
	from_title: string;
	field: string;
	multiple: boolean;
	on_delete: string;
	can: { list: boolean; create: boolean };
	panel: FlexRelationPanel | null;
	/** The relation field's label in the source directory, when the server sends it. */
	field_label?: string;
}

export interface FlexRelationsInfo {
	forward: FlexForwardRelation[];
	inverse: FlexInverseRelation[];
}

/** One object listed in a references or 409 answer. */
export interface FlexRelatedItem {
	key: string;
	label: string;
}

/** A relation that stops a delete (409 `flex_restricted`). */
export interface FlexBlocker {
	relation: string;
	type: string;
	field: string;
	title: string;
	count: number;
	/** At most 10, and only for directories the caller may list. */
	items: FlexRelatedItem[];
}

/** `GET /flex-objects/{type}/{key}/references`. */
export interface FlexReferences {
	blocked: boolean;
	writes: number;
	relations: Array<FlexBlocker & { on_delete: string; field_label?: string }>;
}

export const RELATION_ON_DELETE = ['restrict', 'nullify', 'cascade'] as const;

/** Field names the list API accepts: letters, digits, `_`, `-` and dots for nesting. */
const FIELD_NAME = /^[A-Za-z0-9_.-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
	return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function count(value: unknown): number {
	const n = typeof value === 'number' ? value : Number.parseInt(str(value), 10);
	return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// ── Values ───────────────────────────────────────────────────────────────

/**
 * The keys a relation field holds, in stored order: a string (or a comma
 * separated one, the commalist era) or a list. Blanks and repeats are dropped.
 * A single relation keeps only its first key.
 */
export function relationKeys(value: unknown, multiple: boolean): string[] {
	let raw: unknown[];
	if (Array.isArray(value)) raw = value;
	else if (typeof value === 'string') raw = multiple ? value.split(',') : [value];
	else if (typeof value === 'number') raw = [value];
	else raw = [];
	const keys: string[] = [];
	for (const item of raw) {
		const key = str(item).trim();
		if (key && !keys.includes(key)) keys.push(key);
	}
	return multiple ? keys : keys.slice(0, 1);
}

/** What a relation field stores for a list of keys: a list, or one key or `null`. */
export function relationValue(keys: string[], multiple: boolean): string[] | string | null {
	return multiple ? [...keys] : (keys[0] ?? null);
}

/** Move the key at `from` to `to`, returning a new list (drag and drop). */
export function moveKey(keys: string[], from: number, to: number): string[] {
	if (from === to || from < 0 || from >= keys.length || to < 0 || to >= keys.length) return keys;
	const next = [...keys];
	const [moved] = next.splice(from, 1);
	next.splice(to, 0, moved);
	return next;
}

/**
 * Whether a relation picker chooses from fixed options (the account groups
 * field) instead of searching the target directory: whenever the field
 * carries an `options` list, even an empty one (a site without groups), so
 * it never asks Flex Objects, which may not be installed.
 */
export function isFixedOptions(options: unknown): boolean {
	return Array.isArray(options);
}

/** The chips to draw: the first `max`, and how many more there are. */
export function visibleChips(keys: string[], max = 100): { shown: string[]; more: number } {
	return keys.length > max ? { shown: keys.slice(0, max), more: keys.length - max } : { shown: keys, more: 0 };
}

// ── Server data ──────────────────────────────────────────────────────────

function readStub(raw: unknown): FlexRelatedStub | null {
	if (!isRecord(raw)) return null;
	const key = str(raw.key).trim();
	if (!key) return null;
	const stub: FlexRelatedStub = { key };
	if (typeof raw.label === 'string' && raw.label.trim() !== '') stub.label = raw.label;
	if (raw.missing === true) stub.missing = true;
	if (isRecord(raw.object)) stub.object = raw.object;
	return stub;
}

/**
 * An object's `__related`, each field as a list of stubs. Anything that isn't
 * a stub (or a list of them) is dropped; `null` when there is nothing.
 */
export function normalizeRelated(raw: unknown): FlexRelatedMap | null {
	if (!isRecord(raw)) return null;
	const out: FlexRelatedMap = {};
	for (const [field, value] of Object.entries(raw)) {
		const list = Array.isArray(value) ? value : value === null ? [] : [value];
		const stubs = list.map(readStub).filter((s): s is FlexRelatedStub => s !== null);
		if (stubs.length > 0 || Array.isArray(value) || value === null) out[field] = stubs;
	}
	return Object.keys(out).length > 0 ? out : null;
}

/** What a list of stubs tells about each key's label, for a picker's cache. */
export function stubLabels(stubs: FlexRelatedStub[] | undefined): Record<string, { label?: string; missing?: boolean }> {
	const out: Record<string, { label?: string; missing?: boolean }> = {};
	for (const stub of stubs ?? []) out[stub.key] = { label: stub.label, missing: stub.missing };
	return out;
}

/**
 * Labels for keys looked up with `GET /flex-objects/{to}?keys=…`: each row's
 * `__label` (its key when the server sends none), and every asked key that
 * didn't come back marked missing.
 */
export function labelsFromRows(rows: Array<Record<string, unknown>>, asked: string[]): Record<string, { label?: string; missing?: boolean }> {
	const out: Record<string, { label?: string; missing?: boolean }> = {};
	for (const row of rows) {
		const key = str(row.key);
		if (!key) continue;
		const label = typeof row.__label === 'string' && row.__label.trim() !== '' ? row.__label : undefined;
		out[key] = { label };
	}
	for (const key of asked) {
		if (!(key in out)) out[key] = { missing: true };
	}
	return out;
}

function readCan<K extends string>(raw: unknown, names: readonly K[]): Record<K, boolean> {
	const out = {} as Record<K, boolean>;
	for (const name of names) out[name] = isRecord(raw) && raw[name] === true;
	return out;
}

function readPanel(raw: unknown): FlexRelationPanel | null {
	if (!isRecord(raw) || !isRecord(raw.relation)) return null;
	const rel = raw.relation;
	const type = str(rel.type);
	const foreignKey = str(rel.foreign_key);
	if (!type || !foreignKey) return null;
	return {
		...raw,
		enabled: raw.enabled !== false,
		relation: {
			...(rel as Record<string, unknown>),
			type,
			local_key: str(rel.local_key) || 'key',
			foreign_key: foreignKey,
		},
		fields: isRecord(raw.fields) ? raw.fields : {},
	} as FlexRelationPanel;
}

/**
 * The metadata `relations` block. `null` when the server sends none, which is
 * how a 1.4.x or phase 1 server is told apart from a directory with no
 * relations (`{ forward: [], inverse: [] }`).
 */
export function normalizeRelations(raw: unknown): FlexRelationsInfo | null {
	if (!isRecord(raw)) return null;
	const forward: FlexForwardRelation[] = [];
	for (const entry of Array.isArray(raw.forward) ? raw.forward : []) {
		if (!isRecord(entry)) continue;
		const name = str(entry.name);
		const to = str(entry.to);
		if (!name || !to) continue;
		forward.push({
			name,
			to,
			to_title: str(entry.to_title) || to,
			multiple: entry.multiple === true,
			on_delete: str(entry.on_delete) || 'restrict',
			inverse: typeof entry.inverse === 'string' && entry.inverse ? entry.inverse : null,
			can: readCan(entry.can, ['list', 'read', 'create'] as const),
		});
	}
	const inverse: FlexInverseRelation[] = [];
	for (const entry of Array.isArray(raw.inverse) ? raw.inverse : []) {
		if (!isRecord(entry)) continue;
		const name = str(entry.name);
		const from = str(entry.from);
		const field = str(entry.field);
		if (!name || !from || !field) continue;
		inverse.push({
			name,
			from,
			from_title: str(entry.from_title) || from,
			field,
			multiple: entry.multiple === true,
			on_delete: str(entry.on_delete) || 'restrict',
			can: readCan(entry.can, ['list', 'create'] as const),
			panel: readPanel(entry.panel),
			...(str(entry.field_label) ? { field_label: str(entry.field_label) } : {}),
		});
	}
	return { forward, inverse };
}

/**
 * The title of each related panel, by inverse name. A source directory with
 * one relation to this one is named plainly ("Books"); one with several gets
 * the field's label as well ("Books (Author)", "Books (Translator)"), so the
 * panels can be told apart. `fieldLabel` names the field (its blueprint
 * label when known); `t` is `i18n.t`.
 */
export function inversePanelTitles(
	inverse: FlexInverseRelation[],
	fieldLabel: (rel: FlexInverseRelation) => string,
	t: RelationTranslate,
): Record<string, string> {
	const perSource = new Map<string, number>();
	for (const rel of inverse) perSource.set(rel.from, (perSource.get(rel.from) ?? 0) + 1);
	const titles: Record<string, string> = {};
	for (const rel of inverse) {
		titles[rel.name] = (perSource.get(rel.from) ?? 0) > 1
			? t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.PANEL_TITLE_FIELD', { title: rel.from_title, field: fieldLabel(rel) || humanizeField(rel.field) })
			: rel.from_title;
	}
	return titles;
}

/** Source directories with more than one relation to this one: their panels need the field label in the title. */
export function sharedInverseSources(inverse: FlexInverseRelation[]): string[] {
	const seen = new Set<string>();
	const shared = new Set<string>();
	for (const rel of inverse) {
		if (seen.has(rel.from)) shared.add(rel.from);
		seen.add(rel.from);
	}
	return [...shared];
}

/** The relation behind a field of this directory, from `relations.forward` or the field's own `relation`. */
export function forwardRelationFor(
	name: string,
	relations: FlexRelationsInfo | null | undefined,
	fields?: Array<{ name: string; relation?: unknown }> | null,
): { to: string; multiple: boolean; can: FlexRelationCan | null } | null {
	const fwd = relations?.forward.find((r) => r.name === name);
	if (fwd) return { to: fwd.to, multiple: fwd.multiple, can: fwd.can };
	const info = fields?.find((f) => f.name === name)?.relation;
	if (isRecord(info) && str(info.to)) return { to: str(info.to), multiple: info.multiple === true, can: null };
	return null;
}

// ── Deletes ──────────────────────────────────────────────────────────────

function readItems(raw: unknown): FlexRelatedItem[] {
	if (!Array.isArray(raw)) return [];
	const items: FlexRelatedItem[] = [];
	for (const entry of raw) {
		if (!isRecord(entry)) continue;
		const key = str(entry.key).trim();
		if (!key) continue;
		items.push({ key, label: (typeof entry.label === 'string' && entry.label.trim()) || key });
	}
	return items.slice(0, 10);
}

function readBlocker(raw: unknown): FlexBlocker | null {
	if (!isRecord(raw)) return null;
	const type = str(raw.type);
	const relation = str(raw.relation) || type;
	if (!type && !relation) return null;
	const items = readItems(raw.items);
	return {
		relation,
		type: type || relation,
		field: str(raw.field),
		title: str(raw.title) || type || relation,
		count: Math.max(count(raw.count), items.length),
		items,
	};
}

/**
 * The blockers of a 409 `flex_restricted` answer: the problem body of a
 * single delete, or one failed key of a batch delete. `null` for anything else.
 */
export function readRestricted(body: unknown): { detail: string; blockers: FlexBlocker[] } | null {
	if (!isRecord(body) || body.code !== 'flex_restricted') return null;
	const blockers = (Array.isArray(body.blockers) ? body.blockers : [])
		.map(readBlocker)
		.filter((b): b is FlexBlocker => b !== null);
	return { detail: str(body.detail) || str(body.error), blockers };
}

/** A 409 `flex_delete_too_large` answer, with how many writes the delete needed (0 when not sent). */
export function readTooLarge(body: unknown): { detail: string; writes: number } | null {
	if (!isRecord(body) || body.code !== 'flex_delete_too_large') return null;
	return { detail: str(body.detail) || str(body.error), writes: count(body.writes ?? body.count) };
}

/** A 403 `flex_delete_forbidden` answer: the directories the caller would need more permission in. */
export function readForbidden(body: unknown): { detail: string; directories: Array<{ type: string; action: string; title: string }> } | null {
	if (!isRecord(body) || body.code !== 'flex_delete_forbidden') return null;
	const directories: Array<{ type: string; action: string; title: string }> = [];
	for (const entry of Array.isArray(body.directories) ? body.directories : []) {
		if (!isRecord(entry)) continue;
		const type = str(entry.type);
		if (!type) continue;
		directories.push({ type, action: str(entry.action) || 'update', title: str(entry.title) || type });
	}
	return { detail: str(body.detail) || str(body.error), directories };
}

/** A references answer, or `null` when the body isn't one. */
export function normalizeReferences(raw: unknown): FlexReferences | null {
	if (!isRecord(raw)) return null;
	const data = isRecord(raw.data) && 'relations' in raw.data ? raw.data : raw;
	if (!Array.isArray(data.relations)) return null;
	const relations: FlexReferences['relations'] = [];
	for (const entry of data.relations) {
		const blocker = readBlocker(entry);
		if (!blocker || !isRecord(entry)) continue;
		const fieldLabel = str(entry.field_label);
		relations.push({ ...blocker, on_delete: str(entry.on_delete) || 'restrict', ...(fieldLabel ? { field_label: fieldLabel } : {}) });
	}
	return { blocked: data.blocked === true, writes: count(data.writes), relations };
}

/** The relations that stop a delete, from a references answer. */
export function blockersFromReferences(refs: FlexReferences): FlexBlocker[] {
	return refs.relations
		.filter((r) => r.on_delete === 'restrict' && r.count > 0)
		.map(({ relation, type, field, title, count: n, items }) => ({ relation, type, field, title, count: n, items }));
}

/** `author` → `Author`, `header.main_author` → `Main author`. */
export function humanizeField(name: string): string {
	const last = name.split('.').pop() ?? name;
	const words = last.replace(/[_-]+/g, ' ').trim();
	return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

export type RelationTranslate = (key: string, params?: Record<string, string | number>) => string;

/**
 * What else a delete changes, one line per relation, for the confirmation:
 * "Also deletes 3 items in Reviews", "Clears Author on 2 items in Books".
 * With `hasTrash`, a cascade into a collection that has a trash reads
 * "Also moves 3 items in Reviews to the trash" (a delete outside a trash
 * still sends cascaded items to their own collection's trash). Leave it out
 * for a permanent delete, which skips every trash. Pass `i18n.t` as `t`.
 */
export function referencesLines(
	refs: FlexReferences | null,
	t: RelationTranslate,
	hasTrash?: (type: string) => boolean | null,
): string[] {
	if (!refs) return [];
	const lines: string[] = [];
	for (const rel of refs.relations) {
		if (rel.count <= 0) continue;
		if (rel.on_delete === 'cascade') {
			const params = { count: rel.count, title: rel.title };
			lines.push(
				hasTrash?.(rel.type) === true
					? t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.ALSO_TRASHES', params)
					: t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.ALSO_DELETES', params),
			);
		} else if (rel.on_delete === 'nullify') {
			lines.push(
				t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.CLEARS', {
					count: rel.count,
					title: rel.title,
					field: rel.field_label || humanizeField(rel.field || rel.relation),
				}),
			);
		}
	}
	return lines;
}

/**
 * Where an object of a directory is edited in Admin2. Accounts and groups
 * have their own screens; every other directory uses the generic editor.
 */
export function objectHref(type: string, key: string): string {
	const k = encodeURIComponent(key);
	if (type === 'user-accounts') return `/users/${k}`;
	if (type === 'user-groups') return `/users/groups/${k}`;
	return `/flex-objects/${encodeURIComponent(type)}/${k}`;
}

/** Directories with their own Admin2 screens, where the generic create link doesn't apply. */
export const DEDICATED_TYPES = new Set(['user-accounts', 'user-groups', 'pages']);

// ── Create links ─────────────────────────────────────────────────────────

const PREFILL_PARAM = /^prefill\[([^\]]+)\](\[\])?$/;

/** The create screen link that starts a new `from` object pointing at `key` through `field`. */
export function prefillHref(from: string, field: string, key: string): string {
	return `/flex-objects/${encodeURIComponent(from)}/new?prefill[${field}]=${encodeURIComponent(key)}`;
}

/**
 * The `prefill[field]=value` params of a create link, by field name. A field
 * named more than once (or as `prefill[field][]`) collects every value.
 */
export function parsePrefill(params: URLSearchParams): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	for (const [name, raw] of params.entries()) {
		const match = name.match(PREFILL_PARAM);
		if (!match || !FIELD_NAME.test(match[1])) continue;
		const value = raw.trim();
		if (!value) continue;
		const list = (out[match[1]] ??= []);
		if (!list.includes(value)) list.push(value);
	}
	return out;
}

function setAtPath(target: Record<string, unknown>, path: string, value: unknown): void {
	const parts = path.split('.');
	const last = parts.pop();
	if (!last) return;
	let node = target;
	for (const part of parts) {
		const existing = node[part];
		node[part] = isRecord(existing) ? { ...existing } : {};
		node = node[part] as Record<string, unknown>;
	}
	node[last] = value;
}

/**
 * Seed a create form with prefilled values. Only fields the form has are
 * written (`fieldFor` returns null for the rest); a field that holds several
 * values gets a list, any other field its first value.
 */
export function applyPrefill(
	data: Record<string, unknown>,
	prefill: Record<string, string[]>,
	fieldFor: (name: string) => { multiple: boolean } | null,
): Record<string, unknown> {
	const next: Record<string, unknown> = { ...data };
	for (const [name, values] of Object.entries(prefill)) {
		const field = fieldFor(name);
		if (!field || values.length === 0) continue;
		setAtPath(next, name, field.multiple ? [...values] : values[0]);
	}
	return next;
}

/** A form field by its (dotted) name, searched through every layout container. */
export function findFormField<F extends { name: string; type?: string; fields?: F[] }>(fields: F[] | undefined, name: string): F | null {
	for (const field of fields ?? []) {
		if (field.name === name && field.type !== 'section' && field.type !== 'tab' && field.type !== 'tabs') return field;
		// List rows hold their own values, not the object's.
		if (field.fields && field.type !== 'list') {
			const found = findFormField(field.fields, name);
			if (found) return found;
		}
	}
	return null;
}

/**
 * Strip the read-only keys the API adds to an object, so they never go back on
 * save. `_translations` is the stored overlay of a translatable collection: the
 * API never returns or accepts it, and a stray copy must never be sent back.
 */
export function withoutServerKeys<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
	const {
		key: _key,
		__meta: _meta,
		__label: _label,
		__related: _related,
		__media: _media,
		__detail: _detail,
		_translations: _overlay,
		...rest
	} = obj;
	return rest;
}
