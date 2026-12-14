<script lang="ts">
	import { setContext } from 'svelte';
	import type { Snippet } from 'svelte';
	import type { BlueprintField } from '$lib/api/endpoints/blueprints';
	import FieldRenderer from './FieldRenderer.svelte';
	import { fieldMatches } from '$lib/utils/field-filter';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { setFieldLock, setFieldLockNote, setFormReadonly, type FieldLock } from './readonly';

	interface Props {
		fields: BlueprintField[];
		data: Record<string, unknown>;
		onchange?: (path: string, value: unknown) => void;
		oncommit?: (path: string, value: unknown, oldValue?: unknown) => void;
		filter?: string;
		/** Field-path → error message, surfaced inline by each field. */
		errors?: Record<string, string>;
		/** Field name → a snippet drawn under that field (and its description), for a notice that needs more than a description line. */
		notices?: Record<string, Snippet>;
		/**
		 * Show the data without letting it be changed: every field's controls
		 * are disabled, while tabs, sections and list items still open
		 * (admin2#209). The caller should also ignore `onchange`.
		 */
		readonly?: boolean;
		/**
		 * Fields drawn read-only in an otherwise editable form, by full field
		 * name (a Flex translation locks the fields shared across languages).
		 * The caller should also ignore `onchange` for them.
		 */
		lockedField?: FieldLock;
		/**
		 * What the lock icon next to a locked field's label says on hover and
		 * to a screen reader. Without one the icon is decoration only (the
		 * disabled control already tells a screen reader it can't be changed).
		 */
		lockedNote?: string;
		/** Drawn under every field's description, given the field's name (a Flex translation's source value). */
		fieldNote?: Snippet<[string]>;
	}

	let { fields, data, onchange, oncommit, filter = '', errors = {}, notices = {}, readonly = false, lockedField, lockedNote, fieldNote }: Props = $props();

	setFormReadonly(() => readonly);
	setFieldLock(() => lockedField ?? null);
	setFieldLockNote(() => lockedNote ?? '');

	// Expose validation errors to every descendant field (FieldRenderer reads
	// this by field.name). Passing a getter keeps it reactive across updates.
	setContext('blueprintErrors', () => errors);
	// Same for the page's notices; FieldDescription draws them under their field.
	setContext('fieldNotices', () => notices);
	setContext('fieldNote', () => fieldNote ?? null);

	/**
	 * Normalize blueprint fields: adopt orphan siblings into bare sections.
	 *
	 * In Grav blueprints, a section with no `fields` followed by sibling
	 * fields is visually equivalent to a section containing those fields.
	 * This function collects orphan fields into the preceding bare section,
	 * stopping at the next section/fieldset boundary. Applied recursively.
	 */
	function normalizeFields(input: BlueprintField[]): BlueprintField[] {
		const sectionTypes = new Set(['section', 'fieldset']);
		const result: BlueprintField[] = [];

		let i = 0;
		while (i < input.length) {
			const field = input[i];

			// If this is a bare section (no fields), collect following siblings
			if (sectionTypes.has(field.type) && !field.fields?.length) {
				const adopted: BlueprintField[] = [];
				let j = i + 1;
				while (j < input.length && !sectionTypes.has(input[j].type)) {
					adopted.push(input[j]);
					j++;
				}
				if (adopted.length > 0) {
					result.push({ ...field, fields: normalizeFields(adopted) });
				} else {
					result.push(field);
				}
				i = j;
			} else {
				// Recurse into any field that has children
				if (field.fields?.length) {
					result.push({ ...field, fields: normalizeFields(field.fields) });
				} else {
					result.push(field);
				}
				i++;
			}
		}

		return result;
	}

	const normalizedFields = $derived(normalizeFields(fields));

	/**
	 * A filter that matches nothing used to leave the form blank, which reads
	 * as a screen that failed to load rather than as a search that found
	 * nothing. Say so instead, in the same words the Configuration page's Info
	 * tab uses.
	 *
	 * Only when every top-level field is filtered out: a field the renderer
	 * suppresses for its own reasons is not this component's business, and
	 * being cautious here means the message never appears over a form that does
	 * have something on it.
	 */
	const nothingMatches = $derived(
		filter.trim() !== '' &&
		!normalizedFields.some((field) => fieldMatches(field, filter, getValue(field.name)))
	);

	function getValue(path: string): unknown {
		const parts = path.split('.');
		let current: unknown = data;
		for (const part of parts) {
			if (current === null || current === undefined || typeof current !== 'object') return undefined;
			current = (current as Record<string, unknown>)[part];
		}
		return current;
	}

	function handleChange(path: string, value: unknown) {
		// Update nested path in data
		const parts = path.split('.');
		const newData = { ...data };
		let current: Record<string, unknown> = newData;

		for (let i = 0; i < parts.length - 1; i++) {
			if (!current[parts[i]] || typeof current[parts[i]] !== 'object') {
				current[parts[i]] = {};
			}
			current[parts[i]] = { ...(current[parts[i]] as Record<string, unknown>) };
			current = current[parts[i]] as Record<string, unknown>;
		}

		current[parts[parts.length - 1]] = value;

		// Notify parent
		onchange?.(path, value);
	}

	function handleCommit(path: string, value: unknown, oldValue?: unknown) {
		oncommit?.(path, value, oldValue);
	}
</script>

<!--
	A real <form>, even though nothing is ever submitted through it. Blueprints can
	declare password fields (SMTP credentials, account passwords, API tokens), and a
	password input outside a form is a field browsers and password managers cannot
	reason about — Chrome says so in the console, and managers mis-associate or skip
	it. Submission stays with the Save button; the handler below just stops the
	browser from ever navigating.
-->
<form class="space-y-4" onsubmit={(e) => e.preventDefault()}>
	{#each normalizedFields as field (field.name)}
		<FieldRenderer
			{field}
			value={getValue(field.name)}
			onchange={(val) => handleChange(field.name, val)}
			oncommit={oncommit ? (val: unknown, old?: unknown) => handleCommit(field.name, val, old) : undefined}
			{getValue}
			onFieldChange={handleChange}
			onFieldCommit={oncommit ? handleCommit : undefined}
			{filter}
		/>
	{/each}

	{#if nothingMatches}
		<div class="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
			{i18n.t('ADMIN_NEXT.CONFIG.NO_MATCHES_FOUND')}
		</div>
	{/if}
</form>
