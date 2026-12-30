<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { auth } from '$lib/stores/auth.svelte';
	import { prefs, type FlexAfterSave } from '$lib/stores/preferences.svelte';
	import { sidebarStore } from '$lib/stores/sidebar.svelte';
	import {
		getDirectoryMetadata,
		createObject,
		deleteDraftMedia,
		getFlexBlueprint,
		type FlexDirectoryInfo,
	} from '$lib/api/endpoints/flexObjects';
	import type { MediaItem } from '$lib/api/endpoints/media';
	import type { MediaSource, PageMediaContext } from '$lib/components/media/types';
	import { newDraftId } from '$lib/utils/draft-id';
	import { LocalPreviews } from '$lib/utils/local-previews';
	import { onDestroy, setContext } from 'svelte';
	import type { BlueprintSchema, BlueprintField } from '$lib/api/endpoints/blueprints';
	import BlueprintForm from '$lib/components/blueprint/BlueprintForm.svelte';
	import { checkRequiredOrToast, scrollToFirstError, validateFieldAt, stableJson } from '$lib/utils/blueprint-validation';
	import { renderFlexTitle } from '$lib/utils/flex-title';
	import { flexViewQuery } from '$lib/utils/flex-list-return';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import { toast } from 'svelte-sonner';
	import { Loader2, Save, Plus, Languages } from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import { setFlexRelationContext } from '$lib/components/flex-objects/relation-context';
	import { applyPrefill, findFormField, forwardRelationFor, normalizeRelations, parsePrefill } from '$lib/utils/flex-relations';
	import { createLanguageNote, translatableFields } from '$lib/utils/flex-i18n';
	import { contentLang } from '$lib/stores/contentLang.svelte';

	const type = $derived(page.params.type ?? '');

	let directory = $state<FlexDirectoryInfo | null>(null);
	let blueprint = $state<BlueprintSchema | null>(null);
	let loading = $state(true);
	let saving = $state(false);
	let error = $state('');

	let configData = $state<Record<string, unknown>>({});
	let validationErrors = $state<Record<string, string>>({});

	// Relation fields pick their target from the directory's metadata (Flex Objects 2.0).
	const relations = $derived(normalizeRelations(directory?.relations));
	const metaFields = $derived(Array.isArray(directory?.fields) ? directory.fields : null);
	setFlexRelationContext(() => ({ relations, fields: metaFields, related: null }));

	/**
	 * A translatable collection (Flex Objects 2 Phase 5B) always creates in its
	 * source language. When the content language is another one, say so.
	 * Translatable fields come from the metadata when the server sends its
	 * `translate` block (empty: none the caller may read, so no note), else
	 * from the blueprint's `translate: true` hints.
	 */
	const languageNote = $derived.by(() => {
		const declared = directory?.translate;
		const translatable = translatableFields(declared, blueprint?.fields);
		return createLanguageNote({
			translatable,
			activeLang: contentLang.activeLang,
			source: declared?.source ?? null,
			defaultLang: contentLang.defaultLang,
			multilingual: contentLang.enabled && contentLang.languages.length > 1,
		});
	});

	/**
	 * Draft media (Flex Objects 2.0): when the directory keeps media per
	 * object, file fields upload into a draft folder named by this id before
	 * the object exists, and the create request hands the id over so the
	 * server moves the files into the new object's folder. A 1.4.x server
	 * sends no `media` metadata, so nothing changes there.
	 */
	let draftId = $state(newDraftId());
	const usesDraft = $derived(directory?.media?.per_object === true);
	const draftBase = $derived(usesDraft ? `flex-objects/${type}/drafts/${draftId}` : null);

	/** Browser previews of the files uploaded into the draft (its server URLs aren't served). */
	const previews = new LocalPreviews();
	onDestroy(() => previews.revokeAll());
	/** Names the draft's files were stored under (the server may rename an upload). */
	let draftTaken = new Set<string>();

	/** A file removed from a field before the first save leaves the draft, so it isn't moved to the new object. */
	function removeDraftFile(filename: string) {
		if (!draftBase) return;
		deleteDraftMedia(type, draftId, filename).catch((err) => console.warn('[flex-objects] Failed to remove draft file:', err));
	}

	setContext('mediaSource', (): MediaSource => ({
		apiBase: draftBase,
		invalidationKeys: [],
		draft: draftBase ? { previews, taken: draftTaken, removeFile: removeDraftFile } : undefined,
	}));

	/** Start over with an empty draft folder: a first visit, or after a create with Create & Add Another. */
	function startDraft() {
		previews.revokeAll();
		draftTaken = new Set();
		draftId = newDraftId();
		draftMediaItems = [];
	}

	// Shared media list so file fields can show thumbnails of draft uploads.
	let draftMediaItems = $state<MediaItem[]>([]);
	setContext('pageMediaItems', {
		get items() { return draftMediaItems; },
		update(items: MediaItem[]) { draftMediaItems = items; },
	} satisfies PageMediaContext);

	// Read save-redirect from the custom field value
	const afterSave = $derived((configData._post_entries_save as string) || 'edit');

	/**
	 * Blueprint defaults, with the user's remembered After Save choice layered
	 * on, and the values a `prefill[field]=…` link names (the Add button of a
	 * related items panel starts a book with its author set). Only fields of
	 * this form are filled; Create & Add Another fills them again.
	 */
	function seedForm(fields: BlueprintField[]): Record<string, unknown> {
		const data = extractDefaults(fields);
		if (prefs.flexAfterSave) data._post_entries_save = prefs.flexAfterSave;
		return applyPrefill(data, parsePrefill(page.url.searchParams), (name) => {
			const field = findFormField(fields, name);
			if (!field) return null;
			const relation = forwardRelationFor(name, relations, metaFields);
			return { multiple: field.multiple === true || relation?.multiple === true };
		});
	}

	// Title for the create screen, from the directory's edit.title.template.
	// Rendered against a null object so every `?? 'fallback'` branch is taken —
	// that branch exists chiefly for this screen (an existing object's field
	// normally has a value, making the fallback unreachable). A template with no
	// usable fallbacks renders to nothing, so we drop back to "New {Type}".
	const newTitle = $derived.by(() => {
		const template = directory?.edit?.title?.template;
		const fallbackTitle = i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEW.TITLE', { type: directory?.title ?? type });
		if (!template) return fallbackTitle;
		const rendered = renderFlexTitle(template, null).trim();
		return rendered || fallbackTitle;
	});

	/**
	 * Write a value at a dotted path, creating the intermediate objects.
	 */
	function setAtPath(target: Record<string, unknown>, path: string, value: unknown): void {
		const parts = path.split('.');
		const last = parts.pop();
		if (!last) return;

		let node = target;
		for (const part of parts) {
			const existing = node[part];
			if (typeof existing !== 'object' || existing === null || Array.isArray(existing)) {
				node[part] = {};
			}
			node = node[part] as Record<string, unknown>;
		}
		node[last] = value;
	}

	/**
	 * Collect blueprint defaults into the nested shape the form and the API use.
	 *
	 * Field names arrive as full dotted paths, so a default has to be written at
	 * its path rather than under the last segment alone. Keying by the last
	 * segment let a nested field overwrite a top-level one of the same name, and
	 * scattered every nested name across the top level of the record.
	 *
	 * Children of a `list` are skipped: their defaults belong to rows the user
	 * adds later, not to an empty collection. ListField seeds those itself.
	 */
	function extractDefaults(fields: BlueprintField[]): Record<string, unknown> {
		const defaults: Record<string, unknown> = {};

		function walk(list: BlueprintField[]): void {
			for (const field of list) {
				if (field.default !== undefined) {
					setAtPath(defaults, field.name, field.default);
				}
				if (field.fields && field.type !== 'list') {
					walk(field.fields);
				}
			}
		}

		walk(fields);
		return defaults;
	}

	async function loadData() {
		loading = true;
		error = '';
		try {
			const [blueprintResult, meta] = await Promise.all([
				getFlexBlueprint(type),
				getDirectoryMetadata(type).catch(() => null),
			]);

			blueprint = blueprintResult;
			directory = meta;
			configData = seedForm(blueprintResult.fields);
			startDraft();
		} catch {
			error = i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEW.FAILED_TO_LOAD_BLUEPRINT', { type });
		} finally {
			loading = false;
		}
	}

	function handleBlueprintChange(path: string, value: unknown) {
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

		// Remember the After Save choice for next time (admin2#160).
		if (path === '_post_entries_save' && typeof value === 'string') {
			prefs.flexAfterSave = value as FlexAfterSave;
			return;
		}

		// Re-check this field now it's been touched: flag it if a required field was
		// cleared, clear the flag once it's filled again (admin2#34).
		const err = blueprint ? validateFieldAt(blueprint.fields, path, newData) : null;
		if (err) {
			validationErrors = { ...validationErrors, [path]: err };
		} else if (validationErrors[path]) {
			const { [path]: _cleared, ...rest } = validationErrors;
			validationErrors = rest;
		}
	}

	async function handleCreate() {
		// Block the create if any required field is empty (admin2#30).
		validationErrors = blueprint ? checkRequiredOrToast(blueprint.fields, configData) : {};
		if (Object.keys(validationErrors).length > 0) {
			scrollToFirstError();
			return;
		}

		saving = true;
		try {
			// Strip UI-only fields before sending to API
			const { _post_entries_save, ...saveData } = configData;
			if (draftBase) saveData._draft = draftId;
			const { object: created, mediaFailed } = await createObject(type, saveData);
			toast.success(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEW.OBJECT_CREATED'));
			// The object exists, but its draft files stayed in the draft.
			if (mediaFailed.length > 0) {
				toast.warning(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEW.MEDIA_NOT_MOVED', { count: mediaFailed.length, files: mediaFailed.join(', ') }), { duration: 15000 });
			}
			// A 1.4.x create only answers with the `list` tag, so refresh the sidebar count here.
			// The items carry the count; a 2.0 server also has a live badge that overrides it.
			void sidebarStore.load().then(() => sidebarStore.fetchBadges());

			if (afterSave === 'create-new') {
				// Reset form for another new item, with a fresh draft folder
				configData = blueprint ? seedForm(blueprint.fields) : {};
				startDraft();
			} else if (afterSave === 'list') {
				goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`);
			} else {
				// 'edit' — go to edit page
				goto(`${base}/flex-objects/${type}/${created.key}`);
			}
		} catch (err: unknown) {
			const message =
				err && typeof err === 'object' && 'message' in err
					? (err as { message: string }).message
					: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_CREATE');
			toast.error(message);
		} finally {
			saving = false;
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 's') {
			e.preventDefault();
			if (!saving) handleCreate();
		}
	}

	$effect(() => {
		type;
		loadData();
	});
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.APP.PAGE_TITLE', { name: newTitle })}</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div class="flex h-full flex-col">
	<!-- Header -->
	<StickyHeader>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="flex items-center gap-3">
						<button
							type="button"
							class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							onclick={() => goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`)}
						>
							<DirectionalIcon name="arrow-back" size={16} />
						</button>
						{#if !scrolled}
							<div
								class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary-text"
							>
								<Plus size={16} />
							</div>
						{/if}
						<h1 class="font-semibold text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-lg'}">
							{newTitle}
						</h1>
					</div>

					<Button size="sm" onclick={handleCreate} disabled={saving || auth.demoMode}>
						{#if saving}
							<Loader2 size={14} class="me-1.5 animate-spin" />
						{:else}
							<Save size={14} class="me-1.5" />
						{/if}
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEW.CREATE')}
					</Button>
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
				<p class="text-sm text-destructive">{error}</p>
				<Button
					variant="outline"
					size="sm"
					class="mt-3"
					onclick={() => goto(`${base}/flex-objects/${type}${flexViewQuery(type)}`)}
				>
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.NEW.BACK_TO_LIST')}
				</Button>
			</div>
		</div>
	{:else if blueprint}
		<div class="flex-1 overflow-y-auto">
			<div class="space-y-6 px-6 py-6">
				{#if languageNote}
					<div class="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground" role="note">
						<Languages size={15} class="mt-0.5 shrink-0" />
						<span>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.LANGUAGES.CREATE_NOTE', { language: contentLang.getLanguageName(languageNote.source), current: contentLang.getLanguageName(contentLang.activeLang) })}</span>
					</div>
				{/if}
				<!-- A new draft remounts the form: the file fields' uploaders are set up once, for one draft. -->
				{#key draftId}
					<BlueprintForm
						fields={blueprint.fields}
						data={configData}
						onchange={handleBlueprintChange}
						errors={validationErrors}
					/>
				{/key}
			</div>
		</div>
	{/if}
</div>
