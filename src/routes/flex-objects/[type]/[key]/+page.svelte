<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { auth } from '$lib/stores/auth.svelte';
	import {
		getObject,
		getDirectories,
		getDirectoryMetadata,
		updateObject,
		deleteTranslation,
		getFlexBlueprint,
		type FlexDirectoryInfo,
		type FlexObject,
	} from '$lib/api/endpoints/flexObjects';
	import type { BlueprintSchema } from '$lib/api/endpoints/blueprints';
	import BlueprintForm from '$lib/components/blueprint/BlueprintForm.svelte';
	import { scrollToFirstError, validateFieldAt, validateRequiredFields, stableJson } from '$lib/utils/blueprint-validation';
	import { apiFieldErrors } from '$lib/utils/api-field-errors';
	import { renderFlexTitle } from '$lib/utils/flex-title';
	import { flexViewQuery } from '$lib/utils/flex-list-return';
	import UnsavedChangesModal from '$lib/components/ui/UnsavedChangesModal.svelte';
	import UnsavedIndicator from '$lib/components/ui/UnsavedIndicator.svelte';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import ObjectInfoButton from '$lib/components/flex-objects/ObjectInfoButton.svelte';
	import FlexRelatedPanels from '$lib/components/flex-objects/FlexRelatedPanels.svelte';
	import { setFlexRelationContext } from '$lib/components/flex-objects/relation-context';
	import { confirmFlexDelete, deleteFlexObject, explainDeleteError, trashSettingsFrom } from '$lib/stores/flexDelete.svelte';
	import { normalizeRelated, normalizeRelations, withoutServerKeys } from '$lib/utils/flex-relations';
	import {
		isSharedField,
		isTranslationView,
		objectLanguages,
		readTranslation,
		sourceHints,
		translatedLangs,
		translationErrors,
		translationPatch,
	} from '$lib/utils/flex-i18n';
	import { contentLang } from '$lib/stores/contentLang.svelte';
	import LanguageSwitcher from '$lib/components/ui/LanguageSwitcher.svelte';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import FlexPopover from '$lib/components/flex-objects/FlexPopover.svelte';
	import { ApiRequestError } from '$lib/api/client';
	import { toast } from 'svelte-sonner';
	import { prefs, type FlexAfterSave } from '$lib/stores/preferences.svelte';
	import { createAutoSaveManager } from '$lib/utils/auto-save.svelte';
	import { createUnsavedGuard } from '$lib/utils/unsaved-guard.svelte';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { onMount, setContext, untrack } from 'svelte';
	import { Save, Loader2, AlertCircle, Trash2, Undo2, MoreHorizontal, Languages, Eraser } from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import { getObjectMedia, type MediaItem } from '$lib/api/endpoints/media';
	import type { MediaSource, PageMediaContext } from '$lib/components/media/types';

	const type = $derived(page.params.type ?? '');
	const key = $derived(page.params.key ?? '');

	// Point blueprint media/file fields at this object's media endpoint
	// (/flex-objects/{type}/{key}/media) instead of the page-media path —
	// without this they default to /pages//media and 405 (flex-objects#216).
	setContext('mediaSource', (): MediaSource => ({
		apiBase: type && key ? `flex-objects/${type}/${key}` : null,
		// Media-only channel. Deliberately NOT the object's `:update:` channel —
		// a file upload/delete writes alongside item.json, not to it, so emitting
		// `:update:` made this edit page treat its own upload as an external
		// modification (reload wiped the pending value / spurious "changed
		// elsewhere" toast). The list route's `flex-objects:${type}:*` subscriber
		// still catches the media channel, so directory badges stay fresh.
		invalidationKeys: type && key ? [`flex-objects:${type}:media:${key}`] : [],
	}));

	// Shared reactive media list — PageMedia writes it, File/FilePicker fields read it.
	let objectMediaItems = $state<MediaItem[]>([]);
	// The object the media list belongs to; emptied when moving to another
	// object so its file pickers never check their values against the
	// previous object's files (they would clear and count as edits).
	let objectMediaKey = '';
	setContext('pageMediaItems', {
		get items() { return objectMediaItems; },
		update(items: MediaItem[]) { objectMediaItems = items; },
	} satisfies PageMediaContext);

	let directory = $state<FlexDirectoryInfo | null>(null);
	/** The directory metadata (fields, permissions, relations); null from a server that doesn't answer it. */
	let metadata = $state<FlexDirectoryInfo | null>(null);
	let object = $state<FlexObject | null>(null);
	let blueprint = $state<BlueprintSchema | null>(null);
	let etag = $state('');
	let loading = $state(true);
	let saving = $state(false);
	let deleting = $state(false);
	let error = $state('');

	// Relations (Flex Objects 2.0): absent on older servers, so nothing below shows there.
	const relations = $derived(normalizeRelations(metadata?.relations));
	const related = $derived(normalizeRelated(object?.__related));
	setFlexRelationContext(() => ({
		relations,
		fields: Array.isArray(metadata?.fields) ? metadata.fields : null,
		related,
	}));

	let configData = $state<Record<string, unknown>>({});
	let validationErrors = $state<Record<string, string>>({});
	let originalJson = $state('{}');
	/** The object's data as loaded, for the fields a translation save sends. */
	let originalData: Record<string, unknown> = {};

	// ── Languages (Flex Objects 2 Phase 5B) ───────────────────────────────
	// A translatable collection reports its languages under `__meta`; an older
	// server or a collection that doesn't opt in reports none, and nothing
	// below shows.
	const multilingual = $derived(contentLang.enabled && contentLang.languages.length > 1);
	const translation = $derived(readTranslation(object?.__meta));
	/** Shown in a language other than the source: shared fields are read-only, saves go to the translation. */
	const inTranslation = $derived(isTranslationView(translation));
	/** The source-language values, for the hint under each translatable field (translation view only). */
	let sourceData = $state<Record<string, unknown> | null>(null);
	const hints = $derived(inTranslation && translation ? sourceHints(sourceData, translation.translatable) : {});
	const sourceName = $derived(translation ? contentLang.getLanguageName(translation.source) : '');
	const viewName = $derived(translation ? contentLang.getLanguageName(translation.language) : '');
	/** Whether this language has anything to remove. */
	const canRemoveTranslation = $derived(
		inTranslation && !!translation && translation.translations[translation.language] !== 'missing' && metadata?.can?.update !== false,
	);
	/**
	 * In a translation view, deleting the item moves out of the toolbar into
	 * the ⋯ menu as "Delete item in all languages": a red Delete next to a
	 * French title reads as deleting the French version.
	 */
	const canDelete = $derived(metadata?.can?.delete !== false);
	/** Nothing loaded yet: the toolbar can't tell a source view from a translation, so Delete waits. */
	const firstLoad = $derived(loading && !object);
	const showMoreMenu = $derived(inTranslation && (canRemoveTranslation || canDelete));
	const lockedField = $derived(
		inTranslation && translation ? (name: string) => isSharedField(name, translation.translatable) : undefined,
	);

	/** The language to ask the API for: the content language, on a site with more than one. */
	function requestLang(): string | undefined {
		return multilingual && contentLang.activeLang ? contentLang.activeLang : undefined;
	}

	// `_post_entries_save` is a UI choice, not object data - it is stripped before
	// the object is sent to the API. Keeping it out of the dirty comparison stops
	// merely picking an After Save option from marking the record modified and,
	// with auto-save on, saving it (admin2#160).
	function objectData(data: Record<string, unknown>): Record<string, unknown> {
		const { _post_entries_save: _uiOnly, ...rest } = data;
		return rest;
	}

	const hasChanges = $derived(stableJson(objectData(configData)) !== originalJson);

	// Read save-redirect from the custom field value, then the user's remembered
	// choice, then "stay on this screen".
	const afterSave = $derived(
		(configData._post_entries_save as string) || prefs.flexAfterSave || 'edit'
	);

	// Edit title from the directory's edit.title.template config.
	const editTitle = $derived.by(() => {
		const template = directory?.edit?.title?.template;
		if (!template || !object) return (typeof object?.__label === 'string' && object.__label) || (directory?.title ?? type);
		return renderFlexTitle(template, object);
	});

	function populateForm(obj: FlexObject) {
		// Strip the identifier and the read-only blocks the API adds (__meta for
		// the info panel, __label and __related for relations): none of them is
		// object data, so they never go back on save or count as a change.
		configData = structuredClone(withoutServerKeys(obj));
		originalData = $state.snapshot(configData);
		originalJson = stableJson(objectData(configData));
		if (prefs.flexAfterSave) {
			configData._post_entries_save = prefs.flexAfterSave;
		}
	}

	/**
	 * Counts loads. Only the latest one fills the form: a slower answer to an
	 * earlier request (another language, a reload) is dropped, so the form,
	 * its ETag and its language always come from the same answer.
	 */
	let loadSeq = 0;
	/** A load is still out. */
	let loadPending = false;

	/** Drop the answer of a load still out: the form keeps what it shows. */
	function cancelLoad() {
		loadSeq++;
		loadPending = false;
	}

	/**
	 * `quiet` refetches without the spinner, so the form stays mounted: a change
	 * made elsewhere refills it in place, keeping the scroll position and the
	 * custom field that asked for it (admin2#197).
	 */
	async function loadData(quiet = false) {
		const seq = ++loadSeq;
		loadPending = true;
		if (!quiet) loading = true;
		error = '';
		const mediaKey = `${type}/${key}`;
		if (objectMediaKey !== mediaKey) {
			objectMediaItems = [];
			objectMediaKey = mediaKey;
		}
		try {
			const [objectResult, blueprintResult, dirs, meta] = await Promise.all([
				loadObject(),
				getFlexBlueprint(type).catch(() => null),
				getDirectories().catch(() => [] as FlexDirectoryInfo[]),
				getDirectoryMetadata(type).catch(() => null),
			]);

			// A translation shows the source-language value under each translatable field.
			const info = readTranslation(objectResult.object.__meta);
			const source = info && isTranslationView(info)
				? await getObject(type, key, { lang: info.source })
						.then((r) => withoutServerKeys(r.object))
						.catch(() => null)
				: null;
			if (seq !== loadSeq) return;

			sourceData = source;
			object = objectResult.object;
			etag = objectResult.etag;
			blueprint = blueprintResult;
			directory = dirs.find((d) => d.type === type) ?? null;
			metadata = meta;
			populateForm(objectResult.object);

			// Prime the shared media list so file pickers / file fields can
			// show thumbnails even when the blueprint has no pagemedia field.
			// Best-effort: directories without per-object media return an error
			// we can safely ignore.
			if (type && key) {
				getObjectMedia(`flex-objects/${type}/${key}`)
					.then((items) => { if (objectMediaKey === mediaKey) objectMediaItems = items; })
					.catch(() => { /* no per-object media — fine */ });
			}
		} catch {
			if (seq !== loadSeq) return;
			error = `Failed to load object '${key}' from '${type}'.`;
		} finally {
			if (seq === loadSeq) {
				loading = false;
				loadPending = false;
			}
		}
	}

	/**
	 * The object in the content language. A server that refuses the language
	 * (422: not one it supports) is asked again without it.
	 */
	async function loadObject() {
		const lang = requestLang();
		try {
			return await getObject(type, key, { lang });
		} catch (err) {
			if (lang && err instanceof ApiRequestError && err.status === 422) return getObject(type, key);
			throw err;
		}
	}

	function handleBlueprintChange(path: string, value: unknown) {
		// A translation never changes shared fields; a control that ignores
		// `disabled` (or re-emits its value on mount) mustn't mark it changed.
		if (inTranslation && translation && isSharedField(path, translation.translatable)) return;
		const parts = path.split('.');
		const newData = { ...configData };
		let current: Record<string, unknown> = newData;

		for (let i = 0; i < parts.length - 1; i++) {
			const k = parts[i];
			if (typeof current[k] !== 'object' || current[k] === null) {
				current[k] = {};
			} else {
				current[k] = { ...(current[k] as Record<string, unknown>) };
			}
			current = current[k] as Record<string, unknown>;
		}
		current[parts[parts.length - 1]] = value;
		configData = newData;

		// Remember the After Save choice for next time. It is a UI preference
		// rather than object data, so it rides the preferences store.
		if (path === '_post_entries_save' && typeof value === 'string') {
			prefs.flexAfterSave = value as FlexAfterSave;
			return;
		}

		// Re-check this field now it's been touched: flag it if a required field was
		// cleared, clear the flag once it's filled again (admin2#34).
		const found = blueprint ? validateFieldAt(blueprint.fields, path, newData) : null;
		const err = found ? blockingErrors({ [path]: found }, newData)[path] : undefined;
		if (err) {
			validationErrors = { ...validationErrors, [path]: err };
		} else if (validationErrors[path]) {
			const { [path]: _cleared, ...rest } = validationErrors;
			validationErrors = rest;
		}
	}

	/**
	 * The required-field errors that block a save. In a translation, a shared
	 * field isn't the translator's to fill and a cleared translatable field
	 * falls back to the source value, so neither blocks.
	 */
	function blockingErrors(errors: Record<string, string>, data: Record<string, unknown>): Record<string, string> {
		return inTranslation && translation ? translationErrors(errors, data, translation.translatable) : errors;
	}

	/**
	 * `follow: false` for a save the user didn't ask for (an auto-save, the
	 * save before a language switch): it stays on this screen whatever After
	 * Save says.
	 */
	async function handleSave({ follow = true }: { follow?: boolean } = {}) {
		// The form isn't on screen while it loads.
		if (loading) return;
		// Block the save if any required field is empty (admin2#30).
		validationErrors = blueprint ? blockingErrors(validateRequiredFields(blueprint.fields, configData), configData) : {};
		const errorCount = Object.keys(validationErrors).length;
		if (errorCount > 0) {
			toast.error(i18n.t('ADMIN_NEXT.VALIDATION.FORM_HAS_ERRORS', { count: errorCount }));
			scrollToFirstError();
			return;
		}

		saving = true;
		// A load that overlaps the save (a language switch, a reload) may hold
		// older data, or another language: then the form is asked for again
		// instead of taking the save's answer.
		const seq = loadSeq;
		const overlapped = loadPending;
		try {
			// Strip UI-only fields before sending to API
			const { _post_entries_save, ...saveData } = configData;
			// A translation sends only the translatable fields that changed, into
			// that language: the form starts from values that may be the source's.
			const lang = inTranslation && translation ? translation.language : undefined;
			const body = lang && translation ? translationPatch(saveData, originalData, translation.translatable) : saveData;
			if (lang && Object.keys(body).length === 0) {
				originalJson = stableJson(objectData(configData));
				return;
			}
			const result = await updateObject(type, key, body, etag, { lang });
			if (overlapped || loadPending || seq !== loadSeq) {
				loadData(true);
			} else {
				object = result.object;
				etag = result.etag;
				populateForm(result.object);
			}
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.SAVED'));

			if (follow && afterSave === 'create-new') {
				// "Save and start another" - previously a no-op on this screen.
				goto(`${base}/flex-objects/${type}/new`);
			} else if (follow && afterSave === 'list') {
				goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`);
			}
		} catch (err: unknown) {
			if (
				err &&
				typeof err === 'object' &&
				'status' in err &&
				(err as { status: number }).status === 409
			) {
				toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OBJECT_WAS_MODIFIED_ELSEWHERE_PLEASE'));
			} else {
				// What the API says is wrong (a validation rule, a plugin refusing the
				// save), as the create page shows it, and next to the fields it names.
				const fields = apiFieldErrors(err);
				if (Object.keys(fields).length > 0) {
					validationErrors = { ...validationErrors, ...fields };
					scrollToFirstError();
				}
				toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_SAVE'));
			}
		} finally {
			saving = false;
		}
	}

	async function requestDelete() {
		// With relations the confirmation says what else the delete changes,
		// and a blocked delete explains itself instead of asking.
		// In a collection with a trash it moves there, and the toast offers Undo.
		const languages = inTranslation && translation ? objectLanguages(translation).map((code) => contentLang.getLanguageName(code)) : [];
		const choice = await confirmFlexDelete({
			type,
			key,
			label: editTitle,
			checkReferences: relations !== null,
			trash: metadata ? trashSettingsFrom(metadata) : undefined,
			...(languages.length > 0
				? {
						title: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.DELETE_ALL_TITLE', { title: editTitle }),
						note: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.DELETE_ALL_NOTE', { languages: languages.join(', '), current: viewName }),
					}
				: {}),
		});
		if (!choice) return;
		deleting = true;
		try {
			await deleteFlexObject(type, key, editTitle || key, choice, metadata?.can ? { canRestore: metadata.can.create } : {});
			goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`);
		} catch (err) {
			if (!explainDeleteError(err, editTitle)) toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_DELETE_OBJECT'));
		} finally {
			deleting = false;
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 's') {
			e.preventDefault();
			prefs.autoSaveEnabled ? autoSave.forceSave() : hasChanges && !saving && handleSave();
		}
		if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey && prefs.autoSaveEnabled) {
			const tag = (document.activeElement?.tagName ?? '').toLowerCase();
			const isEditable =
				tag === 'input' ||
				tag === 'textarea' ||
				(document.activeElement as HTMLElement)?.isContentEditable;
			if (!isEditable) {
				e.preventDefault();
				autoSave.undo();
			}
		}
	}

	function isDirty(): boolean {
		if (prefs.autoSaveEnabled) {
			return hasChanges || autoSave.saving || autoSave.undoStack.some((e) => !e.savedToServer);
		}
		return hasChanges;
	}

	const guard = createUnsavedGuard(isDirty);

	// ── Language switch and Remove translation ──────────────────────────
	let confirmLangOpen = $state(false);
	let pendingLang = $state('');
	let menuOpen = $state(false);
	let removeOpen = $state(false);
	let removing = $state(false);

	/** Counts language requests, so one overtaken while its auto-save runs gives way. */
	let langRequest = 0;

	/**
	 * Show the object in another language. The switcher stores the new
	 * language before telling us; with unsaved changes it goes back to the
	 * language on screen until the switch is confirmed.
	 */
	async function requestLanguage(lang: string) {
		const ticket = ++langRequest;
		const current = translation?.language ?? '';
		// Already on screen, with no answer for another language still out.
		if (lang === current && !loadPending) {
			contentLang.setLanguage(lang);
			return;
		}
		if (lang !== current && !loading && isDirty()) {
			// With auto-save on, the edits are saved rather than asked about:
			// a save due in a moment mustn't land behind the question.
			if (prefs.autoSaveEnabled) {
				await autoSave.forceSave();
				if (ticket !== langRequest) return;
			}
			if (isDirty()) {
				if (current) contentLang.setLanguage(current);
				// The form stays in `current`: an answer for another language still out mustn't replace it.
				cancelLoad();
				pendingLang = lang;
				confirmLangOpen = true;
				return;
			}
		}
		switchLanguage(lang);
	}

	function switchLanguage(lang: string) {
		contentLang.setLanguage(lang);
		autoSave.reset();
		validationErrors = {};
		loadData(true);
	}

	async function removeTranslation() {
		if (!translation) return;
		const lang = translation.language;
		removing = true;
		try {
			await deleteTranslation(type, key, lang);
			toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.REMOVED', { language: contentLang.getLanguageName(lang) }));
			removeOpen = false;
			autoSave.reset();
			await loadData(true);
		} catch (err) {
			toast.error(err instanceof Error && err.message ? err.message : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.REMOVE_FAILED'));
		} finally {
			removing = false;
		}
	}

	const autoSave = createAutoSaveManager({
		save: () => handleSave({ follow: false }),
		getValue: (path: string) => {
			const parts = path.split('.');
			let current: unknown = configData;
			for (const part of parts) {
				if (current === null || current === undefined || typeof current !== 'object')
					return undefined;
				current = (current as Record<string, unknown>)[part];
			}
			return current;
		},
		applyChange: handleBlueprintChange,
		formName: i18n.t('ADMIN_NEXT.TOASTS.FORM_LABEL.FLEX_OBJECT'),
	});

	$effect(() => {
		// The first load waits for the content languages, so a translatable
		// collection opens in the content language with one request.
		if (!contentLang.loaded) return;
		type;
		key;
		untrack(() => {
			autoSave.reset();
			loadData();
		});
	});

	onMount(() => {
		const unsub = invalidations.subscribe(`flex-objects:${type}:update:${key}`, () => {
			if (!hasChanges) loadData(true);
			else toast.info(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OBJECT_CHANGED_ELSEWHERE_SAVE_TO'));
		}, {
			// Skip self-echo: our own PATCH emits this same event before handleSave
			// has cleared hasChanges, which would otherwise toast on every save.
			dirtyGuard: () => saving || autoSave.saving || removing,
		});
		return () => {
			unsub();
		};
	});
</script>

<svelte:head>
	<title>{editTitle} — {directory?.title ?? type} — Grav Admin</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div class="flex h-full flex-col">
	<!-- Header -->
	<StickyHeader>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="flex min-w-0 items-center gap-3">
						<button
							type="button"
							class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							onclick={() => goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`)}
						>
							<DirectionalIcon name="arrow-back" size={16} />
						</button>
						<div class="min-w-0">
							<h1 class="truncate font-semibold text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-lg'}">{editTitle}</h1>
							{#if !scrolled}
								<p class="text-xs text-muted-foreground">{directory?.title ?? type}</p>
							{/if}
						</div>
						{#if object?.__meta}
							<ObjectInfoButton meta={object.__meta} directoryTitle={directory?.title} align="start" />
						{/if}
					</div>

					<div class="flex shrink-0 items-center gap-2">
						{#if translation && multilingual}
							<LanguageSwitcher compact translatedLangs={translatedLangs(translation)} onchange={requestLanguage} />
						{/if}
						<UnsavedIndicator
							hasChanges={hasChanges}
							saving={autoSave.saving}
							lastSavedAt={autoSave.lastSavedAt}
							autoSaveEnabled={prefs.autoSaveEnabled}
						/>
						{#if prefs.autoSaveEnabled && prefs.autoSaveToolbarUndo && autoSave.canUndo}
							<Button variant="outline" size="sm" onclick={() => autoSave.undo()}>
								<Undo2 size={14} />
								{i18n.t('ADMIN_NEXT.UNDO')}
							</Button>
						{/if}
						{#if !inTranslation && !firstLoad}
							<Button
								variant="destructive"
								size="sm"
								onclick={requestDelete}
								disabled={deleting || auth.demoMode}
							>
								{#if deleting}
									<Loader2 size={14} class="me-1.5 animate-spin" />
								{:else}
									<Trash2 size={14} class="me-1.5" />
								{/if}
								{i18n.t('ADMIN_NEXT.DELETE')}
							</Button>
						{/if}
						<Button size="sm" onclick={() => handleSave()} disabled={!hasChanges || saving || auth.demoMode}>
							{#if saving}
								<Loader2 size={14} class="me-1.5 animate-spin" />
							{:else}
								<Save size={14} class="me-1.5" />
							{/if}
							{i18n.t('ADMIN_NEXT.SAVE')}
						</Button>
						{#if showMoreMenu}
							<FlexPopover
								bind:open={menuOpen}
								label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.MORE_ACTIONS')}
								triggerClass="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
								panelClass="w-64 py-1"
								disabled={removing || deleting || auth.demoMode}
							>
								{#snippet trigger()}<MoreHorizontal size={16} />{/snippet}
								{#if canRemoveTranslation}
									<button
										type="button"
										class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm text-destructive hover:bg-destructive/10"
										onclick={() => { menuOpen = false; removeOpen = true; }}
									>
										<Eraser size={14} class="shrink-0" />
										{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.REMOVE', { language: viewName })}
									</button>
								{/if}
								{#if canDelete}
									{#if canRemoveTranslation}<div class="my-1 border-t border-border" role="separator"></div>{/if}
									<button
										type="button"
										class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm text-destructive hover:bg-destructive/10"
										onclick={() => { menuOpen = false; requestDelete(); }}
									>
										<Trash2 size={14} class="shrink-0" />
										{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.DELETE_ALL')}
									</button>
								{/if}
							</FlexPopover>
						{/if}
					</div>
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	<!-- Content -->
	{#if loading}
		<div class="flex flex-1 items-center justify-center">
			<Loader2 size={24} class="animate-spin text-muted-foreground" />
		</div>
	{:else if error}
		<div class="flex flex-1 items-center justify-center">
			<div class="text-center">
				<AlertCircle size={32} class="mx-auto text-destructive" />
				<p class="mt-2 text-sm text-destructive">{error}</p>
				<Button
					variant="outline"
					size="sm"
					class="mt-3"
					onclick={() => goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`)}
				>
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BACK_TO_LIST')}
				</Button>
			</div>
		</div>
	{:else if object && blueprint}
		<div class="flex-1 overflow-y-auto">
			<div class="space-y-6 px-6 py-6">
				{#if inTranslation && translation}
					<div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" role="note">
						<Languages size={15} class="shrink-0" />
						<span class="min-w-0 flex-1">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.SHARED_HINT', { language: sourceName, current: viewName })}</span>
						<button
							type="button"
							class="shrink-0 text-xs font-medium text-primary-text hover:underline"
							onclick={() => requestLanguage(translation!.source)}
						>
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.EDIT_IN', { language: sourceName })}
						</button>
					</div>
				{/if}
				<BlueprintForm
					fields={blueprint.fields}
					data={configData}
					{lockedField}
					lockedNote={inTranslation ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.SHARED_FIELD', { language: sourceName }) : undefined}
					fieldNote={inTranslation ? sourceNote : undefined}
					onchange={handleBlueprintChange}
					oncommit={(path: string, value: unknown, oldValue: unknown) => {
						if (path === '_post_entries_save') return;
						autoSave.oncommit(path, value, oldValue);
					}}
					errors={validationErrors}
				/>
				{#if relations && relations.inverse.length > 0}
					<FlexRelatedPanels inverse={relations.inverse} objectKey={key} />
				{/if}
			</div>
		</div>
	{/if}
</div>

{#snippet sourceNote(name: string)}
	{@const hint = hints[name]}
	{#if hint}
		<div class="mt-1.5 border-s-2 border-border ps-2 text-xs text-muted-foreground" data-source-hint>
			{#if hint.long}
				<details>
					<summary class="cursor-pointer select-none font-medium hover:text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.IN_SOURCE', { language: sourceName })}</summary>
					<p class="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words">{hint.text}</p>
				</details>
			{:else}
				<p class="whitespace-pre-wrap break-words"><span class="font-medium">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.IN_SOURCE', { language: sourceName })}:</span> {hint.text}</p>
			{/if}
		</div>
	{/if}
{/snippet}

<UnsavedChangesModal {guard} />

<ConfirmModal
	open={confirmLangOpen}
	title={i18n.t('ADMIN_NEXT.UNSAVED_CHANGES')}
	message={i18n.t('ADMIN_NEXT.UNSAVED_CHANGES_DIALOG.SWITCH_LANGUAGE_MESSAGE')}
	confirmLabel={i18n.t('ADMIN_NEXT.UNSAVED_CHANGES_DIALOG.SWITCH_LANGUAGE')}
	onconfirm={() => { confirmLangOpen = false; switchLanguage(pendingLang); }}
	oncancel={() => { confirmLangOpen = false; }}
/>

<ConfirmModal
	open={removeOpen}
	variant="destructive"
	title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.REMOVE_TITLE')}
	message={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.REMOVE_CONFIRM', { language: viewName, source: sourceName, title: editTitle })}
	confirmLabel={removing ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.REMOVING') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.REMOVE_BUTTON')}
	onconfirm={removeTranslation}
	oncancel={() => { removeOpen = false; }}
/>
