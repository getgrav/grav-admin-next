<script lang="ts">
	import {
		getObjects,
		type FlexDetailConfig,
		type FlexListFieldConfig,
		type FlexObject,
		type FlexObjectsPage,
	} from '$lib/api/endpoints/flexObjects';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { untrack } from 'svelte';
	import { confirmFlexDelete, deleteFlexObject, explainDeleteError } from '$lib/stores/flexDelete.svelte';
	import { objectHref } from '$lib/utils/flex-relations';
	import { Button } from '$lib/components/ui/button';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { linkClick } from '$lib/utils/navLink';
	import { toast } from 'svelte-sonner';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import FlexListCell from '$lib/components/flex-objects/FlexListCell.svelte';
	import type { FlexColumn } from '$lib/utils/flex-cell';
	import {
		ArrowDown,
		ArrowUp,
		ArrowUpDown,
		Loader2,
		Pencil,
		Trash2,
	} from 'lucide-svelte';

	interface Props {
		detail: FlexDetailConfig;
		localValue: string | number | boolean;
		/** Draw the title bar (off when a relation panel draws its own). */
		showHeader?: boolean;
		/** Ask the server what a delete changes before confirming (Flex Objects 2.0 relations). */
		checkReferences?: boolean;
		/** Told the number of matching items after each load. */
		ontotal?: (total: number) => void;
	}

	let { detail, localValue, showHeader = true, checkReferences = false, ontotal }: Props = $props();

	let data = $state<FlexObjectsPage | null>(null);
	let loading = $state(true);
	let error = $state(false);
	let currentPage = $state(1);
	let perPage = $state(10);
	let sortField = $state<string | null>(null);
	let sortOrder = $state<'asc' | 'desc'>('asc');
	let deletingKey = $state<string | null>(null);
	let loadSeq = 0;

	const columns = $derived.by<FlexColumn[]>(() => {
		const fields = detail.fields ?? {};
		const fieldTypes = detail.field_types ?? {};
		const fieldOptions = detail.field_options ?? {};
		return Object.entries(fields).map(([name, config]) => {
			const cfg: FlexListFieldConfig = config ?? {};
			return {
				name,
				label: cfg.field?.label ?? formatLabel(name),
				type: cfg.field?.type ?? fieldTypes[name] ?? 'text',
				width: cfg.width,
				link: cfg.link,
				thumbSize: cfg.thumb_size,
				options: fieldOptions[name],
			};
		});
	});

	const rangeStart = $derived(data && data.total > 0 ? (currentPage - 1) * perPage + 1 : 0);
	const rangeEnd = $derived(data ? Math.min(currentPage * perPage, data.total) : 0);
	const canEdit = $derived(detail.can_edit === true);
	const canDelete = $derived(detail.can_delete === true);
	const showActions = $derived(canEdit || canDelete);
	const colSpan = $derived(Math.max(columns.length + (showActions ? 1 : 0), 1));

	$effect(() => {
		detail;
		localValue;
		perPage = detail.limit ?? 10;
		sortField = detail.relation.sort?.by ?? null;
		sortOrder = detail.relation.sort?.dir === 'desc' ? 'desc' : 'asc';
		currentPage = 1;
	});

	$effect(() => {
		const relationType = detail.relation.type;
		const foreignKey = detail.relation.foreign_key;
		const value = localValue;
		const page = currentPage;
		const limit = perPage;
		const sort = sortField;
		const order = sortOrder;
		void loadObjects(relationType, foreignKey, value, page, limit, sort, order);
	});

	// A change to the related collection elsewhere (an Undo that restored an item, an edit in
	// another tab) reloads the rows and the count. Not during this table's own delete, which
	// reloads when it's done.
	$effect(() => {
		const relationType = detail.relation.type;
		return invalidations.subscribe(`flex-objects:${relationType}:*`, () => {
			if (deletingKey) return;
			untrack(() => void reload());
		});
	});

	function reload() {
		return loadObjects(detail.relation.type, detail.relation.foreign_key, localValue, currentPage, perPage, sortField, sortOrder);
	}

	function formatLabel(name: string): string {
		return name
			.replace(/_/g, ' ')
			.replace(/\b\w/g, (c) => c.toUpperCase());
	}

	async function loadObjects(
		type: string,
		foreignKey: string,
		value: string | number | boolean,
		page: number,
		limit: number,
		sort: string | null,
		order: 'asc' | 'desc',
	) {
		const seq = ++loadSeq;
		loading = true;
		error = false;
		try {
			const result = await getObjects(type, {
				page,
				perPage: limit,
				sort: sort ?? undefined,
				order: sort ? order : undefined,
				filters: { [foreignKey]: value },
			});
			// A newer load (another page, sort, or a reload) took over meanwhile.
			if (seq !== loadSeq) return;
			data = result;
			if (currentPage !== data.page) currentPage = data.page;
			ontotal?.(data.total);
		} catch {
			if (seq === loadSeq) error = true;
		} finally {
			if (seq === loadSeq) loading = false;
		}
	}

	function toggleSort(field: string) {
		if (sortField === field) {
			sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
		} else {
			sortField = field;
			sortOrder = 'asc';
		}
		currentPage = 1;
	}

	function fallback(key: string, text: string, params?: Record<string, string | number | boolean | Date | null | undefined>): string {
		return i18n.has(key) ? i18n.t(key, params) : text;
	}

	/** Accounts and groups open on their own screens, everything else in the generic editor. */
	function editHref(key: string): string {
		return `${base}${objectHref(detail.relation.type, key)}`;
	}

	function editObject(key: string) {
		goto(editHref(key));
	}

	async function confirmDeleteObject(object: FlexObject) {
		const choice = await confirmFlexDelete({
			type: detail.relation.type,
			key: object.key,
			label: typeof object.__label === 'string' ? object.__label : undefined,
			checkReferences,
			message: fallback(
				'ADMIN_NEXT.FLEX_OBJECTS.DELETE_CONFIRM',
				'Are you sure you want to delete this object? This action cannot be undone.',
			),
		});
		if (!choice) return;

		deletingKey = object.key;
		try {
			const label = typeof object.__label === 'string' && object.__label ? object.__label : object.key;
			await deleteFlexObject(detail.relation.type, object.key, label, choice);
			await reload();
		} catch (err) {
			const label = typeof object.__label === 'string' && object.__label ? object.__label : object.key;
			if (!explainDeleteError(err, label)) toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_DELETE_OBJECT'));
		} finally {
			deletingKey = null;
		}
	}
</script>

<div class="border-y border-border bg-muted/20">
	{#if showHeader}
		<div class="flex items-center justify-between border-b border-border px-4 py-2">
			<div class="min-w-0">
				<div class="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
					{detail.title ?? detail.label ?? detail.relation.type}
				</div>
			</div>
			{#if loading}
				<Loader2 size={14} class="animate-spin text-muted-foreground" />
			{/if}
		</div>
	{/if}

	{#if error}
		<div class="px-4 py-4 text-sm text-destructive">
			{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_LOAD_OBJECTS')}
		</div>
	{:else}
		<div class="overflow-x-auto">
			<table class="w-full text-sm">
				<thead class="border-b border-border bg-background/80 text-xs tracking-wide text-muted-foreground">
					<tr>
						{#each columns as col}
							<th
								class="px-4 py-2 text-start font-medium"
								style={col.width ? `width: ${col.width}%` : ''}
							>
								<button
									type="button"
									class="inline-flex items-center gap-1 hover:text-foreground"
									onclick={() => toggleSort(col.name)}
								>
									{col.label}
									{#if sortField === col.name}
										{#if sortOrder === 'asc'}
											<ArrowUp size={11} />
										{:else}
											<ArrowDown size={11} />
										{/if}
									{:else}
										<ArrowUpDown size={11} class="opacity-30" />
									{/if}
								</button>
							</th>
						{/each}
						{#if showActions}
							<th class="w-20 px-4 py-2 text-end font-medium">
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ACTIONS')}
							</th>
						{/if}
					</tr>
				</thead>
				<tbody>
					{#each data?.objects ?? [] as obj (obj.key)}
						<tr class="border-b border-border/70 bg-background/60">
							{#each columns as col}
								<td class="px-4 py-2 text-foreground">
									<FlexListCell {obj} {col} />
								</td>
							{/each}
							{#if showActions}
								<td class="px-4 py-2 text-end">
									<div class="inline-flex items-center gap-1">
										{#if canEdit}
											<a
												class="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
												aria-label={i18n.t('ADMIN_NEXT.EDIT')}
												title={i18n.t('ADMIN_NEXT.EDIT')}
												href={editHref(obj.key)}
												onclick={linkClick(() => editObject(obj.key))}
											>
												<Pencil size={14} />
											</a>
										{/if}
										{#if canDelete}
											<button
												type="button"
												class="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-60"
												aria-label={i18n.t('ADMIN_NEXT.DELETE')}
												title={i18n.t('ADMIN_NEXT.DELETE')}
												disabled={deletingKey === obj.key}
												onclick={() => confirmDeleteObject(obj)}
											>
												{#if deletingKey === obj.key}
													<Loader2 size={14} class="animate-spin" />
												{:else}
													<Trash2 size={14} />
												{/if}
											</button>
										{/if}
									</div>
								</td>
							{/if}
						</tr>
					{/each}

					{#if !loading && (data?.objects.length ?? 0) === 0}
						<tr>
							<td colspan={colSpan} class="px-4 py-5 text-center text-sm text-muted-foreground">
								{fallback('ADMIN_NEXT.FLEX_OBJECTS.NO_ITEMS_FOUND', 'No items found')}
							</td>
						</tr>
					{/if}
				</tbody>
			</table>
		</div>

		{#if data && data.totalPages > 0}
			<div class="flex items-center justify-between border-t border-border bg-background/70 px-4 py-2">
				<span class="text-xs text-muted-foreground">
					{fallback(
						'ADMIN_NEXT.FLEX_OBJECTS.DISPLAYING_RECORDS',
						`Displaying ${rangeStart} to ${rangeEnd} out of ${data.total} records`,
						{ from: rangeStart, to: rangeEnd, total: data.total },
					)}
				</span>
				{#if data.totalPages > 1}
					<div class="flex items-center gap-1">
						<Button
							variant="outline"
							size="icon"
							disabled={currentPage <= 1 || loading}
							onclick={() => currentPage = currentPage - 1}
							class="h-7 w-7"
							title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.PREVIOUS')}
						>
							<DirectionalIcon name="chevron-back" size={14} />
						</Button>
						<span class="min-w-16 text-center text-xs text-muted-foreground">
							{i18n.t('ADMIN_NEXT.PAGINATION.PAGE_OF', { current: currentPage, total: data.totalPages })}
						</span>
						<Button
							variant="outline"
							size="icon"
							disabled={currentPage >= data.totalPages || loading}
							onclick={() => currentPage = currentPage + 1}
							class="h-7 w-7"
							title={fallback('ADMIN_NEXT.FLEX_OBJECTS.NEXT', 'Next')}
						>
							<DirectionalIcon name="chevron-forward" size={14} />
						</Button>
					</div>
				{/if}
			</div>
		{/if}
	{/if}
</div>
