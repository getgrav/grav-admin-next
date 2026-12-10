/**
 * Restoring from a Flex directory's trash (Flex Objects 2.0), shared by the
 * trash page and the "Undo" of a delete toast: the restore itself, what it
 * did (a toast for a plain restore, a dialog when it re-linked, skipped or
 * couldn't bring something back), and every refusal explained. The outcome
 * dialog is drawn once, by the root layout.
 */
import { toast } from 'svelte-sonner';
import { ApiRequestError, api } from '$lib/api/client';
import { getTrashEntry, restoreTrash } from '$lib/api/endpoints/flexTrash';
import { getObjects, type FlexDirectoryInfo } from '$lib/api/endpoints/flexObjects';
import { i18n } from '$lib/stores/i18n.svelte';
import { invalidations } from '$lib/stores/invalidation.svelte';
import { labelsFromRows, objectHref } from '$lib/utils/flex-relations';
import { TRASH_CODES, groupByType, mergeRestoreResults, readTrashRefusal, type TrashRef, type TrashRestoreResult } from '$lib/utils/flex-trash';

export interface TrashOutcomeRow {
	label: string;
	detail?: string;
	/** Admin2 path of a live object (without the base). */
	href?: string;
}

export interface TrashOutcomeSection {
	title: string;
	tone: 'success' | 'info' | 'warning';
	rows: TrashOutcomeRow[];
}

export interface TrashOutcome {
	title: string;
	message: string;
	tone: 'success' | 'warning' | 'error';
	sections: TrashOutcomeSection[];
	/** A way forward offered beside Close, such as "Restore the whole batch". */
	action?: { label: string; run: () => void };
}

let current = $state<TrashOutcome | null>(null);

export const flexTrashDialog = {
	get current() {
		return current;
	},
	show(outcome: TrashOutcome) {
		current = outcome;
	},
	close() {
		current = null;
	},
};

// ── Collection titles ───────────────────────────────────────────────────

let titles = $state<Record<string, string>>({});
let titlesLoad: Promise<void> | null = null;
/** Whose titles were loaded (account and server); another one loads them again. */
let titlesScope = '';

// A collection added or renamed in the Builder, or plugins changed: load the titles again on next use.
for (const pattern of ['flex-objects:*:builder', 'flex-objects:*:create', 'plugins:*']) {
	invalidations.subscribe(pattern, () => {
		titlesLoad = null;
		api.clearShortCache('/flex-objects|');
	});
}

/** Load the collection titles, for "3 items in Reviews". Failure keeps the type names. */
export function loadTrashTitles(): Promise<void> {
	const scope = api.cacheScope();
	if (scope !== titlesScope) {
		titlesScope = scope;
		titlesLoad = null;
		titles = {};
	}
	titlesLoad ??= api
		.getCached<FlexDirectoryInfo[]>('/flex-objects')
		.then((list) => {
			const next: Record<string, string> = {};
			for (const dir of Array.isArray(list) ? list : []) if (dir?.type) next[dir.type] = dir.title || dir.type;
			titles = { ...titles, ...next };
		})
		.catch(() => {
			titlesLoad = null;
		});
	return titlesLoad;
}

/** A collection's title, or its type until the titles are loaded. */
export function trashTitleOf(type: string): string {
	return titles[type] ?? type;
}

/** Remember a title the caller already knows (the page's own directory). */
export function rememberTrashTitle(type: string, title: string): void {
	if (title && titles[type] !== title) titles = { ...titles, [type]: title };
}

// ── Outcomes ────────────────────────────────────────────────────────────

function refKey(ref: { type: string; key: string }): string {
	return `${ref.type}\u0000${ref.key}`;
}

function rowsOf(refs: TrashRef[], labels: Map<string, string>, live: boolean): TrashOutcomeRow[] {
	return refs.map((r) => ({
		label: r.label ?? labels.get(refKey(r)) ?? r.key,
		detail: trashTitleOf(r.type),
		...(live ? { href: objectHref(r.type, r.key) } : {}),
	}));
}

function titlesOf(types: string[]): string {
	return types.map(trashTitleOf).join(', ');
}

/** Look up the labels the server didn't send for the referrers a restore touched (one request per collection), so the dialog shows titles, not keys. */
async function fillLabels(refs: Array<{ type: string; key: string; label?: string }>, labels: Map<string, string>): Promise<void> {
	const wanted = new Map<string, Set<string>>();
	for (const r of refs) {
		if (r.label || labels.has(refKey(r))) continue;
		if (!wanted.has(r.type)) wanted.set(r.type, new Set());
		wanted.get(r.type)!.add(r.key);
	}
	await Promise.all(
		[...wanted].map(async ([t, keys]) => {
			const list = [...keys].slice(0, 100);
			try {
				const page = await getObjects(t, { keys: list, perPage: list.length });
				for (const [k, v] of Object.entries(labelsFromRows(page.objects, list))) {
					if (v.label) labels.set(`${t}\u0000${k}`, v.label);
				}
			} catch {
				/* keys stand in for labels */
			}
		}),
	);
}

/** The dialog for a restore that re-linked, skipped or couldn't bring back something, or `null` when a toast says it all. */
export function restoreOutcome(result: TrashRestoreResult, labels: Map<string, string>): TrashOutcome | null {
	const plain =
		result.relinked.length === 0 &&
		result.skipped.length === 0 &&
		result.dangling.length === 0 &&
		result.lost.length === 0;
	if (plain) return null;

	const sections: TrashOutcomeSection[] = [];
	if (result.restored.length > 0) {
		sections.push({ title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_RESTORED', { count: result.restored.length }), tone: 'success', rows: rowsOf(result.restored, labels, true) });
	}
	if (result.relinked.length > 0) {
		sections.push({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_RELINKED', { count: result.relinked.length }),
			tone: 'success',
			rows: result.relinked.map((r) => ({
				label: labels.get(refKey(r)) ?? r.key,
				detail: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FIELD_IN', { field: humanize(r.relation), title: trashTitleOf(r.type) }),
				href: objectHref(r.type, r.key),
			})),
		});
	}
	if (result.skipped.length > 0) {
		sections.push({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_SKIPPED', { count: result.skipped.length }),
			tone: 'warning',
			rows: result.skipped.map((r) => ({
				label: labels.get(refKey(r)) ?? r.key,
				detail: `${i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FIELD_IN', { field: humanize(r.relation), title: trashTitleOf(r.type) })}: ${i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.SKIPPED_REASON', { reason: r.reason })}`,
				...(r.reason === 'missing' ? {} : { href: objectHref(r.type, r.key) }),
			})),
		});
	}
	if (result.dangling.length > 0) {
		sections.push({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_DANGLING', { count: result.dangling.length }),
			tone: 'warning',
			rows: result.dangling.map((r) => ({
				label: labels.get(refKey(r)) ?? r.key,
				detail: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DANGLING_LINE', { field: humanize(r.relation), keys: r.keys.join(', ') }),
				href: objectHref(r.type, r.key),
			})),
		});
	}
	if (result.lost.length > 0) {
		sections.push({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_LOST', { count: result.lost.length }),
			tone: 'info',
			rows: groupByType(result.lost).map((g) => ({
				label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.LOST_ITEM', { count: g.items.length, title: trashTitleOf(g.type) }),
				detail: g.items.map((i) => i.key).join(', '),
			})),
		});
	}
	const warned = result.skipped.length > 0 || result.dangling.length > 0;
	return {
		title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_TITLE'),
		message: warned ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_MESSAGE_WARN') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_MESSAGE'),
		tone: warned ? 'warning' : 'success',
		sections,
	};
}

function humanize(name: string): string {
	const last = name.split('.').pop() ?? name;
	const words = last.replace(/[_-]+/g, ' ').trim();
	return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/**
 * Explain a failed trash action in the outcome dialog (or a toast for the
 * short answers). `retry` offers the way forward for a dangling entry
 * restore (the whole batch) and a restore that stopped partway.
 */
export function explainTrashError(
	err: unknown,
	ctx: { action: 'restore' | 'purge' | 'empty'; labels?: Map<string, string>; retryBatch?: () => void; retry?: () => void },
): void {
	const status = err instanceof ApiRequestError ? err.status : 0;
	const refusal = err instanceof ApiRequestError ? readTrashRefusal(err.error) : null;
	const labels = ctx.labels ?? new Map<string, string>();

	if (refusal?.code === TRASH_CODES.migrating) {
		toast.warning(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MIGRATING'));
		return;
	}
	if (refusal?.code === TRASH_CODES.conflict) {
		flexTrashDialog.show({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.CONFLICT_TITLE'),
			message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.CONFLICT_MESSAGE', { count: Math.max(1, refusal.conflicts.length) }),
			tone: 'warning',
			sections: [{ title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.CONFLICT_LIVE'), tone: 'warning', rows: rowsOf(refusal.conflicts, labels, true) }],
		});
		return;
	}
	if (refusal?.code === TRASH_CODES.dangling) {
		flexTrashDialog.show({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DANGLING_TITLE'),
			message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DANGLING_MESSAGE'),
			tone: 'warning',
			sections: [
				{
					title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DANGLING_MISSING'),
					tone: 'warning',
					rows: refusal.missing.map((m) => ({
						label: labels.get(refKey(m)) ?? m.key,
						detail: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FIELD_IN', { field: humanize(m.relation), title: trashTitleOf(m.type) }),
					})),
				},
			],
			...(ctx.retryBatch ? { action: { label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_BATCH_INSTEAD'), run: ctx.retryBatch } } : {}),
		});
		return;
	}
	if (refusal?.code === TRASH_CODES.unavailable) {
		flexTrashDialog.show({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.CANT_RESTORE'),
			message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.UNAVAILABLE_MESSAGE', { titles: titlesOf(refusal.types) }),
			tone: 'error',
			sections: [],
		});
		return;
	}
	if (refusal?.code === TRASH_CODES.forbidden) {
		const titlesText = titlesOf(refusal.types);
		flexTrashDialog.show({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FORBIDDEN_TITLE'),
			message: ctx.action === 'restore'
				? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FORBIDDEN_RESTORE', { titles: titlesText })
				: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FORBIDDEN_PURGE', { titles: titlesText }),
			tone: 'error',
			sections: [],
		});
		return;
	}
	if (refusal?.code === TRASH_CODES.failed) {
		flexTrashDialog.show({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FAILED_TITLE'),
			message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FAILED_MESSAGE', { count: refusal.restored.length }),
			tone: 'error',
			sections: refusal.restored.length > 0
				? [{ title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESULT_RESTORED', { count: refusal.restored.length }), tone: 'success', rows: rowsOf(refusal.restored, labels, true) }]
				: [],
			...(ctx.retry ? { action: { label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RETRY'), run: ctx.retry } } : {}),
		});
		return;
	}
	if (status === 404) {
		toast.warning(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.GONE'));
		return;
	}
	if (status === 403) {
		toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FORBIDDEN_TITLE'), { description: err instanceof Error ? err.message : '' });
		return;
	}
	const failed = ctx.action === 'restore' ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_FAILED') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PURGE_FAILED');
	toast.error(failed, { description: err instanceof Error ? err.message : '' });
}

/**
 * Restore an entry (its whole batch by default) and say what happened: a
 * toast with an Open link for a plain restore, the outcome dialog when it
 * re-linked, skipped or lost something, the refusal explained otherwise.
 * Answers the result, or `null` when it was refused.
 */
export async function restoreWithFeedback(opts: {
	type: string;
	id: string;
	scope?: 'batch' | 'entry';
	/** Label of the entry, for the toast. */
	label: string;
	/** Labels of the batch's objects and referrers, by `type\0key`, for the dialog. */
	labels?: Map<string, string>;
	/** Called once the restore went through, also when it happens later from a refusal's "Restore the whole batch" or "Retry". */
	onRestored?: (result: TrashRestoreResult) => void;
	/** Told when a restore starts and ends, including a later "Restore the whole batch" or "Retry", so the caller can hold other actions meanwhile. */
	onBusy?: (busy: boolean) => void;
}): Promise<TrashRestoreResult | null> {
	const scope = opts.scope ?? 'batch';
	const labels = opts.labels ?? new Map<string, string>();
	opts.onBusy?.(true);
	try {
		const result = await restoreTrash(opts.type, opts.id, scope);
		if (restoreOutcome(result, labels)) {
			// Only the rows the dialog shows (it lists 25 per section).
			await fillLabels([result.restored, result.relinked, result.skipped, result.dangling].flatMap((refs) => refs.slice(0, 25)), labels);
		}
		opts.onRestored?.(result);
		const outcome = restoreOutcome(result, labels);
		if (outcome) {
			flexTrashDialog.show(outcome);
		} else {
			const first = result.restored[0];
			const others = Math.max(0, result.restored.length - 1);
			const message = others > 0
				? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORED_WITH_OTHERS', { label: opts.label, count: others })
				: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORED_TOAST', { label: opts.label });
			toast.success(message, first
				? { action: { label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.OPEN_ITEM'), onClick: () => openObject(first) } }
				: undefined);
		}
		return result;
	} catch (err) {
		explainTrashError(err, {
			action: 'restore',
			labels,
			retryBatch: scope === 'entry' ? () => void restoreWithFeedback({ ...opts, scope: 'batch' }) : undefined,
			retry: () => void restoreWithFeedback(opts),
		});
		return null;
	} finally {
		opts.onBusy?.(false);
	}
}

let openHandler: ((href: string) => void) | null = null;

/** The layout hands over client-side navigation, so this store needs no SvelteKit import. */
export function setTrashNavigator(fn: (href: string) => void): void {
	openHandler = fn;
}

function openObject(ref: { type: string; key: string }): void {
	openHandler?.(objectHref(ref.type, ref.key));
}

/** Navigate to an outcome row's object. */
export function openTrashHref(href: string): void {
	flexTrashDialog.close();
	openHandler?.(href);
}

/**
 * The toast after a delete that went to the trash, with "Undo" restoring
 * those batches. `entries` are the trash entries the delete answered with.
 * Without `canRestore` (no `create` permission) the toast has no Undo.
 */
export function announceTrashed(opts: { type: string; entries: string[]; message: string; label: string; canRestore?: boolean }): void {
	if (opts.entries.length === 0 || opts.canRestore === false) {
		toast.success(opts.message);
		return;
	}
	// One Undo per toast: a second click while the first restore runs would only be refused.
	let started = false;
	toast.success(opts.message, {
		duration: 10000,
		action: {
			label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.UNDO'),
			onClick: () => {
				if (started) return;
				started = true;
				void undo(opts);
			},
		},
	});
}

async function undo(opts: { type: string; entries: string[]; label: string }): Promise<void> {
	await loadTrashTitles();
	if (opts.entries.length === 1) {
		// The entry names the batch's items, for a dialog about what came back.
		const labels = new Map<string, string>();
		try {
			const detail = await getTrashEntry(opts.type, opts.entries[0]);
			for (const e of detail.batch_entries) labels.set(refKey(e), e.label);
		} catch {
			/* keys stand in for labels */
		}
		await restoreWithFeedback({ type: opts.type, id: opts.entries[0], label: opts.label, labels });
		return;
	}
	// A bulk delete: one batch per deleted item. Restore them one by one and report once.
	const results: TrashRestoreResult[] = [];
	for (const id of opts.entries) {
		try {
			results.push(await restoreTrash(opts.type, id, 'batch'));
		} catch (err) {
			// A batch someone else restored or purged meanwhile is fine to skip.
			if (err instanceof ApiRequestError && err.status === 404) continue;
			// Say what already came back before why the rest didn't.
			const done = mergeRestoreResults(results).restored.length;
			if (done > 0) toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORED_COUNT', { count: done }));
			explainTrashError(err, { action: 'restore' });
			return;
		}
	}
	if (results.length === 0) {
		// Every batch was restored or purged elsewhere.
		toast.warning(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.GONE'));
		return;
	}
	const result = mergeRestoreResults(results);
	const labels = new Map<string, string>();
	if (restoreOutcome(result, labels)) {
		await fillLabels([result.restored, result.relinked, result.skipped, result.dangling].flatMap((refs) => refs.slice(0, 25)), labels);
		const outcome = restoreOutcome(result, labels);
		if (outcome) {
			flexTrashDialog.show(outcome);
			return;
		}
	}
	toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORED_COUNT', { count: result.restored.length }));
}
