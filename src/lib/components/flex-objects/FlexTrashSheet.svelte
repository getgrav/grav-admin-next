<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { untrack } from 'svelte';
	import { getObjects, type FlexFieldInfo, type FlexObject } from '$lib/api/endpoints/flexObjects';
	import { getTrashEntry } from '$lib/api/endpoints/flexTrash';
	import { trashTitleOf } from '$lib/stores/flexTrash.svelte';
	import { FLEX_DATE_TYPES, FLEX_MEDIA_TYPES, cellValue, isScalarArray, type FlexColumn } from '$lib/utils/flex-cell';
	import { humanizeField, labelsFromRows, relationKeys } from '$lib/utils/flex-relations';
	import { expiresAt, groupByType, mediaNames, removedLabel, type TrashDetail, type TrashItem } from '$lib/utils/flex-trash';
	import { timeAgo } from '$lib/utils/time-ago';
	import { Button } from '$lib/components/ui/button';
	import LoadErrorState from '$lib/components/ui/LoadErrorState.svelte';
	import BuilderPanel from './builder/BuilderPanel.svelte';
	import FlexListCell from './FlexListCell.svelte';
	import { AlertTriangle, Archive, CornerDownRight, FileText, Hourglass, Link2, Loader2, Paperclip, Trash2, Undo2 } from 'lucide-svelte';

	/**
	 * One trash entry in a side sheet: the item as it was stored (read only,
	 * fields as the caller may read them), and what restoring it brings back:
	 * the other items of its batch, the references it puts back, and what
	 * can't come back. Restore and Delete permanently are handed to the page.
	 */
	interface Props {
		type: string;
		item: TrashItem;
		days: number;
		/** The directory's fields, in form order (metadata), for labels and how to show values. */
		fields: FlexFieldInfo[] | null;
		canRestore: boolean;
		busy: boolean;
		onclose: () => void;
		onrestore: (detail: TrashDetail, scope: 'batch' | 'entry') => void;
		onpurge: (detail: TrashDetail) => void;
	}

	let { type, item, days, fields, canRestore, busy, onclose, onrestore, onpurge }: Props = $props();

	let detail = $state<TrashDetail | null>(null);
	let error = $state<string | null>(null);
	let loading = $state(true);
	/** Labels of related and referring items, by `type\0key`; `missing` when the item isn't there. */
	let refLabels = $state<Record<string, { label?: string; missing?: boolean }>>({});

	async function load() {
		loading = true;
		error = null;
		const requested = item.id;
		try {
			const next = await getTrashEntry(type, requested);
			if (requested !== item.id) return;
			detail = next;
			lookUpLabels(next);
		} catch (err) {
			if (requested !== item.id) return;
			error = err instanceof Error ? err.message : '';
		} finally {
			if (requested === item.id) loading = false;
		}
	}

	$effect(() => {
		item.id;
		untrack(() => {
			detail = null;
			refLabels = {};
			load();
		});
	});

	/** Look up the labels of the keys the object points at and of the items it re-links, one request per collection. */
	function lookUpLabels(d: TrashDetail) {
		const wanted = new Map<string, Set<string>>();
		const want = (t: string, k: string) => {
			if (!wanted.has(t)) wanted.set(t, new Set());
			wanted.get(t)!.add(k);
		};
		for (const f of fields ?? []) {
			if (!f.relation) continue;
			for (const k of relationKeys(cellValue(d.object, f.name), f.relation.multiple)) want(f.relation.to, k);
		}
		for (const n of d.nullified) want(n.type, n.key);
		for (const [t, keys] of wanted) {
			const list = [...keys].slice(0, 100);
			getObjects(t, { keys: list, perPage: list.length })
				.then((page) => {
					// Another entry meanwhile (`detail` is a state proxy, so compare ids).
					if (detail?.id !== d.id) return;
					const found = labelsFromRows(page.objects, list);
					const next = { ...refLabels };
					for (const [k, v] of Object.entries(found)) next[`${t}\u0000${k}`] = v;
					refLabels = next;
				})
				.catch(() => {
					/* keys stay as they are */
				});
		}
	}

	function labelOf(t: string, k: string): string {
		return refLabels[`${t}\u0000${k}`]?.label ?? batchLabel(t, k) ?? k;
	}

	function batchLabel(t: string, k: string): string | null {
		return detail?.batch_entries.find((e) => e.type === t && e.key === k)?.label ?? null;
	}

	/**
	 * The label of a key a cleared reference lost. The key is of the relation's
	 * target, which is known for this collection's own fields; a reference
	 * cleared further down a cascade points at a collection in between.
	 */
	function removedKeyLabel(n: { type: string; relation: string }, k: string): string {
		const target = n.type === type ? fields?.find((f) => f.name === n.relation)?.relation?.to : undefined;
		return removedLabel(detail?.batch_entries ?? [], k, target ?? type) ?? k;
	}

	const deletedWhen = $derived(timeAgo(item.deleted_at * 1000, i18n.t));
	const deletedFull = $derived(new Date(item.deleted_at * 1000).toLocaleString());
	const expires = $derived(expiresAt(item.deleted_at, days));
	const inBatch = $derived(!!detail && (detail.batch_entries.length > 1 || detail.batch_hidden > 0));
	const restoreCount = $derived(detail ? detail.batch_entries.length + detail.batch_hidden : item.batch_size);

	/** The fields to show, in form order, skipping empty ones. */
	const rows = $derived.by(() => {
		if (!detail) return [];
		const obj = detail.object;
		const out: Array<{ col: FlexColumn; value: unknown; field?: FlexFieldInfo }> = [];
		if (fields && fields.length > 0) {
			for (const f of fields) {
				const value = cellValue(obj, f.name);
				if (isEmpty(value)) continue;
				out.push({ col: { name: f.name, label: f.label, type: f.type, options: f.options }, value, field: f });
			}
		} else {
			for (const [name, value] of Object.entries(obj)) {
				if (name.startsWith('__') || isEmpty(value)) continue;
				out.push({ col: { name, label: name, type: 'text' }, value });
			}
		}
		return out;
	});

	function isEmpty(value: unknown): boolean {
		if (value === null || value === undefined || value === '') return true;
		if (Array.isArray(value)) return value.length === 0;
		if (typeof value === 'object') return Object.keys(value as object).length === 0;
		return false;
	}

	/** Long text keeps its line breaks; everything else is shown as a list cell would. */
	function isLongText(row: { col: FlexColumn; value: unknown }): boolean {
		return typeof row.value === 'string' && !row.col.options && !FLEX_DATE_TYPES.has(row.col.type) && (row.value.length > 80 || row.value.includes('\n'));
	}

	const objectRow = $derived(detail ? ({ ...detail.object, key: item.key } as FlexObject) : null);
</script>

<BuilderPanel open variant="sheet" title={item.label} subtitle="{trashTitleOf(type)} · {item.key}" {onclose} {busy}>
	{#snippet icon()}
		<div class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
			<Archive size={16} />
		</div>
	{/snippet}

	<!-- When, by whom, until when -->
	<dl class="space-y-1.5 text-sm">
		<div class="flex items-start gap-2">
			<dt class="sr-only">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.COL_DELETED')}</dt>
			<Trash2 size={14} class="mt-0.5 shrink-0 text-muted-foreground" />
			<dd class="text-foreground" title={deletedFull}>
				{item.deleted_by
					? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETED_BY', { when: deletedWhen, user: item.deleted_by })
					: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETED_WHEN', { when: deletedWhen })}
			</dd>
		</div>
		<div class="flex items-start gap-2">
			<dt class="sr-only">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.KEPT')}</dt>
			<Hourglass size={14} class="mt-0.5 shrink-0 text-muted-foreground" />
			<dd class="text-muted-foreground">
				{expires === null
					? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.KEPT_FOREVER')
					: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.KEPT_UNTIL', { date: new Date(expires).toLocaleDateString() })}
			</dd>
		</div>
		{#if item.media}
			<div class="flex items-start gap-2">
				<dt class="sr-only">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.FILES')}</dt>
				<Paperclip size={14} class="mt-0.5 shrink-0 text-muted-foreground" />
				<dd class="text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.WITH_FILES')}</dd>
			</div>
		{/if}
		{#if !item.root}
			<div class="flex items-start gap-2">
				<dt class="sr-only">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.COL_BATCH')}</dt>
				<Link2 size={14} class="mt-0.5 shrink-0 text-muted-foreground" />
				<dd class="text-muted-foreground">
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETED_ALONG', { label: item.batch_root.label, title: trashTitleOf(item.batch_root.type) })}
				</dd>
			</div>
		{/if}
	</dl>

	{#if loading}
		<div class="flex items-center justify-center py-12">
			<Loader2 size={20} class="animate-spin text-muted-foreground" />
		</div>
	{:else if error !== null || !detail}
		<div class="mt-6">
			<LoadErrorState title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DETAIL_FAILED')} detail={error ?? ''} onretry={load} />
		</div>
	{:else}
		{#if inBatch}
			<section class="mt-6">
				<h3 class="text-xs font-medium uppercase tracking-wider text-muted-foreground">
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.BRINGS_BACK', { count: restoreCount })}
				</h3>
				<ul class="mt-2 divide-y divide-border rounded-md border border-border text-sm">
					{#each detail.batch_entries as entry (entry.id)}
						<li class="flex items-center gap-2 px-3 py-1.5 {entry.id === item.id ? 'bg-primary/5' : ''}" style="padding-inline-start: {0.75 + Math.min(entry.depth, 4) * 1}rem">
							{#if entry.depth > 0}
								<CornerDownRight size={12} class="shrink-0 text-muted-foreground/70" />
							{/if}
							<span class="min-w-0 flex-1 truncate {entry.id === item.id ? 'font-medium text-foreground' : 'text-foreground'}">{entry.label}</span>
							{#if entry.id === item.id}
								<span class="shrink-0 text-xs text-primary-text">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.THIS_ITEM')}</span>
							{/if}
							<span class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{trashTitleOf(entry.type)}</span>
						</li>
					{/each}
					{#if detail.batch_hidden > 0}
						<li class="px-3 py-1.5 text-xs text-muted-foreground">
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.HIDDEN', { count: detail.batch_hidden })}
						</li>
					{/if}
				</ul>
			</section>
		{/if}

		{#if detail.nullified.length > 0}
			<section class="mt-6">
				<h3 class="text-xs font-medium uppercase tracking-wider text-muted-foreground">
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RELINKS')}
				</h3>
				<p class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RELINKS_HELP')}</p>
				<ul class="mt-2 divide-y divide-border rounded-md border border-border text-sm">
					{#each detail.nullified as n, i (i)}
						{@const gone = refLabels[`${n.type}\u0000${n.key}`]?.missing}
						<li class="flex flex-col px-3 py-1.5">
							<span class="flex items-center gap-2">
								<span class="min-w-0 flex-1 truncate text-foreground {gone ? 'line-through decoration-muted-foreground/60' : ''}">{labelOf(n.type, n.key)}</span>
								<span class="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{trashTitleOf(n.type)}</span>
							</span>
							<span class="text-xs text-muted-foreground">
								{gone
									? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RELINK_GONE')
									: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RELINK_LINE', {
											field: (n.type === type ? fields?.find((f) => f.name === n.relation)?.label : undefined) ?? humanizeField(n.relation),
											values: n.removed.map((k) => removedKeyLabel(n, k)).join(', '),
										})}
							</span>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if detail.lost.length > 0}
			<section class="mt-6">
				<h3 class="text-xs font-medium uppercase tracking-wider text-muted-foreground">
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.LOST')}
				</h3>
				<div class="mt-2 space-y-2">
					{#each groupByType(detail.lost) as group (group.type)}
						<div class="flex gap-2 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
							<AlertTriangle size={14} class="mt-0.5 shrink-0 text-warning" />
							<div class="min-w-0">
								<p class="text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.LOST_NOTE', { count: group.items.length, title: trashTitleOf(group.type) })}</p>
								<p class="mt-0.5 truncate font-mono text-xs text-muted-foreground" title={group.items.map((l) => l.key).join(', ')}>
									{group.items.map((l) => l.key).join(', ')}
								</p>
							</div>
						</div>
					{/each}
				</div>
			</section>
		{/if}

		<section class="mt-6">
			<h3 class="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
				<FileText size={12} />
				{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DATA')}
			</h3>
			{#if rows.length === 0}
				<p class="mt-2 text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.NO_DATA')}</p>
			{:else}
				<dl class="mt-2 divide-y divide-border rounded-md border border-border">
					{#each rows as row (row.col.name)}
						<div class="grid grid-cols-1 gap-1 px-3 py-2 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:gap-3">
							<dt class="truncate text-xs font-medium text-muted-foreground sm:pt-0.5" title={row.col.label}>{row.col.label}</dt>
							<dd class="min-w-0 text-sm text-foreground">
								{#if row.field?.relation}
									<div class="flex flex-wrap gap-1">
										{#each relationKeys(row.value, row.field.relation.multiple) as k (k)}
											{@const info = refLabels[`${row.field.relation.to}\u0000${k}`]}
											{@const batched = info?.missing ? batchLabel(row.field.relation.to, k) : null}
											{#if batched}
												<span
													class="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
													title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.IN_TRASH_WITH_BATCH', { key: k })}
												>
													<Archive size={10} />
													{batched}
												</span>
											{:else}
												<span
													class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium {info?.missing ? 'bg-warning/15 text-warning' : 'bg-muted text-foreground'}"
													title={info?.missing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MISSING', { key: k }) : k}
												>
													{#if info?.missing}<AlertTriangle size={10} />{/if}
													{info?.label ?? k}
												</span>
											{/if}
										{/each}
									</div>
								{:else if FLEX_MEDIA_TYPES.has(row.col.type)}
									<div class="flex flex-wrap gap-1">
										{#each mediaNames(row.value) as name, i (i)}
											<span class="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs text-foreground">
												<Paperclip size={10} class="text-muted-foreground" />{name}
											</span>
										{/each}
									</div>
								{:else if isLongText(row)}
									<p class="line-clamp-6 whitespace-pre-wrap break-words">{row.value}</p>
								{:else if objectRow}
									<!-- Nested values read as a summary, the way a list cell shows them. -->
									<FlexListCell obj={objectRow} col={typeof row.value === 'object' && !isScalarArray(row.value) ? { ...row.col, type: 'text' } : row.col} />
								{/if}
							</dd>
						</div>
					{/each}
				</dl>
			{/if}
		</section>
	{/if}

	{#snippet footer()}
		<Button
			variant="ghost"
			size="sm"
			class="me-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
			disabled={busy || !detail}
			onclick={() => detail && onpurge(detail)}
		>
			<Trash2 size={14} />
			{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETE_PERMANENTLY')}
		</Button>
		{#if canRestore}
			{#if inBatch}
				<Button variant="outline" size="sm" disabled={busy || !detail} onclick={() => detail && onrestore(detail, 'entry')}>
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_ENTRY')}
				</Button>
			{/if}
			<Button size="sm" disabled={busy || !detail} onclick={() => detail && onrestore(detail, 'batch')} data-autofocus>
				{#if busy}<Loader2 size={14} class="animate-spin" />{:else}<Undo2 size={14} />{/if}
				{inBatch
					? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE_ALL', { count: restoreCount })
					: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.RESTORE')}
			</Button>
		{/if}
	{/snippet}
</BuilderPanel>
