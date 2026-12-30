<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { page } from '$app/state';
	import { afterNavigate, goto, replaceState } from '$app/navigation';
	import { base } from '$app/paths';
	import { auth } from '$lib/stores/auth.svelte';
	import { prefs } from '$lib/stores/preferences.svelte';
	import {
		getDirectoryMetadata,
		getObjects,
		batchObjects,
		exportObjects,
		type FlexDirectoryInfo,
		type FlexExportFormat,
		type FlexFieldInfo,
		type FlexObjectsPage,
		type FlexObject,
	} from '$lib/api/endpoints/flexObjects';
	import { ApiRequestError } from '$lib/api/client';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import FlexListCell from '$lib/components/flex-objects/FlexListCell.svelte';
	import FlexDetailTable from '$lib/components/flex-objects/FlexDetailTable.svelte';
	import FlexDetailToggle from '$lib/components/flex-objects/FlexDetailToggle.svelte';
	import FlexFilterBar from '$lib/components/flex-objects/FlexFilterBar.svelte';
	import FlexFilterChips from '$lib/components/flex-objects/FlexFilterChips.svelte';
	import FlexColumnChooser from '$lib/components/flex-objects/FlexColumnChooser.svelte';
	import FlexExportMenu from '$lib/components/flex-objects/FlexExportMenu.svelte';
	import FlexBulkSetMenu from '$lib/components/flex-objects/FlexBulkSetMenu.svelte';
	import FlexDoctorNotice from '$lib/components/flex-objects/FlexDoctorNotice.svelte';
	import { cellValue, isToggleOn, type FlexColumn } from '$lib/utils/flex-cell';
	import { labelsFromRows, normalizeRelations } from '$lib/utils/flex-relations';
	import {
		blockedBatchGroups,
		confirmFlexDelete,
		deleteFlexObject,
		explainDeleteError,
		showBlockedBatch,
	} from '$lib/stores/flexDelete.svelte';
	import { announceTrashed } from '$lib/stores/flexTrash.svelte';
	import { batchTrashEntries, readTrashSettings } from '$lib/utils/flex-trash';
	import {
		activeFilters,
		exportParams,
		filtersToParams,
		doctorLevels,
		missingExtras,
		isBulkSettable,
		isColumnCandidate,
		listFieldsParam,
		paramsToState,
		resolveColumns,
		settlePage,
		stateToParams,
		toQueryString,
		type FlexFilterKind,
		type FlexFilters,
		type FlexListState,
	} from '$lib/utils/flex-list';
	import {
		collectionTranslation,
		listLangParams,
		listTranslation,
		mergeListTranslation,
		readUntranslated,
		statusBadges,
		STATUS_STYLE,
		type FlexTranslationStatus,
		type ListTranslation,
	} from '$lib/utils/flex-i18n';
	import { rememberFlexFocus, rememberFlexView, takeFlexFocus } from '$lib/utils/flex-list-return';
	import { contentLang } from '$lib/stores/contentLang.svelte';
	import LanguageSwitcher from '$lib/components/ui/LanguageSwitcher.svelte';
	import { tick, untrack } from 'svelte';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import BuilderListLink from '$lib/components/flex-objects/builder/BuilderListLink.svelte';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import LoadErrorState from '$lib/components/ui/LoadErrorState.svelte';
	import AccessDenied from '$lib/components/ui/AccessDenied.svelte';
	import { toast } from 'svelte-sonner';
	import {
		Search,
		Plus,
		Loader2,
		ArrowUpDown,
		ArrowUp,
		ArrowDown,
		Trash2,
		Pencil,
		Download,
		Check,
		Minus,
		X,
		SearchX,
		FolderSearch,
		Inbox,
		Archive,
	} from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import { faIconClass } from '$lib/utils/fa-icon';

	const type = $derived(page.params.type ?? '');

	let directory = $state<FlexDirectoryInfo | null>(null);
	/** Why the directory couldn't be loaded: 404 / 403 / anything else. */
	let loadError = $state<{ status: number; message: string } | null>(null);
	let data = $state<FlexObjectsPage | null>(null);
	let loading = $state(true);

	// ── List state (mirrored into the URL) ───────────────────────────────
	let search = $state('');
	let currentPage = $state(1);
	let perPage = $state(15);
	let sortField = $state<string | null>(null);
	let sortOrder = $state<'asc' | 'desc'>('asc');
	let filters = $state<FlexFilters>({});

	/** The directory's own list defaults; values equal to these stay out of the URL. */
	const listDefaults = $derived({
		perPage: directory?.list?.options?.per_page ?? 15,
		sort: directory?.list?.options?.order?.by ?? null,
		order: (directory?.list?.options?.order?.dir === 'desc' ? 'desc' : 'asc') as 'asc' | 'desc',
	});

	// Page-size choices, plus the directory's configured default if it isn't
	// already one of the presets so the select can show it.
	const perPageOptions = $derived.by(() => {
		const presets = [15, 25, 50, 100, 200];
		const extra = [listDefaults.perPage, perPage].filter((n) => !presets.includes(n));
		return [...presets, ...new Set(extra)].sort((a, b) => a - b);
	});

	// ── Languages (Flex Objects 2 Phase 5B) ──────────────────────────────
	// A translatable collection marks each row with a status per non-source
	// language (`__meta.translations`); an older server, or a collection that
	// isn't translatable, sends none and nothing below shows. The list asks
	// for the content language and the server ignores it where it means nothing.
	const multilingual = $derived(contentLang.enabled && contentLang.languages.length > 1);
	const listLang = $derived(multilingual ? contentLang.activeLang : '');
	const siteLangOrder = $derived(contentLang.languages.map((l) => l.code));
	/** What the rows taught about the collection's languages; kept while the directory stays. */
	let rowTranslation = $state<ListTranslation | null>(null);
	/**
	 * The collection's languages: from the directory metadata (`translate`),
	 * so the switcher, the Languages column and the Untranslated filter are
	 * there on an empty list too, plus what the rows add. A block listing no
	 * field the caller may read turns them off. An older server sends no
	 * `translate` block and the rows alone decide.
	 */
	const translationInfo = $derived(collectionTranslation(directory?.translate, siteLangOrder, rowTranslation));
	/** Only rows whose translation into this language isn't complete (`untranslated=`). */
	let untranslated = $state('');
	/** The list shows a translation: shared fields can't be changed here. */
	const inTranslation = $derived(!!translationInfo && translationInfo.languages.includes(listLang));
	/** Non-source languages in the site's order, for the badges and the Untranslated filter. */
	const translationLanguages = $derived.by(() => {
		if (!translationInfo) return [];
		const order = siteLangOrder;
		const rank = (code: string) => (order.indexOf(code) === -1 ? order.length : order.indexOf(code));
		return [...translationInfo.languages].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
	});
	const LANG_COLUMN = '__languages';

	function statusText(status: FlexTranslationStatus): string {
		switch (status) {
			case 'complete': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.STATUS_COMPLETE');
			case 'partial': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.STATUS_PARTIAL');
			default: return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.STATUS_MISSING');
		}
	}

	// ── Flex Objects 2.0 features, detected from the metadata ──────────────
	// A 1.4.x server sends none of `fields`, `can`, `media`, so every new
	// control stays hidden there and the list behaves as it always did.
	const fields = $derived<FlexFieldInfo[] | null>(Array.isArray(directory?.fields) ? directory.fields : null);
	const isV2 = $derived(fields !== null);
	const filterFields = $derived((fields ?? []).filter((f) => f.filter));
	const filterKinds = $derived(
		Object.fromEntries(filterFields.map((f) => [f.name, f.filter])) as Record<string, FlexFilterKind>,
	);
	const can = $derived(directory?.can ?? null);
	const canCreate = $derived(!auth.demoMode && (can ? can.create : true));
	const canDelete = $derived(!auth.demoMode && (can ? can.delete : true));
	/** Inline toggles and bulk Set go through the 2.0 batch endpoint. */
	const canUpdate = $derived(isV2 && !auth.demoMode && !!can?.update);
	/** In a translation only translatable fields change, and only when the rows say which those are. */
	const canToggle = $derived(canUpdate && !inTranslation);
	const canBatchDelete = $derived(isV2 && canDelete);
	const selectable = $derived(canBatchDelete || canUpdate || (isV2 && !!can?.export));
	const settableFields = $derived(
		canUpdate
			? (fields ?? []).filter((f) => isBulkSettable(f) && (!inTranslation || !!translationInfo?.translatable?.includes(f.name)))
			: [],
	);

	/**
	 * Export formats to offer. 2.0 sends `{ enabled, formats }`; 1.4.x sends
	 * the raw export config, which only ever downloads the whole directory as
	 * YAML. `enabled: false` hides the button (it used to show and then 404).
	 */
	const exportFormats = $derived.by<FlexExportFormat[]>(() => {
		const exp = directory?.export;
		if (!exp || Object.keys(exp).length === 0 || exp.enabled === false) return [];
		// Nothing to export from an empty collection.
		if (data && data.total === 0 && !isFiltered) return [];
		if (can && !can.export) return [];
		if (Array.isArray(exp.formats)) return exp.formats;
		return ['yaml'];
	});
	const legacyExport = $derived(!Array.isArray(directory?.export?.formats));

	const detail = $derived(directory?.list?.detail?.enabled ? directory.list.detail : null);

	// ── Trash (Flex Objects 2.0): null when the directory has none or the server predates it ──
	const trash = $derived(readTrashSettings(directory?.trash));
	/** Entries in this directory's trash; refreshed after deletes. */
	let trashCount = $state<number | null>(null);
	/** The trash link is for people who may delete here (they are the ones who may see it). */
	const showTrash = $derived(!!trash && !!can?.delete);

	/** Ask the metadata again for the trash count, after a delete or a restore elsewhere. */
	async function refreshTrashCount() {
		if (!showTrash) return;
		const requested = type;
		try {
			const meta = await getDirectoryMetadata(requested);
			if (requested === type) trashCount = readTrashSettings(meta.trash)?.count ?? null;
		} catch {
			/* the old count stays */
		}
	}

	// ── Relations (Flex Objects 2.0): null from a server without them ─────
	const relations = $derived(normalizeRelations(directory?.relations));

	/** Labels of relation filter values by field and key, for the chips. */
	let relationLabels = $state<Record<string, Record<string, string>>>({});
	function learnRelationLabels(field: string, labels: Record<string, string>) {
		relationLabels = { ...relationLabels, [field]: { ...(relationLabels[field] ?? {}), ...labels } };
	}

	// A relation filter read from the address shows keys until their labels are looked up.
	const askedLabels = new Set<string>();
	$effect(() => {
		for (const [name, filter] of Object.entries(filters)) {
			if (filter.kind !== 'relation') continue;
			const field = fieldsByName.get(name);
			const to = field?.relation?.to ?? relations?.forward.find((r) => r.name === name)?.to;
			if (!to || field?.options) continue;
			const known = relationLabels[name] ?? {};
			const pending = filter.values.filter((k) => !known[k] && !askedLabels.has(`${name}:${k}`));
			if (pending.length === 0) continue;
			for (const k of pending) askedLabels.add(`${name}:${k}`);
			const requested = type;
			getObjects(to, { keys: pending, perPage: pending.length })
				.then((page) => {
					// Another directory meanwhile: its fields have other targets.
					if (requested !== type) return;
					const found = labelsFromRows(page.objects, pending);
					const named: Record<string, string> = {};
					for (const [k, v] of Object.entries(found)) if (v.label) named[k] = v.label;
					learnRelationLabels(name, named);
				})
				.catch(() => {
					/* the chip keeps the key */
				});
		}
	});

	// ── Columns ──────────────────────────────────────────────────────────
	const fieldsByName = $derived(new Map((fields ?? []).map((f) => [f.name, f])));

	/** The directory's configured list columns. */
	const listColumns = $derived.by<FlexColumn[]>(() => {
		if (!directory?.list?.fields) return [];
		const fieldTypes = directory.field_types ?? {};
		const fieldOptions = directory.field_options ?? {};
		const columns: FlexColumn[] = Object.entries(directory.list.fields).map(([name, config]) => {
			const cfg = config ?? {};
			const meta = fieldsByName.get(name);
			return {
				name,
				label: cfg.field?.label ?? meta?.label ?? formatLabel(name),
				// Prefer explicit list field type, then blueprint form type, then text
				type: cfg.field?.type ?? fieldTypes[name] ?? meta?.type ?? 'text',
				width: cfg.width,
				link: cfg.link,
				thumbSize: cfg.thumb_size,
				options: fieldOptions[name] ?? meta?.options,
				sortable: meta ? meta.sortable : true,
			};
		});
		// A translatable collection gets a Languages column, on by default.
		if (translationInfo && translationInfo.languages.length > 0) {
			columns.push({ name: LANG_COLUMN, label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.COLUMN'), type: 'languages', sortable: false });
		}
		return columns;
	});

	/**
	 * Set once a load shows the server ignored `fields=` (Flex Objects 1.4.x
	 * sends only the list columns), so the chooser stops offering columns that
	 * would stay empty.
	 */
	let extrasMissing = $state(false);
	/** Extra columns the server dropped from its answer, hidden one by one so the others stay. */
	let unsupportedExtras = $state<string[]>([]);

	/** Other fields the column chooser offers: any field that reads as a value (not media, editors, lists or secrets). */
	const extraColumns = $derived.by<FlexColumn[]>(() => {
		if (extrasMissing || !fields) return [];
		const listNames = new Set(listColumns.map((c) => c.name));
		return fields
			.filter((f) => !listNames.has(f.name) && !unsupportedExtras.includes(f.name) && isColumnCandidate(f, directory?.can?.read))
			.map((f) => ({ name: f.name, label: f.label, type: f.type, options: f.options, sortable: f.sortable }));
	});

	const columnPrefKey = $derived(`${auth.username}:${type}`);
	const savedColumns = $derived(prefs.flexColumnsFor(columnPrefKey));
	const allColumns = $derived([...listColumns, ...extraColumns]);
	const visibleNames = $derived(
		resolveColumns(
			listColumns.map((c) => c.name),
			allColumns.map((c) => c.name),
			savedColumns,
		),
	);
	const columns = $derived.by<FlexColumn[]>(() => {
		const byName = new Map(allColumns.map((c) => [c.name, c]));
		return visibleNames.map((n) => byName.get(n)).filter((c): c is FlexColumn => !!c);
	});
	const extraVisible = $derived(columns.filter((c) => !listColumns.some((l) => l.name === c.name)).map((c) => c.name));
	/** Whether the last list request named its columns, so a change back to list columns needs a reload too. */
	let requestedFields = $state(false);

	// ── Selection and row actions ────────────────────────────────────────
	let selected = $state<string[]>([]);
	let togglingCell = $state<string | null>(null);
	let openDetailKey = $state<string | null>(null);
	let bulkBusy = $state(false);
	let exporting = $state(false);

	const pageKeys = $derived(data?.objects.map((o) => o.key) ?? []);
	const allOnPageSelected = $derived(pageKeys.length > 0 && pageKeys.every((k) => selected.includes(k)));
	const someOnPageSelected = $derived(!allOnPageSelected && pageKeys.some((k) => selected.includes(k)));

	const hasActiveFilters = $derived(Object.keys(activeFilters(filters)).length > 0 || untranslated !== '');
	const isFiltered = $derived(hasActiveFilters || search.trim() !== '');
	/** Leading cells before the data columns: checkbox, detail toggle. */
	const leadCols = $derived((selectable ? 1 : 0) + (detail ? 1 : 0));
	const colSpan = $derived(leadCols + columns.length + 1);

	// Delete confirmation (single row or the selection)
	let deleteOpen = $state(false);
	let deleteTarget = $state<FlexObject | null>(null);
	let deleting = $state(false);
	/** `trash`: the selection moves to the trash; `permanent`: its second step, skipping the trash. */
	let deleteMode = $state<'plain' | 'trash' | 'permanent'>('plain');

	// Pagination display
	const rangeStart = $derived(data && data.total > 0 ? (currentPage - 1) * perPage + 1 : 0);
	const rangeEnd = $derived(data ? Math.min(currentPage * perPage, data.total) : 0);

	// Smart page numbers: show window of pages around current
	const pageNumbers = $derived.by(() => {
		if (!data || data.totalPages <= 1) return [];
		const total = data.totalPages;
		const current = currentPage;
		const pages: number[] = [];
		const start = Math.max(2, current - 2);
		const end = Math.min(total - 1, current + 2);
		for (let i = start; i <= end; i++) pages.push(i);
		return pages;
	});

	function formatLabel(name: string): string {
		return name
			.replace(/[_.]/g, ' ')
			.replace(/\b\w/g, (c) => c.toUpperCase());
	}

	function currentState(): FlexListState {
		return { page: currentPage, perPage, sort: sortField, order: sortOrder, search, filters };
	}

	function applyState(st: FlexListState) {
		currentPage = st.page;
		perPage = st.perPage;
		sortField = st.sort;
		sortOrder = st.order;
		search = st.search;
		filters = st.filters;
		untranslated = readUntranslated(page.url.searchParams);
	}

	/** Keep the address bar in step with the list, without adding history entries. */
	function syncUrl() {
		const qs = toQueryString({ ...stateToParams(currentState(), listDefaults), ...listLangParams({ untranslated }) });
		rememberFlexView(type, qs);
		const next = `${page.url.pathname}${qs ? `?${qs}` : ''}`;
		// Compare with the address bar: `page.url` keeps the address the page was entered with
		// and doesn't follow `replaceState`, so it would skip a change back to that address.
		if (next !== `${location.pathname}${location.search}`) {
			try {
				replaceState(next, page.state);
			} catch {
				/* router not ready yet (first paint) — the next change writes it */
			}
		}
	}

	/** Counts list requests, so a slow answer to an earlier one never replaces a later one. */
	let loadSeq = 0;

	async function loadDirectory() {
		loadSeq++;
		clearTimeout(searchTimer);
		loading = true;
		loadError = null;
		data = null;
		selected = [];
		openDetailKey = null;
		extrasMissing = false;
		unsupportedExtras = [];
		// Relation filter labels belong to this directory's fields.
		relationLabels = {};
		rowTranslation = null;
		askedLabels.clear();
		const requested = type;
		try {
			const meta = await getDirectoryMetadata(requested);
			if (requested !== type) return;
			directory = meta;
			trashCount = readTrashSettings(meta.trash)?.count ?? null;
			// The URL wins over the directory's defaults, so a shared link or
			// Back from an object restores the same view.
			applyState(paramsToState(page.url.searchParams, listDefaults, filterKinds));
			await loadObjects();
			if (requested === type) await scrollToOpened(takeFlexFocus(requested));
		} catch (err) {
			if (requested !== type) return;
			directory = null;
			const status = err instanceof ApiRequestError ? err.status : 0;
			loadError = { status, message: err instanceof Error ? err.message : '' };
			loading = false;
		}
	}

	/** Back from an object: bring its row into view, if this page still lists it. */
	async function scrollToOpened(key: string | null) {
		if (key === null) return;
		await tick();
		document.querySelector(`[data-flex-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'center' });
	}

	async function loadObjects() {
		if (!directory || directory.type !== type) return;
		const seq = ++loadSeq;
		const requested = type;
		loading = true;
		syncUrl();
		// Fields outside the directory's list columns only come back when asked for.
		const dataColumns = (names: string[]) => names.filter((n) => n !== LANG_COLUMN);
		const fieldsParam = isV2 ? listFieldsParam(dataColumns(visibleNames), dataColumns(listColumns.map((c) => c.name))) : undefined;
		try {
			const result = await getObjects(requested, {
				page: currentPage,
				perPage,
				search: search || undefined,
				sort: sortField ?? undefined,
				order: sortField ? sortOrder : undefined,
				filterParams: isV2 ? filtersToParams(filters) : undefined,
				fields: fieldsParam,
				lang: listLang || undefined,
				untranslated: untranslated || undefined,
			});
			// A newer request (or another collection) took over while this one was out.
			if (seq !== loadSeq || requested !== type) return;
			requestedFields = !!fieldsParam;
			const settled = settlePage(
				{ page: result.page, total: result.total, totalPages: result.totalPages, count: result.objects.length },
				currentPage,
			);
			currentPage = settled.page;
			if (settled.reloadAt !== null) return loadObjects();
			data = result;
			rowTranslation = mergeListTranslation(rowTranslation, listTranslation(result.objects));
			if (fieldsParam) {
				const missing = missingExtras(result.objects, extraVisible);
				if (missing.names.length > 0) {
					// A server that says which columns can be picked drops single ones; one that
					// brought none of them back ignores `fields=` altogether (1.4.x).
					if (missing.all && !(fields ?? []).some((f) => typeof f.selectable === 'boolean')) extrasMissing = true;
					else unsupportedExtras = [...new Set([...unsupportedExtras, ...missing.names])];
				}
			}
			syncUrl();
		} catch {
			if (seq !== loadSeq || requested !== type) return;
			toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_LOAD_OBJECTS'));
		} finally {
			if (seq === loadSeq) loading = false;
		}
	}

	/** A change to what the list shows: back to page 1, clear the selection. */
	function requery() {
		clearTimeout(searchTimer);
		currentPage = 1;
		selected = [];
		openDetailKey = null;
		loadObjects();
	}

	function goToPage(pg: number) {
		currentPage = pg;
		openDetailKey = null;
		loadObjects();
	}

	// Debounced search
	let searchTimer: ReturnType<typeof setTimeout> | undefined;
	function handleSearchInput() {
		clearTimeout(searchTimer);
		searchTimer = setTimeout(requery, 300);
	}

	function clearSearchAndFilters() {
		search = '';
		filters = {};
		untranslated = '';
		requery();
	}

	function setUntranslated(lang: string) {
		untranslated = lang;
		requery();
	}

	/** Clear all filters, the Untranslated one too. */
	function clearFilters() {
		filters = {};
		untranslated = '';
		requery();
	}

	function setFilters(next: FlexFilters) {
		filters = next;
		requery();
	}

	function toggleSort(col: FlexColumn) {
		if (col.sortable === false) return;
		if (sortField === col.name) {
			sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
		} else {
			sortField = col.name;
			sortOrder = 'asc';
		}
		requery();
	}

	function handlePerPageChange(e: Event) {
		perPage = parseInt((e.target as HTMLSelectElement).value, 10);
		requery();
	}

	function editHref(key: string): string {
		return `${base}/flex-objects/${type}/${key}`;
	}

	function openEdit(key: string) {
		rememberFlexFocus(type, key);
		goto(editHref(key));
	}

	// ── Selection ────────────────────────────────────────────────────────
	function toggleRow(key: string) {
		selected = selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key];
	}

	function togglePage() {
		selected = allOnPageSelected
			? selected.filter((k) => !pageKeys.includes(k))
			: [...new Set([...selected, ...pageKeys])];
	}

	// ── Delete ───────────────────────────────────────────────────────────
	function rowLabel(key: string): string {
		const row = data?.objects.find((o) => o.key === key);
		return (typeof row?.__label === 'string' && row.__label) || key;
	}

	/**
	 * Delete one row. With relations the server is asked first what the delete
	 * changes, and a refused delete opens the "Can't delete" dialog.
	 */
	async function deleteRow(obj: FlexObject) {
		const label = rowLabel(obj.key);
		const choice = await confirmFlexDelete({ type, key: obj.key, label, checkReferences: relations !== null, trash });
		if (!choice) return;
		try {
			await deleteFlexObject(type, obj.key, label, choice, { canRestore: can?.create !== false });
			selected = selected.filter((k) => k !== obj.key);
			await loadObjects();
			refreshTrashCount();
		} catch (err) {
			if (!explainDeleteError(err, label)) {
				toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_DELETE_OBJECT'));
			}
		}
	}

	function confirmDelete(obj: FlexObject | null) {
		deleteTarget = obj;
		deleteMode = trash ? 'trash' : 'plain';
		deleteOpen = true;
	}

	/** "Delete permanently" in the trash confirmation: the same dialog again, as a warning. */
	async function confirmPermanent() {
		deleteOpen = false;
		await tick();
		deleteMode = 'permanent';
		deleteOpen = true;
	}

	async function handleDelete() {
		deleting = true;
		try {
			if (deleteTarget) {
				await deleteFlexObject(type, deleteTarget.key, rowLabel(deleteTarget.key), deleteMode === 'plain' ? 'delete' : deleteMode, {
					canRestore: can?.create !== false,
				});
				selected = selected.filter((k) => k !== deleteTarget?.key);
			} else {
				const keys = [...selected];
				const result = await batchObjects(type, 'delete', keys, undefined, { permanent: deleteMode === 'permanent' });
				// Keys a relation blocked get a "Show why" that lists what points at them.
				const blocked = blockedBatchGroups(result.results, rowLabel);
				const entries = batchTrashEntries(result.results);
				if (result.failed === 0 && entries.length > 0 && deleteMode === 'trash') {
					// Undo restores every batch this delete put in the trash. A plain delete
					// that cascaded into a collection with a trash answers with entries too,
					// but those belong to that collection: no Undo here.
					announceTrashed({
						type,
						entries,
						canRestore: can?.create !== false,
						label: keys.length === 1 ? rowLabel(keys[0]) : '',
						message: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVED_BULK', { count: result.ok }),
					});
				} else {
					reportBatch(result, 'ADMIN_NEXT.FLEX_OBJECTS.BULK.DELETED', blocked.length > 0 ? () => showBlockedBatch(blocked) : undefined);
				}
				const failed = new Set(result.results.filter((r) => !r.ok).map((r) => r.key));
				selected = keys.filter((k) => failed.has(k));
			}
			deleteOpen = false;
			deleteTarget = null;
			await loadObjects();
			refreshTrashCount();
		} catch (err) {
			toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_DELETE_OBJECT'));
		} finally {
			deleting = false;
		}
	}

	/** Toast a batch result: all done, or how many failed and the first reason. */
	function reportBatch(
		result: { ok: number; failed: number; results: { ok: boolean; error?: string }[] },
		successKey: string,
		showWhy?: () => void,
	) {
		if (result.failed === 0) {
			toast.success(i18n.t(successKey, { count: result.ok }));
			return;
		}
		const reason = result.results.find((r) => !r.ok && r.error)?.error ?? '';
		toast.warning(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.PARTIAL', { ok: result.ok, failed: result.failed }), {
			description: reason,
			...(showWhy
				? { action: { label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.SHOW_WHY'), onClick: showWhy }, duration: 15000 }
				: {}),
		});
	}

	// ── Updates through the batch endpoint ───────────────────────────────
	/** Nest a dotted field name, `a.b` → `{ a: { b: value } }`. */
	function nested(name: string, value: unknown): Record<string, unknown> {
		return name
			.split('.')
			.reverse()
			.reduce<unknown>((acc, part) => ({ [part]: acc }), value) as Record<string, unknown>;
	}

	function writeCell(obj: FlexObject, name: string, value: unknown) {
		if (name in obj || !name.includes('.')) {
			obj[name] = value;
			return;
		}
		let node = obj as Record<string, unknown>;
		const parts = name.split('.');
		for (const part of parts.slice(0, -1)) {
			if (!node[part] || typeof node[part] !== 'object') node[part] = {};
			node = node[part] as Record<string, unknown>;
		}
		node[parts[parts.length - 1]] = value;
	}

	async function toggleCell(obj: FlexObject, col: FlexColumn) {
		const id = `${obj.key}:${col.name}`;
		if (togglingCell) return;
		const before = cellValue(obj, col.name);
		const after = !isToggleOn(before);
		writeCell(obj, col.name, after);
		togglingCell = id;
		try {
			const result = await batchObjects(type, 'update', [obj.key], nested(col.name, after));
			if (result.failed > 0) throw new Error(result.results[0]?.error || i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_SAVE'));
		} catch (err) {
			writeCell(obj, col.name, before);
			toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TOGGLE_FAILED', { field: col.label }), {
				description: err instanceof Error ? err.message : '',
			});
		} finally {
			togglingCell = null;
		}
	}

	async function bulkSet(field: FlexFieldInfo, value: unknown, label: string) {
		bulkBusy = true;
		try {
			const result = await batchObjects(type, 'update', [...selected], nested(field.name, value), {
				lang: inTranslation ? listLang : undefined,
			});
			if (result.failed === 0) {
				toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.UPDATED', { count: result.ok, field: field.label, value: label }));
			} else {
				reportBatch(result, 'ADMIN_NEXT.FLEX_OBJECTS.BULK.UPDATED');
			}
			await loadObjects();
		} catch (err) {
			toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_SAVE'));
		} finally {
			bulkBusy = false;
		}
	}

	// ── Export ───────────────────────────────────────────────────────────
	async function handleExport(format: FlexExportFormat) {
		exporting = true;
		try {
			// A 1.4.x server only knows the plain whole-directory YAML export.
			const params = legacyExport
				? {}
				: { ...exportParams(format, currentState(), selected), ...listLangParams({ lang: listLang, untranslated: selected.length ? '' : untranslated }) };
			const { blob, filename } = await exportObjects(type, params);
			const a = document.createElement('a');
			a.href = URL.createObjectURL(blob);
			a.download = filename;
			document.body.appendChild(a);
			a.click();
			a.remove();
			URL.revokeObjectURL(a.href);
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EXPORT_FAILED'));
		} finally {
			exporting = false;
		}
	}

	// ── Detail rows ──────────────────────────────────────────────────────
	function detailValue(obj: FlexObject): string | number | boolean | null {
		if (!detail) return null;
		const fromApi = obj.__detail?.filter?.[detail.relation.foreign_key];
		const value = fromApi ?? cellValue(obj, detail.relation.local_key);
		return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null;
	}

	// ── Column chooser ───────────────────────────────────────────────────
	function setColumns(names: string[] | null) {
		prefs.setFlexColumns(columnPrefKey, names);
		// Extra columns need their data from the server, and going back to the
		// list columns needs the ones a `fields=` request left out.
		const wantsExtras = !!names && names.some((n) => !listColumns.some((c) => c.name === n));
		if (wantsExtras || requestedFields) loadObjects();
	}

	let filterBar = $state<FlexFilterBar | null>(null);

	$effect(() => {
		// The first load waits for the content languages, so a translatable
		// collection lists in the content language with one request.
		if (!contentLang.loaded) return;
		type;
		untrack(() => loadDirectory());
		// Leaving this collection (or the page) drops a pending search so it can't run later.
		return () => clearTimeout(searchTimer);
	});

	// Following a link to this same list (the sidebar entry, a shared URL)
	// doesn't remount the page: read the new address and reload.
	afterNavigate((nav) => {
		if (nav.type === 'enter' || !directory || directory.type !== type) return;
		if (nav.from?.url.pathname !== nav.to?.url.pathname) return;
		applyState(paramsToState(page.url.searchParams, listDefaults, filterKinds));
		selected = [];
		loadObjects();
	});

	/** The switcher stored the new content language; list in it. */
	function switchListLanguage() {
		requery();
	}

	// Live updates for this collection; the subscription moves with `type`, since
	// the page stays mounted when the sidebar switches between two collections.
	$effect(() => {
		const current = type;
		const reload = () => {
			if (directory?.type !== current) return;
			untrack(() => {
				loadObjects();
				// A delete or a restore (Undo, the trash page) changes the trash count too.
				refreshTrashCount();
			});
		};
		const unsub = invalidations.subscribe(`flex-objects:${current}:*`, reload);
		const unsubFocus = invalidations.subscribe('*:focus', reload);
		return () => {
			unsub();
			unsubFocus();
		};
	});
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.APP.PAGE_TITLE', { name: directory?.title ?? type })}</title>
</svelte:head>

<div class="flex h-full flex-col">
	<!-- Header -->
	<StickyHeader noBorder>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="min-w-0">
						{#if !scrolled}
							<a
								href="{base}/flex-objects"
								class="mb-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
							>
								<DirectionalIcon name="chevron-back" size={12} />
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.TITLE')}
							</a>
						{/if}
						<h1 class="truncate font-semibold tracking-tight text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-xl'}">
							{directory?.title ?? type}
						</h1>
						{#if !scrolled && data}
							<p class="mt-0.5 text-xs text-muted-foreground">
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ITEM_COUNT', { count: data.total })}
							</p>
						{/if}
					</div>
					{#if directory}
						<div class="flex shrink-0 items-center gap-2">
							{#if translationInfo && multilingual}
								<LanguageSwitcher compact translatedLangs={undefined} onchange={switchListLanguage} />
							{/if}
							<BuilderListLink {type} title={directory.title ?? type} />
							{#if showTrash}
								<a
									href="{base}/flex-objects/{type}/trash"
									class="inline-flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent"
									aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.OPEN', { count: trashCount ?? 0 })}
									title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.OPEN', { count: trashCount ?? 0 })}
								>
									<Archive size={14} class="text-muted-foreground" />
									<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.TITLE')}</span>
									{#if trashCount}
										<span class="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">{trashCount}</span>
									{/if}
								</a>
							{/if}
							{#if exportFormats.length > 1}
								<FlexExportMenu formats={exportFormats} selectedCount={selected.length} busy={exporting} onexport={handleExport} />
							{:else if exportFormats.length === 1}
								<Button variant="outline" size="sm" onclick={() => handleExport(exportFormats[0])} disabled={exporting}>
									{#if exporting}<Loader2 size={14} class="animate-spin" />{:else}<Download size={14} />{/if}
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EXPORT')}
								</Button>
							{/if}
							{#if canCreate}
								<Button size="sm" onclick={() => goto(`${base}/flex-objects/${type}/new`)}>
									<Plus size={14} />
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ADD')}
								</Button>
							{/if}
						</div>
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
			<LoadErrorState
				title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_LOAD_DIRECTORY')}
				detail={loadError.message}
				onretry={loadDirectory}
			/>
		{/if}
	{:else if loading && !data}
		<div class="flex flex-1 items-center justify-center">
			<Loader2 size={24} class="animate-spin text-muted-foreground" />
		</div>
	{:else if directory && data}
		{#if Array.isArray(directory.doctor) && doctorLevels(directory.doctor).errors + doctorLevels(directory.doctor).warnings > 0}
			<FlexDoctorNotice items={directory.doctor} />
		{/if}

		{#if data.total === 0 && !isFiltered}
			<!-- Empty directory -->
			<div class="flex flex-1 items-start justify-center px-6 py-12">
				<div class="w-full max-w-md rounded-lg border border-dashed border-border bg-muted/20 px-6 py-10 text-center">
					<div class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
						{#if directory.icon}
							<i class="{faIconClass(directory.icon)} text-base"></i>
						{:else}
							<Inbox size={18} />
						{/if}
					</div>
					<h2 class="text-base font-medium text-foreground">
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EMPTY.TITLE', { title: directory.title })}
					</h2>
					{#if directory.description}
						<p class="mt-1 text-sm text-muted-foreground">{directory.description}</p>
					{/if}
					{#if canCreate}
						<Button size="sm" class="mt-4" onclick={() => goto(`${base}/flex-objects/${type}/new`)}>
							<Plus size={14} />
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EMPTY.ADD_FIRST')}
						</Button>
					{/if}
				</div>
			</div>
		{:else}
			<!-- Toolbar. While rows are selected the bulk bar covers it, so the table doesn't move. -->
			<div class="relative">
			<div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 {selected.length > 0 ? 'invisible' : ''}" inert={selected.length > 0}>
				<div class="relative min-w-40 flex-1">
					<Search size={14} class="absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
					<input
						type="text"
						class="h-8 w-full rounded-md border border-input bg-muted/50 ps-9 pe-8 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
						placeholder={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.SEARCH')}
						bind:value={search}
						oninput={handleSearchInput}
					/>
					{#if search}
						<button
							type="button"
							class="absolute end-2 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
							aria-label={i18n.t('ADMIN_NEXT.CLEAR_SEARCH')}
							title={i18n.t('ADMIN_NEXT.CLEAR_SEARCH')}
							onclick={() => { search = ''; requery(); }}
						>
							<X size={13} />
						</button>
					{/if}
				</div>
				{#if filterFields.length > 0 || translationLanguages.length > 0}
					<FlexFilterBar
						bind:this={filterBar}
						fields={filterFields}
						{filters}
						{relations}
						labels={relationLabels}
						onlabels={learnRelationLabels}
						onchange={setFilters}
						languages={translationLanguages.map((code) => ({ code, name: contentLang.getLanguageName(code) }))}
						{untranslated}
						onuntranslated={setUntranslated}
						onclear={clearFilters}
					/>
				{/if}
				{#if allColumns.length > 1}
					<FlexColumnChooser
						candidates={allColumns}
						visible={visibleNames}
						customized={savedColumns !== null}
						onchange={setColumns}
						onreset={() => setColumns(null)}
					/>
				{/if}
				<select
					class="h-8 rounded-md border border-input bg-muted/50 px-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
					aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.PER_PAGE')}
					title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.PER_PAGE')}
					onchange={handlePerPageChange}
				>
					{#each perPageOptions as opt (opt)}
						<option value={opt} selected={perPage === opt}>{opt}</option>
					{/each}
				</select>
			</div>
			{#if selected.length > 0}
				<!-- Bulk bar -->
				<div class="absolute inset-0 border-b border-border bg-background">
					<div class="flex h-full flex-wrap items-center gap-2 overflow-hidden bg-primary/5 px-4" role="toolbar" aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.TOOLBAR')}>
						<span class="text-xs font-medium text-foreground">
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.SELECTED', { count: selected.length })}
						</span>
						<button type="button" class="text-xs text-muted-foreground hover:text-foreground hover:underline" onclick={() => (selected = [])}>
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.CLEAR_SELECTION')}
						</button>
						<div class="ms-auto flex items-center gap-2">
							{#if bulkBusy}
								<Loader2 size={14} class="animate-spin text-muted-foreground" />
							{/if}
							{#if settableFields.length > 0}
								<FlexBulkSetMenu fields={settableFields} disabled={bulkBusy} onset={bulkSet} />
							{/if}
							{#if canBatchDelete}
								<button
									type="button"
									class="inline-flex h-7 items-center gap-1 rounded-md border border-destructive/40 px-2.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
									disabled={bulkBusy}
									onclick={() => confirmDelete(null)}
								>
									<Trash2 size={12} />
									{i18n.t('ADMIN_NEXT.DELETE')}
								</button>
							{/if}
						</div>
					</div>
				</div>
			{/if}
			</div>

			<FlexFilterChips
				fields={filterFields}
				{filters}
				labels={relationLabels}
				onchange={setFilters}
				onedit={(name) => filterBar?.openField(name)}
				untranslatedName={untranslated ? contentLang.getLanguageName(untranslated) : ''}
				onuntranslated={() => setUntranslated('')}
				oneditUntranslated={() => filterBar?.openUntranslated()}
				onclear={clearFilters}
			/>

			{#if data.total === 0}
				<!-- Search or filters match nothing -->
				<div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
					<div class="rounded-full bg-muted p-3">
						<SearchX size={22} class="text-muted-foreground" />
					</div>
					<div class="space-y-1">
						<h2 class="text-base font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EMPTY.NO_MATCH_TITLE')}</h2>
						<p class="text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.EMPTY.NO_MATCH_MESSAGE')}</p>
					</div>
					<Button variant="outline" size="sm" onclick={clearSearchAndFilters}>
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FILTER.CLEAR_FILTERS')}
					</Button>
				</div>
			{:else}
				<!-- Table -->
				<div class="flex-1 overflow-auto {loading ? 'opacity-60 transition-opacity' : ''}">
					<table class="w-full">
						<thead class="sticky top-0 z-10 bg-background">
							<tr class="border-b border-border">
								{#if selectable}
									<th class="w-10 ps-4 pe-1 py-2">
										<button
											type="button"
											role="checkbox"
											aria-checked={allOnPageSelected ? 'true' : someOnPageSelected ? 'mixed' : 'false'}
											aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.SELECT_PAGE')}
											title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.SELECT_PAGE')}
											class="inline-flex h-4 w-4 items-center justify-center rounded border transition-colors {allOnPageSelected || someOnPageSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-input hover:border-primary'}"
											onclick={togglePage}
										>
											{#if allOnPageSelected}<Check size={11} />{:else if someOnPageSelected}<Minus size={11} />{/if}
										</button>
									</th>
								{/if}
								{#if detail}
									<th class="w-10 px-2 py-2" data-flex-detail-cell></th>
								{/if}
								{#each columns as col (col.name)}
									<th
										class="px-4 py-2 text-start text-xs font-medium uppercase tracking-wider text-muted-foreground"
										style={col.width ? `width: ${col.width}%` : ''}
										aria-sort={sortField === col.name ? (sortOrder === 'asc' ? 'ascending' : 'descending') : undefined}
									>
										{#if col.sortable === false}
											{col.label}
										{:else}
											<button
												type="button"
												class="inline-flex items-center gap-1 whitespace-nowrap uppercase tracking-wider hover:text-foreground"
												onclick={() => toggleSort(col)}
											>
												{col.label}
												{#if sortField === col.name}
													{#if sortOrder === 'asc'}
														<ArrowUp size={12} />
													{:else}
														<ArrowDown size={12} />
													{/if}
												{:else}
													<ArrowUpDown size={12} class="opacity-30" />
												{/if}
											</button>
										{/if}
									</th>
								{/each}
								<th class="w-20 px-4 py-2 text-end text-xs font-medium uppercase tracking-wider text-muted-foreground">
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ACTIONS')}
								</th>
							</tr>
						</thead>
						<tbody>
							{#each data.objects as obj (obj.key)}
								{@const isSelected = selected.includes(obj.key)}
								{@const localValue = detailValue(obj)}
								<tr data-flex-key={obj.key} class="group border-b border-border transition-colors {isSelected ? 'bg-primary/5' : 'hover:bg-muted/50'}">
									{#if selectable}
										<td class="w-10 ps-4 pe-1 py-2.5">
											<button
												type="button"
												role="checkbox"
												aria-checked={isSelected}
												aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.SELECT_ROW')}
												class="inline-flex h-4 w-4 items-center justify-center rounded border transition-colors {isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-input hover:border-primary'}"
												onclick={() => toggleRow(obj.key)}
											>
												{#if isSelected}<Check size={11} />{/if}
											</button>
										</td>
									{/if}
									{#if detail}
										<td class="w-10 px-2 py-2 text-center" data-flex-detail-cell>
											{#if localValue !== null}
												<FlexDetailToggle
													{detail}
													open={openDetailKey === obj.key}
													ontoggle={() => (openDetailKey = openDetailKey === obj.key ? null : obj.key)}
												/>
											{/if}
										</td>
									{/if}
									{#each columns as col (col.name)}
										<td class="px-4 py-2.5 text-sm text-foreground">
											{#if col.name === LANG_COLUMN}
												{@const badges = statusBadges(obj.__meta?.translations, siteLangOrder)}
												<div class="flex flex-wrap items-center gap-1">
													{#each badges as badge (badge.lang)}
														{@const text = `${contentLang.getLanguageName(badge.lang)}: ${statusText(badge.status)}`}
														<span
															class="inline-flex h-5 items-center rounded px-1.5 text-[0.625rem] font-bold uppercase leading-none {STATUS_STYLE[badge.status]}"
															title={text}
															aria-label={text}
														>{badge.lang}</span>
													{/each}
												</div>
											{:else}
												<FlexListCell
													{obj}
													{col}
													href={editHref(obj.key)}
													onopen={() => openEdit(obj.key)}
													ontoggle={canToggle && col.type === 'toggle' ? () => toggleCell(obj, col) : undefined}
													busy={togglingCell === `${obj.key}:${col.name}`}
												/>
											{/if}
										</td>
									{/each}
									<td class="px-4 py-2.5 text-end">
										<div class="flex items-center justify-end gap-1">
											<button
												type="button"
												class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
												title={i18n.t('ADMIN_NEXT.EDIT')}
												aria-label={i18n.t('ADMIN_NEXT.EDIT')}
												onclick={() => openEdit(obj.key)}
											>
												<Pencil size={14} />
											</button>
											{#if canDelete}
												<button
													type="button"
													class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
													title={i18n.t('ADMIN_NEXT.DELETE')}
													aria-label={i18n.t('ADMIN_NEXT.DELETE')}
													onclick={() => deleteRow(obj)}
												>
													<Trash2 size={14} />
												</button>
											{/if}
										</div>
									</td>
								</tr>
								{#if detail && localValue !== null && openDetailKey === obj.key}
									<tr>
										<td colspan={colSpan} class="p-0">
											<FlexDetailTable {detail} {localValue} />
										</td>
									</tr>
								{/if}
							{/each}
						</tbody>
					</table>
				</div>
			{/if}

			<!-- Pagination -->
			{#if data.totalPages > 0 && data.total > 0}
				<div class="flex items-center justify-between border-t border-border px-4 py-2">
					<span class="text-xs text-muted-foreground">
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DISPLAYING_RECORDS', { from: rangeStart, to: rangeEnd, total: data.total })}
					</span>
					{#if data.totalPages > 1}
						<div class="flex items-center gap-0.5">
							<Button variant="outline" size="icon" disabled={currentPage <= 1} onclick={() => goToPage(1)} class="h-7 w-7" title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FIRST')}>
								<DirectionalIcon name="chevrons-back" size={14} />
							</Button>
							<Button variant="outline" size="icon" disabled={currentPage <= 1} onclick={() => goToPage(currentPage - 1)} class="h-7 w-7" title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.PREVIOUS')}>
								<DirectionalIcon name="chevron-back" size={14} />
							</Button>

							<Button variant={currentPage === 1 ? 'default' : 'outline'} size="icon" onclick={() => goToPage(1)} class="h-7 w-7 text-xs">1</Button>

							{#if pageNumbers.length > 0 && pageNumbers[0] > 2}
								<span class="px-1 text-xs text-muted-foreground">...</span>
							{/if}

							{#each pageNumbers as pg (pg)}
								<Button variant={currentPage === pg ? 'default' : 'outline'} size="icon" onclick={() => goToPage(pg)} class="h-7 w-7 text-xs">{pg}</Button>
							{/each}

							{#if pageNumbers.length > 0 && pageNumbers[pageNumbers.length - 1] < data.totalPages - 1}
								<span class="px-1 text-xs text-muted-foreground">...</span>
							{/if}

							<Button variant={currentPage === data.totalPages ? 'default' : 'outline'} size="icon" onclick={() => goToPage(data!.totalPages)} class="h-7 w-7 text-xs">
								{data.totalPages}
							</Button>

							<Button variant="outline" size="icon" disabled={currentPage >= data.totalPages} onclick={() => goToPage(currentPage + 1)} class="h-7 w-7" title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEXT')}>
								<DirectionalIcon name="chevron-forward" size={14} />
							</Button>
							<Button variant="outline" size="icon" disabled={currentPage >= data.totalPages} onclick={() => goToPage(data!.totalPages)} class="h-7 w-7" title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LAST')}>
								<DirectionalIcon name="chevrons-forward" size={14} />
							</Button>
						</div>
					{/if}
				</div>
			{/if}
		{/if}
	{/if}
</div>

<ConfirmModal
	open={deleteOpen}
	variant={deleteMode === 'trash' ? 'trash' : 'destructive'}
	title={deleteMode === 'trash'
		? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVE_BULK_TITLE', { count: selected.length })
		: deleteMode === 'permanent'
			? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PERMANENT_BULK_TITLE', { count: selected.length })
			: deleteTarget ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DELETE_OBJECT') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.DELETE_TITLE', { count: selected.length })}
	message={deleteMode === 'trash'
		? `${i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVE_BULK_MESSAGE', { days: trash?.days ?? 0 })}${relations?.inverse.some((r) => r.on_delete === 'cascade') ? ` ${i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.CASCADES_TOO')}` : ''}`
		: deleteMode === 'permanent'
			? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.PERMANENT_MESSAGE')
			: deleteTarget ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DELETE_CONFIRM') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BULK.DELETE_CONFIRM', { count: selected.length })}
	confirmLabel={deleting
		? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DELETING')
		: deleteMode === 'trash'
			? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.MOVE_TO_TRASH')
			: deleteMode === 'permanent' ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETE_PERMANENTLY') : i18n.t('ADMIN_NEXT.DELETE')}
	secondaryLabel={deleteMode === 'trash' ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.DELETE_PERMANENTLY') : undefined}
	onsecondary={confirmPermanent}
	onconfirm={handleDelete}
	oncancel={() => {
		deleteOpen = false;
		deleteTarget = null;
	}}
/>
