<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-svelte';
	import FlexPopover from './FlexPopover.svelte';
	import type { FlexFieldInfo } from '$lib/api/endpoints/flexObjects';

	/**
	 * "Set …" in the bulk bar: pick a yes/no or single-choice field, then the
	 * value to give every selected object.
	 */
	interface Props {
		fields: FlexFieldInfo[];
		disabled: boolean;
		onset: (field: FlexFieldInfo, value: unknown, label: string) => void;
	}

	let { fields, disabled, onset }: Props = $props();

	let open = $state(false);
	let picked = $state<FlexFieldInfo | null>(null);

	$effect(() => {
		if (!open) picked = null;
	});

	const values = $derived.by<{ value: unknown; label: string }[]>(() => {
		if (!picked) return [];
		if (picked.filter === 'boolean') {
			return [
				{ value: true, label: i18n.t('ADMIN_NEXT.YES') },
				{ value: false, label: i18n.t('ADMIN_NEXT.NO') },
			];
		}
		return Object.entries(picked.options ?? {}).map(([value, label]) => ({ value, label }));
	});

	function choose(value: unknown, label: string) {
		const field = picked;
		open = false;
		if (field) onset(field, value, label);
	}

	const itemClass = 'flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm transition-colors hover:bg-accent/50';
</script>

<FlexPopover
	bind:open
	{disabled}
	align="start"
	panelClass="w-60 py-1"
	triggerClass="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-50"
>
	{#snippet trigger()}
		{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.SET')}
		<ChevronDown size={12} class="opacity-60" />
	{/snippet}

	{#if picked}
		<button type="button" class="{itemClass} border-b border-border text-xs font-semibold" onclick={() => (picked = null)}>
			<ChevronLeft size={13} class="flip-rtl text-muted-foreground" />
			<span class="truncate">{picked.label}</span>
		</button>
		<div class="max-h-64 overflow-y-auto">
			{#each values as v (String(v.value))}
				<button type="button" class={itemClass} onclick={() => choose(v.value, v.label)}>
					<span class="truncate">{v.label}</span>
				</button>
			{/each}
		</div>
	{:else}
		{#each fields as field (field.name)}
			<button type="button" class={itemClass} onclick={() => (picked = field)}>
				<span class="min-w-0 flex-1 truncate">{field.label}</span>
				<ChevronRight size={13} class="flip-rtl text-muted-foreground" />
			</button>
		{/each}
	{/if}
</FlexPopover>
