<script lang="ts">
	import type { BlueprintField } from '$lib/api/endpoints/blueprints';
	import { i18n } from '$lib/stores/i18n.svelte';
	import RelationPicker from '$lib/components/flex-objects/RelationPicker.svelte';
	import RawField from './RawField.svelte';
	import { formReadonly } from '../readonly';
	import { getFlexRelationContext } from '$lib/components/flex-objects/relation-context';
	import { forwardRelationFor, relationKeys, relationValue, stubLabels } from '$lib/utils/flex-relations';

	/**
	 * A `type: relation` blueprint field (Flex Objects 2.0 relations): the key
	 * of an object in another directory, or a list of keys. It stores a string
	 * or `null` (single) and a list of strings (multiple).
	 *
	 * The target comes from the blueprint's `to`, or from the editor's metadata
	 * when the blueprint API doesn't pass `to` along. A field with `options`
	 * (the account groups) picks from them and needs no Flex Objects plugin.
	 */
	interface Props {
		field: BlueprintField;
		value: unknown;
		onchange: (value: unknown) => void;
		error?: string;
		controlId?: string;
	}

	let { field, value, onchange, error, controlId }: Props = $props();
	// A read-only form, or a locked field: the picker's chips can be dragged
	// and reached by the keyboard, which a disabled <fieldset> doesn't stop.
	const readonlyCtx = formReadonly();

	const ctx = getFlexRelationContext();
	const context = $derived(ctx?.() ?? null);

	const relation = $derived(forwardRelationFor(field.name, context?.relations, context?.fields));
	const to = $derived((typeof field.to === 'string' && field.to) || relation?.to || '');
	const multiple = $derived(field.multiple === true || relation?.multiple === true);
	const toTitle = $derived(context?.relations?.forward.find((r) => r.name === field.name)?.to_title);
	const keys = $derived(relationKeys(value, multiple));
	const labels = $derived(stubLabels(context?.related?.[field.name]));
	/** From the editor's metadata when it says; otherwise the picker asks the target's metadata. */
	const canSearch = $derived(relation?.can ? relation.can.list : undefined);
	const hasOptions = $derived(Array.isArray(field.options));
	/**
	 * Neither a target nor options: a server that doesn't pass `to` along and
	 * sends no relation metadata. The field keeps the raw editor it had before,
	 * so the value can still be changed.
	 */
	const unresolved = $derived(!to && !hasOptions);
</script>

{#if unresolved}
	<RawField {field} {value} {onchange} />
{:else}
<div data-relation-field={field.name}>
	<RelationPicker
		{to}
		{toTitle}
		{multiple}
		{keys}
		{labels}
		options={hasOptions ? field.options : null}
		{canSearch}
		required={field.validate?.required === true}
		disabled={field.disabled === true || field.readonly === true || readonlyCtx()}
		placeholder={field.placeholder ? i18n.tMaybe(field.placeholder) : undefined}
		invalid={!!error}
		inputId={controlId}
		ariaLabel={field.label ? i18n.tMaybe(field.label) : field.name}
		onchange={(next) => onchange(relationValue(next, multiple))}
	/>
	{#if error}
		<p class="mt-1.5 text-xs font-medium text-destructive" data-field-error>{error}</p>
	{/if}
</div>
{/if}
