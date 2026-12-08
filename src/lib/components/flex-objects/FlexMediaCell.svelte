<script lang="ts">
	import { auth } from '$lib/stores/auth.svelte';
	import { encodeMediaFileUrl } from '$lib/api/endpoints/media';
	import { resolveSiteUrl } from '$lib/utils/site-url';
	import type { FlexMediaPreview } from '$lib/api/endpoints/flexObjects';
	import { FileText } from 'lucide-svelte';

	interface Props {
		/** The column's preview from the list API (`__media[field]`), if the field holds any files. */
		preview?: FlexMediaPreview;
	}

	let { preview }: Props = $props();

	// An image that fails to load (an SVG the server won't serve from
	// user/data, a file removed since) falls back to the file name.
	let failed = $state(false);

	const src = $derived.by(() => {
		if (!preview?.image) return null;
		const url = preview.thumbnail_url ?? encodeMediaFileUrl(preview.url);
		return resolveSiteUrl(url, auth.serverUrl, auth.apiPrefix);
	});

	$effect(() => {
		src;
		failed = false;
	});

	const more = $derived(preview && preview.count > 1 ? preview.count - 1 : 0);
</script>

{#if preview}
	<span class="inline-flex max-w-full items-center gap-1.5 align-middle">
		{#if src && !failed}
			<img
				{src}
				alt={preview.name}
				title={preview.name}
				loading="lazy"
				class="size-10 shrink-0 rounded-md border border-border bg-muted object-cover"
				onerror={() => (failed = true)}
			/>
		{:else}
			<FileText size={14} class="shrink-0 text-muted-foreground" />
			<span class="truncate max-w-[180px]" title={preview.name}>{preview.name}</span>
		{/if}
		{#if more > 0}
			<span class="inline-flex shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
				+{more}
			</span>
		{/if}
	</span>
{/if}
