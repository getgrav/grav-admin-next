<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { base } from '$app/paths';
	import { auth } from '$lib/stores/auth.svelte';
	import { getBuilderStatus, type BuilderStatus } from '$lib/api/endpoints/flexBuilder';
	import { reasonText } from './field-types';
	import { Lock, PencilRuler } from 'lucide-svelte';

	/**
	 * "Edit fields" in a collection list's toolbar, for super admins on a
	 * server that offers the builder. A collection the builder can't edit keeps
	 * the button, muted, with the reason as its tooltip; it opens the builder's
	 * read-only page, which shows the file.
	 */
	interface Props {
		type: string;
		title: string;
	}

	let { type, title }: Props = $props();

	let status = $state<BuilderStatus | null>(null);

	$effect(() => {
		const current = type;
		status = null;
		if (!auth.isSuperAdmin || !current) return;
		let stale = false;
		getBuilderStatus(current).then((result) => {
			if (!stale) status = result;
		});
		return () => {
			stale = true;
		};
	});

	const tooltip = $derived(
		status?.editable
			? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EDIT_FIELDS_FOR', { title })
			: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REFUSED_TOOLTIP', { reason: reasonText(status?.reason) }),
	);
</script>

{#if status}
	<a
		href="{base}/flex-objects/{type}/builder"
		class="inline-flex h-8 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-border bg-background px-3 text-xs font-medium shadow-sm transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring
			{status.editable ? '' : 'text-muted-foreground'}"
		title={tooltip}
		aria-label={tooltip}
	>
		{#if status.editable}<PencilRuler size={14} />{:else}<Lock size={13} />{/if}
		<span class="hidden md:inline">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EDIT_FIELDS')}</span>
	</a>
{/if}
