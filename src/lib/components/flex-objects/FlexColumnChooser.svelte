<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { ArrowDown, ArrowUp, Check, Columns3, RotateCcw } from 'lucide-svelte';
	import FlexPopover from './FlexPopover.svelte';
	import { moveItem } from '$lib/utils/flex-list';

	/**
	 * Pick which columns a Flex list shows and in what order. The choice is
	 * saved per user and directory by the caller; `onreset` goes back to the
	 * directory's own columns.
	 */
	interface Props {
		/** Every column that can be shown: name and label. */
		candidates: { name: string; label: string }[];
		/** Shown columns, in order. */
		visible: string[];
		/** Whether `visible` is the user's own choice rather than the directory's. */
		customized: boolean;
		onchange: (visible: string[]) => void;
		onreset: () => void;
	}

	let { candidates, visible, customized, onchange, onreset }: Props = $props();

	let open = $state(false);

	const labelOf = $derived(new Map(candidates.map((c) => [c.name, c.label])));
	const hidden = $derived(candidates.filter((c) => !visible.includes(c.name)));

	function hide(name: string) {
		// Keep at least one column, or the table has nothing to click into.
		if (visible.length <= 1) return;
		onchange(visible.filter((n) => n !== name));
	}
</script>

<FlexPopover
	bind:open
	label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.TITLE')}
	panelClass="w-64"
	triggerClass="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-[0.75rem] font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
>
	{#snippet trigger()}
		<Columns3 size={14} />
		<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.BUTTON')}</span>
	{/snippet}

	<div class="flex items-center justify-between border-b border-border px-3 py-2">
		<span class="text-[0.75rem] font-semibold">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.TITLE')}</span>
		{#if customized}
			<button
				type="button"
				class="inline-flex items-center gap-1 rounded text-[0.6875rem] text-muted-foreground transition-colors hover:text-foreground"
				onclick={onreset}
			>
				<RotateCcw size={11} />
				{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.RESET')}
			</button>
		{/if}
	</div>
	<ul class="max-h-80 overflow-y-auto py-1">
		{#each visible as name, i (name)}
			<li class="group flex items-center gap-2 px-2 py-0.5">
				<button
					type="button"
					role="menuitemcheckbox"
					aria-checked="true"
					class="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-1 text-start text-sm hover:bg-accent/50 disabled:cursor-not-allowed"
					disabled={visible.length <= 1}
					onclick={() => hide(name)}
				>
					<span class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-primary bg-primary text-primary-foreground">
						<Check size={11} />
					</span>
					<span class="truncate">{labelOf.get(name) ?? name}</span>
				</button>
				<button
					type="button"
					class="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
					aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.MOVE_UP', { column: labelOf.get(name) ?? name })}
					title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.MOVE_UP', { column: labelOf.get(name) ?? name })}
					disabled={i === 0}
					onclick={() => onchange(moveItem(visible, i, -1))}
				>
					<ArrowUp size={12} />
				</button>
				<button
					type="button"
					class="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"
					aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.MOVE_DOWN', { column: labelOf.get(name) ?? name })}
					title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.COLUMNS.MOVE_DOWN', { column: labelOf.get(name) ?? name })}
					disabled={i === visible.length - 1}
					onclick={() => onchange(moveItem(visible, i, 1))}
				>
					<ArrowDown size={12} />
				</button>
			</li>
		{/each}
		{#if hidden.length > 0}
			<li class="mx-3 my-1 border-t border-border" role="separator"></li>
			{#each hidden as col (col.name)}
				<li class="px-2 py-0.5">
					<button
						type="button"
						role="menuitemcheckbox"
						aria-checked="false"
						class="flex w-full items-center gap-2 rounded px-1 py-1 text-start text-sm text-muted-foreground hover:bg-accent/50 hover:text-foreground"
						onclick={() => onchange([...visible, col.name])}
					>
						<span class="inline-flex h-4 w-4 shrink-0 rounded border border-input"></span>
						<span class="truncate">{col.label}</span>
					</button>
				</li>
			{/each}
		{/if}
	</ul>
</FlexPopover>
