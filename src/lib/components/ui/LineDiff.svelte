<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { collapsedLineDiff, type DiffRow } from '$lib/utils/word-diff';

	/**
	 * A line diff of two texts: removed and added lines, word-level changes
	 * inside a changed line, and long unchanged stretches collapsed. Used by the
	 * audit trail and the collection builder's review.
	 */
	interface Props {
		old: string;
		new: string;
		/** Unchanged lines kept around each change. */
		context?: number;
		class?: string;
	}

	let { old: oldText, new: newText, context = 2, class: className = '' }: Props = $props();

	const rows = $derived<DiffRow[]>(collapsedLineDiff(oldText, newText, context));
</script>

<div class="overflow-x-auto py-1 font-mono text-[0.6875rem] leading-relaxed {className}">
	{#each rows as row, i (i)}
		{#if row.type === 'gap'}
			<div class="select-none bg-muted/30 px-3 py-0.5 text-center text-[0.625rem] text-muted-foreground">
				⋯ {i18n.t('ADMIN_NEXT.LINE_DIFF.UNCHANGED', { count: row.count ?? 0 })} ⋯
			</div>
		{:else if row.type === 'del'}
			<div class="flex bg-red-500/10 text-red-700 dark:text-red-300">
				<span class="w-5 shrink-0 select-none px-1 text-center text-red-500/60" aria-hidden="true">−</span>
				<span class="whitespace-pre-wrap break-words">{row.text || ' '}</span>
			</div>
		{:else if row.type === 'add'}
			<div class="flex bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
				<span class="w-5 shrink-0 select-none px-1 text-center text-emerald-500/60" aria-hidden="true">+</span>
				<span class="whitespace-pre-wrap break-words">{row.text || ' '}</span>
			</div>
		{:else if row.type === 'replace'}
			<div class="flex">
				<span class="w-5 shrink-0 select-none px-1 text-center text-muted-foreground/50" aria-hidden="true">~</span>
				<span class="whitespace-pre-wrap break-words">
					{#each row.segs ?? [] as seg, s (s)}{#if seg.type === 'added'}<span class="rounded-sm bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">{seg.text}</span>{:else if seg.type === 'removed'}<span class="rounded-sm bg-red-500/20 text-red-700 line-through decoration-red-500/50 dark:text-red-300">{seg.text}</span>{:else}<span class="text-foreground">{seg.text}</span>{/if}{/each}
				</span>
			</div>
		{:else}
			<div class="flex text-muted-foreground">
				<span class="w-5 shrink-0 select-none px-1"></span>
				<span class="whitespace-pre-wrap break-words">{row.text || ' '}</span>
			</div>
		{/if}
	{/each}
</div>
