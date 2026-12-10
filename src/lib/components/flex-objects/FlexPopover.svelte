<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * A button with a panel that drops down under it, closed by a click
	 * outside or Escape. Same look as the Pages filter and Add menus, which
	 * build theirs inline (there is no shared dropdown primitive yet).
	 */
	interface Props {
		open: boolean;
		/** Trigger content; the wrapper button is styled by `triggerClass`. */
		trigger: Snippet;
		children: Snippet;
		triggerClass?: string;
		/** Accessible name for the trigger. */
		label?: string;
		/** Panel width and padding classes. */
		panelClass?: string;
		align?: 'start' | 'end';
		disabled?: boolean;
	}

	let {
		open = $bindable(false),
		trigger,
		children,
		triggerClass = '',
		label,
		panelClass = 'w-64 py-1',
		align = 'end',
		disabled = false,
	}: Props = $props();

	function onkeydown(e: KeyboardEvent) {
		if (open && e.key === 'Escape') open = false;
	}
</script>

<svelte:window {onkeydown} />

<div class="relative inline-flex">
	<button
		type="button"
		class={triggerClass}
		aria-haspopup="true"
		aria-expanded={open}
		aria-label={label}
		title={label}
		{disabled}
		onclick={() => (open = !open)}
	>
		{@render trigger()}
	</button>

	{#if open}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="fixed inset-0 z-40" onclick={() => (open = false)}></div>
		<div
			class="absolute top-full z-50 mt-1 overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md {align === 'end' ? 'end-0' : 'start-0'} {panelClass}"
		>
			{@render children()}
		</div>
	{/if}
</div>
