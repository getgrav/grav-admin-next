<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * A labelled on/off switch with a short explanation under the label. The
	 * whole row toggles it; `kept` shows a value the builder keeps as written
	 * instead of a switch.
	 */
	interface Props {
		checked: boolean;
		label: string;
		help?: string;
		disabled?: boolean;
		/** Shown instead of the switch when the setting is kept as written in the file. */
		kept?: string;
		onchange: (value: boolean) => void;
		children?: Snippet;
	}

	let { checked, label, help = '', disabled = false, kept = '', onchange, children }: Props = $props();

	const id = $props.id();
</script>

<div class="flex items-start gap-3 py-2">
	<div class="min-w-0 flex-1">
		<label for={id} class="block text-sm font-medium text-foreground {disabled || kept ? '' : 'cursor-pointer'}">{label}</label>
		{#if help}
			<p class="mt-0.5 text-xs leading-snug text-muted-foreground">{help}</p>
		{/if}
		{#if kept}
			<p class="mt-0.5 text-xs italic text-muted-foreground">{kept}</p>
		{/if}
		{#if children}{@render children()}{/if}
	</div>
	{#if !kept}
		<button
			{id}
			type="button"
			role="switch"
			aria-checked={checked}
			aria-label={label}
			{disabled}
			class="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50
				{checked ? 'border-primary bg-primary' : 'border-input bg-muted'}"
			onclick={() => onchange(!checked)}
		>
			<span
				class="pointer-events-none block h-4 w-4 rounded-full bg-background shadow-sm ring-0 transition-transform duration-150
					{checked ? 'translate-x-4 rtl:-translate-x-4' : 'translate-x-0.5 rtl:-translate-x-0.5'}"
			></span>
		</button>
	{/if}
</div>
