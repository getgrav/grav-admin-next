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
import { getReferences } from '$lib/api/endpoints/flexObjects';
import { dialogs } from '$lib/stores/dialogs.svelte';
import { i18n } from '$lib/stores/i18n.svelte';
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
 * Ask before deleting one object. With `checkReferences` (the directory has
 * relations) the server says first what the delete changes: a delete that is
 * blocked opens the "Can't delete" dialog straight away, and the confirmation
 * lists what else is deleted or cleared. True when the user confirmed.
 */
export async function confirmFlexDelete(opts: {
	type: string;
	key: string;
	label?: string;
	checkReferences: boolean;
	title?: string;
	message?: string;
}): Promise<boolean> {
	const label = opts.label || opts.key;
	let items: string[] = [];
	if (opts.checkReferences) {
		try {
			const refs = await getReferences(opts.type, opts.key);
			if (refs?.blocked) {
				flexDeleteDialog.show(blockedDialog(label, '', blockersFromReferences(refs)));
				return false;
			}
			items = referencesLines(refs, i18n.t);
		} catch {
			// The check is a courtesy: the delete itself is checked by the server again.
		}
	}
	return dialogs.confirm({
		title: opts.title ?? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DELETE_OBJECT'),
		message: opts.message ?? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DELETE_CONFIRM'),
		items,
		confirmLabel: i18n.t('ADMIN_NEXT.DELETE'),
		cancelLabel: i18n.t('ADMIN_NEXT.CANCEL'),
		variant: 'destructive',
	});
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
