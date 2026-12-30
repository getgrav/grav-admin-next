<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { untrack } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { ApiRequestError } from '$lib/api/client';
	import { getDirectoryMetadata, type FlexDirectoryInfo, type FlexFieldInfo } from '$lib/api/endpoints/flexObjects';
	import { emptyTrash, getTrashEntry, listTrash, purgeTrash, type TrashPage } from '$lib/api/endpoints/flexTrash';
	import { dialogs } from '$lib/stores/dialogs.svelte';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import {
		explainTrashError,
		loadTrashTitles,
		rememberTrashTitle,
		restoreWithFeedback,
		trashTitleOf,
	} from '$lib/stores/flexTrash.svelte';
	import { flexViewQuery } from '$lib/utils/flex-list-return';
	import { readTrashSettings, restoreLines, restoreNeedsConfirm, type TrashDetail, type TrashItem } from '$lib/utils/flex-trash';
	import { timeAgo } from '$lib/utils/time-ago';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import LoadErrorState from '$lib/components/ui/LoadErrorState.svelte';
	import AccessDenied from '$lib/components/ui/AccessDenied.svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import FlexPopover from '$lib/components/flex-objects/FlexPopover.svelte';
	import FlexTrashSheet from '$lib/components/flex-objects/FlexTrashSheet.svelte';
	import { Archive, Eye, FolderSearch, Layers, Loader2, MoreHorizontal, Paperclip, Search, SearchX, Trash2, Undo2, X } from 'lucide-svelte';

	/**
	 * The trash of one collection (Flex Objects 2.0): what was deleted, when
	 * and by whom, newest first. A row opens a side sheet with the item as it
	 * was and what restoring brings back; its ⋯ menu restores or deletes it
	 * for good. Shown only for collections with `trash` on, to people who may
	 * delete there.
	 */
	const type = $derived(page.params.type ?? '');

	let directory = $state<FlexDirectoryInfo | null>(null);
	let loadError = $state<{ status: number; message: string } | null>(null);
	let data = $state<TrashPage | null>(null);
	let loading = $state(true);
	let listFailed = $state(false);

	let search = $state('');
	let currentPage = $state(1);
	/** Entries in the whole trash, whatever the search (the list's total counts only the matches). */
	let allCount = $state<number | null>(null);
	const perPage = 20;

	/** The entry open in the side sheet. */
	let openItem = $state<TrashItem | null>(null);
	/** The ⋯ menu that is open, by entry id. */
	let menuFor = $state<string | null>(null);
	/** An entry being restored or purged, or `*` while the trash is emptied. */
	let busyId = $state<string | null>(null);

	const trash = $derived(data?.settings ?? readTrashSettings(directory?.trash));
	/** The server knows about trashes at all (Flex Objects 2.0); older ones send no `trash` block. */
	const serverHasTrash = $derived(directory !== null && directory.trash !== undefined);
	const can = $derived(directory?.can ?? null);
	const canDelete = $derived(!!can?.delete);
	const canRestore = $derived(!!can?.create);
	/** The detail sheet needs `read` as well as `delete` (`GET trash/{id}`). */
	const canRead = $derived(!!can?.read);
	const fields = $derived<FlexFieldInfo[] | null>(Array.isArray(directory?.fields) ? directory.fields : null);
	const title = $derived(directory?.title ?? type);
	const isSearching = $derived(search.trim() !== '');
	const rangeStart = $derived(data && data.total > 0 ? (currentPage - 1) * perPage + 1 : 0);
	const rangeEnd = $derived(data ? Math.min(currentPage * perPage, data.total) : 0);

	let loadSeq = 0;

	async function loadDirectory() {
		loading = true;
		loadError = null;
		data = null;
		openItem = null;
		search = '';
		currentPage = 1;
		const requested = type;
		loadTrashTitles();
		try {
			const meta = await getDirectoryMetadata(requested);
			if (requested !== type) return;
			directory = meta;
			allCount = readTrashSettings(meta.trash)?.count ?? null;
			rememberTrashTitle(requested, meta.title ?? requested);
			if (readTrashSettings(meta.trash) && meta.can?.delete) {
				await loadTrash();
			} else {
				loading = false;
			}
		} catch (err) {
			if (requested !== type) return;
			directory = null;
			loadError = { status: err instanceof ApiRequestError ? err.status : 0, message: err instanceof Error ? err.message : '' };
			loading = false;
		}
	}

	async function loadTrash() {
		const seq = ++loadSeq;
		const requested = type;
		loading = true;
		const query = search.trim();
		try {
			const result = await listTrash(requested, { page: currentPage, perPage, search: query || undefined });
			if (seq !== loadSeq || requested !== type) return;
			// A page emptied by a restore or purge: step back to the last page that has entries.
			if (result.items.length === 0 && result.total > 0 && currentPage > 1) {
				currentPage = Math.max(1, result.totalPages);
				return loadTrash();
			}
			data = result;
			if (!query) {
				allCount = result.total;
			} else {
				// The search total counts only the matches; ask for the whole trash's size alongside.
				listTrash(requested, { page: 1, perPage: 1 })
					.then((all) => {
						// Not when a later load (search cleared, an item purged) already counted.
						if (seq === loadSeq && requested === type) allCount = all.total;
					})
					.catch(() => {
						/* keep the last known count */
					});
			}
			listFailed = false;
		} catch (err) {
			if (seq !== loadSeq || requested !== type) return;
			if (!data) listFailed = true;
			else toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.LOAD_FAILED'), { description: err instanceof Error ? err.message : '' });
		} finally {
			if (seq === loadSeq) loading = false;
		}
	}

	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	function onSearchInput() {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			currentPage = 1;
			loadTrash();
		}, 300);
	}

	function clearSearch() {
		clearTimeout(searchTimer);
		search = '';
		currentPage = 1;
		loadTrash();
	}

	function goToPage(pg: number) {
		currentPage = pg;
		loadTrash();
	}

	// ── Actions ──────────────────────────────────────────────────────────

	/** Labels of a batch's items and of the items it re-links, for the outcome dialog. */
	function labelsOf(detail: TrashDetail | null, item: TrashItem): Map<string, string> {
		const labels = new Map<string, string>([[`${type}\u0000${item.key}`, item.label]]);
		for (const e of detail?.batch_entries ?? []) labels.set(`${e.type}\u0000${e.key}`, e.label);
		return labels;
	}

	/**
	 * Restore an entry: its whole batch unless `scope` is `entry`. A batch that
	 * brings back more than this item, puts back references or can't bring
	 * everything back says so first.
	 */
	async function restore(item: TrashItem, scope: 'batch' | 'entry' = 'batch', known: TrashDetail | null = null) {
		menuFor = null;
		let detail = known;
		if (scope === 'batch' && (item.batch_size > 1 || !detail)) {
			// The list doesn't say what a batch re-links or lost; the entry does (with `read`).
			if (!detail && canRead) {
				try {
					busyId = item.id;
					detail = await getTrashEntry(type, item.id);
				} catch (err) {
					// Without the entry the confirmation can't say what comes back: stop here.
					explainTrashError(err, { action: 'restore' });
					return;
				} finally {
					busyId = null;
				}
			}
			// Without the entry (no `read`), a batch still confirms with its size.
			if (detail ? restoreNeedsConfirm(detail) : item.batch_size > 1) {
				const count = detail ? detail.batch_entries.length + detail.batch_hidden : item.batch_size;
				const ok = await dialogs.confirm({
					title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_TITLE', { label: item.label }),
					message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_MESSAGE', { count }),
					items: detail ? restoreLines(detail, trashTitleOf, i18n) : [],
					confirmLabel: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_ALL', { count }),
				});
				if (!ok) return;
			}
		}
		await restoreWithFeedback({
			type,
			id: item.id,
			scope,
			label: item.label,
			labels: labelsOf(detail, item),
			onRestored: () => {
				if (openItem?.id === item.id) openItem = null;
			},
			// Also around a later "Restore the whole batch" or "Retry" from the refusal dialog:
			// the other actions wait, and the list reloads when it's done.
			onBusy: (busy) => {
				busyId = busy ? item.id : null;
				if (!busy) void loadTrash();
			},
		});
	}

	/** Delete an entry's whole batch for good, after a destructive confirmation. */
	async function purge(item: TrashItem) {
		menuFor = null;
		const others = item.batch_size - 1;
		const ok = await dialogs.confirm({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PERMANENT_TITLE', { label: item.label }),
			message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PURGE_MESSAGE', { count: others }),
			confirmLabel: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETE_PERMANENTLY'),
			variant: 'destructive',
		});
		if (!ok) return;
		busyId = item.id;
		try {
			const purged = await purgeTrash(type, item.id);
			toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PURGED', { count: purged }));
			openItem = null;
		} catch (err) {
			explainTrashError(err, { action: 'purge' });
		} finally {
			busyId = null;
			await loadTrash();
		}
	}

	async function empty() {
		const count = allCount ?? data?.total ?? 0;
		const ok = await dialogs.confirm({
			title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.EMPTY_TITLE', { title }),
			message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.EMPTY_MESSAGE', { count }),
			confirmLabel: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.EMPTY_TRASH'),
			variant: 'destructive',
		});
		if (!ok) return;
		busyId = '*';
		try {
			const purged = await emptyTrash(type);
			toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PURGED', { count: purged }));
			search = '';
			currentPage = 1;
		} catch (err) {
			explainTrashError(err, { action: 'empty' });
		} finally {
			busyId = null;
			await loadTrash();
		}
	}

	function deletedTitle(item: TrashItem): string {
		return new Date(item.deleted_at * 1000).toLocaleString();
	}

	$effect(() => {
		type;
		untrack(() => loadDirectory());
		return () => clearTimeout(searchTimer);
	});

	// A delete or restore elsewhere changes this trash too.
	$effect(() => {
		const current = type;
		const reload = () => {
			if (directory?.type === current && data && busyId === null) untrack(() => loadTrash());
		};
		const unsub = invalidations.subscribe(`flex-objects:${current}:*`, reload);
		return () => unsub();
	});
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.APP.PAGE_TITLE', { name: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PAGE_TITLE', { title }) })}</title>
</svelte:head>

<div class="flex h-full flex-col">
	<StickyHeader noBorder>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="min-w-0">
						{#if !scrolled}
							<a
								href="{base}/flex-objects/{type}{flexViewQuery(type)}"
								class="mb-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
							>
								<DirectionalIcon name="chevron-back" size={12} />
								{title}
							</a>
						{/if}
						<h1 class="flex items-center gap-2 truncate font-semibold tracking-tight text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-xl'}">
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.TITLE')}
						</h1>
						{#if !scrolled && trash && data}
							<p class="mt-0.5 text-xs text-muted-foreground">
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ITEM_COUNT', { count: allCount ?? data.total })}
								<span aria-hidden="true">·</span>
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.KEPT_FOR', { days: trash.days })}
							</p>
						{/if}
					</div>
					{#if data && (allCount ?? data.total) > 0}
						<Button variant="outline" size="sm" onclick={empty} disabled={busyId !== null}>
							{#if busyId === '*'}<Loader2 size={14} class="animate-spin" />{:else}<Trash2 size={14} />{/if}
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.EMPTY_TRASH')}
						</Button>
					{/if}
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	{#if loadError}
		{#if loadError.status === 404}
			<div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center" role="alert">
				<div class="rounded-full bg-muted p-3">
					<FolderSearch size={24} class="text-muted-foreground" />
				</div>
				<div class="max-w-md space-y-1">
					<h2 class="text-base font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NOT_FOUND.TITLE')}</h2>
					<p class="text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NOT_FOUND.MESSAGE', { type })}</p>
				</div>
				<Button variant="outline" size="sm" onclick={() => goto(`${base}/flex-objects`)}>
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NOT_FOUND.ALL_COLLECTIONS')}
				</Button>
			</div>
		{:else if loadError.status === 403}
			<AccessDenied message={loadError.message || undefined} />
		{:else}
			<LoadErrorState title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_LOAD_DIRECTORY')} detail={loadError.message} onretry={loadDirectory} />
		{/if}
	{:else if loading && !data}
		<div class="flex flex-1 items-center justify-center">
			<Loader2 size={24} class="animate-spin text-muted-foreground" />
		</div>
	{:else if directory && !trash}
		<!-- No trash here: off for this collection, or a server without trashes -->
		<div class="flex flex-1 items-start justify-center px-6 py-12">
			<div class="w-full max-w-md rounded-lg border border-dashed border-border bg-muted/20 px-6 py-10 text-center">
				<div class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
					<Archive size={18} />
				</div>
				<h2 class="text-base font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.OFF_TITLE')}</h2>
				<p class="mt-1 text-sm text-muted-foreground">
					{serverHasTrash
						? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.OFF_MESSAGE', { title })
						: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.OFF_OLD_SERVER')}
				</p>
				<Button variant="outline" size="sm" class="mt-4" onclick={() => goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`)}>
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.BACK_TO', { title })}
				</Button>
			</div>
		</div>
	{:else if directory && !canDelete}
		<AccessDenied message={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FORBIDDEN', { title })} />
	{:else if listFailed}
		<LoadErrorState title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.LOAD_FAILED')} onretry={loadTrash} />
	{:else if data && data.total === 0 && !isSearching}
		<div class="flex flex-1 items-start justify-center px-6 py-12">
			<div class="w-full max-w-md rounded-lg border border-dashed border-border bg-muted/20 px-6 py-10 text-center">
				<div class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
					<Archive size={18} />
				</div>
				<h2 class="text-base font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.EMPTY_STATE_TITLE')}</h2>
				<p class="mt-1 text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.KEPT_FOR', { days: trash?.days ?? 0 })}</p>
				<Button variant="outline" size="sm" class="mt-4" onclick={() => goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`)}>
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.BACK_TO', { title })}
				</Button>
			</div>
		</div>
	{:else if data}
		<div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
			<div class="relative min-w-40 flex-1">
				<Search size={14} class="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
				<input
					type="text"
					class="h-8 w-full rounded-md border border-input bg-muted/50 ps-9 pe-8 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
					placeholder={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.SEARCH')}
					aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.SEARCH')}
					bind:value={search}
					oninput={onSearchInput}
				/>
				{#if search}
					<button
						type="button"
						class="absolute end-2 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
						aria-label={i18n.t('ADMIN_NEXT.CLEAR_SEARCH')}
						title={i18n.t('ADMIN_NEXT.CLEAR_SEARCH')}
						onclick={clearSearch}
					>
						<X size={13} />
					</button>
				{/if}
			</div>
		</div>

		{#if data.total === 0}
			<div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
				<div class="rounded-full bg-muted p-3">
					<SearchX size={22} class="text-muted-foreground" />
				</div>
				<div class="space-y-1">
					<h2 class="text-base font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EMPTY.NO_MATCH_TITLE')}</h2>
					<p class="text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.NO_MATCH', { search: search.trim() })}</p>
				</div>
				<Button variant="outline" size="sm" onclick={clearSearch}>{i18n.t('ADMIN_NEXT.CLEAR_SEARCH')}</Button>
			</div>
		{:else}
			<div class="flex-1 overflow-auto {loading ? 'opacity-60 transition-opacity' : ''}">
				<table class="w-full">
					<thead class="sticky top-0 z-10 bg-background">
						<tr class="border-b border-border">
							<th class="w-2/5 px-4 py-2 text-start text-xs font-medium uppercase tracking-wider text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.COL_ITEM')}</th>
							<th class="px-4 py-2 text-start text-xs font-medium uppercase tracking-wider text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.COL_DELETED')}</th>
							<th class="hidden px-4 py-2 text-start text-xs font-medium uppercase tracking-wider text-muted-foreground lg:table-cell">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.COL_BY')}</th>
							<th class="hidden px-4 py-2 text-start text-xs font-medium uppercase tracking-wider text-muted-foreground md:table-cell">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.COL_BATCH')}</th>
							<th class="w-14 px-4 py-2"><span class="sr-only">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ACTIONS')}</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.items as item, index (item.id)}
							<tr class="group border-b border-border transition-colors hover:bg-muted/50 {busyId === item.id ? 'opacity-60' : ''}">
								<td class="max-w-0 px-4 py-2.5 text-sm">
									{#if canRead}
										<button
											type="button"
											class="block max-w-full truncate text-start font-medium text-primary-text hover:underline"
											title={item.label}
											onclick={() => (openItem = item)}
										>
											{item.label}
										</button>
									{:else}
										<span class="block max-w-full truncate font-medium text-foreground" title={item.label}>{item.label}</span>
									{/if}
									<span class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
										<span class="truncate font-mono">{item.key}</span>
										{#if item.media}
											<Paperclip size={11} class="shrink-0" aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.WITH_FILES')} />
										{/if}
									</span>
								</td>
								<td class="whitespace-nowrap px-4 py-2.5 text-sm text-foreground">
									<span title={deletedTitle(item)}>{timeAgo(item.deleted_at * 1000, i18n.t)}</span>
									{#if item.deleted_by}
										<span class="block text-xs text-muted-foreground lg:hidden">{item.deleted_by}</span>
									{/if}
								</td>
								<td class="hidden px-4 py-2.5 text-sm text-muted-foreground lg:table-cell">{item.deleted_by ?? '–'}</td>
								<td class="hidden px-4 py-2.5 text-sm md:table-cell">
									{#if item.root && item.batch_size > 1}
										<button
											type="button"
											class="inline-flex items-center gap-1.5 text-muted-foreground enabled:hover:text-foreground enabled:hover:underline"
											disabled={!canRead}
											onclick={() => (openItem = item)}
										>
											<Layers size={13} />
											{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.WITH_OTHERS', { count: item.batch_size - 1 })}
										</button>
									{:else if !item.root}
										<button
											type="button"
											class="inline-flex max-w-full items-center gap-1.5 text-muted-foreground enabled:hover:text-foreground enabled:hover:underline"
											title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETED_ALONG', { label: item.batch_root.label, title: trashTitleOf(item.batch_root.type) })}
											disabled={!canRead}
											onclick={() => (openItem = item)}
										>
											<Layers size={13} class="shrink-0" />
											<span class="truncate">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.WITH_ROOT', { label: item.batch_root.label })}</span>
										</button>
									{:else}
										<span class="text-muted-foreground/60">–</span>
									{/if}
								</td>
								<td class="px-4 py-2.5 text-end">
									{#if busyId === item.id}
										<Loader2 size={14} class="ms-auto me-2 animate-spin text-muted-foreground" />
									{:else}
										<FlexPopover
											bind:open={() => menuFor === item.id, (v) => (menuFor = v ? item.id : null)}
											label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.ROW_ACTIONS', { label: item.label })}
											triggerClass="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
											panelClass="w-56 py-1 {index >= 3 && index >= data.items.length - 2 ? 'bottom-full top-auto! mt-0! mb-1' : ''}"
											disabled={busyId !== null}
										>
											{#snippet trigger()}<MoreHorizontal size={16} />{/snippet}
											{#if canRead}
												<button type="button" class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm hover:bg-accent" onclick={() => { menuFor = null; openItem = item; }}>
													<Eye size={14} class="text-muted-foreground" />
													{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.VIEW')}
												</button>
											{/if}
											{#if canRestore}
												<button type="button" class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm hover:bg-accent" onclick={() => restore(item)}>
													<Undo2 size={14} class="text-muted-foreground" />
													{item.batch_size > 1
														? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_ALL', { count: item.batch_size })
														: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE')}
												</button>
											{/if}
											{#if canRead || canRestore}
												<div class="my-1 border-t border-border"></div>
											{/if}
											<button type="button" class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm text-destructive hover:bg-destructive/10" onclick={() => purge(item)}>
												<Trash2 size={14} />
												{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETE_PERMANENTLY')}
											</button>
										</FlexPopover>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

			{#if data.total > 0}
				<div class="flex items-center justify-between gap-2 border-t border-border px-4 py-2">
					<span class="text-xs text-muted-foreground">
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DISPLAYING_RECORDS', { from: rangeStart, to: rangeEnd, total: data.total })}
					</span>
					{#if data.totalPages > 1}
						<div class="flex items-center gap-1">
							<Button variant="outline" size="icon" class="h-7 w-7" disabled={currentPage <= 1 || loading} onclick={() => goToPage(currentPage - 1)} title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.PREVIOUS')} aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.PREVIOUS')}>
								<DirectionalIcon name="chevron-back" size={14} />
							</Button>
							<span class="px-2 text-xs tabular-nums text-muted-foreground">{currentPage} / {data.totalPages}</span>
							<Button variant="outline" size="icon" class="h-7 w-7" disabled={currentPage >= data.totalPages || loading} onclick={() => goToPage(currentPage + 1)} title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEXT')} aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEXT')}>
								<DirectionalIcon name="chevron-forward" size={14} />
							</Button>
						</div>
					{/if}
				</div>
			{/if}
		{/if}
	{/if}
</div>

{#if openItem}
	<FlexTrashSheet
		{type}
		item={openItem}
		days={trash?.days ?? 0}
		{fields}
		{canRestore}
		busy={busyId === openItem.id}
		onclose={() => (openItem = null)}
		onrestore={(detail, scope) => openItem && restore(openItem, scope, detail)}
		onpurge={() => openItem && purge(openItem)}
	/>
{/if}
