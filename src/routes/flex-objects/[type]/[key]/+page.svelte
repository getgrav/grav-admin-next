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
		getFlexBlueprint,
		type FlexDirectoryInfo,
		type FlexObject,
	} from '$lib/api/endpoints/flexObjects';
	import type { BlueprintSchema } from '$lib/api/endpoints/blueprints';
	import BlueprintForm from '$lib/components/blueprint/BlueprintForm.svelte';
	import { checkRequiredOrToast, scrollToFirstError, validateFieldAt, stableJson } from '$lib/utils/blueprint-validation';
	import { renderFlexTitle } from '$lib/utils/flex-title';
	import UnsavedChangesModal from '$lib/components/ui/UnsavedChangesModal.svelte';
	import UnsavedIndicator from '$lib/components/ui/UnsavedIndicator.svelte';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import ObjectInfoButton from '$lib/components/flex-objects/ObjectInfoButton.svelte';
	import FlexRelatedPanels from '$lib/components/flex-objects/FlexRelatedPanels.svelte';
	import { setFlexRelationContext } from '$lib/components/flex-objects/relation-context';
	import { confirmFlexDelete, deleteFlexObject, explainDeleteError, trashSettingsFrom } from '$lib/stores/flexDelete.svelte';
	import { normalizeRelated, normalizeRelations, withoutServerKeys } from '$lib/utils/flex-relations';
	import { toast } from 'svelte-sonner';
	import { prefs, type FlexAfterSave } from '$lib/stores/preferences.svelte';
	import { createAutoSaveManager } from '$lib/utils/auto-save.svelte';
	import { createUnsavedGuard } from '$lib/utils/unsaved-guard.svelte';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { onMount, setContext } from 'svelte';
	import { Save, Loader2, AlertCircle, Trash2, Undo2 } from 'lucide-svelte';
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
		originalJson = stableJson(objectData(configData));
		if (prefs.flexAfterSave) {
			configData._post_entries_save = prefs.flexAfterSave;
		}
	}

	/**
	 * `quiet` refetches without the spinner, so the form stays mounted: a change
	 * made elsewhere refills it in place, keeping the scroll position and the
	 * custom field that asked for it (admin2#197).
	 */
	async function loadData(quiet = false) {
		if (!quiet) loading = true;
		error = '';
		const mediaKey = `${type}/${key}`;
		if (objectMediaKey !== mediaKey) {
			objectMediaItems = [];
			objectMediaKey = mediaKey;
		}
		try {
			const [objectResult, blueprintResult, dirs, meta] = await Promise.all([
				getObject(type, key),
				getFlexBlueprint(type).catch(() => null),
				getDirectories().catch(() => [] as FlexDirectoryInfo[]),
				getDirectoryMetadata(type).catch(() => null),
			]);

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
			error = `Failed to load object '${key}' from '${type}'.`;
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

		// Remember the After Save choice for next time. It is a UI preference
		// rather than object data, so it rides the preferences store.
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

	async function handleSave() {
		// Block the save if any required field is empty (admin2#30).
		validationErrors = blueprint ? checkRequiredOrToast(blueprint.fields, configData) : {};
		if (Object.keys(validationErrors).length > 0) {
			scrollToFirstError();
			return;
		}

		saving = true;
		try {
			// Strip UI-only fields before sending to API
			const { _post_entries_save, ...saveData } = configData;
			const result = await updateObject(type, key, saveData, etag);
			object = result.object;
			etag = result.etag;
			populateForm(result.object);
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.SAVED'));

			if (afterSave === 'create-new') {
				// "Save and start another" - previously a no-op on this screen.
				goto(`${base}/flex-objects/${type}/new`);
			} else if (afterSave === 'list') {
				goto(`${base}/flex-objects/${type}`);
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
				toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_SAVE'));
			}
		} finally {
			saving = false;
		}
	}

	async function requestDelete() {
		// With relations the confirmation says what else the delete changes,
		// and a blocked delete explains itself instead of asking.
		// In a collection with a trash it moves there, and the toast offers Undo.
		const choice = await confirmFlexDelete({
			type,
			key,
			label: editTitle,
			checkReferences: relations !== null,
			trash: metadata ? trashSettingsFrom(metadata) : undefined,
		});
		if (!choice) return;
		deleting = true;
		try {
			await deleteFlexObject(type, key, editTitle || key, choice, metadata?.can ? { canRestore: metadata.can.create } : {});
			goto(`${base}/flex-objects/${type}`);
		} catch (err) {
			if (!explainDeleteError(err, editTitle)) toast.error(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.FAILED_TO_DELETE_OBJECT'));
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

	const guard = createUnsavedGuard(() => {
		if (prefs.autoSaveEnabled) {
			return hasChanges || autoSave.saving || autoSave.undoStack.some((e) => !e.savedToServer);
		}
		return hasChanges;
	});

	const autoSave = createAutoSaveManager({
		save: handleSave,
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
		type;
		key;
		autoSave.reset();
		loadData();
	});

	onMount(() => {
		const unsub = invalidations.subscribe(`flex-objects:${type}:update:${key}`, () => {
			if (!hasChanges) loadData(true);
			else toast.info(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.OBJECT_CHANGED_ELSEWHERE_SAVE_TO'));
		}, {
			// Skip self-echo: our own PATCH emits this same event before handleSave
			// has cleared hasChanges, which would otherwise toast on every save.
			dirtyGuard: () => saving || autoSave.saving,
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
							onclick={() => goto(`${base}/flex-objects/${type}`)}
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
						<Button size="sm" onclick={handleSave} disabled={!hasChanges || saving || auth.demoMode}>
							{#if saving}
								<Loader2 size={14} class="me-1.5 animate-spin" />
							{:else}
								<Save size={14} class="me-1.5" />
							{/if}
							{i18n.t('ADMIN_NEXT.SAVE')}
						</Button>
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
					onclick={() => goto(`${base}/flex-objects/${type}`)}
				>
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BACK_TO_LIST')}
				</Button>
			</div>
		</div>
	{:else if object && blueprint}
		<div class="flex-1 overflow-y-auto">
			<div class="space-y-6 px-6 py-6">
				<BlueprintForm
					fields={blueprint.fields}
					data={configData}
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

<UnsavedChangesModal {guard} />
