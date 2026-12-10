<script lang="ts">
	import './layout.css';
	// Font Awesome (plugin and blueprint icons) loads alongside the app rather
	// than ahead of the first paint: a stylesheet imported here would block
	// rendering until all 60 KB of it arrived. The alternate UI fonts load on
	// demand, see loadFontCss() in the preferences store.
	if (typeof document !== 'undefined') void import('@fortawesome/fontawesome-free/css/all.min.css');
	import { untrack } from 'svelte';
	import { page, updated } from '$app/state';
	import { goto, beforeNavigate } from '$app/navigation';
	import { base } from '$app/paths';
	import { auth } from '$lib/stores/auth.svelte';
	import { authSession } from '$lib/stores/auth-session.svelte';
	import { theme } from '$lib/stores/theme.svelte';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { contentLang } from '$lib/stores/contentLang.svelte';
	import { customFieldRegistry } from '$lib/stores/customFields.svelte';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { api } from '$lib/api/client';
	import { createPluginApi } from '$lib/utils/plugin-api';
	import { uploadPastedImages } from '$lib/utils/paste-upload';
	import { prefs } from '$lib/stores/preferences.svelte';
	import { branding } from '$lib/stores/branding.svelte';
	import { getPreferences, type PreferencesResponse } from '$lib/api/endpoints/preferences';
	import { startBoot, takeBootPart, type BootTranslations } from '$lib/stores/boot';
	import { stableStringify } from '$lib/utils/stable-json';
	import { scopedKey } from '$lib/utils/scopedStorage';
	import { migrateLegacyPreferences } from '$lib/stores/_legacyMigration';
	import { hasPendingSync } from '$lib/stores/_serverSync';
	import { sidebarStore } from '$lib/stores/sidebar.svelte';
	import { allSidebarShortcuts, setSidebarShortcut, sidebarChildren, sidebarShortcuts } from '$lib/stores/sidebarShortcuts';
	import { hasUnsavedChanges } from '$lib/utils/unsaved-guard.svelte';
	import { generateFavicon } from '$lib/utils/favicon';
	import { trackKeyboardNav } from '$lib/utils/keyboard-nav';
	import AppShell from '$lib/components/AppShell.svelte';
	import GlobalDialogs from '$lib/components/ui/GlobalDialogs.svelte';
	import FlexDeleteBlockedDialog from '$lib/components/flex-objects/FlexDeleteBlockedDialog.svelte';
	import FlexTrashOutcomeDialog from '$lib/components/flex-objects/FlexTrashOutcomeDialog.svelte';
	import { setTrashNavigator } from '$lib/stores/flexTrash.svelte';
	import { idleImport } from '$lib/utils/idle-import';
	// Plugin dialogs (window.__GRAV_DIALOGS): kept out of the first load.
	const loadPluginModal = idleImport(() => import('$lib/components/ui/PluginModal.svelte'));
	import { dialogs } from '$lib/stores/dialogs.svelte';
	import { defineBlueprintFormElement } from '$lib/elements/blueprint-form.svelte';
	import { defineHelpElement } from '$lib/elements/help.svelte';
	import { modals } from '$lib/stores/modals.svelte';
	import { mediaPicker } from '$lib/stores/mediaPicker.svelte';
	import { translationActions } from '$lib/stores/translationActions.svelte';
	import { Toaster, toast } from 'svelte-sonner';
	import { Loader2 } from 'lucide-svelte';

	let { children } = $props();

	const isAuthPage = $derived(
		page.url.pathname === `${base}/login` ||
		page.url.pathname === `${base}/forgot` ||
		page.url.pathname === `${base}/reset` ||
		page.url.pathname === `${base}/invite` ||
		page.url.pathname === `${base}/setup` ||
		page.url.pathname === `${base}/oauth-callback`
	);
	// Boot-time silent re-auth. The access token is short-lived (jwt_expiry,
	// 1h by default) while the refresh token lasts days. If the browser was
	// closed past the access-token lifetime and reopened, `isAuthenticated` is
	// false on boot even though a perfectly valid refresh token is still in
	// localStorage. Without recovering here the guard below would bounce the
	// user straight to /login — the symptom reported in admin2 #55 ("ignores
	// session timeout, makes me log in again"). So before deciding the session
	// is dead, try one refresh; only redirect if it fails (or nothing to
	// recover from). `authSession.start()` takes over once AppShell mounts.
	let bootResolving = $state(false);
	let bootAttempted = false;

	// Focus rings on buttons and links show only while the keyboard is being
	// used to move around; see utils/keyboard-nav.ts.
	$effect(() => trackKeyboardNav());

	$effect(() => {
		if (bootAttempted || isAuthPage) return;
		bootAttempted = true;
		if (!auth.isAuthenticated && auth.canRefresh) {
			bootResolving = true;
			void authSession
				.performRefresh()
				.then(() => startBoot())
				.finally(() => { bootResolving = false; });
		}
	});

	// Ask for the shell's data (sidebar, menubar, preferences, …) before the
	// first screen sends its own requests. Runs while this component is being
	// set up, which is before any child's effects. Does nothing signed out.
	startBoot();

	const needsAuth = $derived(!isAuthPage && !auth.isAuthenticated && !bootResolving);

	// Favicon: a custom uploaded favicon (resolved to an absolute URL the same
	// way BrandLogo resolves logo paths) takes precedence over the generated
	// accent-coloured one, which carries the Grav spaceman or, under text
	// branding, the site's initial. Applies pre-auth too — the branding store seeds from
	// window.__GRAV_CONFIG__ on a cache-less visit.
	const faviconHref = $derived.by(() => {
		const url = branding.urlFavicon;
		if (url) {
			if (url.startsWith('http://') || url.startsWith('https://')) return url;
			const server = typeof window !== 'undefined'
				? ((window as unknown as { __GRAV_CONFIG__?: { serverUrl?: string } }).__GRAV_CONFIG__?.serverUrl ?? '')
				: '';
			return server + url;
		}
		// Text branding: the tab shows the same initial as the sidebar chip.
		const letter = branding.mode === 'text' && branding.text ? branding.text : '';
		return generateFavicon(theme.accentHue, theme.accentSaturation, theme.isDark, letter);
	});

	// Custom app title: route components set browser-tab titles like
	// "Dashboard — Grav Admin" via <svelte:head>. When the operator has set a
	// branding title, swap the "Grav Admin" token for it.
	//
	// The swap is non-destructive: we remember the route's canonical title (the
	// one still carrying the "Grav Admin" token) separately from what we write
	// to the tab. Mutating document.title in place would erase the token, so a
	// later change to the branding title would have nothing left to match and
	// the tab would stay pinned to the previously-applied custom value.
	let canonicalTitle = $state('');

	// Capture the canonical route title. A MutationObserver (rather than
	// reacting to each route) catches it regardless of effect ordering. We only
	// record titles that still carry the token, so our own swapped output below
	// never echoes back into the base and there's no feedback loop.
	//
	// We observe <head> rather than the <title> element itself: this effect runs
	// once at mount, and on a cold load (e.g. incognito) the route's <title> may
	// not exist yet. Watching the subtree of <head> catches the title element
	// being added later as well as every subsequent text change, so the capture
	// no longer races route rendering.
	$effect(() => {
		if (typeof document === 'undefined') return;
		const headEl = document.head;
		if (!headEl) return;
		const capture = () => {
			if (document.title.includes('Grav Admin')) canonicalTitle = document.title;
		};
		capture();
		const obs = new MutationObserver(capture);
		obs.observe(headEl, { childList: true, characterData: true, subtree: true });
		return () => obs.disconnect();
	});

	// Apply the branding title to the captured canonical base. Re-runs whenever
	// the route title or the branding title changes — always swapping from the
	// preserved base rather than the live (already-swapped) tab text.
	$effect(() => {
		if (typeof document === 'undefined') return;
		const base = canonicalTitle;
		if (!base) return;
		const custom = branding.title.trim();
		const next = custom ? base.replaceAll('Grav Admin', custom) : base;
		if (next !== document.title) document.title = next;
	});

	$effect(() => {
		if (needsAuth) {
			const returnTo = page.url.pathname + page.url.search + page.url.hash;
			goto(`${base}/login?returnTo=${encodeURIComponent(returnTo)}`);
		}
	});

	// Revalidate the translations once per session. Cached strings make the UI
	// usable immediately; load() sends their checksum and a 304 keeps them, so
	// users still pick up new keys added to language YAML files without paying
	// for the full dictionary on every boot.
	//
	// Start with the cached language straight away rather than waiting for the
	// preferences round-trip. Once preferences arrive, the user's
	// `adminLanguage` is applied the first time only if it differs; load() is
	// idempotent per language, so a login screen that already loaded the same
	// dictionary costs nothing here.
	//
	// Both loads wait for the boot request, which reports the dictionary's
	// checksum: when it matches the cached one, the cache counts as
	// revalidated and no /translations request goes out at all. Without the
	// boot endpoint (older API) the wait ends at once and load() revalidates
	// as before.
	let i18nPrefsApplied = false;
	let i18nBootCheck: Promise<unknown> | null = null;
	function afterBootCheck(fn: () => void): void {
		// Nothing cached to compare with: no reason to wait.
		if (!i18nBootCheck && !untrack(() => i18n.checksum)) {
			fn();
			return;
		}
		i18nBootCheck ??= takeBootPart<BootTranslations>('translations')
			.then((part) => {
				if (part?.value?.checksum) i18n.adoptServerChecksum(part.value.lang, part.value.checksum);
			})
			.catch(() => { /* load() revalidates on its own */ });
		void i18nBootCheck.then(fn);
	}
	$effect(() => {
		if (!auth.isAuthenticated) return;
		const ready = prefs.loaded;
		const wanted = ready ? prefs.adminLanguage : undefined;
		untrack(() => {
			if (!ready) {
				afterBootCheck(() => void i18n.load());
			} else if (!i18nPrefsApplied) {
				i18nPrefsApplied = true;
				afterBootCheck(() => void i18n.load(wanted));
			}
		});
	});

	// Reflect the active locale and text direction on <html>. Can't do this
	// statically in app.html because SvelteKit serves the same HTML to every
	// user — the language and direction depend on the authenticated user's
	// preference, which we only know after prefs + translations have loaded.
	// Bits-ui (DatePicker, dropdowns, menus) reads `dir` from the document, so
	// updating this is also what flips its internal layouts for RTL.
	$effect(() => {
		if (typeof document === 'undefined') return;
		document.documentElement.setAttribute('lang', i18n.lang);
		document.documentElement.setAttribute('dir', i18n.dir);
	});

	$effect(() => {
		if (auth.isAuthenticated && !contentLang.loaded) {
			contentLang.load(true);
		}
	});

	// Preferences lifecycle. Three things in one effect:
	//   1. Initial fetch (seed stores + run one-time legacy migration)
	//   2. Periodic poll every 2 minutes while the tab is visible — picks up
	//      changes made on another browser/device without a hard refresh.
	//   3. Refetch when the tab becomes visible again.
	// A payload identical to the last one applied is skipped: re-seeding the
	// stores rewrites CSS variables and localStorage for nothing. Tabs of
	// this admin in the same browser share each fetch over a BroadcastChannel,
	// so two open tabs don't each poll.
	// The poll doubles as a session keep-alive: every fetch runs through
	// `ensureFreshToken`, so an idle SPA still refreshes its JWT.
	// `hasPendingSync()` guards against clobbering the user's in-flight
	// edits (e.g. mid-slider-drag) with a stale server snapshot.
	$effect(() => {
		if (!auth.isAuthenticated) return;

		const POLL_MS = 120_000;
		let migrated = false;
		let lastFetchAt = 0;
		let lastApplied: string | null = null;

		function apply(payload: PreferencesResponse, signature: string): void {
			if (signature === lastApplied) return;
			// While the user is actively editing (page content or any config
			// form), do NOT re-seed the preference/theme/branding stores. A
			// background poll must never disturb the editing surface: re-init
			// here can churn a store the page editor depends on (e.g.
			// `collabEnabled`), which tears down and reseeds the collaboration
			// session and silently loses unsaved work (admin2#83). The fetch
			// itself still ran, so the JWT stays fresh; we just defer applying
			// the result until the edit is saved or abandoned.
			if (hasPendingSync() || hasUnsavedChanges()) return;
			prefs.init(payload);
			theme.init(payload);
			branding.init(payload);
			lastApplied = signature;
		}

		let channel: BroadcastChannel | null = null;
		try {
			const user = untrack(() => auth.username);
			channel = new BroadcastChannel(scopedKey(`grav_admin_prefs::${user}`));
			channel.onmessage = (event: MessageEvent) => {
				const data = event.data as { signature?: unknown; payload?: PreferencesResponse; at?: unknown } | null;
				if (!data || typeof data.signature !== 'string' || !data.payload) return;
				if (typeof data.at === 'number') lastFetchAt = Math.max(lastFetchAt, data.at);
				apply(data.payload, data.signature);
			};
		} catch {
			// No BroadcastChannel: each tab polls on its own, as before.
			channel = null;
		}

		/**
		 * Fetch unless this tab, or another one, fetched within `minAgeMs`.
		 * The first fetch takes the preferences from the boot request.
		 */
		async function refresh(minAgeMs: number, fromBoot = false) {
			if (hasPendingSync()) return;
			const now = Date.now();
			if (now - lastFetchAt < minAgeMs) return;
			lastFetchAt = now;
			try {
				const boot = fromBoot ? await takeBootPart<PreferencesResponse>('preferences') : null;
				const payload = boot ? boot.value : await getPreferences();
				const signature = stableStringify(payload);
				try {
					channel?.postMessage({ signature, payload, at: now });
				} catch {
					/* a closed channel only loses the sharing */
				}
				apply(payload, signature);
				if (!migrated && lastApplied === signature) {
					migrated = true;
					const migratedPayload = await migrateLegacyPreferences(payload);
					if (migratedPayload) {
						prefs.init(migratedPayload);
						theme.init(migratedPayload);
						branding.init(migratedPayload);
						lastApplied = stableStringify(migratedPayload);
					}
				}
			} catch (err) {
				console.error('[preferences] fetch failed:', err);
			}
		}

		void refresh(0, true);

		// Another tab's fetch within the window counts as ours, so of several
		// visible tabs only one asks the server each time round.
		const pollTimer = setInterval(() => {
			if (document.visibilityState === 'visible') void refresh(POLL_MS - 5_000);
		}, POLL_MS);

		const onVisibilityChange = () => {
			if (document.visibilityState === 'visible') void refresh(30_000);
		};
		document.addEventListener('visibilitychange', onVisibilityChange);

		return () => {
			clearInterval(pollTimer);
			document.removeEventListener('visibilitychange', onVisibilityChange);
			channel?.close();
		};
	});

	// Pre-register custom field types from all enabled plugins at startup
	let customFieldsLoaded = false;
	$effect(() => {
		if (auth.isAuthenticated && !customFieldsLoaded) {
			customFieldsLoaded = true;
			type CustomFieldMap = Record<string, string | { slug: string; kind: 'plugins' | 'themes'; v?: string | null }>;
			// Taken from the boot request when it has them.
			takeBootPart<CustomFieldMap>('custom_fields')
				.then(async (boot) => {
					if (boot) return boot.value;
					const { api } = await import('$lib/api/client');
					return api.get<CustomFieldMap>('/custom-fields');
				})
				.then((data) => {
					// Each value is either a bare slug (legacy API → assume a plugin) or
					// `{ slug, kind }` so theme-provided fields resolve to the right route.
					if (data && typeof data === 'object') {
						for (const [fieldType, provider] of Object.entries(data)) {
							const slug = typeof provider === 'string' ? provider : provider.slug;
							const kind = typeof provider === 'string' ? 'plugins' : provider.kind;
							const v = typeof provider === 'string' ? undefined : provider.v;
							customFieldRegistry.register(slug, { [fieldType]: fieldType }, kind, { [fieldType]: v });
						}
					}
				})
				.catch(() => { /* Custom fields endpoint not available */ });
		}
	});

	// Register <grav-blueprint-form> so a plugin's own page can render that
	// plugin's settings in place instead of sending people to /plugins/<slug>.
	$effect(() => {
		defineBlueprintFormElement();
	});

	// Register <grav-help> so a plugin's own forms can put help text where the
	// user's Help text setting says: under the label or in a tooltip.
	$effect(() => {
		defineHelpElement();
	});

	// Expose the confirm dialog API to plugin web components via window.__GRAV_DIALOGS
	// so they can use the admin-next ConfirmModal instead of native browser confirm().
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_DIALOGS = {
			confirm: (options) => dialogs.confirm(options),
			// Richer modals: `form` builds a lightweight modal from inline field
			// definitions (resolves the entered values, or null on cancel);
			// `open` mounts a plugin's own modal web component
			// (grav-{plugin}--modal-{component}) and resolves whatever it reports.
			form: (options) => modals.form(options),
			open: (options) => modals.open({ ...options, kind: 'component' }),
		};
	});

	// Let plugins add actions to the page editor's Translations panel
	// (ai-translate's "Translate with AI…"). Installed at boot because widget
	// scripts register once, whenever they load.
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_TRANSLATION_ACTIONS = {
			register: (action) => translationActions.register(action),
			unregister: (id) => translationActions.unregister(id),
		};
	});

	// Let a plugin's own page star its screens as shortcuts under its sidebar
	// item, and tell it when they change (from the sidebar's pencil, too).
	// `grav:sidebar:shortcuts` carries every plugin item's showing shortcuts,
	// by item id, and fires once the sidebar has loaded.
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_SIDEBAR = {
			children: (item) => sidebarChildren(item),
			shortcuts: (item) => sidebarShortcuts(item),
			setShortcut: (item, child, on) => setSidebarShortcut(item, child, on),
		};
	});
	let shortcutsSent = '';
	$effect(() => {
		if (typeof window === 'undefined' || !sidebarStore.loaded) return;
		const shortcuts = allSidebarShortcuts();
		const key = stableStringify(shortcuts);
		if (key === shortcutsSent) return;
		shortcutsSent = key;
		window.dispatchEvent(new CustomEvent('grav:sidebar:shortcuts', { detail: { shortcuts } }));
	});

	// The trash's toasts and outcome dialog open restored items through the router.
	setTrashNavigator((href) => goto(`${base}${href}`));

	// Expose the svelte-sonner toast API to plugin web components so they can post
	// success/error/info notifications through the admin's own toaster instead of
	// rolling their own. All four levels mirror sonner's signature (text + options).
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_TOAST = {
			success: (msg, opts) => toast.success(msg, opts),
			error:   (msg, opts) => toast.error(msg, opts),
			info:    (msg, opts) => toast.info(msg, opts),
			warning: (msg, opts) => toast.warning(msg, opts),
		};
	});

	// Expose Admin2's API client so a plugin's calls get the same token refresh,
	// environment headers and X-Invalidates handling as Admin2's own: a plugin
	// endpoint that changes a record refreshes the screen showing it (admin2#197).
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_API = createPluginApi(api);
	});

	// Expose the admin route base + SPA navigation so plugin web components
	// can build correct URLs (admin may be mounted at any route, e.g. /admin
	// or /grav-api/admin) and navigate without triggering a full page load.
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_ADMIN_BASE = base;
		window.__GRAV_NAVIGATE = (url, opts) => goto(url, opts);
	});

	// Expose the site-media picker so plugin web components (editor-pro) can
	// browse the media library and get back a `media://` url + display url.
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_MEDIA_PICKER = () => mediaPicker.open();
	});

	// Upload images pasted or dropped into a plugin editor (Editor Pro) to the
	// open page's media; resolves what to insert (grav-premium-issues#628).
	$effect(() => {
		if (typeof window === 'undefined') return;
		window.__GRAV_UPLOAD_PAGE_MEDIA = (files) => uploadPastedImages(Array.from(files ?? []));
	});

	// The app has mounted: the boot-chunk recovery in app.html stops reloading
	// from here on, and its retry count starts over for this tab (admin2#181).
	$effect(() => {
		window.__GRAV_BOOTED__ = true;
		try { sessionStorage.removeItem('grav-admin2-boot-retry'); } catch { /* storage blocked */ }
	});

	// Check for a new admin build every 60s while the tab is visible, and on
	// coming back to a tab that missed a check. Kit's built-in timer
	// (`version.pollInterval`) would keep fetching in hidden tabs, so it is
	// off in svelte.config.js and this drives `updated.check()` instead.
	$effect(() => {
		if (typeof document === 'undefined' || import.meta.env.DEV) return;
		const VERSION_POLL_MS = 60_000;
		let lastCheck = Date.now();
		const check = () => {
			if (updated.current) return;
			lastCheck = Date.now();
			void updated.check().catch(() => { /* offline: try again next time */ });
		};
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') check();
		}, VERSION_POLL_MS);
		const onVisibilityChange = () => {
			if (document.visibilityState === 'visible' && Date.now() - lastCheck >= VERSION_POLL_MS) check();
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisibilityChange);
		};
	});

	// SvelteKit's version check (driven by the effect above) flips
	// `updated.current` to true when _app/version.json changes — i.e. admin2
	// (or anything else writing to the SPA's bundle) has been updated under
	// us. The next intra-app navigation must be a full page load instead of
	// an SPA fetch; otherwise the router asks for a chunk hash that no
	// longer exists on disk and the user sees a 500.
	beforeNavigate((nav) => {
		// Don't force a full page load out from under an active edit: a hard
		// reload here would discard unsaved page content or config changes
		// (admin2#83). The unsaved-guard already prompts on the navigation
		// itself; once the user saves or discards, the next clean navigation
		// picks up the new bundle.
		if (updated.current && !nav.willUnload && nav.to?.url && !hasUnsavedChanges()) {
			nav.cancel();
			window.location.href = nav.to.url.href;
		}
	});

	// Focus-based invalidation safety net: if the tab was blurred for >30s,
	// emit `*:focus` so list views can pull in any changes made elsewhere.
	// Only emits on actual focus events, not initial page load.
	$effect(() => {
		if (typeof window === 'undefined') return;
		let lastFocus = Date.now();
		let everBlurred = false;
		function onFocus() {
			if (everBlurred && Date.now() - lastFocus > 30_000) {
				invalidations.emit({ tag: '*:focus', resource: '*', action: 'focus' });
			}
			lastFocus = Date.now();
		}
		function onBlur() {
			everBlurred = true;
			lastFocus = Date.now();
		}
		window.addEventListener('focus', onFocus);
		window.addEventListener('blur', onBlur);
		return () => {
			window.removeEventListener('focus', onFocus);
			window.removeEventListener('blur', onBlur);
		};
	});
</script>

<svelte:head><link rel="icon" href={faviconHref} /></svelte:head>

<Toaster
	position={i18n.dir === 'rtl' ? 'bottom-left' : 'bottom-right'}
	closeButton
	containerAriaLabel={i18n.t('ADMIN_NEXT.TOASTS.REGION_LABEL')}
	closeButtonAriaLabel={i18n.t('ADMIN_NEXT.CLOSE')}
	visibleToasts={5}
	toastOptions={{
		class: 'grav-toast',
	}}
/>

<GlobalDialogs />
<FlexDeleteBlockedDialog />
<FlexTrashOutcomeDialog />
{#if modals.current}
	{#await loadPluginModal() then { default: PluginModal }}<PluginModal />{/await}
{/if}
<!-- Loaded on first open: the media browser brings the uploader with it, which
     every other screen can boot without. -->
{#if mediaPicker.open_}
	{#await import('$lib/components/media/MediaPickerModal.svelte') then MediaPickerModal}
		<MediaPickerModal.default />
	{/await}
{/if}

{#if isAuthPage}
	{@render children()}
{:else if auth.isAuthenticated}
	<AppShell>
		{@render children()}
	</AppShell>
{:else if bootResolving}
	<div class="flex h-screen w-full items-center justify-center">
		<Loader2 size={28} class="animate-spin text-muted-foreground" />
	</div>
{/if}
