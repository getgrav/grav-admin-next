<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import type { BuilderPaletteType } from '$lib/api/endpoints/flexBuilder';
	import BuilderPanel from './BuilderPanel.svelte';
	import { typeHelp, typeIcon, typeLabel } from './field-types';

	/** The first step of Add field: what kind of value the new field holds. */
	interface Props {
		open: boolean;
		types: BuilderPaletteType[];
		onchoose: (type: BuilderPaletteType) => void;
		onclose: () => void;
	}

	let { open, types, onchoose, onclose }: Props = $props();

	let gridEl = $state<HTMLDivElement | null>(null);

	/** Arrow keys move between the tiles, in reading order. */
	function onkeydown(e: KeyboardEvent, index: number) {
		const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'];
		if (!keys.includes(e.key) || !gridEl) return;
		e.preventDefault();
		const tiles = Array.from(gridEl.querySelectorAll<HTMLButtonElement>('[data-type-tile]'));
		const columns = Math.max(1, Math.round(gridEl.clientWidth / (tiles[0]?.offsetWidth || 1)));
		const rtl = getComputedStyle(gridEl).direction === 'rtl';
		let next = index;
		if (e.key === 'ArrowRight') next += rtl ? -1 : 1;
		if (e.key === 'ArrowLeft') next += rtl ? 1 : -1;
		if (e.key === 'ArrowDown') next += columns;
		if (e.key === 'ArrowUp') next -= columns;
		tiles[Math.min(Math.max(next, 0), tiles.length - 1)]?.focus();
	}
</script>

<BuilderPanel {open} {onclose} size="lg" title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHOOSER.TITLE')} subtitle={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHOOSER.HELP')}>
	<div bind:this={gridEl} class="grid grid-cols-1 gap-2 sm:grid-cols-2">
		{#each types as entry, i (entry.type)}
			{@const Icon = typeIcon(entry.type)}
			<button
				type="button"
				data-type-tile
				data-autofocus={i === 0 ? '' : undefined}
				class="group flex items-start gap-3 rounded-lg border border-border bg-background p-3 text-start transition-colors hover:border-primary/50 hover:bg-primary/5 focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
				onclick={() => onchoose(entry)}
				onkeydown={(e) => onkeydown(e, i)}
			>
				<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary-text">
					<Icon size={15} />
				</span>
				<span class="min-w-0">
					<span class="block text-sm font-medium text-foreground">{typeLabel(entry.type)}</span>
					<span class="mt-0.5 block text-xs leading-snug text-muted-foreground">{typeHelp(entry.type)}</span>
				</span>
			</button>
		{/each}
	</div>
</BuilderPanel>
