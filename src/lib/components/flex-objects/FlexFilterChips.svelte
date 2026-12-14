<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { X } from 'lucide-svelte';
	import type { FlexFieldInfo } from '$lib/api/endpoints/flexObjects';
	import { activeFilters, filterSummary, type FlexFilters } from '$lib/utils/flex-list';

	/** The filters in use as removable chips, with Clear all. Clicking a chip edits it. */
	interface Props {
		fields: FlexFieldInfo[];
		filters: FlexFilters;
		onchange: (filters: FlexFilters) => void;
		onedit: (name: string) => void;
		/** Labels of relation filter values, by field and key. */
		labels?: Record<string, Record<string, string>>;
		/** The language name of "Untranslated in" (Flex Objects 2 Phase 5B), or `''`. */
		untranslatedName?: string;
		/** Remove "Untranslated in". */
		onuntranslated?: () => void;
		/** Edit "Untranslated in". */
		oneditUntranslated?: () => void;
		/** Clear all: every filter, "Untranslated in" too. Without it Clear all empties `filters`. */
		onclear?: () => void;
	}

	let {
		fields,
		filters,
		onchange,
		onedit,
		labels = {},
		untranslatedName = '',
		onuntranslated,
		oneditUntranslated,
		onclear,
	}: Props = $props();

	const chips = $derived(
		Object.entries(activeFilters(filters)).map(([name, filter]) => {
			const field = fields.find((f) => f.name === name);
			return { name, label: field?.label ?? name, text: filterSummary(filter, field?.options ?? labels[name], i18n.t) };
		}),
	);

	function remove(name: string) {
		const next = { ...filters };
		delete next[name];
		onchange(next);
	}
</script>

{#if chips.length > 0 || untranslatedName}
	<div class="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2">
		{#if untranslatedName}
			{@const label = i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.UNTRANSLATED_IN')}
			<span class="inline-flex max-w-full items-center overflow-hidden rounded-full border border-primary/30 bg-primary/10 text-xs text-primary-text">
				<button
					type="button"
					class="min-w-0 truncate py-0.5 ps-2.5 pe-1 text-start hover:underline"
					title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.EDIT_FILTER', { field: label })}
					onclick={() => oneditUntranslated?.()}
				>
					<span class="font-medium">{label}:</span>
					{untranslatedName}
				</button>
				<button
					type="button"
					class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full me-0.5 hover:bg-primary/20"
					aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.REMOVE_FILTER', { field: label })}
					title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.REMOVE_FILTER', { field: label })}
					onclick={() => onuntranslated?.()}
				>
					<X size={11} />
				</button>
			</span>
		{/if}
		{#each chips as chip (chip.name)}
			<span class="inline-flex max-w-full items-center overflow-hidden rounded-full border border-primary/30 bg-primary/10 text-xs text-primary-text">
				<button
					type="button"
					class="min-w-0 truncate py-0.5 ps-2.5 pe-1 text-start hover:underline"
					title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.EDIT_FILTER', { field: chip.label })}
					onclick={() => onedit(chip.name)}
				>
					<span class="font-medium">{chip.label}:</span>
					{chip.text}
				</button>
				<button
					type="button"
					class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full me-0.5 hover:bg-primary/20"
					aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.REMOVE_FILTER', { field: chip.label })}
					title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.REMOVE_FILTER', { field: chip.label })}
					onclick={() => remove(chip.name)}
				>
					<X size={11} />
				</button>
			</span>
		{/each}
		<button
			type="button"
			class="ms-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
			onclick={() => (onclear ? onclear() : onchange({}))}
		>
			{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.CLEAR_ALL')}
		</button>
	</div>
{/if}
