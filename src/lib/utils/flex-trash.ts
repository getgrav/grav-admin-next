/**
 * Trash (Flex Objects 2.0): reading the server's trash answers and building
 * the lines Admin2 shows for them. Directories with `trash` on move deleted
 * objects to a trash on disk, in batches (an object and everything its delete
 * cascaded to), and restore brings a batch back and puts back the references
 * the delete cleared.
 *
 * Everything here is pure, so it can be unit tested; pass the `i18n` store
 * where a translator is asked for.
 * Older servers send no `trash` block at all, which `readTrashSettings()`
 * answers with `null`, and nothing trash related shows then.
 */
import type { FlexReferences } from './flex-relations';

export type TrashTranslate = (key: string, params?: Record<string, string | number>) => string;

/** The translator: pass the `i18n` store (anything with a `t`). */
export interface TrashI18n {
	t: TrashTranslate;
}

/** The metadata `trash` block: `count` only for callers who may delete. */
export interface TrashSettings {
	enabled: boolean;
	days: number;
	count?: number;
}

export interface TrashRef {
	type: string;
	key: string;
	label?: string;
}

/** One row of `GET /flex-objects/{type}/trash`. */
export interface TrashItem {
	id: string;
	key: string;
	label: string;
	deleted_at: number;
	deleted_by: string | null;
	batch: string;
	root: boolean;
	depth: number;
	batch_size: number;
	batch_root: { type: string; key: string; label: string };
	media: boolean;
}

export interface TrashBatchEntry {
	id: string;
	type: string;
	key: string;
	label: string;
	root: boolean;
	depth: number;
}

export interface TrashNullified {
	type: string;
	key: string;
	relation: string;
	removed: string[];
}

/** `GET /flex-objects/{type}/trash/{id}`. */
export interface TrashDetail extends TrashItem {
	/** The stored data as the caller may read it, with `__label`. */
	object: Record<string, unknown>;
	/** The batch in restore order, from collections the caller may list. */
	batch_entries: TrashBatchEntry[];
	/** Entries of the batch in collections the caller may not list. */
	batch_hidden: number;
	nullified: TrashNullified[];
	lost: TrashRef[];
}

export type TrashSkipReason = 'changed' | 'missing' | 'forbidden' | 'failed';

/** `POST /flex-objects/{type}/trash/{id}/restore`. */
export interface TrashRestoreResult {
	restored: TrashRef[];
	relinked: Array<TrashRef & { relation: string }>;
	skipped: Array<TrashRef & { relation: string; reason: TrashSkipReason | string }>;
	dangling: Array<TrashRef & { relation: string; keys: string[] }>;
	lost: TrashRef[];
}

export const TRASH_CODES = {
	conflict: 'flex_trash_conflict',
	dangling: 'flex_trash_dangling',
	unavailable: 'flex_trash_unavailable',
	forbidden: 'flex_trash_forbidden',
	failed: 'flex_trash_restore_failed',
	migrating: 'flex_storage_migrating',
} as const;

/** A refused trash action, read from its problem body. */
export interface TrashRefusal {
	code: string;
	status: number;
	detail: string;
	conflicts: TrashRef[];
	missing: Array<TrashRef & { relation: string }>;
	types: string[];
	restored: TrashRef[];
}

/** `author` → `Author` (as `humanizeField()` in flex-relations; copied so this file has no runtime imports). */
function humanizeField(name: string): string {
	const last = name.split('.').pop() ?? name;
	const words = last.replace(/[_-]+/g, ' ').trim();
	return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
	return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function int(value: unknown, fallback = 0): number {
	const n = typeof value === 'number' ? value : Number.parseInt(str(value), 10);
	return Number.isFinite(n) ? Math.floor(n) : fallback;
}

function strings(value: unknown): string[] {
	return Array.isArray(value) ? value.map(str).filter((s) => s !== '') : [];
}

function ref(raw: unknown): TrashRef | null {
	if (!isRecord(raw)) return null;
	const type = str(raw.type);
	const key = str(raw.key);
	if (!type || !key) return null;
	const label = str(raw.label);
	return label ? { type, key, label } : { type, key };
}

function refs(raw: unknown): TrashRef[] {
	return (Array.isArray(raw) ? raw : []).map(ref).filter((r): r is TrashRef => r !== null);
}

function withRelation<T extends object>(raw: unknown, extra: (r: Record<string, unknown>) => T): Array<TrashRef & { relation: string } & T> {
	const out: Array<TrashRef & { relation: string } & T> = [];
	for (const entry of Array.isArray(raw) ? raw : []) {
		const base = ref(entry);
		if (!base || !isRecord(entry)) continue;
		out.push({ ...base, relation: str(entry.relation), ...extra(entry) });
	}
	return out;
}

/**
 * The metadata `trash` block, or `null` when the server sends none (Flex
 * Objects 1.4.x or a server without the trash) or it is off.
 */
export function readTrashSettings(raw: unknown): TrashSettings | null {
	if (!isRecord(raw) || raw.enabled !== true) return null;
	const out: TrashSettings = { enabled: true, days: Math.max(0, int(raw.days, 30)) };
	if (raw.count !== undefined && raw.count !== null) out.count = Math.max(0, int(raw.count));
	return out;
}

export function readTrashItem(raw: unknown): TrashItem | null {
	if (!isRecord(raw)) return null;
	const id = str(raw.id);
	const key = str(raw.key);
	if (!id || !key) return null;
	const root = isRecord(raw.batch_root) ? raw.batch_root : {};
	return {
		id,
		key,
		label: str(raw.label) || key,
		deleted_at: int(raw.deleted_at),
		deleted_by: str(raw.deleted_by) || null,
		batch: str(raw.batch),
		root: raw.root === true,
		depth: Math.max(0, int(raw.depth)),
		batch_size: Math.max(1, int(raw.batch_size, 1)),
		batch_root: { type: str(root.type), key: str(root.key) || key, label: str(root.label) || str(root.key) || key },
		media: raw.media === true,
	};
}

export function readTrashDetail(raw: unknown): TrashDetail | null {
	const item = readTrashItem(raw);
	if (!item || !isRecord(raw)) return null;
	const batch: TrashBatchEntry[] = [];
	for (const entry of Array.isArray(raw.batch_entries) ? raw.batch_entries : []) {
		const base = ref(entry);
		if (!base || !isRecord(entry) || !str(entry.id)) continue;
		batch.push({ id: str(entry.id), type: base.type, key: base.key, label: base.label ?? base.key, root: entry.root === true, depth: Math.max(0, int(entry.depth)) });
	}
	const nullified: TrashNullified[] = [];
	for (const entry of Array.isArray(raw.nullified) ? raw.nullified : []) {
		const base = ref(entry);
		if (!base || !isRecord(entry)) continue;
		nullified.push({ type: base.type, key: base.key, relation: str(entry.relation), removed: strings(entry.removed) });
	}
	return {
		...item,
		object: isRecord(raw.object) ? raw.object : {},
		batch_entries: batch,
		batch_hidden: Math.max(0, int(raw.batch_hidden)),
		nullified,
		lost: refs(raw.lost),
	};
}

export function readRestoreResult(raw: unknown): TrashRestoreResult {
	const data = isRecord(raw) ? raw : {};
	return {
		restored: refs(data.restored),
		relinked: withRelation(data.relinked, () => ({})),
		skipped: withRelation(data.skipped, (e) => ({ reason: str(e.reason) || 'failed' })),
		dangling: withRelation(data.dangling, (e) => ({ keys: strings(e.keys) })),
		lost: refs(data.lost),
	};
}

/**
 * A refused trash action (the codes in `TRASH_CODES`), or `null` for any
 * other error, which the caller reports as it would any failed request.
 */
export function readTrashRefusal(body: unknown): TrashRefusal | null {
	if (!isRecord(body)) return null;
	const code = str(body.code);
	if (!(Object.values(TRASH_CODES) as string[]).includes(code)) return null;
	return {
		code,
		status: int(body.status),
		detail: str(body.detail),
		conflicts: refs(body.conflicts),
		missing: withRelation(body.missing, () => ({})),
		types: strings(body.types),
		restored: refs(body.restored),
	};
}

/** When an entry is purged by retention (ms), or `null` when the trash keeps entries until it is emptied. */
export function expiresAt(deletedAt: number, days: number): number | null {
	if (days <= 0 || deletedAt <= 0) return null;
	return (deletedAt + days * 86400) * 1000;
}

/** Items grouped by collection, in the order each collection first appears. */
export function groupByType<T extends { type: string }>(items: T[]): Array<{ type: string; items: T[] }> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const list = groups.get(item.type);
		if (list) list.push(item);
		else groups.set(item.type, [item]);
	}
	return [...groups].map(([type, list]) => ({ type, items: list }));
}

/** Cleared references grouped by collection and field, for "puts back Genres on 3 items in Books". */
export function relinkGroups(nullified: TrashNullified[]): Array<{ type: string; relation: string; items: TrashNullified[] }> {
	const groups = new Map<string, { type: string; relation: string; items: TrashNullified[] }>();
	for (const n of nullified) {
		const id = `${n.type}\u0000${n.relation}`;
		const group = groups.get(id);
		if (group) group.items.push(n);
		else groups.set(id, { type: n.type, relation: n.relation, items: [n] });
	}
	return [...groups.values()];
}

/**
 * What else a delete does, worded for a collection with a trash: cascades
 * into a collection with a trash move to the trash too; cascades into one
 * without a trash are deleted for good. `hasTrash` answers `null` when it
 * doesn't know, which reads as "moves to the trash" (the batch records them
 * either way, as moved or lost).
 */
export function trashReferencesLines(
	refs: FlexReferences | null,
	hasTrash: (type: string) => boolean | null,
	i18n: TrashI18n,
): string[] {
	if (!refs) return [];
	const lines: string[] = [];
	for (const rel of refs.relations) {
		if (rel.count <= 0) continue;
		if (rel.on_delete === 'cascade') {
			const params = { count: rel.count, title: rel.title };
			lines.push(
				hasTrash(rel.type) === false
					? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.ALSO_DELETES_FOREVER', params)
					: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.ALSO_TRASHES', params),
			);
		} else if (rel.on_delete === 'nullify') {
			lines.push(
				i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.CLEARS', {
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
 * What a restore brings back, one line per collection, for the restore
 * confirmation: the items of the batch, the references it puts back and
 * what can't come back. `titleOf` names a collection.
 */
export function restoreLines(detail: TrashDetail, titleOf: (type: string) => string, i18n: TrashI18n): string[] {
	const lines: string[] = [];
	for (const group of groupByType(detail.batch_entries)) {
		const title = titleOf(group.type);
		if (group.items.length === 1) {
			lines.push(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_ITEM', { label: group.items[0].label, title }));
		} else {
			lines.push(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_ITEMS', { count: group.items.length, title }));
		}
	}
	if (detail.batch_hidden > 0) {
		lines.push(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.HIDDEN', { count: detail.batch_hidden }));
	}
	for (const group of relinkGroups(detail.nullified)) {
		lines.push(
			i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RELINK_ITEM', {
				count: group.items.length,
				field: humanizeField(group.relation),
				title: titleOf(group.type),
			}),
		);
	}
	for (const group of groupByType(detail.lost)) {
		lines.push(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.LOST_ITEM', { count: group.items.length, title: titleOf(group.type) }));
	}
	return lines;
}

/** Whether restoring does more than bring back this one item, so it asks first. */
export function restoreNeedsConfirm(detail: TrashDetail): boolean {
	return detail.batch_size > 1 || detail.nullified.length > 0 || detail.lost.length > 0;
}

/**
 * The file names a media field holds (`{ "path": { name } }` or a list),
 * for the read-only view of a trashed object, which has no previews.
 */
export function mediaNames(value: unknown): string[] {
	const files = Array.isArray(value) ? value : isRecord(value) ? Object.entries(value).map(([path, v]) => (isRecord(v) ? { name: v.name ?? path } : { name: path })) : [];
	const names: string[] = [];
	for (const file of files) {
		const name = isRecord(file) ? str(file.name) || str(file.path) : str(file);
		if (name) names.push(name.split('/').pop() ?? name);
	}
	return names;
}

/** The trash entries a batch delete put in the trash, one per batch. */
export function batchTrashEntries(results: Array<{ ok: boolean; trash?: unknown }>): string[] {
	const ids = new Set<string>();
	for (const r of results) {
		if (r.ok && typeof r.trash === 'string' && r.trash) ids.add(r.trash);
	}
	return [...ids];
}

/** The results of several restores (an Undo of a bulk delete restores one batch per item) as one. */
export function mergeRestoreResults(results: TrashRestoreResult[]): TrashRestoreResult {
	return {
		restored: results.flatMap((r) => r.restored),
		relinked: results.flatMap((r) => r.relinked),
		skipped: results.flatMap((r) => r.skipped),
		dangling: results.flatMap((r) => r.dangling),
		lost: results.flatMap((r) => r.lost),
	};
}

/**
 * The label of a key a nullified reference lost, from the batch's entries.
 * The key belongs to whatever the relation points at, which is not always the
 * entry's own collection (a cascade two levels down clears references to the
 * middle collection), so an entry of `preferType` wins, then the only entry
 * with that key. `null` when no entry or more than one other entry has it.
 */
export function removedLabel(entries: Array<{ type: string; key: string; label: string }>, key: string, preferType: string): string | null {
	const matches = entries.filter((e) => e.key === key);
	const preferred = matches.find((e) => e.type === preferType);
	if (preferred) return preferred.label;
	return matches.length === 1 ? matches[0].label : null;
}
