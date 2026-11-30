<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import MediaManager from '$lib/components/media/MediaManager.svelte';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import { canWrite } from '$lib/utils/permissions';

	const canEditMedia = $derived(canWrite('media'));
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.MEDIA.MEDIA_GRAV_ADMIN')}</title>
</svelte:head>

<div class="flex h-full flex-col">
	<!-- Header -->
	<StickyHeader noBorder>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div>
						<h1 class="font-semibold tracking-tight text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-xl'}">{i18n.t('ADMIN_NEXT.NAV.MEDIA')}</h1>
						{#if !scrolled}
							<p class="mt-0.5 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.MEDIA.MANAGE_SITE_WIDE_MEDIA_FILES')}</p>
						{/if}
					</div>
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	<!-- Manager fills remaining space -->
	<div class="flex-1 overflow-hidden">
		<MediaManager readonly={!canEditMedia} />
	</div>
</div>
