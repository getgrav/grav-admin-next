<script lang="ts">
	import { hasTextChange } from '$lib/utils/word-diff';
	import LineDiff from '$lib/components/ui/LineDiff.svelte';

	// `changes` is the audit row's context.changes map:
	//   { <field>: { old: <value>, new: <value> }, ... }
	let { changes }: { changes: Record<string, { old: unknown; new: unknown }> } = $props();

	function str(v: unknown): string {
		if (v === null || v === undefined) return '';
		return typeof v === 'string' ? v : JSON.stringify(v);
	}

	const fields = $derived(Object.entries(changes ?? {}));
</script>

<div class="space-y-3">
	{#each fields as [field, change] (field)}
		<div class="overflow-hidden rounded-md border border-border">
			<div class="border-b border-border bg-muted/40 px-3 py-1.5 font-mono text-[0.6875rem] font-medium text-muted-foreground">
				{field}
			</div>
			{#if hasTextChange(change.old, change.new)}
				<LineDiff old={str(change.old)} new={str(change.new)} />
			{:else}
				<div class="py-1 font-mono text-[0.6875rem] leading-relaxed">
					<div class="px-3 text-muted-foreground">{str(change.new)}</div>
				</div>
			{/if}
		</div>
	{/each}
</div>
