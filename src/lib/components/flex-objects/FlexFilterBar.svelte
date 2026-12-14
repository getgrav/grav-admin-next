<script lang="ts">
	import { onDestroy } from 'svelte';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { ChevronLeft, Check, SlidersHorizontal, X, Search } from 'lucide-svelte';
	import SegmentedToggle from '$lib/components/ui/SegmentedToggle.svelte';
	import FlexPopover from './FlexPopover.svelte';
	import RelationPicker from './RelationPicker.svelte';
	import type { FlexFieldInfo } from '$lib/api/endpoints/flexObjects';
	import { activeFilters, filterSummary, isActiveFilter, type FlexFilter, type FlexFilters } from '$lib/utils/flex-list';
	import type { FlexRelationsInfo } from '$lib/utils/flex-relations';

	/**
	 * The list's Filter button and the chips for the filters in use. Which
	 * fields can be filtered, and how, comes from the directory metadata
	 * (`fields[].filter`, Flex Objects 2.0).
	 */
	interface Props {
		/** Fields with a non-null `filter`. */
		fields: FlexFieldInfo[];
		filters: FlexFilters;
		onchange: (filters: FlexFilters) => void;
		/** The directory's relations, for the target and permissions of relation filters. */
		relations?: FlexRelationsInfo | null;
		/** Known labels of relation filter values, by field and key. */
		labels?: Record<string, Record<string, string>>;
		/** Told the labels a relation picker learns, by field. */
		onlabels?: (field: string, labels: Record<string, string>) => void;
		/**
		 * A translatable collection's non-source languages, for "Untranslated in"
		 * (Flex Objects 2 Phase 5B). Empty hides it.
		 */
		languages?: { code: string; name: string }[];
		/** The language picked in "Untranslated in", or `''`. */
		untranslated?: string;
		onuntranslated?: (lang: string) => void;
		/** Clear all: every filter, "Untranslated in" too. Without it Clear all empties `filters`. */
		onclear?: () => void;
	}

	let {
		fields,
		filters,
		onchange,
		relations = null,
		labels = {},
		onlabels,
		languages = [],
		untranslated = '',
		onuntranslated,
		onclear,
	}: Props = $props();

	/** The editor key of "Untranslated in"; field names never start with two underscores and a dash. */
	const UNTRANSLATED = '__-untranslated';
	const untranslatedName = $derived(languages.find((l) => l.code === untranslated)?.name ?? untranslated);

	let open = $state(false);
	/** The field whose editor is showing, or null for the field list. */
	let editing = $state<string | null>(null);
	let fieldQuery = $state('');
	let optionQuery = $state('');

	const active = $derived(activeFilters(filters));
	const activeCount = $derived(Object.keys(active).length + (untranslated ? 1 : 0));
	const editingField = $derived(fields.find((f) => f.name === editing) ?? null);
	const shownFields = $derived.by(() => {
		const q = fieldQuery.trim().toLowerCase();
		return q ? fields.filter((f) => f.label.toLowerCase().includes(q) || f.name.toLowerCase().includes(q)) : fields;
	});

	const boolOptions = $derived<{ value: 'any' | 'yes' | 'no'; label: string }[]>([
		{ value: 'any', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.ANY') },
		{ value: 'yes', label: i18n.t('ADMIN_NEXT.YES') },
		{ value: 'no', label: i18n.t('ADMIN_NEXT.NO') },
	]);

	/** Open the editor for one field (used by the chips). */
	export function openField(name: string) {
		editing = name;
		optionQuery = '';
		open = true;
	}

	/** Open "Untranslated in" (used by its chip). */
	export function openUntranslated() {
		openField(UNTRANSLATED);
	}

	function clearAll() {
		if (onclear) onclear();
		else onchange({});
	}

	$effect(() => {
		if (!open) {
			editing = null;
			fieldQuery = '';
		}
	});

	function setFilter(name: string, filter: FlexFilter | null) {
		const next = { ...filters };
		if (filter && isActiveFilter(filter)) next[name] = filter;
		else delete next[name];
		onchange(next);
	}

	// Text and number boxes apply as you type, after a short pause.
	let typingTimer: ReturnType<typeof setTimeout> | undefined;
	function setFilterSoon(name: string, filter: FlexFilter) {
		clearTimeout(typingTimer);
		typingTimer = setTimeout(() => setFilter(name, filter), 350);
	}

	// The filters changing from outside (Clear all, a chip removed, another view from the
	// address bar) drops a pending edit, which would otherwise bring the old value back.
	$effect(() => {
		filters;
		clearTimeout(typingTimer);
	});
	onDestroy(() => clearTimeout(typingTimer));

	function boolValue(name: string): 'any' | 'yes' | 'no' {
		const f = filters[name];
		return f?.kind === 'boolean' ? (f.value ? 'yes' : 'no') : 'any';
	}

	function selectValues(name: string): string[] {
		const f = filters[name];
		return f?.kind === 'select' || f?.kind === 'relation' ? f.values : [];
	}

	/** Option labels for a field's chip: its fixed options, or the relation labels learnt so far. */
	function optionLabels(field: FlexFieldInfo): Record<string, string> | undefined {
		return field.options ?? labels[field.name];
	}

	function relationTarget(field: FlexFieldInfo) {
		const fwd = relations?.forward.find((r) => r.name === field.name);
		return { to: field.relation?.to ?? fwd?.to ?? '', title: fwd?.to_title, can: fwd ? fwd.can.list : undefined };
	}

	function rangeValue(name: string, end: 'from' | 'to'): string {
		const f = filters[name];
		return f && (f.kind === 'date' || f.kind === 'number') ? (f[end] ?? '') : '';
	}

	function textValue(name: string): string {
		const f = filters[name];
		return f?.kind === 'text' ? f.contains : '';
	}

	function toggleOption(field: FlexFieldInfo, value: string) {
		const current = selectValues(field.name);
		const values = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
		setFilter(field.name, { kind: field.filter === 'relation' ? 'relation' : 'select', values });
	}

	function setRange(field: FlexFieldInfo, end: 'from' | 'to', value: string) {
		const kind = field.filter === 'number' ? 'number' : 'date';
		const next = { kind, from: rangeValue(field.name, 'from'), to: rangeValue(field.name, 'to'), [end]: value } as FlexFilter;
		if (kind === 'number') setFilterSoon(field.name, next);
		else setFilter(field.name, next);
	}

	function optionEntries(field: FlexFieldInfo): [string, string][] {
		const entries = Object.entries(field.options ?? {});
		const q = optionQuery.trim().toLowerCase();
		return q ? entries.filter(([v, l]) => l.toLowerCase().includes(q) || v.toLowerCase().includes(q)) : entries;
	}

	function summary(field: FlexFieldInfo, filter: FlexFilter): string {
		return filterSummary(filter, optionLabels(field), i18n.t);
	}

	const inputClass =
		'h-8 w-full rounded-md border border-input bg-muted/50 px-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring';
	const sectionLabel = 'text-[0.6875rem] font-medium uppercase tracking-wider text-muted-foreground';
</script>

<FlexPopover
	bind:open
	label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.TITLE')}
	panelClass="w-72"
	triggerClass="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[0.75rem] font-medium transition-colors {activeCount > 0
		? 'border-primary bg-primary/10 text-primary-text'
		: 'border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground'}"
>
	{#snippet trigger()}
		<SlidersHorizontal size={14} />
		<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.PAGES.FILTER.BUTTON')}</span>
		{#if activeCount > 0}
			<span class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-semibold text-primary-foreground">
				{activeCount}
			</span>
		{/if}
	{/snippet}

	{#if editing === UNTRANSLATED && languages.length > 0}
		<div class="flex items-center gap-1 border-b border-border px-2 py-1.5">
			<button
				type="button"
				class="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
				aria-label={i18n.t('ADMIN_NEXT.BACK')}
				title={i18n.t('ADMIN_NEXT.BACK')}
				onclick={() => (editing = null)}
			>
				<ChevronLeft size={14} class="flip-rtl" />
			</button>
			<span class="min-w-0 flex-1 truncate text-[0.75rem] font-semibold">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.UNTRANSLATED_IN')}</span>
			{#if untranslated}
				<button
					type="button"
					class="inline-flex items-center gap-1 rounded px-1 text-[0.6875rem] text-muted-foreground hover:text-foreground"
					onclick={() => onuntranslated?.('')}
				>
					<X size={12} />
					{i18n.t('ADMIN_NEXT.PAGES.FILTER.CLEAR')}
				</button>
			{/if}
		</div>
		<div class="space-y-2 p-3">
			<select
				class={inputClass}
				aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.UNTRANSLATED_IN')}
				value={untranslated}
				onchange={(e) => onuntranslated?.(e.currentTarget.value)}
			>
				<option value="">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.ANY')}</option>
				{#each languages as lang (lang.code)}
					<option value={lang.code}>{lang.name}</option>
				{/each}
			</select>
			<p class="text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.UNTRANSLATED_HELP')}</p>
		</div>
	{:else if editingField}
		{@const field = editingField}
		<div class="flex items-center gap-1 border-b border-border px-2 py-1.5">
			<button
				type="button"
				class="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
				aria-label={i18n.t('ADMIN_NEXT.BACK')}
				title={i18n.t('ADMIN_NEXT.BACK')}
				onclick={() => (editing = null)}
			>
				<ChevronLeft size={14} class="flip-rtl" />
			</button>
			<span class="min-w-0 flex-1 truncate text-[0.75rem] font-semibold">{field.label}</span>
			{#if active[field.name]}
				<button
					type="button"
					class="inline-flex items-center gap-1 rounded px-1 text-[0.6875rem] text-muted-foreground hover:text-foreground"
					onclick={() => setFilter(field.name, null)}
				>
					<X size={12} />
					{i18n.t('ADMIN_NEXT.PAGES.FILTER.CLEAR')}
				</button>
			{/if}
		</div>
		<div class="space-y-2 p-3">
			{#if field.filter === 'boolean'}
				<SegmentedToggle
					size="sm"
					label={field.label}
					options={boolOptions}
					value={boolValue(field.name)}
					onchange={(v) => setFilter(field.name, v === 'any' ? null : { kind: 'boolean', value: v === 'yes' })}
				/>
			{:else if field.filter === 'relation' && !field.options}
				<!-- Relation: search the target directory and match any of the picked items. -->
				{@const target = relationTarget(field)}
				<!-- One picker per field: another field starts with nothing of this one's search. -->
				{#key field.name}
				<RelationPicker
					to={target.to}
					toTitle={target.title}
					multiple
					compact
					stayOpen
					keys={selectValues(field.name)}
					labels={Object.fromEntries(Object.entries(labels[field.name] ?? {}).map(([k, label]) => [k, { label }]))}
					canSearch={target.can}
					ariaLabel={field.label}
					onlabels={(found) => onlabels?.(field.name, found)}
					onchange={(values) => setFilter(field.name, { kind: 'relation', values })}
				/>
				{/key}
			{:else if field.filter === 'select' || field.filter === 'relation'}
				{#if Object.keys(field.options ?? {}).length > 8}
					<input type="text" class={inputClass} placeholder={i18n.t('ADMIN_NEXT.SEARCH')} bind:value={optionQuery} />
				{/if}
				<div class="max-h-60 space-y-0.5 overflow-y-auto">
					{#each optionEntries(field) as [value, label] (value)}
						{@const checked = selectValues(field.name).includes(value)}
						<button
							type="button"
							role="menuitemcheckbox"
							aria-checked={checked}
							class="flex w-full items-center gap-2 rounded px-1.5 py-1 text-start text-sm hover:bg-accent/50"
							onclick={() => toggleOption(field, value)}
						>
							<span class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border {checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input'}">
								{#if checked}<Check size={11} />{/if}
							</span>
							<span class="truncate">{label}</span>
						</button>
					{:else}
						<p class="px-1.5 py-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.NO_OPTIONS')}</p>
					{/each}
				</div>
			{:else if field.filter === 'date' || field.filter === 'number'}
				<label class="block space-y-1">
					<span class={sectionLabel}>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.FROM')}</span>
					<input
						type={field.filter === 'date' ? 'date' : 'number'}
						class={inputClass}
						value={rangeValue(field.name, 'from')}
						oninput={(e) => setRange(field, 'from', e.currentTarget.value)}
					/>
				</label>
				<label class="block space-y-1">
					<span class={sectionLabel}>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.TO')}</span>
					<input
						type={field.filter === 'date' ? 'date' : 'number'}
						class={inputClass}
						value={rangeValue(field.name, 'to')}
						oninput={(e) => setRange(field, 'to', e.currentTarget.value)}
					/>
				</label>
			{:else}
				<label class="block space-y-1">
					<span class={sectionLabel}>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.CONTAINS')}</span>
					<!-- svelte-ignore a11y_autofocus -->
					<input
						type="text"
						class={inputClass}
						autofocus
						value={textValue(field.name)}
						oninput={(e) => setFilterSoon(field.name, { kind: 'text', contains: e.currentTarget.value })}
						onkeydown={(e) => { if (e.key === 'Enter') { clearTimeout(typingTimer); setFilter(field.name, { kind: 'text', contains: e.currentTarget.value }); open = false; } }}
					/>
				</label>
			{/if}
		</div>
	{:else}
		<div class="flex items-center justify-between border-b border-border px-3 py-2">
			<span class="text-[0.75rem] font-semibold">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.TITLE')}</span>
			{#if activeCount > 0}
				<button
					type="button"
					class="inline-flex items-center gap-1 rounded text-[0.6875rem] text-muted-foreground transition-colors hover:text-foreground"
					onclick={clearAll}
				>
					<X size={12} />
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.CLEAR_ALL')}
				</button>
			{/if}
		</div>
		{#if fields.length > 8}
			<div class="relative border-b border-border p-2">
				<Search size={13} class="absolute start-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
				<input type="text" class="{inputClass} ps-7" placeholder={i18n.t('ADMIN_NEXT.SEARCH')} bind:value={fieldQuery} />
			</div>
		{/if}
		<div class="max-h-72 overflow-y-auto py-1">
			{#if languages.length > 0 && !fieldQuery.trim()}
				<button
					type="button"
					class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm transition-colors hover:bg-accent/50"
					onclick={() => openField(UNTRANSLATED)}
				>
					<span class="min-w-0 flex-1 truncate">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.UNTRANSLATED_IN')}</span>
					{#if untranslated}
						<span class="max-w-[45%] truncate text-xs text-primary-text">{untranslatedName}</span>
					{/if}
				</button>
			{/if}
			{#each shownFields as field (field.name)}
				<button
					type="button"
					class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm transition-colors hover:bg-accent/50"
					onclick={() => openField(field.name)}
				>
					<span class="min-w-0 flex-1 truncate">{field.label}</span>
					{#if active[field.name]}
						<span class="max-w-[45%] truncate text-xs text-primary-text">{summary(field, active[field.name])}</span>
					{/if}
				</button>
			{/each}
		</div>
	{/if}
</FlexPopover>
