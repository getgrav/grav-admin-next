<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { sanitizeHtml } from '$lib/utils/markdown';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { setContext } from 'svelte';
	import { provideFormCommit } from '$lib/utils/form-commit.svelte';
	import { getPlugin, getPluginConfig, savePluginConfig, setPluginEnabled, removePlugin, getPluginReadme, getPluginChangelog, getPluginAvailableChangelog, updatePackage, getRepositoryPlugins, type PluginInfo } from '$lib/api/endpoints/gpm';
	import { reloadIfAdminUpdated } from '$lib/utils/gpm';
	import { getPluginBlueprint } from '$lib/api/endpoints/blueprints';
	import type { BlueprintSchema } from '$lib/api/endpoints/blueprints';
	import BlueprintForm from '$lib/components/blueprint/BlueprintForm.svelte';
	import BlueprintFilter from '$lib/components/blueprint/BlueprintFilter.svelte';
	import TranslationStringsSupersededBanner from '$lib/components/translations/TranslationStringsSupersededBanner.svelte';
	import ExtensionMetaLinks from '$lib/components/extensions/ExtensionMetaLinks.svelte';
	import UpdateChangelogLink from '$lib/components/extensions/UpdateChangelogLink.svelte';
	import { canWrite } from '$lib/utils/permissions';
	import { checkRequiredOrToast, scrollToFirstError, validateFieldAt, stableJson, fieldLabelFor } from '$lib/utils/blueprint-validation';
	import { changedLeafPaths, enabledSourceApplies, liveEnabledAfterToggle } from '$lib/utils/config-shadowed';
	import { warnShadowedToggle } from '$lib/utils/config-shadowed.svelte';
	import { configEnv } from '$lib/stores/configEnvironment.svelte';
	import ConfigShadowedBanner from '$lib/components/config/ConfigShadowedBanner.svelte';
	import ShadowMarker from '$lib/components/config/ShadowMarker.svelte';
	import MarkdownModal from '$lib/components/ui/MarkdownModal.svelte';
	import { createTextModal } from '$lib/utils/text-modal.svelte';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import UnsavedChangesModal from '$lib/components/ui/UnsavedChangesModal.svelte';
	import UnsavedIndicator from '$lib/components/ui/UnsavedIndicator.svelte';
	import { Button } from '$lib/components/ui/button';
	import { toast } from 'svelte-sonner';
	import { saveErrorMessage } from '$lib/utils/save-error';
	import { ApiRequestError } from '$lib/api/client';
	import {
		Save, Loader2, AlertCircle, Trash2, BadgeCheck,
		Puzzle, Power, PowerOff, ArrowUpCircle, CornerDownRight, ArrowUpRight
	} from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';

	import { faIconClass, parseKeywords, parseDependencies, isFirstParty, formatChangelog, pluginSettingsRoute } from '$lib/utils/gpm';
	import { customFieldRegistry } from '$lib/stores/customFields.svelte';
	import { prefs } from '$lib/stores/preferences.svelte';
	import { createAutoSaveManager } from '$lib/utils/auto-save.svelte';
	import { createUnsavedGuard } from '$lib/utils/unsaved-guard.svelte';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { dialogs } from '$lib/stores/dialogs.svelte';
	import { onMount } from 'svelte';
	import { Undo2, RotateCcw } from 'lucide-svelte';
	import { provideConfigOverrides } from '$lib/utils/config-overrides.svelte';
	import ContextPanelTriggers from '$lib/components/context-panels/ContextPanelTriggers.svelte';

	const REDACTED = '********';

	const slug = $derived(page.params.slug ?? '');
	// Plugin config is written via /config/plugins/{slug}; gate on config write
	// so demo/read-only accounts can't save (also blocked server-side).
	const canSave = $derived(canWrite('config'));
	// Install/remove/update are GPM writes; enable/disable is a config write.
	const canGpm = $derived(canWrite('gpm'));
	// Scope for blueprint-upload destination resolution (`self@:` → plugin dir).
	setContext('blueprintScope', () => slug ? 'plugins/' + slug : '');
	// Bus for leaf fields that defer side effects to the save commit.
	const formCommit = provideFormCommit();

	let plugin = $state<PluginInfo | null>(null);
	let blueprint = $state<BlueprintSchema | null>(null);
	let configData = $state<Record<string, unknown>>({});
	let validationErrors = $state<Record<string, string>>({});
	let originalJson = $state('{}');
	let etag = $state('');
	let loading = $state(true);
	let saving = $state(false);
	let toggling = $state(false);
	let deleting = $state(false);
	let updating = $state(false);
	let error = $state('');
	// Search box over the settings form, the same one Configuration puts above
	// system and site. A plugin blueprint can run to hundreds of fields and
	// scrolling for the one you came for is the slowest part of the screen.
	let filter = $state('');

	let hasChanges = $derived(stableJson(configData) !== originalJson);

	// README and changelog modal: one at a time, a slow answer never replaces a newer one
	const modal = createTextModal();
	const packageName = () => plugin?.name ?? slug;

	function showReadme() {
		return modal.show({
			kind: 'readme',
			title: () => `${packageName()} — ${i18n.t('ADMIN_NEXT.README')}`,
			load: () => getPluginReadme(slug),
		});
	}

	function showChangelog() {
		return modal.show({
			kind: 'changelog',
			title: () => `${packageName()} — ${i18n.t('ADMIN_NEXT.PLUGINS.CHANGELOG')}`,
			load: async () => formatChangelog(await getPluginChangelog(slug)),
		});
	}

	// What the available update changes (the changelog entries newer than the installed version)
	function showUpdateChangelog() {
		return modal.show({
			kind: 'update',
			title: () => `${packageName()} — ${i18n.t('ADMIN_NEXT.UPDATE_CHANGELOG_TITLE', { version: plugin?.available_version ?? '' })}`,
			load: async () => formatChangelog(await getPluginAvailableChangelog(slug)),
		});
	}

	async function loadPlugin() {
		loading = true;
		error = '';

		try {
			const [pluginResult, blueprintResult, configResult] = await Promise.all([
				getPlugin(slug),
				getPluginBlueprint(slug).catch(() => null),
				getPluginConfig(slug).catch(() => ({ data: {}, etag: '', overrides: [], fallback: {}, shadowed: [] })),
			]);

			// The plugin keeps its settings on its own admin page, so this
			// screen would be a second copy of the same form. Hand over
			// instead — replaceState so Back goes to wherever they came from
			// rather than bouncing straight back here.
			const ownRoute = pluginSettingsRoute(pluginResult);
			if (ownRoute) {
				goto(`${base}${ownRoute}`, { replaceState: true });
				return;
			}

			plugin = pluginResult;
			blueprint = blueprintResult;
			configData = configResult.data;
			originalJson = stableJson(configResult.data);
			etag = configResult.etag;
			ovr.ingest({ overrides: configResult.overrides, fallback: configResult.fallback, shadowed: configResult.shadowed });

			// Register custom field web components if the plugin provides them
			if (pluginResult.custom_fields) {
				customFieldRegistry.register(slug, pluginResult.custom_fields as Record<string, string>);
			}
		} catch (err: unknown) {
			// Plugin isn't installed locally — if the slug exists in the GPM
			// repository, hand off to the plugins list with the install modal
			// pre-opened on this slug. Saves users from a dead-end error when
			// they bookmark or share a /plugins/<slug> URL.
			try {
				const repo = await getRepositoryPlugins();
				if (repo.some((p) => p.slug === slug)) {
					goto(`${base}/plugins?install=${encodeURIComponent(slug)}`, { replaceState: true });
					return;
				}
			} catch { /* fall through to error display */ }
			error = `Failed to load plugin '${slug}'.`;
		} finally {
			loading = false;
		}
	}

	function handleBlueprintChange(path: string, value: unknown) {
		const parts = path.split('.');
		const newData = { ...configData };
		let current: Record<string, unknown> = newData;

		for (let i = 0; i < parts.length - 1; i++) {
			const key = parts[i];
			if (typeof current[key] !== 'object' || current[key] === null) {
				current[key] = {};
			} else {
				current[key] = { ...(current[key] as Record<string, unknown>) };
			}
			current = current[key] as Record<string, unknown>;
		}
		current[parts[parts.length - 1]] = value;
		configData = newData;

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

	// Per-field override indicators + revert/reset (scope: plugins/<slug>).
	function setPath(obj: Record<string, unknown>, path: string, value: unknown) {
		const parts = path.split('.');
		let cur: Record<string, unknown> = obj;
		for (let i = 0; i < parts.length - 1; i++) {
			if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
			cur = cur[parts[i]] as Record<string, unknown>;
		}
		cur[parts[parts.length - 1]] = value;
	}
	const ovr = provideConfigOverrides({
		scope: () => 'plugins/' + slug,
		canWrite: () => canSave,
		etag: () => etag,
		applyFieldRevert: (path, value, newEtag) => {
			handleBlueprintChange(path, value);
			const orig = JSON.parse(originalJson);
			setPath(orig, path, value);
			originalJson = stableJson(orig);
			etag = newEtag;
		},
		applyReset: (data, newEtag) => {
			configData = data;
			originalJson = stableJson(data);
			etag = newEtag;
		},
		labelFor: (path) => fieldLabelFor(blueprint?.fields, path),
		afterShadowRemove: refreshEnabledSource,
	});

	// A layer above base (the booted environment's file, or a GRAV_CONFIG
	// server variable) decides whether this plugin runs. Marked on the toggle.
	const enabledShadow = $derived(
		plugin && enabledSourceApplies(plugin.enabled_source, configEnv.target) ? plugin.enabled_source ?? null : null
	);

	/** Re-read where `enabled` comes from after an environment override is removed. */
	async function refreshEnabledSource() {
		try {
			const fresh = await getPlugin(slug);
			if (plugin) plugin = { ...plugin, enabled: fresh.enabled, enabled_source: fresh.enabled_source ?? null };
		} catch {
			/* the marker stays until the next load */
		}
	}

	/** After removing an override from the toggle's toast: refresh the form's list and the toggle. */
	async function refreshShadowState() {
		try {
			ovr.shadowed.ingest((await getPluginConfig(slug)).shadowed);
		} catch {
			/* keep the current list */
		}
		await refreshEnabledSource();
	}

	function stripRedacted(obj: unknown): unknown {
		if (typeof obj === 'string') return obj === REDACTED ? undefined : obj;
		// List items keep theirs: it tells the API which items have a saved secret.
		if (Array.isArray(obj)) return obj;
		if (obj && typeof obj === 'object') {
			const result: Record<string, unknown> = {};
			for (const [key, value] of Object.entries(obj)) {
				const stripped = stripRedacted(value);
				if (stripped !== undefined) result[key] = stripped;
			}
			return result;
		}
		return obj;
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
			// What this save changes, to check against keys a layer above wins on.
			const changed = changedLeafPaths(JSON.parse(originalJson), JSON.parse(stableJson(configData)));
			const cleaned = stripRedacted(configData) as Record<string, unknown>;
			await savePluginConfig(slug, cleaned, etag);

			// Refresh to get new ETag
			const fresh = await getPluginConfig(slug);
			configData = fresh.data;
			originalJson = stableJson(fresh.data);
			etag = fresh.etag;
			ovr.ingest({ overrides: fresh.overrides, fallback: fresh.fallback, shadowed: fresh.shadowed });

			await formCommit.emit();

			ovr.shadowed.notifySaved(changed, i18n.t('ADMIN_NEXT.TOASTS.CONFIG_SAVED', { name: plugin?.name ?? slug }));
		} catch (err: unknown) {
			if (err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 409) {
				toast.error(i18n.t('ADMIN_NEXT.PLUGINS.CONFIGURATION_WAS_MODIFIED_ELSEWHERE'));
			} else if (err instanceof ApiRequestError && err.status === 422) {
				// A refused save names its reasons, per field where it can (a value
				// that doesn't validate, a setting a plugin won't accept as it
				// stands). Show them at the fields and in the toast instead of a
				// bare "failed", as the system configuration page does.
				const fieldErrors = err.error.errors;
				if (Array.isArray(fieldErrors) && fieldErrors.length > 0) {
					validationErrors = fieldErrors.reduce<Record<string, string>>((acc, fe) => {
						if (fe.field) acc[fe.field] = fe.message;
						return acc;
					}, { ...validationErrors });
					scrollToFirstError();
				}
				toast.error(err.message || i18n.t('ADMIN_NEXT.PLUGINS.FAILED_TO_SAVE_CONFIGURATION'));
			} else {
				toast.error(saveErrorMessage(err, i18n.t('ADMIN_NEXT.PLUGINS.FAILED_TO_SAVE_CONFIGURATION')));
			}
		} finally {
			saving = false;
		}
	}

	const PROTECTED_PLUGINS = new Set(['api', 'login']);

	async function toggleEnabled() {
		if (!plugin) return;
		if (plugin.enabled && PROTECTED_PLUGINS.has(plugin.slug)) {
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.PLUGIN_LOCKOUT_BLOCK', { name: plugin.name }));
			return;
		}
		toggling = true;
		const newState = !plugin.enabled;
		try {
			const { shadowed } = await setPluginEnabled(slug, newState);
			// Show what the site actually does: a layer above the one just
			// written may still decide `enabled`.
			const live = liveEnabledAfterToggle(newState, shadowed);
			plugin = { ...plugin, enabled: live };
			// Reload config/blueprint since enabling may expose new fields
			if (live) {
				const [bp, cfg] = await Promise.all([
					getPluginBlueprint(slug).catch(() => null),
					getPluginConfig(slug).catch(() => ({ data: {}, etag: '', overrides: [], fallback: {}, shadowed: [] })),
				]);
				blueprint = bp;
				configData = cfg.data;
				originalJson = stableJson(cfg.data);
				etag = cfg.etag;
				ovr.ingest({ overrides: cfg.overrides, fallback: cfg.fallback, shadowed: cfg.shadowed });
			}
			// Warn instead when a layer above decides `enabled`, so the switch
			// won't change what the site does.
			const warned = warnShadowedToggle({
				name: plugin.name,
				scope: 'plugins/' + slug,
				shadowed,
				canRemove: canSave,
				onRemoved: refreshShadowState,
			});
			if (!warned) {
				toast.success(i18n.t(
					newState ? 'ADMIN_NEXT.TOASTS.PLUGIN_ENABLED' : 'ADMIN_NEXT.TOASTS.PLUGIN_DISABLED',
					{ name: plugin.name }
				));
			}
		} catch (err: unknown) {
			const detail = err instanceof Error ? err.message : String(err);
			toast.error(i18n.t(
				newState ? 'ADMIN_NEXT.TOASTS.PLUGIN_ENABLE_FAILED' : 'ADMIN_NEXT.TOASTS.PLUGIN_DISABLE_FAILED',
				{ name: plugin.name, detail }
			));
		} finally {
			toggling = false;
		}
	}

	// Protected plugins cannot be deleted from admin-next
	const PROTECTED_DELETE = new Set(['admin', 'api', 'login']);

	let confirmDeleteOpen = $state(false);

	function handleDelete() {
		if (!plugin) return;
		if (PROTECTED_DELETE.has(plugin.slug)) {
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.PLUGIN_REQUIRED_BLOCK', { name: plugin.name }));
			return;
		}
		confirmDeleteOpen = true;
	}

	async function confirmDelete() {
		confirmDeleteOpen = false;
		deleting = true;
		try {
			await removePlugin(slug);
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.PACKAGE_REMOVED', { name: plugin?.name ?? slug }));
			goto(`${base}/plugins`);
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.PACKAGE_REMOVE_FAILED', { name: plugin?.name ?? slug }));
		} finally {
			deleting = false;
		}
	}

	async function handleUpdate() {
		if (!plugin || !plugin.updatable) return;
		const ok = await dialogs.confirm({
			title: 'Update plugin?',
			message: i18n.t('ADMIN_NEXT.PLUGINS.UPDATE_CONFIRM_MESSAGE', { name: plugin.name, version: plugin.available_version }),
			confirmLabel: i18n.t('ADMIN_NEXT.UPDATE_TO_VERSION', { version: plugin.available_version }),
		});
		if (!ok) return;
		updating = true;
		try {
			const result = await updatePackage(slug);
			for (const depSlug of result.dependencies ?? []) {
				toast.success(i18n.t('ADMIN_NEXT.TOASTS.DEPENDENCY_INSTALLED', { slug: depSlug }));
			}
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.PACKAGE_UPDATED', { name: plugin.name }));
			await loadPlugin();
			reloadIfAdminUpdated([slug, ...(result.dependencies ?? [])]);
		} catch (err: unknown) {
			const detail = err instanceof Error ? err.message : String(err);
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.PACKAGE_UPDATE_FAILED', { name: plugin.name, detail }));
		} finally {
			updating = false;
		}
	}

	// Keyboard shortcut: Cmd+S to save, Cmd+Z to undo
	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 's') {
			e.preventDefault();
			prefs.autoSaveEnabled ? autoSave.forceSave() : (hasChanges && !saving && handleSave());
		}
		if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey && prefs.autoSaveEnabled) {
			const tag = (document.activeElement?.tagName ?? '').toLowerCase();
			const isEditable = tag === 'input' || tag === 'textarea' || (document.activeElement as HTMLElement)?.isContentEditable;
			if (!isEditable) {
				e.preventDefault();
				autoSave.undo();
			}
		}
	}

	// Unsaved changes guard
	const guard = createUnsavedGuard(() => {
		if (prefs.autoSaveEnabled) {
			return hasChanges || autoSave.saving || autoSave.undoStack.some(e => !e.savedToServer);
		}
		return hasChanges;
	});

	const autoSave = createAutoSaveManager({
		save: handleSave,
		getValue: (path: string) => {
			const parts = path.split('.');
			let current: unknown = configData;
			for (const part of parts) {
				if (current === null || current === undefined || typeof current !== 'object') return undefined;
				current = (current as Record<string, unknown>)[part];
			}
			return current;
		},
		applyChange: handleBlueprintChange,
		formName: i18n.t('ADMIN_NEXT.TOASTS.FORM_LABEL.PLUGIN'),
	});

	$effect(() => {
		slug; // track
		autoSave.reset();
		loadPlugin();
	});

	// Refetch when this plugin is updated elsewhere, but only if the user has no
	// unsaved changes in-flight. If dirty, warn instead of clobbering.
	// Subscribe broadly to plugins:update and filter by the current slug inside
	// the handler since `slug` is a derived value that can change on nav.
	onMount(() => {
		const unsub = invalidations.subscribe('plugins:update', (e) => {
			if (e.id !== slug) return;
			if (!hasChanges) loadPlugin();
			else toast.info(i18n.t('ADMIN_NEXT.PLUGINS.PLUGIN_CHANGED_ELSEWHERE_SAVE_TO'));
		}, {
			// Skip self-echo: our own PATCH emits this same event before handleSave
			// has cleared hasChanges, which would otherwise toast on every save.
			dirtyGuard: () => saving || toggling,
		});
		return () => { unsub(); };
	});
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.PLUGINS.PAGE_TITLE', { name: plugin?.name ?? slug })}</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div class="flex h-full flex-col">
	<!-- Header -->
	<div class="border-b border-border px-6 pt-6 pb-3">
	<div class="flex flex-col gap-3 sm:min-h-14 sm:flex-row sm:items-center sm:justify-between sm:gap-0">
		<div class="flex items-center gap-3">
			<button
				type="button"
				class="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
				onclick={() => goto(`${base}/plugins`)}
			>
				<DirectionalIcon name="arrow-back" size={16} />
			</button>
			{#if plugin}
				<div class="flex items-center gap-3">
					<div class="flex h-9 w-9 items-center justify-center rounded-lg {plugin.enabled ? 'bg-primary/10 text-primary-text' : 'bg-muted text-muted-foreground'}">
						{#if plugin.icon}
							<i class="{faIconClass(plugin.icon)} text-sm"></i>
						{:else}
							<Puzzle size={16} />
						{/if}
					</div>
					<div>
						<div class="flex items-center gap-1.5">
							<h1 class="text-lg font-semibold text-foreground">{plugin.name}</h1>
							{#if isFirstParty(plugin.author)}
								<BadgeCheck size={18} class="shrink-0 text-purple-500" />
							{/if}
							{#if plugin.is_symlink}
								<span class="inline-flex shrink-0" title={i18n.t('ADMIN_NEXT.PLUGINS.SYMLINKED')}><CornerDownRight size={14} class="text-muted-foreground/60" aria-label={i18n.t('ADMIN_NEXT.PLUGINS.SYMLINKED')} /></span>
							{/if}
							{#if plugin.premium}
								<span class="shrink-0 rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-medium text-red-600 dark:text-red-400">{i18n.t('ADMIN_NEXT.PREMIUM')}</span>
							{/if}
						</div>
						<div class="flex items-center gap-2 text-xs text-muted-foreground">
							<span>v{plugin.version}</span>
							{#if plugin.author?.name}
								<span>by {plugin.author.name}</span>
							{/if}
						</div>
					</div>
				</div>
			{/if}
		</div>

		<div class="flex flex-wrap items-center justify-center gap-2 sm:justify-end">
			<UnsavedIndicator
				hasChanges={hasChanges}
				saving={autoSave.saving}
				lastSavedAt={autoSave.lastSavedAt}
				autoSaveEnabled={prefs.autoSaveEnabled}
			/>
			{#if prefs.autoSaveEnabled && prefs.autoSaveToolbarUndo && autoSave.canUndo}
				<Button variant="outline" size="sm" onclick={() => autoSave.undo()}>
					<Undo2 size={14} />
					Undo
				</Button>
			{/if}
			<ContextPanelTriggers context="plugins" route={slug} lang="" />
			{#if plugin?.admin_page}
				<!-- The plugin's own admin page, besides these settings -->
				<Button
					variant="outline"
					size="sm"
					onclick={() => plugin?.admin_page && goto(`${base}${plugin.admin_page.route}`)}
					aria-label={i18n.t('ADMIN_NEXT.PLUGINS.OPEN_ADMIN_PAGE', { title: plugin.admin_page.title })}
					title={i18n.t('ADMIN_NEXT.PLUGINS.OPEN_ADMIN_PAGE', { title: plugin.admin_page.title })}
				>
					<ArrowUpRight size={14} class="sm:me-1.5" />
					<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.PLUGINS.OPEN_ADMIN_PAGE', { title: plugin.admin_page.title })}</span>
				</Button>
			{/if}
			{#if plugin}
				<!-- Update button -->
				{#if plugin.updatable}
					<UpdateChangelogLink version={plugin.available_version} onclick={showUpdateChangelog} variant="button" />
					<Button
						variant="outline"
						size="sm"
						onclick={handleUpdate}
						disabled={updating || !canGpm}
						aria-label={i18n.t('ADMIN_NEXT.UPDATE_TO_VERSION', { version: plugin.available_version })}
						title={i18n.t('ADMIN_NEXT.UPDATE_TO_VERSION', { version: plugin.available_version })}
					>
						{#if updating}
							<Loader2 size={14} class="sm:me-1.5 animate-spin" />
						{:else}
							<ArrowUpCircle size={14} class="sm:me-1.5" />
						{/if}
						<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.UPDATE_TO_VERSION', { version: plugin.available_version })}</span>
					</Button>
				{/if}

				<!-- Delete button -->
				<Button
					variant="destructive"
					size="sm"
					onclick={handleDelete}
					disabled={deleting || PROTECTED_DELETE.has(plugin.slug) || !canGpm}
					aria-label={i18n.t('ADMIN_NEXT.REMOVE')}
					title={i18n.t('ADMIN_NEXT.REMOVE')}
				>
					{#if deleting}
						<Loader2 size={14} class="sm:me-1.5 animate-spin" />
					{:else}
						<Trash2 size={14} class="sm:me-1.5" />
					{/if}
					<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.REMOVE')}</span>
				</Button>

				<!-- Enable/disable toggle -->
				<Button
					variant={plugin.enabled ? 'outline' : 'default'}
					size="sm"
					onclick={toggleEnabled}
					disabled={toggling || !canSave}
					aria-label={plugin.enabled ? 'Disable' : 'Enable'}
					title={plugin.enabled ? 'Disable' : 'Enable'}
				>
					{#if toggling}
						<Loader2 size={14} class="sm:me-1.5 animate-spin" />
					{:else if plugin.enabled}
						<PowerOff size={14} class="sm:me-1.5" />
					{:else}
						<Power size={14} class="sm:me-1.5" />
					{/if}
					<span class="hidden sm:inline">{plugin.enabled ? 'Disable' : 'Enable'}</span>
				</Button>
				{#if enabledShadow}
					<ShadowMarker
						source={enabledShadow}
						variant="enabled"
						size={14}
						canRemove={canSave && enabledShadow.source === 'environment'}
						busy={ovr.shadowed.busy}
						onremove={() => enabledShadow && ovr.shadowed.remove([{ path: 'enabled', ...enabledShadow, value: undefined }])}
					/>
				{/if}

				<!-- Reset overrides -->
				{#if ovr.overrides.length > 0}
					<Button
						variant="outline"
						size="sm"
						onclick={() => (ovr.showResetModal = true)}
						disabled={ovr.reverting}
						aria-label={i18n.t('ADMIN_NEXT.CONFIG.OVERRIDE.RESET_BUTTON')}
						title={i18n.t('ADMIN_NEXT.CONFIG.OVERRIDE.RESET_TOOLTIP')}
					>
						<RotateCcw size={14} class="sm:me-1.5" />
						<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.CONFIG.OVERRIDE.RESET_BUTTON')}</span>
					</Button>
				{/if}

				<!-- Save button -->
				<Button
					size="sm"
					onclick={handleSave}
					disabled={!hasChanges || saving || !canSave}
					aria-label="Save"
					title="Save"
				>
					{#if saving}
						<Loader2 size={14} class="sm:me-1.5 animate-spin" />
					{:else}
						<Save size={14} class="sm:me-1.5" />
					{/if}
					<span class="hidden sm:inline">Save</span>
				</Button>
			{/if}
		</div>
	</div>

		{#if plugin?.enabled && blueprint}
			<div class="mt-3 flex justify-end">
				<BlueprintFilter bind:value={filter} />
			</div>
		{/if}
	</div>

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
				<Button variant="outline" size="sm" class="mt-3" onclick={() => goto(`${base}/plugins`)}>
					{i18n.t('ADMIN_NEXT.PLUGINS.BACK_TO_PLUGINS')}
				</Button>
			</div>
		</div>
	{:else if plugin}
		<div class="flex-1 overflow-y-auto">
			<div class="space-y-6 px-6 py-6">
				<!-- Plugin info card -->
				<div class="rounded-xl border border-border bg-card p-5">
					<div class="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
						<div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl {plugin.enabled ? 'bg-primary/10 text-primary-text' : 'bg-muted text-muted-foreground'}">
							{#if plugin.icon}
								<i class="{faIconClass(plugin.icon)} text-xl"></i>
							{:else}
								<Puzzle size={24} />
							{/if}
						</div>
						<div class="min-w-0 flex-1 text-center sm:text-start">
							{#if plugin.description}
								{#if plugin.description_html}
									<div class="prose prose-sm dark:prose-invert max-w-none text-sm leading-relaxed text-muted-foreground [&_a]:text-primary-text [&_a]:no-underline hover:[&_a]:underline [&_p]:my-0 [&_p+p]:mt-2">
										{@html sanitizeHtml(plugin.description_html)}
									</div>
								{:else}
									<p class="text-sm leading-relaxed text-muted-foreground">{plugin.description}</p>
								{/if}
							{/if}
							<ExtensionMetaLinks
								extension={plugin}
								changelogLabel={i18n.t('ADMIN_NEXT.PLUGINS.CHANGELOG')}
								onReadme={showReadme}
								onChangelog={showChangelog}
							/>
							{#if parseKeywords(plugin.keywords).length}
								<div class="mt-2 flex flex-wrap gap-1">
									{#each parseKeywords(plugin.keywords) as kw}
										<span class="rounded bg-muted px-1.5 py-0.5 text-[0.625rem] text-muted-foreground">{kw}</span>
									{/each}
								</div>
							{/if}
						</div>
					</div>
				</div>

				<!--
					translation-strings is superseded on Grav 2.0 by the built-in
					Translations section, so say so where its users actually are.
				-->
				<TranslationStringsSupersededBanner {slug} />

				<!-- Configuration form -->
				{#if plugin.enabled && blueprint}
					<ConfigShadowedBanner />
					<BlueprintForm
						fields={blueprint.fields}
						data={configData}
						onchange={handleBlueprintChange}
						oncommit={autoSave.oncommit}
						errors={validationErrors}
						{filter}
					/>
				{:else if !plugin.enabled}
					<div class="rounded-xl border border-dashed border-border p-8 text-center">
						<PowerOff size={32} class="mx-auto text-muted-foreground/40" />
						<p class="mt-3 text-sm text-muted-foreground">
							{i18n.t('ADMIN_NEXT.PLUGINS.PLUGIN_MUST_BE_ENABLED_TO_CONFIGURE')}
						</p>
						<Button variant="outline" size="sm" class="mt-3" onclick={toggleEnabled} disabled={toggling || !canSave}>
							{#if toggling}
								<Loader2 size={14} class="me-1.5 animate-spin" />
							{/if}
							{i18n.t('ADMIN_NEXT.PLUGINS.ENABLE_PLUGIN')}
						</Button>
					</div>
				{:else}
					<div class="rounded-xl border border-dashed border-border p-8 text-center">
						<p class="text-sm text-muted-foreground">
							{i18n.t('ADMIN_NEXT.PLUGINS.NO_CONFIGURATION_OPTIONS_AVAILABLE_FOR')}
						</p>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>

<MarkdownModal
	open={modal.open}
	title={modal.title}
	content={modal.content}
	onclose={modal.close}
/>

<ConfirmModal
	open={confirmDeleteOpen}
	title={i18n.t('ADMIN_NEXT.PLUGINS.REMOVE_PLUGIN')}
	message={`Are you sure you want to remove "${plugin?.name ?? slug}"? This will permanently delete the plugin files.`}
	confirmLabel="Remove"
	variant="destructive"
	onconfirm={confirmDelete}
	oncancel={() => { confirmDeleteOpen = false; }}
/>

<UnsavedChangesModal {guard} />

<ConfirmModal
	open={ovr.showResetModal}
	title={i18n.t('ADMIN_NEXT.CONFIG.OVERRIDE.RESET_TITLE')}
	message={i18n.t('ADMIN_NEXT.CONFIG.OVERRIDE.RESET_MESSAGE', { scope: plugin?.name ?? slug })}
	confirmLabel={i18n.t('ADMIN_NEXT.CONFIG.OVERRIDE.RESET_CONFIRM')}
	variant="destructive"
	onconfirm={ovr.reset}
	oncancel={() => (ovr.showResetModal = false)}
/>
