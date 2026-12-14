<script lang="ts">
	import type { BlueprintField } from '$lib/api/endpoints/blueprints';
	import { renderMarkdown, sanitizeHtml } from '$lib/utils/markdown';
	import TabsField from './fields/TabsField.svelte';
	import SectionField from './fields/SectionField.svelte';
	import SpacerField from './fields/SpacerField.svelte';
	import TextField from './fields/TextField.svelte';
	import PasswordBlueprintField from './fields/PasswordField.svelte';
	import TextareaField from './fields/TextareaField.svelte';
	import MarkdownField from './fields/MarkdownField.svelte';
	import SelectField from './fields/SelectField.svelte';
	import ToggleField from './fields/ToggleField.svelte';
	import RawField from './fields/RawField.svelte';
	import PagesField from './fields/PagesField.svelte';
	import ThemeSelectField from './fields/ThemeSelectField.svelte';
	import ArrayField from './fields/ArrayField.svelte';
	import DateFormatField from './fields/DateFormatField.svelte';
	import SelectizeField from './fields/SelectizeField.svelte';
	import ListField from './fields/ListField.svelte';
	import CronField from './fields/CronField.svelte';
	import MultilevelField from './fields/MultilevelField.svelte';
	import PageMediaField from './fields/PageMediaField.svelte';
	import DateTimeField from './fields/DateTimeField.svelte';
	import TaxonomyField from './fields/TaxonomyField.svelte';
	import FolderSlugField from './fields/FolderSlugField.svelte';
	import FilePickerField from './fields/FilePickerField.svelte';
	import MediaField from './fields/MediaField.svelte';
	import FileField from './fields/FileField.svelte';
	import ElementsField from './fields/ElementsField.svelte';
	import ConditionalField from './fields/ConditionalField.svelte';
	import FrontmatterField from './fields/FrontmatterField.svelte';
	import IconPickerField from './fields/IconPickerField.svelte';
	import PermissionsField from './fields/PermissionsField.svelte';
	import CronStatusField from './fields/CronStatusField.svelte';
	import WebhookStatusField from './fields/WebhookStatusField.svelte';
	import WebhookExamplesField from './fields/WebhookExamplesField.svelte';
	import CustomFieldWrapper from './fields/CustomFieldWrapper.svelte';
	import FieldOverrideIndicator from './FieldOverrideIndicator.svelte';
	import FieldLabel from './FieldLabel.svelte';
	import FieldHelp from './FieldHelp.svelte';
	import FieldDescription from './FieldDescription.svelte';
	import PageExistsField from './fields/PageExistsField.svelte';
	import ColorPickerField from './fields/ColorPickerField.svelte';
	import RelationField from './fields/RelationField.svelte';
	import { customFieldRegistry } from '$lib/stores/customFields.svelte';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { fieldMatches } from '$lib/utils/field-filter';
	import ToggleableCheckbox from './ToggleableCheckbox.svelte';
	import { isToggleOn, displayValue, toggleValue } from '$lib/utils/toggleable';
	import { numericConstraint, stepConstraint, toNumber, clampToRange } from '$lib/utils/field-constraints';
	import { auth } from '$lib/stores/auth.svelte';
	import { getContext } from 'svelte';
	import EditorLockNotice from '$lib/components/sync/EditorLockNotice.svelte';
	import { fieldLock, formReadonly, isFieldLocked, LAYOUT_FIELD_TYPES, setFieldLock, setFormReadonly } from './readonly';

	// Page editor publishes this when the peer writing the content uses a
	// different editor than the one we'd use — see sync/editorLock.ts for
	// why we can't safely cross-sync mixed editor types.
	type EditorLockState = { ownerType: string; ownerName: string } | null;
	const editorLockCtx = getContext<(() => EditorLockState) | undefined>('editorLock');
	const contentLock = $derived.by((): EditorLockState => editorLockCtx?.() ?? null);

	// A form the user may view but not change (admin2#209). Each leaf field's
	// controls sit in a disabled <fieldset>; fields that lay out other fields
	// are left alone so tabs, sections and list items still open, and their
	// children are wrapped one by one instead.
	const readonlyCtx = formReadonly();
	// Some fields of an editable form can be locked by name (a Flex
	// translation's shared fields). A data field answers once and hands the
	// answer down as the read-only flag; layout fields pass the question on.
	const lockCtx = fieldLock();

	// Resolve the user's preferred content editor if it's a registered custom field
	const preferredEditor = $derived.by(() => {
		const pref = auth.contentEditor || '';
		return (pref && pref !== 'default' && customFieldRegistry.has(pref)) ? pref : '';
	});

	interface Props {
		field: BlueprintField;
		value: unknown;
		onchange: (value: unknown) => void;
		oncommit?: (value: unknown, oldValue?: unknown) => void;
		getValue: (path: string) => unknown;
		onFieldChange: (path: string, value: unknown) => void;
		onFieldCommit?: (path: string, value: unknown, oldValue?: unknown) => void;
		filter?: string;
		/** When true, label/help are rendered externally (e.g. by SectionField) — skip internal label */
		externalLabel?: boolean;
		/** Id for the field's control, set by whoever draws the label column so its `<label for>` can reach the control. Only a `checkbox` takes one today. */
		controlId?: string;
		/** A list row's `selectunique` sub-field: the choices from the list's own `selectunique` set. */
		uniqueOptions?: Array<{ value: string; label: string }>;
		/** A list row's `selectunique` sub-field: the values the list's other rows already hold. */
		takenValues?: readonly unknown[];
	}

	let { field, value, onchange, oncommit, getValue, onFieldChange, onFieldCommit, filter = '', externalLabel = false, controlId, uniqueOptions, takenValues }: Props = $props();

	const isLayoutField = $derived(LAYOUT_FIELD_TYPES.has(field.type));
	const lockedHere = $derived(isFieldLocked(lockCtx(), field));
	const readOnly = $derived(readonlyCtx() || lockedHere);
	setFormReadonly(() => readOnly);
	setFieldLock(() => (isLayoutField ? lockCtx() : null));

	// Per-component-instance unique id used to scope browser radio groups so
	// radios inside list-field items don't collide across siblings. See
	// admin2 issue #13 — without this all radios with the same blueprint
	// `field.name` share one browser radio group, and selecting in item N
	// silently un-selects item M.
	const radioGroupId = $props.id();

	// --- Auto-save commit categorization ---
	// Blur-commit: fields where user types text — commit on focusout
	const blurCommitTypes = new Set([
		'text', 'email', 'url', 'tel', 'password', 'number',
		'date', 'time', 'month', 'week', 'color',
		'textarea', 'raw', 'folder-slug', 'frontmatter', 'codemirror',
		'markdown', 'editor', 'colorpicker', 'range',
	]);
	// Immediate-commit: fields where a single action completes the edit
	const immediateCommitTypes = new Set([
		'toggle', 'switch', 'select', 'selectunique', 'selectize', 'checkbox', 'checkboxes',
		'radio', 'datetime', 'dateformat',
		'filepicker', 'mediapicker', 'pagemediaselect', 'file', 'media',
		'pages', 'parents', 'taxonomy', 'cron', 'multilevel',
		'iconpicker', 'permissions', 'acl_picker', 'themeselect', 'relation',
	]);

	const isBlurCommit = $derived(blurCommitTypes.has(field.type));
	const isImmediateCommit = $derived(immediateCommitTypes.has(field.type));

	// For immediate-commit fields, fire oncommit BEFORE onchange
	// so auto-save can capture the old value via getValue before data mutates
	const committingOnchange = $derived(
		isImmediateCommit && oncommit
			? (val: unknown) => { oncommit(val); onchange(val); }
			: onchange
	);

	// For blur-commit fields, capture the value when focus enters (before typing)
	// so we can pass the correct old value to oncommit on focusout
	let blurOldValue = $state<unknown>(undefined);
	let hasBlurBaseline = $state(false);

	// Use i18n.tMaybe for all label translation
	const translateLabel = i18n.tMaybe;

	// Inline blueprint-validation error for this field (set by the save gate via
	// BlueprintForm's `blueprintErrors` context, keyed by field.name).
	const blueprintErrorsCtx = getContext<(() => Record<string, string>) | undefined>('blueprintErrors');
	const fieldError = $derived((blueprintErrorsCtx?.() ?? {})[field.name]);

	// Container types that manage their own layout
	const containerTypes = new Set(['section', 'fieldset', 'tabs', 'tab', 'columns', 'column', 'pagemedia', 'cronstatus', 'webhook-status', 'page-exists']);

	// Custom field types whose web component renders its own label — admin-next
	// must not also render the blueprint label or it doubles up (e.g. save-redirect's
	// "After Save…"). Classic admin still uses the blueprint label via the field
	// template, so this is admin-next-only and the YAML stays untouched.
	//
	// The suppression is a `selfLabeled` flag on the wrapper, NOT a stripped
	// `label` on the field: the web component still needs the label, already
	// translated server-side, to draw its own heading. Blanking it left the
	// component with nothing but its hardcoded English fallback, so the heading
	// stayed in English in every admin language
	// (trilbymedia/grav-plugin-flex-objects#236).
	const selfLabeledTypes = new Set(['save-redirect']);

	// Is this a leaf field whose chrome (label column, description) this
	// component owns, rather than a container that lays itself out?
	const isChromeLeaf = $derived(
		!externalLabel &&
		!containerTypes.has(field.type) &&
		!selfLabeledTypes.has(field.type) &&
		field.type !== 'spacer' &&
		field.type !== 'display' &&
		field.style !== 'vertical'
	);

	// Draw the left-hand label column? Mirrors admin-classic's field.html.twig:
	//   show_label = field.display_label is not same as(false)
	// `display_label: false` keeps the field but drops its whole label column.
	const showLabelColumn = $derived(
		field.display_label !== false && !!(field.label || field.help || field.sublabel)
	);

	// Should this field use the 2-column (label left, field right) layout?
	// A label-less field carrying a description claims it too, so the shared
	// chrome stays the one place a description is rendered.
	const useTwoColumn = $derived(isChromeLeaf && (showLabelColumn || !!field.description));

	// A checkbox whose label sits in that column gets an id, so the label can be
	// a real <label for> pointing at the box.
	const columnControlId = $derived(
		field.type === 'checkbox' && showLabelColumn ? `${radioGroupId}-control` : undefined
	);

	// What that label points at. A toggleable field's label flips its on/off
	// toggle, as admin-classic's `<label for="toggleable_…">` did (admin2#224);
	// any other field's label points at its own control, if it has one.
	const toggleId = $derived(field.toggleable && showLabelColumn ? `${radioGroupId}-toggle` : undefined);
	const labelTargetId = $derived(toggleId ?? columnControlId);

	// Fields suppressed in admin-next (handled by the UI directly)
	// - order fields: reordering is via drag-and-drop in listing views
	// - enabled: plugin enable/disable is in the toolbar, not the form
	const suppressedNames = new Set([
		'order_title', 'header.order_by', 'header.order_manual', 'enabled',
		'health_status', 'active_triggers',
		// Orphaned header for the suppressed `backupshistory` widget (the archive
		// list lives in Tools → Backups, not the config form).
		'history_title',
	]);
	// Sections whose title should be hidden (content still renders)
	const hideTitleSections = new Set(['status_title']);
	// `backupshistory` is an admin-classic display widget (lists/downloads
	// existing archives); it's not saved config and is already covered by the
	// Tools → Backups tab, so hide it in the generic config form.
	const suppressedTypes = new Set(['order', 'blueprint', 'hidden', 'backupshistory']);
	// Fields to relocate from later columns into the first column (e.g. ordering toggle → settings)
	const relocateToFirstColumn = new Set(['ordering']);

	// Check if this display field has content that should be suppressed (raw HTML/JS from old admin)
	const isRawDisplayField = $derived(
		field.type === 'display' && (() => {
			const c = field.content || field.text || field.description || '';
			return c === '' || c.includes('<script') || c.includes('<div id=');
		})()
	);

	// Map field types to components
	const inputTypes = new Set([
		'text', 'email', 'url', 'tel', 'password', 'number',
		'date', 'time', 'month', 'week', 'color',
	]);

	// Fields not wrapped in a read-only form: layout fields, whose children are
	// wrapped instead, and fields that handle read-only themselves.
	const readonlyPassThroughTypes = new Set([
		'tabs', 'tab', 'section', 'fieldset', 'columns', 'column', 'conditional',
		'elements', 'element', 'page-exists', 'list', 'pagemedia', 'spacer', 'display',
	]);
	const wrapReadonly = $derived(readOnly && !useTwoColumn && !readonlyPassThroughTypes.has(field.type));

</script>

<!-- A locked field (a Flex translation's shared field) is also marked
     data-field-locked, which dims the control (layout.css) so the fields that
     can be changed stand apart. The whole-form read-only mode doesn't set it. -->
{#if wrapReadonly}
	<fieldset disabled data-readonly-field data-field-locked={lockedHere || undefined} class="m-0 min-w-0 border-0 p-0">
		{@render control()}
	</fieldset>
{:else if lockedHere && !useTwoColumn}
	<div data-field-locked class="min-w-0">
		{@render control()}
	</div>
{:else}
	{@render control()}
{/if}

{#snippet control()}

{#if suppressedNames.has(field.name) || suppressedTypes.has(field.type)}
	<!-- Suppressed in admin-next -->

{:else if field.name === 'webhook_examples'}
	<WebhookExamplesField {field} {value} {onchange} />

{:else if isRawDisplayField}
	<!-- Suppress display fields containing raw JS/HTML or with empty content -->

{:else if filter && !fieldMatches(field, filter, value)}
	<!-- Filtered out -->

{:else if useTwoColumn}
	<!-- 2-column layout: label left, field right.
		 This branch owns the label layer for any leaf field a section isn't
		 rendering directly — chiefly fields nested inside `columns`/`column` or a
		 list item. It therefore also owns the `toggleable` checkbox for those
		 fields, which was previously only drawn by SectionField for its direct
		 children and so was silently dropped once nested (admin2#131), and it
		 owns `description` so every field type gets one without each component
		 re-implementing it (admin-next#18). SectionField strips the same props
		 off its own children, so they never reach this branch and can't double
		 up. -->
	{@const toggled = isToggleOn(field, value)}
	<div class="{showLabelColumn ? 'grid gap-1.5 lg:grid-cols-[minmax(0,1fr)_2fr] lg:items-start lg:gap-x-6' : ''} {field.outerclasses ?? ''}">
		{#if showLabelColumn}
			<div class="flex items-start gap-2 lg:pt-2.5">
				{#if field.toggleable}
					<ToggleableCheckbox id={toggleId} {toggled} onToggle={() => onchange(toggleValue(field, toggled))} disabled={lockedHere} />
				{/if}
				<div>
					<FieldLabel {field} {toggled} {filter} controlId={labelTargetId} locked={lockedHere} />
				</div>
			</div>
		{/if}
		<div class="transition-opacity {field.toggleable && !toggled ? 'pointer-events-none opacity-50' : ''}" data-field-locked={lockedHere || undefined}>
			<svelte:self
				field={{ ...field, label: undefined, help: undefined, sublabel: undefined, description: undefined }}
				value={displayValue(field, value, toggled)}
				{onchange}
				{oncommit}
				{getValue}
				{onFieldChange}
				{onFieldCommit}
				{filter}
				externalLabel={true}
				controlId={columnControlId}
				{uniqueOptions}
				{takenValues}
			/>
			<FieldDescription {field} />
		</div>
	</div>

{:else if field.type === 'tabs' && field.fields}
	<TabsField {field} {getValue} {onFieldChange} {onFieldCommit} {filter} />

{:else if field.type === 'tab' && field.fields}
	<!-- Tabs handle rendering their own tab content -->

{:else if field.type === 'section' || field.type === 'fieldset'}
	<SectionField field={hideTitleSections.has(field.name) ? { ...field, title: undefined, label: undefined } : field} {getValue} {onFieldChange} {onFieldCommit} {filter} />

{:else if field.type === 'columns' && field.fields}
	{@const processed = (() => {
		/** Recursively extract fields by name from a field tree, removing them from their parent */
		function extractFields(fields: BlueprintField[], names: Set<string>): BlueprintField[] {
			const extracted: BlueprintField[] = [];
			for (const f of fields) {
				if (names.has(f.name)) {
					extracted.push(f);
				}
				if (f.fields) {
					extracted.push(...extractFields(f.fields, names));
				}
			}
			return extracted;
		}

		/** Remove fields by name from a tree (in place) and prune empty sections */
		function removeFields(fields: BlueprintField[], names: Set<string>): BlueprintField[] {
			return fields
				.filter(f => !names.has(f.name))
				.map(f => {
					if (f.fields) {
						const cleaned = removeFields(f.fields, names);
						return { ...f, fields: cleaned };
					}
					return f;
				})
				// Remove sections/fieldsets that are now empty
				.filter(f => {
					if ((f.type === 'section' || f.type === 'fieldset') && f.fields && f.fields.length === 0) return false;
					return true;
				});
		}

		// First: extract relocatable fields from later columns BEFORE suppression
		const rawCols = field.fields.map(col => ({
			name: col.name,
			fields: [...(col.fields ?? [])],
		}));
		const relocated: BlueprintField[] = [];
		if (rawCols.length >= 2 && relocateToFirstColumn.size > 0) {
			for (let i = 1; i < rawCols.length; i++) {
				relocated.push(...extractFields(rawCols[i].fields, relocateToFirstColumn));
			}
		}

		// Then: apply suppression
		const cols = rawCols.map(col => ({
			name: col.name,
			fields: col.fields.filter(f => !suppressedNames.has(f.name) && !suppressedTypes.has(f.type)),
		}));

		// Add relocated fields into the first section of column1 (so they appear inside the card)
		if (relocated.length > 0) {
			const firstSection = cols[0].fields.find(f => f.type === 'section' || f.type === 'fieldset');
			if (firstSection && firstSection.fields) {
				firstSection.fields = [...firstSection.fields, ...relocated];
			} else {
				cols[0].fields = [...cols[0].fields, ...relocated];
			}
		}

		return cols;
	})()}
	{@const nonEmptyCols = processed.filter(c => c.fields.length > 0)}
	<div class={nonEmptyCols.length > 1 ? 'grid gap-4 lg:grid-cols-2' : ''}>
		{#each nonEmptyCols as col (col.name)}
			<div class="space-y-4">
				{#each col.fields as childField (childField.name)}
					<svelte:self
						field={childField}
						value={getValue(childField.name)}
						onchange={(val: unknown) => onFieldChange(childField.name, val)}
						oncommit={onFieldCommit ? (val: unknown, old?: unknown) => onFieldCommit(childField.name, val, old) : undefined}
						{getValue}
						{onFieldChange}
						{onFieldCommit}
						{filter}
					/>
				{/each}
			</div>
		{/each}
	</div>

{:else if field.type === 'column' && field.fields}
	<!-- Standalone `column` (not nested inside a `columns` parent) — admin-classic
		 treats this as a transparent group and just renders its children. Without
		 this branch the field falls through to RawField and shows the unknown-type
		 debug rendering. -->
	{@const childFields = field.fields.filter(f => !suppressedNames.has(f.name) && !suppressedTypes.has(f.type))}
	<div class="space-y-4">
		{#each childFields as childField (childField.name)}
			<svelte:self
				field={childField}
				value={getValue(childField.name)}
				onchange={(val: unknown) => onFieldChange(childField.name, val)}
				oncommit={onFieldCommit ? (val: unknown, old?: unknown) => onFieldCommit(childField.name, val, old) : undefined}
				{getValue}
				{onFieldChange}
				{onFieldCommit}
				{filter}
			/>
		{/each}
	</div>

{:else if field.type === 'spacer'}
	<SpacerField {field} />

{:else if field.type === 'display'}
	{#if field.content || field.text || field.description}
		{@const displayText = translateLabel(field.content || field.text || field.description)}
		{#if field.markdown}
			<div class="prose prose-sm dark:prose-invert max-w-none text-muted-foreground">{@html renderMarkdown(displayText)}</div>
		{:else}
			<div class="text-sm text-muted-foreground">{@html sanitizeHtml(displayText)}</div>
		{/if}
	{/if}

{:else if field.type === 'range'}
	{@const rangeMin = numericConstraint(field, 'min') ?? 0}
	{@const rangeMax = numericConstraint(field, 'max') ?? 100}
	{@const rangeStep = stepConstraint(field) ?? 1}
	{@const rangeValue = clampToRange(toNumber(value) ?? toNumber(field.default) ?? rangeMin, rangeMin, rangeMax)}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="space-y-2" onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		{#if field.label || field.help}
			<div>
				{#if field.label}
					<label class="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">{translateLabel(field.label)}{#if field.validate?.required}<span class="text-red-500">*</span>{/if}<FieldOverrideIndicator path={field.name} /><FieldHelp part="icon" help={field.help} label={field.label} flush /></label>
				{/if}
				<FieldHelp part="text" help={field.help} label={field.label} />
			</div>
		{/if}
		<div class="flex items-center gap-3">
			<input
				type="range"
				class="h-2 flex-1 cursor-pointer appearance-none rounded-full bg-muted accent-primary"
				value={rangeValue}
				min={rangeMin}
				max={rangeMax}
				step={rangeStep}
				oninput={(e) => onchange(Number((e.target as HTMLInputElement).value))}
			/>
			<span class="w-10 text-end font-mono text-sm font-medium text-foreground">{rangeValue}</span>
			{#if field.append}
				<span class="text-sm text-muted-foreground">{translateLabel(field.append)}</span>
			{/if}
		</div>
	</div>

{:else if field.type === 'datetime'}
	<DateTimeField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'folder-slug'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<FolderSlugField {field} {value} {onchange} {getValue} />
	</div>

{:else if field.type === 'text' && (field.wrapper_classes ?? '').includes('cron-selector')}
	<CronField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'password'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div data-translate={field.translate || undefined} data-field-name={field.translate ? field.name : undefined}
		onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<PasswordBlueprintField {field} {value} {onchange} error={fieldError} />
	</div>

{:else if inputTypes.has(field.type)}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div data-translate={field.translate || undefined} data-field-name={field.translate ? field.name : undefined}
		onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<TextField {field} {value} {onchange} error={fieldError} />
	</div>

{:else if field.name === 'content' && contentLock && (field.type === 'markdown' || field.type === 'editor' || customFieldRegistry.has(field.type))}
	<!-- Locked: a peer is writing the content with a different editor type.
		 The content field can arrive as a custom type: editor-pro rewrites
		 `markdown` to `editor-pro` in the blueprint for its users.
		 We render a CodeMirror viewer (regardless of the user's editor
		 preference) bound to Y.Text via the editorCollab context, so
		 owner edits flow in live. CodeMirror is a universal "read this"
		 surface here because Y.Text always reflects the current content
		 — a CM owner writes it directly via yCollab, an editor-pro owner
		 writes it via the TipTap onUpdate → markdown → textarea →
		 admin-next round-trip. The user can watch but not write. -->
	<div class="space-y-2">
		<EditorLockNotice ownerType={contentLock.ownerType} ownerName={contentLock.ownerName} />
		<MarkdownField field={{ ...field, readonly: true }} {value} {onchange} />
	</div>

{:else if readOnly && (field.type === 'markdown' || field.type === 'editor' || (field.name === 'content' && customFieldRegistry.has(field.type)))}
	<!-- Read-only form: the content is shown in the plain markdown viewer,
		 whatever editor the user prefers, the same way the collab lock above
		 does. A rich editor can't be told to stop accepting input. -->
	<MarkdownField field={{ ...field, readonly: true }} {value} {onchange} />

{:else if field.type === 'markdown' && preferredEditor}
	{@const provider = customFieldRegistry.getProvider(preferredEditor)}
	<!-- User-preferred editor (e.g., editor-pro) for markdown fields -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div data-translate={field.translate || undefined} data-field-name={field.translate ? field.name : undefined}>
		<CustomFieldWrapper
			{field}
			{value}
			onchange={committingOnchange}
			{oncommit}
			pluginSlug={provider?.slug ?? ''}
			providerKind={provider?.kind ?? 'plugins'}
			fieldType={preferredEditor}
			error={fieldError}
		/>
	</div>

{:else if field.type === 'markdown' || field.type === 'editor'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div data-translate={field.translate || undefined} data-field-name={field.translate ? field.name : undefined}
		onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<MarkdownField {field} {value} {onchange} />
	</div>

{:else if field.type === 'textarea'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div data-translate={field.translate || undefined} data-field-name={field.translate ? field.name : undefined}
		onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<TextareaField {field} {value} {onchange} error={fieldError} />
	</div>

{:else if field.type === 'select' && field.multiple}
	<!-- Mirror Grav's classic form-plugin select+selectize+multiple semantics:
	     by default the stored value is the option label, not the key. Opt in to
	     storing keys via `selectize.store_keys: true` in the blueprint. Both
	     this branch and the form plugin's select.html.twig honor the same flag
	     so blueprints round-trip identically across admin-classic and admin-next.
	     Both halves of classic's rule matter: the tag input, and the
	     label-as-value default, apply only when the field is `multiple`. A
	     single-value select that merely carries `selectize: create: true` stores
	     one key and belongs in the plain select below
	     (getgrav/grav-plugin-admin2#166). An option with an empty label falls
	     back to its key, so it is never offered as a blank, unstorable tag
	     (getgrav/grav-plugin-admin2#172). -->
	{@const useLabelAsValue = !!field.selectize && !(
		field.selectize !== null && typeof field.selectize === 'object' &&
		(field.selectize as Record<string, unknown>).store_keys === true)}
	<SelectizeField
		field={useLabelAsValue
			? { ...field, options: field.options?.map((o) => ({ value: o.label || o.value, label: o.label || o.value })) }
			: field}
		{value}
		onchange={committingOnchange}
		error={fieldError}
	/>

{:else if field.type === 'select'}
	<SelectField {field} {value} onchange={committingOnchange} error={fieldError} />

{:else if field.type === 'themeselect'}
	<ThemeSelectField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'dateformat'}
	<DateFormatField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'toggle' || field.type === 'switch'}
	<ToggleField {field} {value} onchange={committingOnchange} error={fieldError} />

{:else if field.type === 'checkbox'}
	<div>
		<!-- With the label drawn in the column beside it (`controlId` set), the box
		     drops 14px on wide screens so its centre meets the label text's: the
		     column's text centre measures 23px below the row top (10px padding, then
		     a 24px line box), and the 18px box centres at 14 + 9. -->
		<label class="flex cursor-pointer items-center gap-2.5 {controlId ? 'lg:mt-3.5' : ''}">
			<input
				id={controlId}
				type="checkbox"
				class="h-[18px] w-[18px] shrink-0 appearance-none accent-tick rounded border border-input bg-muted/50 checked:border-primary checked:bg-primary checked:bg-[url('data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%2016%2016%22%20fill%3D%22white%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Cpath%20d%3D%22M12.207%204.793a1%201%200%20010%201.414l-5%205a1%201%200%2001-1.414%200l-2-2a1%201%200%20011.414-1.414L6.5%209.086l4.293-4.293a1%201%200%20011.414%200z%22%2F%3E%3C%2Fsvg%3E')] checked:bg-no-repeat checked:bg-center"
				checked={!!value}
				onchange={(e) => { const v = (e.target as HTMLInputElement).checked; oncommit?.(v); onchange(v); }}
			/>
			<span class="text-sm font-semibold text-foreground">{translateLabel(field.label)}{#if field.validate?.required}<span class="text-red-500">*</span>{/if}</span>
			<FieldOverrideIndicator path={field.name} />
			<FieldHelp part="icon" help={field.help} label={field.label} flush />
		</label>
		<FieldHelp part="text" help={field.help} label={field.label} class="mt-0.5 ms-7" />
	</div>

{:else if field.type === 'checkboxes' && field.options}
	{@const useKeys = field.use === 'keys'}
	<div class="space-y-2">
		{#if field.label || field.help}
			<div>
				{#if field.label}
					<span class="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">{translateLabel(field.label)}{#if field.validate?.required}<span class="text-red-500">*</span>{/if}<FieldOverrideIndicator path={field.name} /><FieldHelp part="icon" help={field.help} label={field.label} flush /></span>
				{/if}
				<FieldHelp part="text" help={field.help} label={field.label} />
			</div>
		{/if}
		<div class="space-y-1.5">
			{#each field.options as opt (opt.value)}
				{@const optStr = String(opt.value ?? '')}
				{@const checked = useKeys
					? (value != null && typeof value === 'object' && !Array.isArray(value) && !!(value as Record<string, unknown>)[opt.value])
					: (Array.isArray(value) && value.some((v) => String(v ?? '') === optStr))}
				<label class="flex cursor-pointer items-center gap-2.5">
					<input type="checkbox" class="h-[18px] w-[18px] shrink-0 appearance-none accent-tick rounded border border-input bg-muted/50 checked:border-primary checked:bg-primary checked:bg-[url('data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%2016%2016%22%20fill%3D%22white%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Cpath%20d%3D%22M12.207%204.793a1%201%200%20010%201.414l-5%205a1%201%200%2001-1.414%200l-2-2a1%201%200%20011.414-1.414L6.5%209.086l4.293-4.293a1%201%200%20011.414%200z%22%2F%3E%3C%2Fsvg%3E')] checked:bg-no-repeat checked:bg-center" {checked} onchange={(e) => {
						const isChecked = (e.target as HTMLInputElement).checked;
						let next;
						if (useKeys) {
							const obj = (value != null && typeof value === 'object' && !Array.isArray(value)) ? { ...(value as Record<string, unknown>) } : {};
							obj[opt.value] = isChecked;
							next = obj;
						} else {
							const arr = Array.isArray(value) ? [...value] : [];
							next = isChecked ? [...arr, opt.value] : arr.filter((v) => v !== opt.value);
						}
						oncommit?.(next);
						onchange(next);
					}} />
					<span class="text-sm text-foreground">{translateLabel(opt.label)}</span>
				</label>
			{/each}
		</div>
		{#if fieldError}
			<p class="text-xs font-medium text-destructive" data-field-error>{fieldError}</p>
		{/if}
	</div>

{:else if field.type === 'radio' && field.options}
	<div class="space-y-2">
		{#if field.label || field.help}
			<div>
				{#if field.label}
					<span class="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">{translateLabel(field.label)}{#if field.validate?.required}<span class="text-red-500">*</span>{/if}<FieldOverrideIndicator path={field.name} /><FieldHelp part="icon" help={field.help} label={field.label} flush /></span>
				{/if}
				<FieldHelp part="text" help={field.help} label={field.label} />
			</div>
		{/if}
		<div class="space-y-1">
			{#each field.options as opt (opt.value)}
				<label class="flex cursor-pointer items-center gap-2">
					<input type="radio" class="radio" name={`${field.name}-${radioGroupId}`} value={opt.value} checked={String(value ?? '') === String(opt.value ?? '')} onchange={() => { oncommit?.(opt.value); onchange(opt.value); }} />
					<span class="text-sm text-muted-foreground">{translateLabel(opt.label)}</span>
				</label>
			{/each}
		</div>
	</div>

{:else if field.type === 'list' && field.fields}
	<ListField {field} {value} {onchange} {getValue} {onFieldChange} {onFieldCommit} {filter} error={fieldError} />

{:else if field.type === 'array'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div data-translate={field.translate || undefined} data-field-name={field.translate ? field.name : undefined}
		onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<ArrayField {field} {value} {onchange} />
	</div>

{:else if field.type === 'xss' || field.type === 'ignore' || field.type === 'nonce' || field.type === 'honeypot'}
	<!-- Skip non-visible system fields -->

{:else if field.type === 'pagemedia'}
	<PageMediaField {field} />

{:else if field.type === 'media'}
	<MediaField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'filepicker' || field.type === 'mediapicker' || field.type === 'pagemediaselect'}
	<FilePickerField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'file'}
	<FileField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'pages' || field.type === 'parents'}
	<PagesField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'taxonomy'}
	<TaxonomyField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'selectize'}
	<SelectizeField {field} {value} onchange={committingOnchange} error={fieldError} />

{:else if field.type === 'relation'}
	<!-- Flex Objects 2.0 relation: picks objects of another directory by label,
	     or from the field's `options` (the account groups). It comes before the
	     custom field branch, so a plugin field named `relation` doesn't replace it. -->
	<RelationField {field} {value} onchange={committingOnchange} error={fieldError} {controlId} />

{:else if field.type === 'cron'}
	<CronField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'multilevel'}
	<MultilevelField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'colorpicker'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<ColorPickerField {field} {value} {onchange} />
	</div>

{:else if field.type === 'elements'}
	<ElementsField {field} {value} {onchange} {getValue} {onFieldChange} {onFieldCommit} />

{:else if field.type === 'element'}
	<!-- Elements handle their own element children; standalone element is a no-op -->

{:else if field.type === 'conditional'}
	<ConditionalField {field} {getValue} {onFieldChange} {onFieldCommit} />

{:else if field.type === 'frontmatter' || field.type === 'codemirror'}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<FrontmatterField {field} {value} {onchange} />
	</div>

{:else if field.type === 'iconpicker'}
	<IconPickerField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'permissions' || field.type === 'acl_picker'}
	<PermissionsField {field} {value} onchange={committingOnchange} />

{:else if field.type === 'cronstatus'}
	<CronStatusField {field} {value} {onchange} />

{:else if field.type === 'webhook-status'}
	<WebhookStatusField {field} {value} {onchange} />

{:else if field.type === 'page-exists' && field.fields}
	<PageExistsField {field} {getValue} {onFieldChange} {onFieldCommit} />

{:else if customFieldRegistry.has(field.type)}
	{@const provider = customFieldRegistry.getProvider(field.type)}
	<!-- Plugin- or theme-provided custom field via web component -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- A plugin's web component can't be disabled from outside, so in a
		 read-only form it is shown but takes no input. -->
	<div data-translate={field.translate || undefined} data-field-name={field.translate ? field.name : undefined}
		inert={readOnly || undefined} class={readOnly ? 'opacity-70' : undefined}>
		<CustomFieldWrapper
			{field}
			selfLabeled={selfLabeledTypes.has(field.type)}
			{value}
			onchange={committingOnchange}
			{oncommit}
			{getValue}
			pluginSlug={provider?.slug ?? ''}
			providerKind={provider?.kind ?? 'plugins'}
			fieldType={field.type}
			error={fieldError}
		/>
	</div>

{:else if field.type === 'selectunique'}
	<!-- A select that leaves out what the list's other rows already use. A plugin's
	     own `selectunique` web component is matched by the branch above, so this is
	     only the built-in fallback. Outside a list there are no other rows to
	     compare with and it is a plain select. -->
	<SelectField {field} {value} onchange={committingOnchange} error={fieldError} fallbackOptions={uniqueOptions} {takenValues} />

{:else}
	<!-- Unknown field type — render as raw JSON editor -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div onfocusin={oncommit ? () => { if (!hasBlurBaseline) { blurOldValue = JSON.parse(JSON.stringify(value ?? null)); hasBlurBaseline = true; } } : undefined}
		onfocusout={oncommit ? () => { oncommit(value, blurOldValue); hasBlurBaseline = false; blurOldValue = undefined; } : undefined}>
		<RawField {field} {value} {onchange} />
	</div>
{/if}
{/snippet}
