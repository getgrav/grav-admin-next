<script lang="ts">
	import { ChevronDown, ChevronRight } from 'lucide-svelte';
	import { faIconClass } from '$lib/utils/fa-icon';
	import type { FlexDetailConfig } from '$lib/api/endpoints/flexObjects';

	/**
	 * The row button that opens a list row's nested detail table
	 * (`admin.list.detail`). Shared by the Users list and the generic Flex list.
	 */
	interface Props {
		detail: FlexDetailConfig;
		open: boolean;
		ontoggle: () => void;
	}

	let { detail, open, ontoggle }: Props = $props();

	const label = $derived(detail.label ?? detail.title ?? detail.relation.type);
</script>

<button
	type="button"
	class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
	aria-label={label}
	aria-expanded={open}
	title={label}
	onclick={ontoggle}
>
	<span class="relative inline-flex h-4 w-4 items-center justify-center">
		<i class="{faIconClass(detail.icon) || 'fa-solid fa-list'} text-[0.8125rem]"></i>
		<span class="absolute -bottom-1 -end-1 rounded-full bg-background">
			{#if open}
				<ChevronDown size={9} />
			{:else}
				<ChevronRight size={9} class="flip-rtl" />
			{/if}
		</span>
	</span>
</button>
