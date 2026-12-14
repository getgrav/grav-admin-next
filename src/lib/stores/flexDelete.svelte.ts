/**
 * Deleting Flex objects that other objects point at (Flex Objects 2.0
 * relations): the confirmation says what else the delete changes, and a
 * delete the server refuses opens a "Can't delete" dialog that lists what
 * still points at the object. The dialog is drawn once, by the root layout.
 *
 * Against a server without relations nothing here changes the old flow: no
 * references are asked for, and its errors are not ones this recognises.
 */
import { ApiRequestError } from '$lib/api/client';
import { deleteObject, getDirectoryMetadataCached, getReferences, type FlexDirectoryInfo } from '$lib/api/endpoints/flexObjects';
import { dialogs } from '$lib/stores/dialogs.svelte';
import { i18n } from '$lib/stores/i18n.svelte';
import { announceTrashed } from '$lib/stores/flexTrash.svelte';
import { readTrashSettings, trashReferencesLines, type TrashSettings } from '$lib/utils/flex-trash';
import { toast } from 'svelte-sonner';
import {
	blockersFromReferences,
	readForbidden,
	readRestricted,
	readTooLarge,
	referencesLines,
	type FlexBlocker,
} from '$lib/utils/flex-relations';

export interface FlexBlockedGroup {
	/** The object a group is about, in a bulk delete. */
	heading?: string;
	blockers: FlexBlocker[];
}

export interface FlexBlockedDialog {
	title: string;
	message: string;
	groups: FlexBlockedGroup[];
	/** Plain lines, for answers that aren't about blockers (missing permissions). */
	lines: string[];
}

let current = $state<FlexBlockedDialog | null>(null);

export const flexDeleteDialog = {
	get current() {
		return current;
	},
	show(dialog: FlexBlockedDialog) {
		current = dialog;
	},
	close() {
		current = null;
	},
};

function blockedDialog(label: string, detail: string, blockers: FlexBlocker[]): FlexBlockedDialog {
	return {
		title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.BLOCKED_TITLE', { label }),
		message: detail || i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.BLOCKED_MESSAGE'),
		groups: [{ blockers }],
		lines: [],
	};
}

/**
 * How a delete was confirmed: a plain delete (the directory has no trash),
 * to the trash, or permanently (the trash skipped). `false` when cancelled.
 */
export type FlexDeleteChoice = false | 'delete' | 'trash' | 'permanent';

/** A directory's trash settings from its metadata (kept a minute), `null` without a trash or on older servers. */
export async function trashSettingsOf(type: string): Promise<TrashSettings | null> {
	const meta = await getDirectoryMetadataCached(type);
	return readTrashSettings(meta?.trash);
}

/** The trash settings of a directory the caller already has metadata for. */
export function trashSettingsFrom(meta: FlexDirectoryInfo | null | undefined): TrashSettings | null {
	return readTrashSettings(meta?.trash);
}

/**
 * Ask before deleting one object. With `checkReferences` (the directory has
 * relations) the server says first what the delete changes: a delete that is
 * blocked opens the "Can't delete" dialog straight away, and the confirmation
 * lists what else is deleted or cleared.
 *
 * In a directory with a trash (Flex Objects 2.0) the confirmation offers
 * "Move to trash", says for how long it can be restored and which cascaded
 * items move too (or go for good, from a collection without a trash), and
 * keeps "Delete permanently" as a quieter second answer with its own
 * warning. `trash` is the directory's trash settings when the caller has
 * them; left out, they are looked up.
 */
export async function confirmFlexDelete(opts: {
	type: string;
	key: string;
	label?: string;
	checkReferences: boolean;
	title?: string;
	message?: string;
	/**
	 * A sentence put before the message of every step (plain, trash and
	 * permanent), for what the caller needs said whichever the collection
	 * uses: a translation view says the item goes in every language.
	 */
	note?: string;
	trash?: TrashSettings | null;
}): Promise<FlexDeleteChoice> {
	const label = opts.label || opts.key;
	const withNote = (message: string) => (opts.note ? `${opts.note} ${message}` : message);
	let refs: Awaited<ReturnType<typeof getReferences>> = null;
	if (opts.checkReferences) {
		try {
			refs = await getReferences(opts.type, opts.key);
			if (refs?.blocked) {
				flexDeleteDialog.show(blockedDialog(label, '', blockersFromReferences(refs)));
				return false;
			}
		} catch {
			// The check is a courtesy: the delete itself is checked by the server again.
		}
	}
	// For a permanent delete, which skips every trash.
	const plainLines = referencesLines(refs, i18n.t);

	let trash = opts.trash;
	if (trash === undefined) {
		try {
			trash = await trashSettingsOf(opts.type);
		} catch {
			trash = null;
		}
	}

	if (!trash?.enabled) {
		// Cascaded items still go to their own collection's trash when it has one.
		const ok = await dialogs.confirm({
			title: opts.title ?? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DELETE_OBJECT'),
			message: withNote(opts.message ?? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DELETE_CONFIRM')),
			items: referencesLines(refs, i18n.t, await cascadeTrash(refs)),
			confirmLabel: i18n.t('ADMIN_NEXT.DELETE'),
			cancelLabel: i18n.t('ADMIN_NEXT.CANCEL'),
			variant: 'destructive',
		});
		return ok ? 'delete' : false;
	}

	const trashLines = trashReferencesLines(refs, await cascadeTrash(refs), i18n);
	const choice = await dialogs.choose({
		title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVE_TITLE', { label }),
		message: withNote(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVE_MESSAGE', { days: trash.days })),
		items: trashLines,
		confirmLabel: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVE_TO_TRASH'),
		cancelLabel: i18n.t('ADMIN_NEXT.CANCEL'),
		secondaryLabel: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETE_PERMANENTLY'),
		variant: 'trash',
	});
	if (choice === 'confirm') return 'trash';
	if (choice !== 'secondary') return false;
	return (await confirmPermanentDelete({ title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PERMANENT_TITLE', { label }), items: plainLines, note: opts.note })) ? 'permanent' : false;
}

/** The second step of "Delete permanently": a destructive confirmation that says the trash is skipped. */
export function confirmPermanentDelete(opts: { title: string; items?: string[]; note?: string }): Promise<boolean> {
	const message = i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PERMANENT_MESSAGE');
	return dialogs.confirm({
		title: opts.title,
		message: opts.note ? `${opts.note} ${message}` : message,
		items: opts.items ?? [],
		confirmLabel: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETE_PERMANENTLY'),
		cancelLabel: i18n.t('ADMIN_NEXT.CANCEL'),
		variant: 'destructive',
	});
}

/** Whether each collection a delete cascades into has a trash (`null` when unknown). */
async function cascadeTrash(refs: Awaited<ReturnType<typeof getReferences>>): Promise<(type: string) => boolean | null> {
	const known = new Map<string, boolean | null>();
	const types = [...new Set((refs?.relations ?? []).filter((r) => r.on_delete === 'cascade' && r.count > 0).map((r) => r.type))];
	await Promise.all(
		types.map(async (type) => {
			const meta = await getDirectoryMetadataCached(type).catch(() => null);
			known.set(type, meta ? readTrashSettings(meta.trash) !== null : null);
		}),
	);
	return (type) => known.get(type) ?? null;
}

/**
 * Delete one object the way `confirmFlexDelete()` was answered, then say so:
 * "Moved … to the trash" with Undo, or the plain "deleted" toast. Errors are
 * the caller's to explain (`explainDeleteError()`).
 *
 * Only a move to the trash offers Undo: a plain delete in a collection
 * without a trash can still answer with a trash entry when it cascaded into
 * one, and that entry belongs to the other collection. Undo needs `create`
 * (`canRestore`, looked up from the metadata when left out).
 */
export async function deleteFlexObject(
	type: string,
	key: string,
	label: string,
	choice: Exclude<FlexDeleteChoice, false>,
	opts: { canRestore?: boolean } = {},
): Promise<void> {
	const entry = await deleteObject(type, key, { permanent: choice === 'permanent' });
	if (entry && choice === 'trash') {
		const canRestore = opts.canRestore ?? (await getDirectoryMetadataCached(type))?.can?.create !== false;
		announceTrashed({ type, entries: [entry], label, canRestore, message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVED', { label }) });
	} else {
		toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OBJECT_DELETED'));
	}
}

/**
 * Explain a failed delete when it is one of the relation answers: blocked
 * (409 `flex_restricted`), too large (409 `flex_delete_too_large`) or missing
 * permissions in other directories (403 `flex_delete_forbidden`). True when
 * a dialog now explains it; false leaves the error to the caller.
 */
export function explainDeleteError(err: unknown, label: string): boolean {
	if (!(err instanceof ApiRequestError)) return false;
	const body: unknown = err.error;
	const restricted = readRestricted(body);
	if (restricted) {
		flexDeleteDialog.show(blockedDialog(label, restricted.detail, restricted.blockers));
		return true;
	}
	const tooLarge = readTooLarge(body);
	if (tooLarge) {
		flexDeleteDialog.show({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.BLOCKED_TITLE', { label }),
			message: tooLarge.writes > 0
				? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.TOO_LARGE', { count: tooLarge.writes })
				: tooLarge.detail || i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.TOO_LARGE_PLAIN'),
			groups: [],
			lines: [],
		});
		return true;
	}
	const forbidden = readForbidden(body);
	if (forbidden) {
		flexDeleteDialog.show({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.BLOCKED_TITLE', { label }),
			message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.FORBIDDEN_MESSAGE'),
			groups: [],
			lines: forbidden.directories.map((d) =>
				i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.FORBIDDEN_DIRECTORY', { action: d.action, title: d.title }),
			),
		});
		return true;
	}
	return false;
}

/**
 * The keys of a batch delete that relations blocked, as the groups of the
 * "Can't delete" dialog. Empty when none were blocked that way.
 */
export function blockedBatchGroups(
	results: Array<{ key: string; ok: boolean; code?: string; error?: string; blockers?: unknown }>,
	labelFor: (key: string) => string,
): FlexBlockedGroup[] {
	const groups: FlexBlockedGroup[] = [];
	for (const result of results) {
		if (result.ok) continue;
		const restricted = readRestricted(result);
		if (restricted) groups.push({ heading: labelFor(result.key), blockers: restricted.blockers });
	}
	return groups;
}

/** Open the "Can't delete" dialog for the blocked keys of a bulk delete. */
export function showBlockedBatch(groups: FlexBlockedGroup[]): void {
	flexDeleteDialog.show({
		title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.BLOCKED_BATCH_TITLE', { count: groups.length }),
		message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.BLOCKED_BATCH_MESSAGE'),
		groups,
		lines: [],
	});
}
