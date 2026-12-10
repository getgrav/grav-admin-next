<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { getDirectoryMetadataCached, getObjects } from '$lib/api/endpoints/flexObjects';
	import { isFixedOptions, labelsFromRows, moveKey, visibleChips } from '$lib/utils/flex-relations';
	import { AlertTriangle, Loader2, X, ChevronDown, Lock } from 'lucide-svelte';

	/**
	 * Picks objects of another Flex directory by label: one key, or a list of
	 * keys in the order the user chose. Two ways to choose:
	 *
	 * - search mode: typing searches the target directory
	 *   (`GET /flex-objects/{to}?search=…`) and lists its `__label`s;
	 * - fixed options mode: `options` is given (the groups field), so the
	 *   choice is made from that list and the API is never asked.
	 *
	 * Without permission to list the target the keys show as plain, read-only
	 * chips. Keys the target doesn't have show as warning chips that can be
	 * removed.
	 */
	type LabelInfo = { label?: string; missing?: boolean };

	interface Props {
		/** Target directory type. May be empty in fixed options mode. */
		to: string;
		/** Target directory title, for the read-only hint. */
		toTitle?: string;
		multiple: boolean;
		keys: string[];
		onchange: (keys: string[]) => void;
		/** Labels already known, by key (the object's `__related`). */
		labels?: Record<string, LabelInfo>;
		/** Fixed options mode: choose from these, never search. */
		options?: Array<{ value: string; label: string }> | null;
		/** Whether the user may list the target; left out, the target's metadata decides. */
		canSearch?: boolean | null;
		required?: boolean;
		disabled?: boolean;
		placeholder?: string;
		invalid?: boolean;
		inputId?: string;
		ariaLabel?: string;
		/** Told about every label the picker learns, so a caller can show them elsewhere (filter chips). */
		onlabels?: (labels: Record<string, string>) => void;
		/** Smaller chips and box, for the filter bar. */
		compact?: boolean;
		/** Keep the result list open after a pick (the filter bar). */
		stayOpen?: boolean;
	}

	let {
		to,
		toTitle,
		multiple,
		keys,
		onchange,
		labels,
		options = null,
		canSearch,
		required = false,
		disabled = false,
		placeholder,
		invalid = false,
		inputId,
		ariaLabel,
		onlabels,
		compact = false,
		stayOpen = false,
	}: Props = $props();

	const uid = $props.id();
	const listboxId = `${uid}-listbox`;

	const optionsMode = $derived(isFixedOptions(options));
	const optionMap = $derived(new Map((options ?? []).map((o) => [String(o.value), o.label || String(o.value)])));

	// ── May the user browse the target? ─────────────────────────────────
	let lookedUp = $state<{ to: string; can: boolean } | null>(null);
	$effect(() => {
		if (optionsMode || typeof canSearch === 'boolean' || !to) return;
		const target = to;
		void getDirectoryMetadataCached(target).then((meta) => {
			// A server that sends no `can` predates permissions in metadata; the list call decides then.
			lookedUp = { to: target, can: meta ? (meta.can ? meta.can.list : true) : false };
		});
	});
	/** true / false, or null while still finding out. */
	const access = $derived.by<boolean | null>(() => {
		if (optionsMode) return true;
		if (typeof canSearch === 'boolean') return canSearch;
		if (!to) return false;
		return lookedUp?.to === to ? lookedUp.can : null;
	});
	const readOnly = $derived(!optionsMode && access === false);
	const locked = $derived(disabled || readOnly);

	// ── Labels ──────────────────────────────────────────────────────────
	let learnt = $state<Record<string, LabelInfo>>({});

	function infoFor(key: string): LabelInfo {
		if (optionsMode) {
			const label = optionMap.get(key);
			return label === undefined ? { missing: true } : { label: i18n.tMaybe(label) };
		}
		return learnt[key] ?? labels?.[key] ?? {};
	}
	// A reference to an object that no longer exists (purged from the trash, deleted outside Flex) reads as a
	// deleted item rather than a raw key; the key stays in the tooltip.
	const labelFor = (key: string) => {
		const info = infoFor(key);
		return info.label || (info.missing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.DELETED') : key);
	};

	function learn(found: Record<string, LabelInfo>) {
		learnt = { ...learnt, ...found };
		if (onlabels) {
			const named: Record<string, string> = {};
			for (const [k, v] of Object.entries(found)) if (v.label) named[k] = v.label;
			if (Object.keys(named).length) onlabels(named);
		}
	}

	// Keys shown without a label (a new object, the users page, a filter read
	// from the address) are looked up in one request, the first 100 only.
	const asked = new Set<string>();
	$effect(() => {
		if (optionsMode || access !== true || !to) return;
		const pending = keys.slice(0, 100).filter((k) => {
			const info = infoFor(k);
			return !info.label && !info.missing && !asked.has(k);
		});
		if (pending.length === 0) return;
		for (const k of pending) asked.add(k);
		const target = to;
		getObjects(target, { keys: pending, perPage: pending.length })
			.then((page) => {
				if (target === to) learn(labelsFromRows(page.objects, pending));
			})
			.catch(() => {
				/* labels stay as keys */
			});
	});

	// ── Search ──────────────────────────────────────────────────────────
	let inputEl = $state<HTMLInputElement | null>(null);
	let query = $state('');
	let open = $state(false);
	let searching = $state(false);
	let results = $state<Array<{ key: string; label: string }>>([]);
	let total = $state(0);
	let highlighted = $state(-1);
	let searchSeq = 0;
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(searchTimer));

	const PAGE = 20;

	// A new target (the filter bar reuses one picker for every relation
	// field): nothing learnt about the previous one carries over, and an answer
	// still on its way for it is dropped.
	let stateFor = untrack(() => to);
	$effect.pre(() => {
		const target = to;
		if (target === stateFor) return;
		stateFor = target;
		untrack(() => {
			learnt = {};
			asked.clear();
			searchSeq++;
			clearTimeout(searchTimer);
			results = [];
			total = 0;
			query = '';
			highlighted = -1;
			searching = false;
		});
	});

	const optionResults = $derived.by(() => {
		if (!optionsMode) return [];
		const q = query.trim().toLowerCase();
		return [...optionMap.entries()]
			.map(([key, label]) => ({ key, label: i18n.tMaybe(label) }))
			.filter((o) => !q || o.label.toLowerCase().includes(q) || o.key.toLowerCase().includes(q));
	});

	/** What the list offers: results minus what a multiple field already holds. */
	const offered = $derived(
		(optionsMode ? optionResults : results).filter((r) => !multiple || !keys.includes(r.key)),
	);

	async function runSearch() {
		if (optionsMode || access !== true || !to) return;
		const seq = ++searchSeq;
		searching = true;
		try {
			const q = query.trim();
			const page = await getObjects(to, { search: q || undefined, perPage: PAGE });
			if (seq !== searchSeq) return;
			const rows = page.objects.map((row) => ({
				key: String(row.key),
				label: typeof row.__label === 'string' && row.__label.trim() ? row.__label : String(row.key),
			}));
			results = rows;
			total = page.total;
			learn(Object.fromEntries(rows.map((r) => [r.key, { label: r.label }])));
		} catch {
			if (seq === searchSeq) {
				results = [];
				total = 0;
			}
		} finally {
			if (seq === searchSeq) searching = false;
		}
	}

	function openList() {
		if (locked) return;
		open = true;
		highlighted = -1;
		if (!optionsMode) {
			clearTimeout(searchTimer);
			void runSearch();
		}
	}

	function closeList() {
		open = false;
		highlighted = -1;
		clearTimeout(searchTimer);
	}

	function onInput(e: Event) {
		query = (e.currentTarget as HTMLInputElement).value;
		open = true;
		highlighted = -1;
		if (!optionsMode) {
			clearTimeout(searchTimer);
			searchTimer = setTimeout(runSearch, 250);
		}
	}

	function choose(key: string) {
		if (multiple) {
			if (!keys.includes(key)) onchange([...keys, key]);
		} else {
			onchange([key]);
		}
		query = '';
		if (inputEl) inputEl.value = '';
		highlighted = -1;
		if (!multiple && !stayOpen) {
			closeList();
		} else if (!optionsMode) {
			void runSearch();
		}
	}

	function removeAt(index: number) {
		onchange(keys.filter((_, i) => i !== index));
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.isComposing || e.keyCode === 229) return;
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (!open) openList();
			else highlighted = Math.min(highlighted + 1, offered.length - 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			highlighted = Math.max(highlighted - 1, -1);
		} else if (e.key === 'Enter') {
			if (open && highlighted >= 0 && highlighted < offered.length) {
				e.preventDefault();
				choose(offered[highlighted].key);
			} else if (open && offered.length === 1 && query.trim()) {
				e.preventDefault();
				choose(offered[0].key);
			}
		} else if (e.key === 'Escape') {
			if (open) {
				e.preventDefault();
				e.stopPropagation();
				closeList();
			}
		} else if (e.key === 'Backspace' && !query && keys.length > 0 && multiple) {
			// Backspace in an empty box moves to the last chip, as the tag fields do.
			e.preventDefault();
			void focusChip(Math.min(keys.length, CHIP_MAX) - 1);
		}
	}

	function onBlur() {
		// A click on a result lands first (mousedown keeps the focus here).
		setTimeout(() => {
			if (!wrapEl?.contains(document.activeElement)) closeList();
		}, 120);
	}

	// ── Chips: reorder and remove ───────────────────────────────────────
	const CHIP_MAX = 100;
	const chips = $derived(visibleChips(keys, CHIP_MAX));
	let wrapEl = $state<HTMLDivElement | null>(null);
	let dragIndex = $state<number | null>(null);
	let dropIndex = $state<number | null>(null);

	async function focusChip(index: number) {
		await tick();
		wrapEl?.querySelector<HTMLElement>(`[data-chip-index="${index}"]`)?.focus();
	}

	function onChipKeydown(e: KeyboardEvent, index: number) {
		if (locked) return;
		const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
		const forward = e.key === 'ArrowRight' || e.key === 'ArrowDown';
		if (e.altKey && (back || forward) && multiple) {
			e.preventDefault();
			// Left is "earlier" in the list; in a right-to-left page the arrows follow the reading order.
			const rtl = getComputedStyle(e.currentTarget as HTMLElement).direction === 'rtl';
			const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
			const delta = (back ? -1 : 1) * (rtl && horizontal ? -1 : 1);
			const target = index + delta;
			if (target < 0 || target >= keys.length) return;
			onchange(moveKey(keys, index, target));
			void focusChip(target);
		} else if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			// Read the count first: the list the parent hands back is already shorter.
			const left = keys.length - 1;
			removeAt(index);
			if (left > 0) void focusChip(Math.min(Math.max(0, index - 1), left - 1));
			else inputEl?.focus();
		} else if (!e.altKey && (back || forward)) {
			e.preventDefault();
			const next = index + (back ? -1 : 1);
			if (next >= 0 && next < chips.shown.length) void focusChip(next);
			else if (forward) inputEl?.focus();
		}
	}

	function onDragStart(e: DragEvent, index: number) {
		dragIndex = index;
		e.dataTransfer?.setData('text/plain', keys[index]);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}

	function onDragOver(e: DragEvent, index: number) {
		if (dragIndex === null) return;
		e.preventDefault();
		dropIndex = index;
	}

	function onDrop(e: DragEvent, index: number) {
		e.preventDefault();
		if (dragIndex !== null && dragIndex !== index) onchange(moveKey(keys, dragIndex, index));
		dragIndex = null;
		dropIndex = null;
	}

	const chipBase = $derived(
		compact
			? 'inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium'
			: 'inline-flex max-w-full items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium',
	);
	const placeholderText = $derived(placeholder || i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.SEARCH_PLACEHOLDER'));
	/** Every choice the list had is already picked, so "no matches" would mislead. */
	const allChosen = $derived(multiple && !query.trim() && (optionsMode ? optionResults.length : results.length) > 0);
	const singleKey = $derived(!multiple ? (keys[0] ?? null) : null);
</script>

<div class="space-y-1.5" bind:this={wrapEl}>
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="relative">
		<div
			class="flex flex-wrap items-center gap-1.5 rounded-lg border bg-muted/50 shadow-sm transition-colors focus-within:ring-1 focus-within:ring-ring
				{compact ? 'min-h-8 px-2 py-1' : 'min-h-[40px] px-2.5 py-1.5'}
				{invalid ? 'border-destructive ring-1 ring-destructive' : 'border-input'}
				{locked ? 'opacity-80' : 'cursor-text'}"
			onclick={(e) => {
				if (locked || (e.target as HTMLElement).closest('button,[data-chip-index]')) return;
				inputEl?.focus();
				if (!open) openList();
			}}
		>
			{#if multiple}
				<ul class="contents" aria-label={ariaLabel}>
					{#each chips.shown as key, i (key)}
						{@const info = infoFor(key)}
						<!-- A chip takes the focus so the keyboard can reorder (Alt+Arrow) and remove (Delete) it. -->
						<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
						<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
						<li
							data-chip-index={i}
							tabindex={locked ? -1 : 0}
							draggable={!locked && keys.length > 1}
							class="{chipBase} outline-none focus-visible:ring-2 focus-visible:ring-ring
								{info.missing ? 'bg-warning/15 text-warning' : 'bg-primary/15 text-primary-text'}
								{dropIndex === i && dragIndex !== i ? 'ring-2 ring-primary' : ''}
								{!locked && keys.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''}"
							title={info.missing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MISSING', { key }) : info.label && info.label !== key ? key : undefined}
							aria-label={info.missing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MISSING', { key }) : labelFor(key)}
							onkeydown={(e) => onChipKeydown(e, i)}
							ondragstart={(e) => onDragStart(e, i)}
							ondragover={(e) => onDragOver(e, i)}
							ondragleave={() => (dropIndex = null)}
							ondrop={(e) => onDrop(e, i)}
							ondragend={() => { dragIndex = null; dropIndex = null; }}
						>
							{#if info.missing}<AlertTriangle size={11} class="shrink-0" />{/if}
							<span class="truncate">{labelFor(key)}</span>
							{#if !locked}
								<button
									type="button"
									tabindex={-1}
									class="inline-flex shrink-0 items-center rounded-sm opacity-60 transition-opacity hover:opacity-100"
									aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.REMOVE', { label: labelFor(key) })}
									onclick={(e) => { e.stopPropagation(); removeAt(i); }}
								>
									<X size={12} />
								</button>
							{/if}
						</li>
					{/each}
				</ul>
				{#if chips.more > 0}
					<span class="text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MORE', { count: chips.more })}</span>
				{/if}
			{:else if singleKey !== null}
				{@const info = infoFor(singleKey)}
				<span
					class="inline-flex min-w-0 max-w-full items-center gap-1.5 text-sm {info.missing ? 'text-warning' : 'text-foreground'}"
					title={info.missing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MISSING', { key: singleKey }) : undefined}
				>
					{#if info.missing}<AlertTriangle size={13} class="shrink-0" />{/if}
					<span class="truncate font-medium">{labelFor(singleKey)}</span>
					{#if info.missing || (info.label && info.label !== singleKey)}
						<span class="truncate text-xs text-muted-foreground">{singleKey}</span>
					{/if}
					{#if !locked && (!required || info.missing)}
						<button
							type="button"
							class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
							aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.CLEAR')}
							title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.CLEAR')}
							onclick={(e) => { e.stopPropagation(); onchange([]); }}
						>
							<X size={13} />
						</button>
					{/if}
				</span>
			{/if}

			{#if !locked}
				<input
					bind:this={inputEl}
					id={inputId}
					type="text"
					role="combobox"
					autocomplete="off"
					aria-autocomplete="list"
					aria-expanded={open}
					aria-controls={listboxId}
					aria-activedescendant={highlighted >= 0 ? `${uid}-opt-${highlighted}` : undefined}
					aria-label={ariaLabel}
					class="min-w-[6rem] flex-1 border-0 bg-transparent py-0.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
					value={query}
					placeholder={keys.length === 0 ? placeholderText : ''}
					oninput={onInput}
					onkeydown={onKeydown}
					onfocus={openList}
					onblur={onBlur}
				/>
				{#if access === null}
					<Loader2 size={14} class="shrink-0 animate-spin text-muted-foreground" />
				{:else}
					<button
						type="button"
						tabindex={-1}
						class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
						aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.SHOW_CHOICES')}
						onmousedown={(e) => e.preventDefault()}
						onclick={(e) => { e.stopPropagation(); if (open) closeList(); else { inputEl?.focus(); openList(); } }}
					>
						<ChevronDown size={14} />
					</button>
				{/if}
			{:else if keys.length === 0}
				<span class="py-0.5 text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.NONE')}</span>
			{/if}
		</div>

		{#if open && !locked}
			<!-- Compact pickers live inside popovers that clip overflow, so their list sits inline. -->
			<div
				class="mt-1 overflow-hidden rounded-lg border border-border bg-popover {compact
					? 'relative'
					: 'absolute inset-x-0 top-full z-50 shadow-lg'}"
			>
				<ul id={listboxId} role="listbox" aria-label={ariaLabel} class="{compact ? 'max-h-48' : 'max-h-60'} overflow-y-auto p-1">
					{#each offered as item, i (item.key)}
						{@const selected = keys.includes(item.key)}
						<li
							id="{uid}-opt-{i}"
							role="option"
							aria-selected={selected}
							class="flex cursor-pointer items-baseline gap-2 rounded-md px-3 py-1.5 text-sm transition-colors
								{i === highlighted ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-accent'}
								{selected ? 'font-semibold' : ''}"
							onmousedown={(e) => { e.preventDefault(); choose(item.key); }}
							onmouseenter={() => (highlighted = i)}
						>
							<span class="min-w-0 truncate">{item.label}</span>
							{#if item.label !== item.key}
								<span class="ms-auto shrink-0 truncate text-xs text-muted-foreground">{item.key}</span>
							{/if}
						</li>
					{:else}
						<li class="px-3 py-1.5 text-sm text-muted-foreground">
							{#if searching}
								<span class="inline-flex items-center gap-1.5"><Loader2 size={13} class="animate-spin" />{i18n.t('ADMIN_NEXT.LOADING')}</span>
							{:else if allChosen}
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.ALL_CHOSEN')}
							{:else}
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.NO_MATCHES')}
							{/if}
						</li>
					{/each}
				</ul>
				{#if !optionsMode && total > results.length && results.length > 0}
					<p class="border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.SHOWING_FIRST', { shown: results.length, total })}
					</p>
				{/if}
			</div>
		{/if}
	</div>

	{#if readOnly}
		<p class="flex items-center gap-1.5 text-xs text-muted-foreground">
			<Lock size={11} class="shrink-0" />
			{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.NO_ACCESS', { title: toTitle || to })}
		</p>
	{/if}
</div>
