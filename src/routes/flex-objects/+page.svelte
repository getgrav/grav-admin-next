<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { base } from '$app/paths';
	import { goto } from '$app/navigation';
	import { auth } from '$lib/stores/auth.svelte';
	import { sidebarStore } from '$lib/stores/sidebar.svelte';
	import {
		type FlexAvailableDirectory,
		type FlexDirectoryInfo,
		type FlexDoctorCounts,
		type FlexOverviewEntry,
	} from '$lib/api/endpoints/flexObjects';
	import { getPluginConfig, savePluginConfig } from '$lib/api/endpoints/gpm';
	import { forgetBuilderStatus, getCollectionsOverview, type BuilderStatus } from '$lib/api/endpoints/flexBuilder';
	import { reasonText } from '$lib/components/flex-objects/builder/field-types';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { faIconClass } from '$lib/utils/fa-icon';
	import { timeAgo } from '$lib/utils/time-ago';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import LoadErrorState from '$lib/components/ui/LoadErrorState.svelte';
	import { toast } from 'svelte-sonner';
	import { onMount } from 'svelte';
	import { Loader2, Database, CircleAlert, AlertTriangle, Power, Plus, PencilRuler, Lock } from 'lucide-svelte';

	let entries = $state<(FlexOverviewEntry & { builder?: BuilderStatus })[]>([]);
	/** The server offers the collection builder to this user (Flex Objects 2.0, super admins). */
	let canBuild = $state(false);
	/** First load done; later refetches (focus, invalidation) keep the cards on screen. */
	let loaded = $state(false);
	let loadError = $state('');

	const enabled = $derived(entries.filter((e): e is FlexDirectoryInfo => e.enabled !== false));
	const available = $derived(entries.filter((e): e is FlexAvailableDirectory => e.enabled === false));

	// Enable confirmation
	let enableTarget = $state<FlexAvailableDirectory | null>(null);
	let enabling = $state(false);

	async function load() {
		loadError = '';
		try {
			const overview = await getCollectionsOverview();
			entries = overview.entries;
			canBuild = overview.features.includes('builder');
			forgetBuilderStatus();
		} catch (err) {
			loadError = err instanceof Error ? err.message : '';
		} finally {
			loaded = true;
		}
	}

	function entryBuilder(entry: FlexOverviewEntry): BuilderStatus | null {
		return (entry as { builder?: BuilderStatus }).builder ?? null;
	}

	function doctorCounts(dir: FlexDirectoryInfo): FlexDoctorCounts | null {
		const d = dir.doctor;
		if (!d || Array.isArray(d)) return null;
		return d.errors > 0 || d.warnings > 0 ? d : null;
	}

	async function enable() {
		const target = enableTarget;
		if (!target) return;
		enabling = true;
		try {
			// Add the blueprint to plugins.flex-objects.directories through the
			// normal plugin settings save, the same as ticking it on the
			// Flex Objects settings page.
			const { data, etag } = await getPluginConfig('flex-objects');
			const current = Array.isArray(data.directories) ? (data.directories as string[]) : [];
			if (!current.includes(target.blueprint)) {
				await savePluginConfig('flex-objects', { directories: [...current, target.blueprint] }, etag);
			}
			toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.ENABLED', { title: target.title }));
			enableTarget = null;
			await Promise.all([load(), sidebarStore.load()]);
		} catch (err) {
			toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.ENABLE_FAILED'));
		} finally {
			enabling = false;
		}
	}

	onMount(() => {
		load();
		const unsub = invalidations.subscribe('flex-objects:*', () => load());
		const unsubFocus = invalidations.subscribe('*:focus', () => load());
		return () => {
			unsub();
			unsubFocus();
		};
	});
</script>

{#snippet builderAction(dir: FlexOverviewEntry)}
	{@const status = canBuild ? entryBuilder(dir) : null}
	{#if status}
		<!-- A refused collection still links to the builder, which explains why and shows the file. -->
		<a
			href="{base}/flex-objects/{dir.type}/builder"
			class="relative z-10 ms-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring
				{status.editable ? 'text-muted-foreground hover:bg-accent hover:text-foreground' : 'text-muted-foreground/60 hover:text-muted-foreground'}"
			title={status.editable
				? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EDIT_FIELDS_FOR', { title: dir.title })
				: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REFUSED_TOOLTIP', { reason: reasonText(status.reason) })}
			aria-label={status.editable
				? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EDIT_FIELDS_FOR', { title: dir.title })
				: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REFUSED_TOOLTIP', { reason: reasonText(status.reason) })}
		>
			{#if status.editable}<PencilRuler size={13} />{:else}<Lock size={12} />{/if}
			{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EDIT_FIELDS')}
		</a>
	{/if}
{/snippet}

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.APP.PAGE_TITLE', { name: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.TITLE') })}</title>
</svelte:head>

<div class="flex h-full flex-col">
	<StickyHeader noBorder>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="min-w-0">
						<h1 class="font-semibold tracking-tight text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-xl'}">
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.TITLE')}
						</h1>
						{#if !scrolled && loaded && !loadError}
							<p class="mt-0.5 text-xs text-muted-foreground">
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.COUNT', { count: enabled.length })}
							</p>
						{/if}
					</div>
					{#if canBuild}
						<Button size="sm" class="shrink-0" disabled={auth.demoMode} onclick={() => goto(`${base}/flex-objects/builder/new`)}>
							<Plus size={14} />
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NEW_COLLECTION')}
						</Button>
					{/if}
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	{#if !loaded}
		<div class="flex flex-1 items-center justify-center">
			<Loader2 size={24} class="animate-spin text-muted-foreground" />
		</div>
	{:else if loadError}
		<LoadErrorState title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.FAILED_TO_LOAD')} detail={loadError} onretry={load} />
	{:else}
		<div class="flex-1 overflow-y-auto px-6 pb-8">
			{#if enabled.length === 0}
				<div class="mx-auto mt-6 max-w-md rounded-lg border border-dashed border-border bg-muted/20 px-6 py-10 text-center">
					<div class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
						<Database size={18} />
					</div>
					<h2 class="text-base font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.EMPTY_TITLE')}</h2>
					<p class="mt-1 text-sm text-muted-foreground">
						{available.length > 0
							? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.EMPTY_ENABLE')
							: canBuild
								? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EMPTY_OVERVIEW')
								: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.EMPTY_CREATE')}
					</p>
					{#if canBuild}
						<Button size="sm" class="mt-4" disabled={auth.demoMode} onclick={() => goto(`${base}/flex-objects/builder/new`)}>
							<Plus size={14} />
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NEW_COLLECTION')}
						</Button>
					{/if}
				</div>
			{:else}
				<div class="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2 xl:grid-cols-3">
					{#each enabled as dir (dir.type)}
						{@const doctor = doctorCounts(dir)}
						<div
							class="group relative flex min-w-0 flex-col rounded-lg border border-border bg-card p-4 transition-colors focus-within:border-primary/40 hover:border-primary/40 hover:bg-muted/30"
						>
							<div class="flex items-start gap-3">
								<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
									<i class="{faIconClass(dir.icon) || 'fa-solid fa-list'} text-sm"></i>
								</div>
								<div class="min-w-0 flex-1">
									<div class="flex items-center gap-2">
										<a
											href="{base}/flex-objects/{dir.type}"
											class="truncate text-sm font-semibold text-foreground outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] group-hover:text-primary-text focus-visible:after:ring-2 focus-visible:after:ring-ring"
										>{dir.title}</a>
										{#if doctor}
											<span
												class="ms-auto inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.625rem] font-semibold {doctor.errors > 0
													? 'bg-destructive/15 text-destructive'
													: 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}"
												title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DOCTOR.SUMMARY', { errors: doctor.errors, warnings: doctor.warnings })}
											>
												{#if doctor.errors > 0}<CircleAlert size={10} />{:else}<AlertTriangle size={10} />{/if}
												{doctor.errors > 0 ? doctor.errors : doctor.warnings}
											</span>
										{/if}
									</div>
									{#if dir.description}
										<p class="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{dir.description}</p>
									{/if}
								</div>
							</div>
							{#if typeof dir.count === 'number' || dir.updated || (canBuild && entryBuilder(dir))}
								<div class="mt-auto flex items-center gap-3 pt-3 text-xs text-muted-foreground">
									{#if typeof dir.count === 'number'}
										<span class="font-medium text-foreground tabular-nums">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ITEM_COUNT', { count: dir.count })}</span>
									{/if}
									{#if dir.updated}
										<span title={new Date(dir.updated * 1000).toLocaleString()}>
											{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.UPDATED', { when: timeAgo(dir.updated * 1000, i18n.t) })}
										</span>
									{/if}
									{@render builderAction(dir)}
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}

			{#if available.length > 0}
				<div class="mt-8">
					<h2 class="text-sm font-semibold text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.AVAILABLE')}</h2>
					<p class="mt-0.5 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.AVAILABLE_HELP')}</p>
					<div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
						{#each available as dir (dir.type)}
							<div class="flex min-w-0 items-start gap-3 rounded-lg border border-dashed border-border p-4">
								<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
									<i class="{faIconClass(dir.icon) || 'fa-solid fa-list'} text-sm"></i>
								</div>
								<div class="min-w-0 flex-1">
									<span class="block truncate text-sm font-semibold text-foreground">{dir.title}</span>
									{#if dir.description}
										<p class="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{dir.description}</p>
									{/if}
									<p class="mt-1 truncate font-mono text-[0.6875rem] text-muted-foreground/80" title={dir.blueprint}>{dir.type}</p>
									{#if canBuild && entryBuilder(dir)?.editable}
										<div class="mt-1.5 -ms-2">{@render builderAction(dir)}</div>
									{/if}
								</div>
								<Button variant="outline" size="sm" class="shrink-0" disabled={auth.demoMode} onclick={() => (enableTarget = dir)}>
									<Power size={13} />
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.ENABLE')}
								</Button>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</div>
	{/if}
</div>

<ConfirmModal
	open={enableTarget !== null}
	title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.ENABLE_TITLE', { title: enableTarget?.title ?? '' })}
	message={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.ENABLE_CONFIRM', { title: enableTarget?.title ?? '' })}
	confirmLabel={enabling ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.ENABLING') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.ENABLE')}
	onconfirm={enable}
	oncancel={() => (enableTarget = null)}
/>
