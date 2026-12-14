import { getContext, setContext } from 'svelte';

/**
 * Read-only blueprint forms (admin2#209).
 *
 * A form opened for someone who may view but not change the data — a page
 * whose own permissions deny them `update` — is drawn with every control
 * disabled. BlueprintForm publishes the flag; fields that draw controls a
 * `<fieldset disabled>` can't reach (list add/remove/reorder, the toggleable
 * checkbox, rich editors) read it here.
 */
const KEY = 'blueprintReadonly';

/** Publish the read-only flag to every field below. Call during component init. */
export function setFormReadonly(get: () => boolean): void {
	setContext(KEY, get);
}

/**
 * The read-only flag as a getter, false outside a read-only form. Call during
 * component init and read the getter where it is used, so it stays reactive.
 */
export function formReadonly(): () => boolean {
	const get = getContext<(() => boolean) | undefined>(KEY);
	return get ?? (() => false);
}

/**
 * Some fields of an editable form drawn read-only: a translation of a Flex
 * object locks the fields shared across languages. BlueprintForm publishes a
 * predicate on the field; each data field asks it once and hands its answer
 * down as the read-only flag, so the fields inside it (list rows) follow
 * without being asked again. Layout fields (tabs, sections, columns) pass the
 * question on to their children.
 */
const LOCK_KEY = 'blueprintFieldLock';

export type FieldLock = (name: string) => boolean;

/** Publish the predicate (or null for none). Call during component init. */
export function setFieldLock(get: () => FieldLock | null): void {
	setContext(LOCK_KEY, get);
}

/** The predicate as a getter, null when no form above sets one. */
export function fieldLock(): () => FieldLock | null {
	const get = getContext<(() => FieldLock | null) | undefined>(LOCK_KEY);
	return get ?? (() => null);
}

/**
 * Field types that only lay out other fields. A lock is never asked about
 * them: they pass the question on to the fields inside.
 */
export const LAYOUT_FIELD_TYPES: ReadonlySet<string> = new Set([
	'tabs', 'tab', 'section', 'fieldset', 'columns', 'column', 'conditional', 'elements', 'element', 'spacer', 'display',
]);

/**
 * Whether a data field is locked by the form's predicate. Fields with no name
 * and layout fields never are.
 */
export function isFieldLocked(lock: FieldLock | null, field: { name?: string; type?: string }): boolean {
	return !!lock && !!field.name && !LAYOUT_FIELD_TYPES.has(field.type ?? '') && lock(field.name);
}

/**
 * What a locked field's lock icon says on hover and to a screen reader
 * ("Shared across languages" in a Flex translation). Published by BlueprintForm.
 */
const LOCK_NOTE_KEY = 'blueprintFieldLockNote';

export function setFieldLockNote(get: () => string): void {
	setContext(LOCK_NOTE_KEY, get);
}

export function fieldLockNote(): () => string {
	const get = getContext<(() => string) | undefined>(LOCK_NOTE_KEY);
	return get ?? (() => '');
}
