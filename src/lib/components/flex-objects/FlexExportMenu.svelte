<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { ChevronDown, Download, Loader2 } from 'lucide-svelte';
	import FlexPopover from './FlexPopover.svelte';
	import type { FlexExportFormat } from '$lib/api/endpoints/flexObjects';

	/**
	 * Export button for a Flex list. With several formats it opens a menu;
	 * the download covers the current view, or only the selected rows.
	 */
	interface Props {
		formats: FlexExportFormat[];
		/** Rows ticked in the list; the export covers only those when > 0. */
		selectedCount: number;
		busy: boolean;
		onexport: (format: FlexExportFormat) => void;
	}

	let { formats, selectedCount, busy, onexport }: Props = $props();

	let open = $state(false);

	const LABELS: Record<FlexExportFormat, string> = { csv: 'CSV', json: 'JSON', yaml: 'YAML' };

	function pick(format: FlexExportFormat) {
		open = false;
		onexport(format);
	}
</script>

<FlexPopover
	bind:open
	label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EXPORT')}
	panelClass="w-56 py-1"
	disabled={busy}
	triggerClass="inline-flex h-8 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-border bg-background px-3 text-xs font-medium shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
>
	{#snippet trigger()}
		{#if busy}
			<Loader2 size={14} class="animate-spin" />
		{:else}
			<Download size={14} />
		{/if}
		{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EXPORT')}
		<ChevronDown size={12} class="opacity-60" />
	{/snippet}

	<p class="px-3 pt-1 pb-1.5 text-[0.6875rem] text-muted-foreground">
		{selectedCount > 0
			? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EXPORT_MENU.SELECTED', { count: selectedCount })
			: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EXPORT_MENU.CURRENT_VIEW')}
	</p>
	{#each formats as format (format)}
		<button
			type="button"
			class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm transition-colors hover:bg-accent/50"
			onclick={() => pick(format)}
		>
			<Download size={13} class="shrink-0 text-muted-foreground" />
			<span>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EXPORT_MENU.AS', { format: LABELS[format] ?? format.toUpperCase() })}</span>
		</button>
	{/each}
</FlexPopover>
