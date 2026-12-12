<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { linkClick } from '$lib/utils/navLink';
	import {
		FLEX_DATE_TYPES,
		FLEX_MEDIA_TYPES,
		cellValue,
		formatDateCell,
		isToggleOn,
		isScalarArray,
		isUrlValue,
		type FlexColumn,
	} from '$lib/utils/flex-cell';
	import type { FlexObject } from '$lib/api/endpoints/flexObjects';
	import { normalizeRelated } from '$lib/utils/flex-relations';
	import FlexCellValue from './FlexCellValue.svelte';
	import FlexMediaCell from './FlexMediaCell.svelte';
	import { thumbSizePercent } from '$lib/utils/thumb-size';
	import { AlertTriangle, CircleCheck, CircleX, ExternalLink, Loader2 } from 'lucide-svelte';

	/**
	 * One cell of a Flex list table, typed by its column: toggles as icons,
	 * media as thumbnails, dates formatted, arrays as pills, links clickable.
	 * Shared by the generic Flex list and the nested detail table.
	 */
	interface Props {
		obj: FlexObject;
		col: FlexColumn;
		/** Edit URL for `link: edit` columns. */
		href?: string;
		/** Client-side navigation for the edit link. */
		onopen?: () => void;
		/** Makes a toggle cell clickable (the user may update this object). */
		ontoggle?: () => void;
		/** A toggle click is being saved. */
		busy?: boolean;
	}

	let { obj, col, href, onopen, ontoggle, busy = false }: Props = $props();

	const value = $derived(cellValue(obj, col.name));
	const toggleOn = $derived(col.type === 'toggle' && isToggleOn(value));
	/** A relation column shows the related objects' labels (Flex Objects 2.0 `__related`). */
	const related = $derived(obj.__related ? (normalizeRelated(obj.__related)?.[col.name] ?? null) : null);
	const linked = $derived(col.link === 'edit' && !!href);
	// Only an absolute http(s) value becomes an external link below (isUrlValue):
	// a stored `javascript:` or `data:` value, even in a `type: url` column, stays plain text.
</script>

{#if col.type === 'toggle'}
	{#if ontoggle}
		<button
			type="button"
			class="inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors hover:bg-accent disabled:opacity-60"
			aria-pressed={toggleOn}
			aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TOGGLE_FIELD', { field: col.label })}
			title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TOGGLE_FIELD', { field: col.label })}
			disabled={busy}
			onclick={ontoggle}
		>
			{#if busy}
				<Loader2 size={14} class="animate-spin text-muted-foreground" />
			{:else if toggleOn}
				<CircleCheck size={16} class="text-green-500" />
			{:else}
				<CircleX size={16} class="text-red-400" />
			{/if}
		</button>
	{:else if toggleOn}
		<CircleCheck size={16} class="text-green-500" />
	{:else}
		<CircleX size={16} class="text-red-400" />
	{/if}
{:else if related && !col.options && !linked}
	<div class="flex flex-wrap gap-1">
		{#each related.slice(0, 5) as stub (stub.key)}
			<span
				class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium {stub.missing ? 'bg-warning/15 text-warning' : 'bg-muted text-foreground'}"
				title={stub.missing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MISSING', { key: stub.key }) : stub.label ? stub.key : undefined}
			>
				{#if stub.missing}<AlertTriangle size={10} />{/if}
				{stub.label ?? (stub.missing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.DELETED') : stub.key)}
			</span>
		{/each}
		{#if related.length > 5}
			<span class="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">+{related.length - 5}</span>
		{/if}
	</div>
{:else if FLEX_MEDIA_TYPES.has(col.type)}
	{#if linked}
		<a class="{thumbSizePercent(col.thumbSize) ? 'flex w-full' : 'inline-flex max-w-full'}" {href} onclick={onopen ? linkClick(onopen) : undefined}>
			<FlexMediaCell preview={obj.__media?.[col.name]} size={col.thumbSize} />
		</a>
	{:else}
		<FlexMediaCell preview={obj.__media?.[col.name]} size={col.thumbSize} />
	{/if}
{:else if linked}
	<a class="font-medium text-primary-text hover:underline" {href} onclick={onopen ? linkClick(onopen) : undefined}>
		<FlexCellValue {value} options={col.options} />
	</a>
{:else if FLEX_DATE_TYPES.has(col.type)}
	{formatDateCell(value, col.type !== 'date')}
{:else if isScalarArray(value)}
	<div class="flex flex-wrap gap-1">
		{#each value.slice(0, 5) as tag, i (i)}
			<span class="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
				<FlexCellValue value={tag} options={col.options} />
			</span>
		{/each}
		{#if value.length > 5}
			<span class="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
				+{value.length - 5}
			</span>
		{/if}
	</div>
{:else if col.options}
	<FlexCellValue {value} options={col.options} />
{:else if isUrlValue(value)}
	{@const url = String(value)}
	<a
		href={url}
		target="_blank"
		rel="noopener noreferrer"
		class="inline-flex max-w-[200px] items-center gap-1 text-primary-text hover:underline"
		onclick={(e) => e.stopPropagation()}
	>
		<ExternalLink size={12} class="shrink-0" />
		<span class="truncate">{url.replace(/^https?:\/\//, '')}</span>
	</a>
{:else}
	<FlexCellValue {value} options={col.options} />
{/if}
