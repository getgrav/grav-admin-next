<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import {
		createCollection,
		forgetBuilderStatus,
		getCollectionTitle,
		getBuilder,
		getBuilderPalette,
		previewBuilder,
		readBuilderError,
		saveBuilder,
		type BuilderField,
		type BuilderLoad,
		type BuilderModel,
		type BuilderPalette,
		type BuilderPaletteType,
		type BuilderPreview,
		type BuilderProblem,
	} from '$lib/api/endpoints/flexBuilder';
	import {
		TYPE_PATTERN,
		canonicalJson,
		clone,
		duplicateField,
		ensureTranslateSource,
		fileChangedSince,
		moveItem,
		newField,
		suggestLabel,
		supportsTranslate,
	} from '$lib/utils/flex-builder';
	import { contentLang } from '$lib/stores/contentLang.svelte';
	import { sidebarStore } from '$lib/stores/sidebar.svelte';
	import { createUnsavedGuard } from '$lib/utils/unsaved-guard.svelte';
	import { faIconClass } from '$lib/utils/fa-icon';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import LoadErrorState from '$lib/components/ui/LoadErrorState.svelte';
	import UnsavedChangesModal from '$lib/components/ui/UnsavedChangesModal.svelte';
	import UnsavedIndicator from '$lib/components/ui/UnsavedIndicator.svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import BuilderSettings from './BuilderSettings.svelte';
	import BuilderFieldList from './BuilderFieldList.svelte';
	import BuilderFieldSheet from './BuilderFieldSheet.svelte';
	import BuilderTypeChooser from './BuilderTypeChooser.svelte';
	import BuilderReview from './BuilderReview.svelte';
	import { reasonText } from './field-types';
	import { CircleCheckBig, FileDiff, Info, LayoutList, Loader2, Lock, Plus, ShieldAlert } from 'lucide-svelte';

	/**
	 * The collection builder page (Flex Objects 2.0): collection settings, the
	 * field list with its sheet, and Review changes before anything is written.
	 * `type` is null for a new collection.
	 */
	interface Props {
		type: string | null;
	}

	let { type }: Props = $props();

	const isNew = $derived(type === null);

	let palette = $state<BuilderPalette | null>(null);
	let loaded = $state<BuilderLoad | null>(null);
	let model = $state<BuilderModel | null>(null);
	/** The model as last loaded or saved, for the dirty check. */
	let baseline = $state('');
	let hash = $state('');
	/** The fields as the file has them, by name: names fixed, types the file has, new/changed badges. */
	let savedFields = $state<Record<string, BuilderField>>({});

	type PageState = 'loading' | 'ready' | 'readonly' | 'error' | 'unavailable' | 'notfound' | 'created';
	let pageState = $state<PageState>('loading');
	let loadError = $state('');
	let unavailableReason = $state<'old' | 'forbidden'>('old');
	let created = $state<{ type: string; title: string; enabled: boolean } | null>(null);

	// Field sheet and type chooser
	let chooserOpen = $state(false);
	let sheet = $state<{ index: number | null; field: BuilderField; isNew: boolean } | null>(null);

	// Review
	let reviewOpen = $state(false);
	let reviewLoading = $state(false);
	let preview = $state<BuilderPreview | null>(null);
	let refused = $state<BuilderProblem[] | null>(null);
	let reviewError = $state('');
	let saving = $state(false);
	let conflict = $state(false);
	let enableNow = $state(true);
	/** Field names the last review flagged, marked in the list. */
	let flagged = $state<string[]>([]);
	let typeProblem = $state('');

	const dirty = $derived(!!model && pageState === 'ready' && canonicalJson(model) !== baseline);
	const guard = createUnsavedGuard(() => dirty);

	/** Objects keep their own media folder, which puts file fields in the palette. */
	const media = $derived(isNew ? model?.storage === 'database' : !!loaded?.media);
	const types = $derived((palette?.types ?? []).filter((t) => !t.media || media));
	const directories = $derived.by(() => {
		const list = [...(palette?.directories ?? [])];
		if (model && model.type && TYPE_PATTERN.test(model.type) && !list.some((d) => d.type === model!.type)) {
			list.push({ type: model.type, title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.THIS_COLLECTION', { title: model.title || model.type }) });
		}
		return list;
	});
	const titles = $derived(Object.fromEntries(directories.map((d) => [d.type, d.title])));
	/** The site's languages for "Source language", when the server lets fields be translatable (Flex Objects 2 Phase 5B). */
	const translateLanguages = $derived(
		supportsTranslate(types) ? contentLang.languages.map((l) => ({ code: l.code, name: l.native_name || l.name || l.code })) : null,
	);
	const savedNameList = $derived(Object.keys(savedFields));
	const storageNote = $derived(loaded?.notes.find((n) => n.code === 'storage'));
	const otherNotes = $derived((loaded?.notes ?? []).filter((n) => n.code === 'disabled' || n.code === 'config_override'));
	/** The collection's title when the builder can't load a model for it (refused, not found). */
	let fallbackTitle = $state<string | null>(null);
	const displayTitle = $derived(
		isNew ? model?.title || i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NEW_TITLE') : model?.title || loaded?.model?.title || fallbackTitle || type || '',
	);
	const filePath = $derived(`user/blueprints/flex-objects/${(isNew ? model?.type : type) || '…'}.yaml`);
	const listHref = $derived(type && loaded?.enabled ? `${base}/flex-objects/${type}` : `${base}/flex-objects`);

	function propsOf(fieldType: string): string[] | null {
		return types.find((t) => t.type === fieldType)?.props ?? null;
	}

	function statusOf(field: BuilderField): 'new' | 'changed' | null {
		const saved = savedFields[field.name];
		if (!saved) return isNew ? null : 'new';
		return canonicalJson(saved) === canonicalJson(field) ? null : 'changed';
	}

	function applyLoad(data: BuilderLoad) {
		loaded = data;
		if (!data.editable || !data.model) {
			model = null;
			pageState = 'readonly';
			if (type) void getCollectionTitle(type).then((t) => (fallbackTitle = t));
			return;
		}
		model = clone(data.model);
		baseline = canonicalJson(data.model);
		hash = data.hash ?? '';
		savedFields = Object.fromEntries(data.model.fields.map((f) => [f.name, clone(f)]));
		flagged = [];
		pageState = 'ready';
	}

	async function load() {
		pageState = 'loading';
		loadError = '';
		let paletteData: BuilderPalette;
		try {
			paletteData = await getBuilderPalette();
		} catch (err) {
			const info = readBuilderError(err);
			if (info && (info.status === 404 || info.status === 405)) {
				unavailableReason = 'old';
				pageState = 'unavailable';
			} else if (info && info.status === 403) {
				unavailableReason = 'forbidden';
				pageState = 'unavailable';
			} else {
				loadError = err instanceof Error ? err.message : '';
				pageState = 'error';
			}
			return;
		}
		palette = paletteData;

		if (type === null) {
			const defaults = clone(paletteData.defaults);
			defaults.storage = paletteData.storages.includes(defaults.storage ?? '') ? defaults.storage : (paletteData.storages[0] ?? 'files');
			model = defaults;
			baseline = canonicalJson(defaults);
			savedFields = {};
			pageState = 'ready';
			return;
		}

		try {
			applyLoad(await getBuilder(type));
		} catch (err) {
			const info = readBuilderError(err);
			if (info?.status === 404) {
				pageState = 'notfound';
			} else {
				loadError = err instanceof Error ? err.message : '';
				pageState = 'error';
			}
		}
	}

	// ── Fields ────────────────────────────────────────────────────────
	function addField() {
		chooserOpen = true;
	}

	function chooseType(entry: BuilderPaletteType) {
		chooserOpen = false;
		sheet = { index: null, field: newField(entry), isNew: true };
	}

	function editField(index: number) {
		if (!model) return;
		sheet = { index, field: model.fields[index], isNew: false };
	}

	async function applyField(field: BuilderField) {
		if (!model || !sheet) return;
		const index = sheet.index;
		if (index === null) {
			model.fields = [...model.fields, field];
			// A new collection names its items after its first text field until told otherwise.
			if (isNew && model.label === '') model.label = suggestLabel(model);
		} else {
			model.fields[index] = field;
		}
		// The first translatable field names the source language (the site's default).
		ensureTranslateSource(model, contentLang.defaultLang || 'en');
		flagged = flagged.filter((n) => n !== field.name);
		sheet = null;
		if (index === null) {
			await tick();
			document.querySelector('[data-builder-fields] li:last-child')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		}
	}

	function moveField(from: number, to: number) {
		if (model) model.fields = moveItem(model.fields, from, to);
	}

	function duplicate(index: number) {
		if (!model) return;
		const copy = duplicateField(model.fields[index], model.fields.map((f) => f.name));
		const next = [...model.fields];
		next.splice(index + 1, 0, copy);
		model.fields = next;
		sheet = { index: index + 1, field: copy, isNew: false };
	}

	function remove(index: number) {
		if (!model) return;
		const removed = model.fields[index];
		model.fields = model.fields.filter((_, i) => i !== index);
		toast(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REMOVED', { name: removed.label || removed.name }), {
			description: savedFields[removed.name] ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REMOVED_SAVED') : undefined,
			action: {
				label: i18n.t('ADMIN_NEXT.UNDO'),
				onClick: () => {
					if (!model || model.fields.some((f) => f.name === removed.name)) return;
					const next = [...model.fields];
					next.splice(Math.min(index, next.length), 0, removed);
					model.fields = next;
				},
			},
		});
	}

	// ── Review and save ───────────────────────────────────────────────
	function snapshot(): BuilderModel {
		return $state.snapshot(model) as BuilderModel;
	}

	async function openReview() {
		if (!model) return;
		if (isNew && !TYPE_PATTERN.test(model.type)) {
			typeProblem = i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPE_INVALID');
			await tick();
			document.getElementById('bset-type')?.focus();
			return;
		}
		typeProblem = '';
		reviewOpen = true;
		conflict = false;
		refused = null;
		await runPreview();
	}

	/** Bumped by each preview and by closing Review, so an answer that is no longer wanted is dropped. */
	let previewSeq = 0;
	/** The model the shown preview was made from: what Save writes. */
	let reviewed: BuilderModel | null = null;

	async function runPreview() {
		if (!model) return;
		const seq = ++previewSeq;
		const sent = snapshot();
		reviewLoading = true;
		reviewError = '';
		preview = null;
		reviewed = null;
		try {
			const next = await previewBuilder(isNew ? sent.type : (type ?? ''), sent, isNew);
			if (seq !== previewSeq) return;
			preview = next;
			reviewed = sent;
			flagged = next.doctor.filter((d) => d.level === 'error' && d.field).map((d) => d.field as string);
			// The file changed since it was opened: the diff is against the newer file and a save would be refused, so say so now.
			if (!isNew && fileChangedSince(hash, next.hash)) conflict = true;
		} catch (err) {
			if (seq !== previewSeq) return;
			const info = readBuilderError(err);
			reviewError = info?.code === 'flex_builder_locked' ? reasonText(info.reason) : info?.detail || i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.PREVIEW_FAILED');
		} finally {
			if (seq === previewSeq) reviewLoading = false;
		}
	}

	function closeReview() {
		previewSeq++;
		reviewLoading = false;
		reviewOpen = false;
	}

	async function save() {
		if (!model || saving || !reviewed) return;
		const toSave = reviewed;
		saving = true;
		reviewError = '';
		refused = null;
		try {
			if (isNew) {
				const result = await createCollection(toSave, enableNow);
				baseline = canonicalJson(toSave);
				created = { type: result.type, title: result.model?.title || model.title || result.type, enabled: result.enabled };
				reviewOpen = false;
				pageState = 'created';
				forgetBuilderStatus();
				if (result.enabled) await sidebarStore.load();
				toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CREATED', { title: created.title }));
			} else {
				const result = await saveBuilder(type ?? '', toSave, hash);
				applyLoad(result);
				reviewOpen = false;
				forgetBuilderStatus();
				if (loaded?.enabled) void sidebarStore.load();
				toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SAVED', { title: model?.title || type || '' }));
			}
		} catch (err) {
			const info = readBuilderError(err);
			switch (info?.code) {
				case 'flex_builder_changed':
					conflict = true;
					break;
				case 'flex_builder_invalid':
					refused = info.doctor.length ? info.doctor : null;
					if (!refused) reviewError = info.detail;
					if (preview && info.warnings.length) preview.warnings = info.warnings;
					break;
				case 'flex_builder_exists':
					reviewError = i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EXISTS', { type: model?.type ?? '' });
					typeProblem = reviewError;
					break;
				case 'flex_builder_locked':
					reviewError = reasonText(info.reason);
					break;
				default:
					reviewError = info?.detail || (err instanceof Error && err.message) || i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SAVE_FAILED');
			}
		} finally {
			saving = false;
		}
	}

	async function reloadFromFile() {
		if (!type) return;
		try {
			applyLoad(await getBuilder(type));
			reviewOpen = false;
			conflict = false;
			toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.RELOADED'));
		} catch (err) {
			reviewError = err instanceof Error ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SAVE_FAILED');
		}
	}

	function onShortcut(e: KeyboardEvent) {
		// Cmd/Ctrl+S opens Review changes, the builder's only way to save.
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && pageState === 'ready') {
			e.preventDefault();
			if (dirty && !reviewOpen && !sheet && !chooserOpen) void openReview();
		}
	}

	onMount(() => {
		void load();
	});
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.APP.PAGE_TITLE', { name: displayTitle })}</title>
</svelte:head>

<svelte:window onkeydown={onShortcut} />

<div class="flex h-full flex-col">
	<StickyHeader>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="flex min-w-0 items-center gap-3">
						<a
							href={isNew ? `${base}/flex-objects` : listHref}
							class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.BACK')}
							title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.BACK')}
						>
							<DirectionalIcon name="arrow-back" size={16} />
						</a>
						{#if model?.icon && !scrolled}
							<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
								<i class="{faIconClass(model.icon)} text-sm"></i>
							</span>
						{/if}
						<div class="min-w-0">
							<h1 class="truncate font-semibold text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-lg'}">{displayTitle}</h1>
							{#if !scrolled && pageState !== 'created'}
								<p class="truncate text-xs text-muted-foreground">
									{isNew ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NEW_SUBTITLE') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EDIT_SUBTITLE')}
								</p>
							{/if}
						</div>
					</div>
					{#if pageState === 'ready'}
						<div class="flex shrink-0 items-center gap-2">
							<UnsavedIndicator hasChanges={dirty} />
							{#if !isNew && loaded?.enabled}
								<Button variant="outline" size="sm" class="hidden sm:inline-flex" onclick={() => goto(`${base}/flex-objects/${type}`)}>
									<LayoutList size={14} />
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.OPEN_COLLECTION')}
								</Button>
							{/if}
							<Button size="sm" disabled={!dirty} onclick={openReview} title={dirty ? '' : i18n.t('ADMIN_NEXT.NO_CHANGES')}>
								<FileDiff size={14} />
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.BUTTON')}
							</Button>
						</div>
					{/if}
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	{#if pageState === 'loading'}
		<div class="flex flex-1 items-center justify-center">
			<Loader2 size={24} class="animate-spin text-muted-foreground" />
		</div>
	{:else if pageState === 'error'}
		<LoadErrorState title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.LOAD_FAILED')} detail={loadError} onretry={load} />
	{:else if pageState === 'unavailable' || pageState === 'notfound'}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center" role="alert">
			<div class="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
				<ShieldAlert size={18} />
			</div>
			<div class="max-w-md space-y-1">
				<h2 class="text-base font-medium text-foreground">
					{pageState === 'notfound' ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NOT_FOUND.TITLE') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.UNAVAILABLE')}
				</h2>
				<p class="text-sm text-muted-foreground">
					{pageState === 'notfound'
						? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NOT_FOUND', { type: type ?? '' })
						: unavailableReason === 'forbidden'
							? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.UNAVAILABLE_FORBIDDEN')
							: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.UNAVAILABLE_OLD')}
				</p>
			</div>
			<Button variant="outline" size="sm" onclick={() => goto(`${base}/flex-objects`)}>
				{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NOT_FOUND.ALL_COLLECTIONS')}
			</Button>
		</div>
	{:else if pageState === 'readonly' && loaded}
		<div class="flex-1 overflow-y-auto px-6 pb-10">
			<div class="mx-auto mt-2 max-w-3xl space-y-4">
				<div class="rounded-xl border border-border bg-card p-5">
					<div class="flex gap-3">
						<div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
							<Lock size={16} />
						</div>
						<div class="min-w-0 flex-1">
							<h2 class="text-base font-semibold text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.READONLY_TITLE')}</h2>
							<p class="mt-1 text-sm text-muted-foreground">{reasonText(loaded.reason)}</p>
							<p class="mt-2 truncate font-mono text-xs text-muted-foreground" title={loaded.blueprint}>{loaded.blueprint}</p>
							<div class="mt-4 flex flex-wrap gap-2">
								{#if loaded.enabled}
									<Button size="sm" onclick={() => goto(`${base}/flex-objects/${type}`)}>
										<LayoutList size={14} />
										{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.OPEN_COLLECTION')}
									</Button>
								{/if}
								<Button variant="outline" size="sm" onclick={() => goto(`${base}/flex-objects`)}>
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NOT_FOUND.ALL_COLLECTIONS')}
								</Button>
							</div>
						</div>
					</div>
				</div>
				{#if loaded.yaml}
					<details class="overflow-hidden rounded-xl border border-border bg-card" open={loaded.reason === 'full_form' || loaded.reason === 'layout'}>
						<summary class="cursor-pointer select-none border-b border-border bg-muted/30 px-4 py-2.5 text-xs font-medium text-muted-foreground hover:text-foreground">
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.READONLY_YAML')}
						</summary>
						<pre class="max-h-[60vh] overflow-auto p-4 font-mono text-[0.6875rem] leading-relaxed text-foreground">{loaded.yaml}</pre>
					</details>
				{/if}
			</div>
		</div>
	{:else if pageState === 'created' && created}
		<div class="flex flex-1 flex-col items-center justify-center px-6 py-16">
			<div class="w-full max-w-md rounded-xl border border-border bg-card p-6 text-center shadow-sm">
				<div class="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
					<CircleCheckBig size={22} />
				</div>
				<h2 class="mt-3 text-lg font-semibold text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CREATED_TITLE', { title: created.title })}</h2>
				<p class="mt-1 text-sm text-muted-foreground">
					{created.enabled ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CREATED_ENABLED') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CREATED_DISABLED')}
				</p>
				<p class="mt-2 font-mono text-xs text-muted-foreground">user/blueprints/flex-objects/{created.type}.yaml</p>
				<div class="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
					{#if created.enabled}
						<Button size="sm" data-created-open onclick={() => goto(`${base}/flex-objects/${created?.type}`)}>
							<LayoutList size={14} />
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.OPEN_COLLECTION')}
						</Button>
					{/if}
					<Button variant="outline" size="sm" onclick={() => goto(`${base}/flex-objects/${created?.type}/builder`)}>
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.KEEP_EDITING')}
					</Button>
					<Button variant="ghost" size="sm" onclick={() => goto(`${base}/flex-objects`)}>
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NOT_FOUND.ALL_COLLECTIONS')}
					</Button>
				</div>
			</div>
		</div>
	{:else if pageState === 'ready' && model && palette}
		<div class="flex-1 overflow-y-auto px-6 pb-10">
			{#if otherNotes.length > 0}
				<div class="mb-4 space-y-2">
					{#each otherNotes as note (note.code)}
						<div class="flex items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
							<Info size={15} class="mt-0.5 shrink-0" />
							<p>
								{#if note.code === 'disabled'}
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NOTE_DISABLED')}
									<a href="{base}/flex-objects" class="font-medium text-primary-text hover:underline">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OVERVIEW.TITLE')}</a>
								{:else}
									{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NOTE_CONFIG_OVERRIDE', { type: type ?? '' })}
								{/if}
							</p>
						</div>
					{/each}
				</div>
			{/if}

			<div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
				<!-- One column below lg: a new collection starts with its settings (title, type), an existing one with its fields. -->
				<div class="lg:sticky lg:top-2 {isNew ? 'lg:order-2' : 'order-2'}">
					<BuilderSettings bind:model={model} {isNew} storages={palette.storages} storageCommand={storageNote?.command ?? ''} {typeProblem} languages={translateLanguages} />
				</div>

				<section class="rounded-xl border border-border bg-card lg:order-1" data-builder-fields>
					<header class="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
						<div class="min-w-0">
							<h2 class="text-sm font-semibold text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.FIELDS')}</h2>
							<p class="text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.FIELD_COUNT', { count: model.fields.length })}</p>
						</div>
						{#if model.fields.length > 0}
							<Button variant="outline" size="sm" onclick={addField}>
								<Plus size={14} />
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ADD_FIELD')}
							</Button>
						{/if}
					</header>
					{#if model.fields.length === 0}
						<div class="px-6 py-12 text-center">
							<div class="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary-text">
								<LayoutList size={18} />
							</div>
							<h3 class="text-sm font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EMPTY_TITLE')}</h3>
							<p class="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EMPTY_MESSAGE')}</p>
							<Button size="sm" class="mt-4" onclick={addField}>
								<Plus size={14} />
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ADD_FIRST_FIELD')}
							</Button>
						</div>
					{:else}
						<div class="px-2 py-1">
							<BuilderFieldList
								fields={model.fields}
								{propsOf}
								{titles}
								{statusOf}
								{flagged}
								onedit={editField}
								onmove={moveField}
								onduplicate={duplicate}
								onremove={remove}
							/>
						</div>
						<p class="border-t border-border px-4 py-2 text-[0.6875rem] text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REORDER_HELP')}</p>
					{/if}
				</section>
			</div>
		</div>
	{/if}
</div>

<BuilderTypeChooser open={chooserOpen} {types} onchoose={chooseType} onclose={() => (chooserOpen = false)} />

{#if sheet && model}
	{@const current = sheet}
	{@const saved = savedFields[current.field.name]}
	<BuilderFieldSheet
		field={current.field}
		isNew={current.isNew}
		savedName={!isNew && !!saved && !current.isNew}
		savedType={saved && !current.isNew ? saved.type : null}
		{types}
		{directories}
		otherNames={model.fields.filter((_, i) => i !== current.index).map((f) => f.name)}
		savedNames={savedNameList}
		onapply={applyField}
		onclose={() => (sheet = null)}
	/>
{/if}

<BuilderReview
	open={reviewOpen}
	{isNew}
	title={model?.title || model?.type || type || ''}
	type={(isNew ? model?.type : type) ?? ''}
	path={filePath}
	loading={reviewLoading}
	{preview}
	{refused}
	error={reviewError}
	{saving}
	{conflict}
	{enableNow}
	onenablechange={(v) => (enableNow = v)}
	onsave={save}
	onretry={runPreview}
	onreload={reloadFromFile}
	onclose={closeReview}
/>

<UnsavedChangesModal {guard} />
