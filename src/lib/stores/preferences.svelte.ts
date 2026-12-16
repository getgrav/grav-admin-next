import { scopedKey } from '$lib/utils/scopedStorage';
import { queueUserPatch, onPreferencesUpdated } from './_serverSync';
import { loadBootCache, saveBootCache, bootConfigAppearance } from './_bootCache';
import { normalizeLang } from '$lib/i18n/normalize';
import { asSidebarLayout, type SidebarLayout } from '$lib/utils/sidebar-layout';
import { POPULARITY_RANGES, type PopularityRangeKey } from '$lib/api/endpoints/dashboard';
import {
	getPreferences,
	resetUserPreferences as apiResetUserPreferences,
	type AccountsViewMode,
	type EffectivePreferences,
	type FlexAfterSave,
	type FontFamily,
	type FontSize,
	type HelpMode,
	type EditorMode,
	type EditorKeymap,
	type EditorFont,
	type MediaUploadSettings,
	type MenubarLink,
	type PagesViewMode,
	type PreferenceValues,
	type PreferencesResponse,
	type SiteSettings,
	type UserPreferencesPayload,
} from '$lib/api/endpoints/preferences';

export type {
	AccountsViewMode,
	ColorMode,
	EditorMode,
	EditorKeymap,
	EditorFont,
	FlexAfterSave,
	FontFamily,
	FontSize,
	HelpMode,
	LogoMode,
	MediaUploadSettings,
	MenubarLink,
	PagesViewMode,
} from '$lib/api/endpoints/preferences';

/**
 * Device-local UI state (Tier D) — never synced to the server. Saved under
 * a separate localStorage namespace so the old server-bound keys (now under
 * `grav_admin_prefs::*`) can be detected and migrated independently.
 */
const LOCAL_STORAGE_KEY = scopedKey('grav_admin_local');

export interface FontOption {
	value: FontFamily;
	label: string;
	stack: string;
}

export const FONT_OPTIONS: FontOption[] = [
	{ value: 'google-sans',  label: 'Google Sans',  stack: "'Google Sans', ui-sans-serif, system-ui, -apple-system, sans-serif" },
	{ value: 'inter',        label: 'Inter',        stack: "'Inter Variable', 'Inter', ui-sans-serif, system-ui, -apple-system, sans-serif" },
	{ value: 'public-sans',  label: 'Public Sans',  stack: "'Public Sans Variable', 'Public Sans', ui-sans-serif, system-ui, -apple-system, sans-serif" },
	{ value: 'nunito-sans',  label: 'Nunito Sans',  stack: "'Nunito Sans Variable', 'Nunito Sans', ui-sans-serif, system-ui, -apple-system, sans-serif" },
	{ value: 'jost',         label: 'Jost',         stack: "'Jost Variable', 'Jost', ui-sans-serif, system-ui, -apple-system, sans-serif" },
	{ value: 'albert-sans',  label: 'Albert Sans',  stack: "'Albert Sans Variable', 'Albert Sans', ui-sans-serif, system-ui, -apple-system, sans-serif" },
];

export interface FontSizeOption {
	value: FontSize;
	label: string;
	rootSize: string;
}

export const FONT_SIZE_OPTIONS: FontSizeOption[] = [
	{ value: 'small',  label: 'Small',   rootSize: '14px' },
	{ value: 'normal', label: 'Normal',  rootSize: '16px' },
	{ value: 'large',  label: 'Large',   rootSize: '18px' },
	{ value: 'xlarge', label: 'X-Large', rootSize: '20px' },
];

function fontStack(value: FontFamily): string {
	return (FONT_OPTIONS.find(f => f.value === value) ?? FONT_OPTIONS[0]).stack;
}

/**
 * The alternate fonts' @font-face rules, loaded only for the font in use (and
 * for all of them on the Settings screen, which previews each one). Google
 * Sans, the default, is declared in layout.css. Bundled with admin2, so no
 * network access outside the site is needed (admin2#97).
 */
const FONT_CSS: Partial<Record<FontFamily, () => Promise<unknown>>> = {
	inter: () => import('@fontsource-variable/inter/wght.css'),
	'public-sans': () =>
		Promise.all([import('@fontsource-variable/public-sans/wght.css'), import('@fontsource-variable/public-sans/wght-italic.css')]),
	'nunito-sans': () =>
		Promise.all([import('@fontsource-variable/nunito-sans/wght.css'), import('@fontsource-variable/nunito-sans/wght-italic.css')]),
	'albert-sans': () =>
		Promise.all([import('@fontsource-variable/albert-sans/wght.css'), import('@fontsource-variable/albert-sans/wght-italic.css')]),
	jost: () => Promise.all([import('@fontsource-variable/jost/wght.css'), import('@fontsource-variable/jost/wght-italic.css')])
};
const fontCssLoaded = new Set<FontFamily>();

/** Load the @font-face rules of the given fonts (default: every alternate). */
export function loadFontCss(values: FontFamily[] = FONT_OPTIONS.map((f) => f.value)): void {
	if (typeof document === 'undefined') return;
	for (const value of values) {
		const load = FONT_CSS[value];
		if (!load || fontCssLoaded.has(value)) continue;
		fontCssLoaded.add(value);
		load().catch(() => fontCssLoaded.delete(value));
	}
}

function applyFont(value: FontFamily): void {
	if (typeof document === 'undefined') return;
	loadFontCss([value]);
	document.documentElement.style.setProperty('--font-sans', fontStack(value));
}

function rootSizeForValue(value: FontSize): string {
	return (FONT_SIZE_OPTIONS.find(o => o.value === value) ?? FONT_SIZE_OPTIONS[1]).rootSize;
}

function applyFontSize(value: FontSize): void {
	if (typeof document === 'undefined') return;
	document.documentElement.style.setProperty('--app-font-size', rootSizeForValue(value));
}

/**
 * Field help text goes behind a small info icon (`tooltip`, the default) or
 * under its label (`inline`). The mode is set on <html> as `data-help-mode`, and a
 * `grav:help-mode` event (detail: `{ mode }`) fires on `document` whenever it
 * changes, so a plugin that draws its own help can follow along. See
 * docs/help-element.md.
 */
export const HELP_MODE_EVENT = 'grav:help-mode';

export const HELP_MODES: HelpMode[] = ['inline', 'tooltip'];

function asHelpMode(value: unknown): HelpMode {
	return value === 'inline' ? 'inline' : 'tooltip';
}

function applyHelpMode(value: HelpMode): void {
	if (typeof document === 'undefined') return;
	const root = document.documentElement;
	if (root.dataset.helpMode === value) return;
	root.dataset.helpMode = value;
	document.dispatchEvent(new CustomEvent(HELP_MODE_EVENT, { detail: { mode: value } }));
}

export type MediaViewMode = 'grid' | 'list';

/** Chunk size used by the pages list/columns/tree views for lazy loading. */
export const PAGES_CHUNK_SIZE_OPTIONS = [50, 100, 250, 500, 1000] as const;
export type PagesChunkSize = (typeof PAGES_CHUNK_SIZE_OPTIONS)[number];

interface LocalState {
	mediaViewMode: MediaViewMode;
	sidebarCollapsed: boolean;
	pageSidebarCollapsed: boolean;
	pagesChunkSize: PagesChunkSize;
	/** Ids of page-editor sidebar cards the user has collapsed (e.g. 'page-info'). */
	collapsedEditorCards: string[];
	/** Time frame of the dashboard's Page Views chart. */
	popularityRange: PopularityRangeKey;
	/**
	 * Columns chosen in a Flex Objects list, in order, keyed `<username>:<type>`
	 * so each account on a shared browser keeps its own. Device-local: the
	 * server's user preferences only accept known keys.
	 */
	flexColumns: Record<string, string[]>;
}

const LOCAL_DEFAULTS: LocalState = {
	mediaViewMode: 'grid',
	sidebarCollapsed: false,
	pageSidebarCollapsed: false,
	pagesChunkSize: 100,
	collapsedEditorCards: [],
	popularityRange: '14d',
	flexColumns: {},
};

function loadLocal(): LocalState {
	try {
		const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
		if (!raw) return { ...LOCAL_DEFAULTS };
		const parsed = JSON.parse(raw);
		return { ...LOCAL_DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
	} catch {
		return { ...LOCAL_DEFAULTS };
	}
}

/**
 * Server-side baseline used when neither user nor site has set a value.
 * Mirrors PreferencesResolver::defaultPreferences() / defaultSiteSettings().
 */
const BUILTIN_DEFAULTS: EffectivePreferences = {
	// Tier B
	colorMode: '',
	accentHue: 271,
	accentSaturation: 91,
	darkShade: 'graphite',
	fontFamily: 'google-sans',
	fontSize: 'normal',
	helpMode: 'tooltip',
	editorMode: 'normal',
	editorKeymap: 'default',
	editorFont: 'mono',
	editorStickyToolbar: true,
	editorFixedHeight: 0,
	adminLanguage: 'en-US',
	pagesPerPage: 20,
	pagesViewMode: 'miller',
	usersViewMode: 'cards',
	groupsViewMode: 'cards',
	pluginsViewMode: 'cards',
	themesViewMode: 'cards',
	flexAfterSave: '',
	sidebarLayout: { order: [], hidden: [], shortcuts: {} },
	sidebarFolded: [],
	// Tier A2 (site-only behavioral)
	autoSaveEnabled: false,
	autoSaveToolbarUndo: true,
	autoSaveBatchWindowMs: 0,
	collabEnabled: true,
	menubarLinks: [],
};

/** Everything off: what a site without the classic admin plugin gets. */
const NO_MEDIA_CONSTRAINTS: MediaUploadSettings = {
	resizeWidth: 0,
	resizeHeight: 0,
	resizeQuality: 0.8,
	minWidth: 0,
	minHeight: 0,
	maxWidth: 0,
	maxHeight: 0,
};

function asColumnMap(value: unknown): Record<string, string[]> {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
	const out: Record<string, string[]> = {};
	for (const [key, list] of Object.entries(value as Record<string, unknown>)) {
		const ids = asIdList(list);
		if (ids.length > 0) out[key] = ids;
	}
	return out;
}

/** An API older than the editor font preference sends nothing: monospace. */
function asEditorFont(value: unknown): EditorFont {
	return value === 'prose' || value === 'prose-wide' ? value : 'mono';
}

function asIdList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

function createPreferencesStore() {
	const local = loadLocal();
	const cache = loadBootCache();
	const site = bootConfigAppearance();

	// ── Tier B: server-synced, user-overridable ────────────────────────────
	// The boot cache is the user's own last look; the site defaults from the
	// boot config cover a first visit and the sign-in screen.
	let fontFamily = $state<FontFamily>(cache?.fontFamily ?? site.fontFamily ?? BUILTIN_DEFAULTS.fontFamily);
	let fontSize = $state<FontSize>(cache?.fontSize ?? site.fontSize ?? BUILTIN_DEFAULTS.fontSize);
	let helpMode = $state<HelpMode>(asHelpMode(cache?.helpMode ?? site.helpMode));
	let editorMode = $state<EditorMode>(cache?.editorMode ?? BUILTIN_DEFAULTS.editorMode);
	let editorKeymap = $state<EditorKeymap>(cache?.editorKeymap ?? BUILTIN_DEFAULTS.editorKeymap);
	let editorFont = $state<EditorFont>(asEditorFont(cache?.editorFont));
	let editorStickyToolbar = $state<boolean>(cache?.editorStickyToolbar ?? BUILTIN_DEFAULTS.editorStickyToolbar);
	let editorFixedHeight = $state<number>(cache?.editorFixedHeight ?? BUILTIN_DEFAULTS.editorFixedHeight);
	let adminLanguage = $state<string>(BUILTIN_DEFAULTS.adminLanguage);
	let pagesPerPage = $state<number>(BUILTIN_DEFAULTS.pagesPerPage);
	let pagesViewMode = $state<PagesViewMode>(BUILTIN_DEFAULTS.pagesViewMode);
	let usersViewMode = $state<AccountsViewMode>(BUILTIN_DEFAULTS.usersViewMode);
	let groupsViewMode = $state<AccountsViewMode>(BUILTIN_DEFAULTS.groupsViewMode);
	let pluginsViewMode = $state<AccountsViewMode>(BUILTIN_DEFAULTS.pluginsViewMode);
	let themesViewMode = $state<AccountsViewMode>(BUILTIN_DEFAULTS.themesViewMode);
	let flexAfterSave = $state<FlexAfterSave>(BUILTIN_DEFAULTS.flexAfterSave);
	// Cached so the sidebar paints in the user's order instead of jumping once
	// the preferences arrive.
	let sidebarLayout = $state<SidebarLayout>(asSidebarLayout(cache?.sidebarLayout));
	let sidebarFolded = $state<string[]>(asIdList(cache?.sidebarFolded));

	// ── Tier A2: site-only behavioral — read-only mirrors of `effective` ──
	// No setters; admins modify these via the Site Defaults editor.
	let autoSaveEnabled = $state<boolean>(BUILTIN_DEFAULTS.autoSaveEnabled);
	let autoSaveToolbarUndo = $state<boolean>(BUILTIN_DEFAULTS.autoSaveToolbarUndo);
	let autoSaveBatchWindowMs = $state<number>(BUILTIN_DEFAULTS.autoSaveBatchWindowMs);
	let collabEnabled = $state<boolean>(BUILTIN_DEFAULTS.collabEnabled);
	let menubarLinks = $state<MenubarLink[]>([...BUILTIN_DEFAULTS.menubarLinks]);

	// ── Tier D: device-local (no server round-trip) ────────────────────────
	let mediaViewMode = $state<MediaViewMode>(local.mediaViewMode);
	let sidebarCollapsed = $state<boolean>(local.sidebarCollapsed);
	let pageSidebarCollapsed = $state<boolean>(local.pageSidebarCollapsed);
	let pagesChunkSize = $state<PagesChunkSize>(local.pagesChunkSize);
	let collapsedEditorCards = $state<string[]>(Array.isArray(local.collapsedEditorCards) ? local.collapsedEditorCards : []);
	let popularityRange = $state<PopularityRangeKey>(
		POPULARITY_RANGES.includes(local.popularityRange) ? local.popularityRange : LOCAL_DEFAULTS.popularityRange,
	);
	let flexColumns = $state<Record<string, string[]>>(asColumnMap(local.flexColumns));

	// ── Server payload mirrors (read-only via getters) ─────────────────────
	let siteDefaults = $state<Partial<PreferenceValues>>({});
	let siteSettings = $state<SiteSettings>({ ...BUILTIN_DEFAULTS } as SiteSettings);
	let mediaUpload = $state<MediaUploadSettings>({ ...NO_MEDIA_CONSTRAINTS });
	let userOverrides = $state<UserPreferencesPayload>({});
	let canEditSite = $state<boolean>(false);
	let loaded = $state<boolean>(false);

	applyFont(fontFamily);
	applyFontSize(fontSize);
	applyHelpMode(helpMode);

	function persistLocal(): void {
		try {
			localStorage.setItem(
				LOCAL_STORAGE_KEY,
				JSON.stringify({ mediaViewMode, sidebarCollapsed, pageSidebarCollapsed, pagesChunkSize, collapsedEditorCards, popularityRange, flexColumns }),
			);
		} catch {
			/* quota / unavailable — fine */
		}
	}

	function applyEffective(eff: EffectivePreferences): void {
		// Tier B
		fontFamily = eff.fontFamily;
		fontSize = eff.fontSize;
		helpMode = asHelpMode(eff.helpMode);
		editorMode = eff.editorMode;
		editorKeymap = eff.editorKeymap;
		editorFont = asEditorFont(eff.editorFont);
		editorStickyToolbar = eff.editorStickyToolbar;
		editorFixedHeight = eff.editorFixedHeight;
		adminLanguage = normalizeLang(eff.adminLanguage);
		pagesPerPage = eff.pagesPerPage;
		pagesViewMode = eff.pagesViewMode;
		usersViewMode = eff.usersViewMode;
		groupsViewMode = eff.groupsViewMode;
		pluginsViewMode = eff.pluginsViewMode;
		themesViewMode = eff.themesViewMode;
		flexAfterSave = eff.flexAfterSave;
		sidebarLayout = asSidebarLayout(eff.sidebarLayout);
		sidebarFolded = asIdList(eff.sidebarFolded);
		// Tier A2
		autoSaveEnabled = eff.autoSaveEnabled;
		autoSaveToolbarUndo = eff.autoSaveToolbarUndo;
		autoSaveBatchWindowMs = eff.autoSaveBatchWindowMs;
		collabEnabled = eff.collabEnabled;
		menubarLinks = Array.isArray(eff.menubarLinks) ? eff.menubarLinks : [];
		applyFont(fontFamily);
		applyFontSize(fontSize);
		applyHelpMode(helpMode);
	}

	function init(payload: PreferencesResponse): void {
		applyEffective(payload.effective);
		siteDefaults = payload.site ?? {};
		siteSettings = payload.site_settings ?? ({ ...BUILTIN_DEFAULTS } as SiteSettings);
		mediaUpload = payload.media_upload ?? { ...NO_MEDIA_CONSTRAINTS };
		userOverrides = payload.user ?? {};
		canEditSite = !!payload.can_edit_site;
		loaded = true;
		saveBootCache(payload);
	}

	// Echo server-side normalization back into local state. We don't apply
	// effective values blindly here because the user may have typed something
	// in between debounce flushes — only sync the `site` / `user` mirrors.
	onPreferencesUpdated((payload) => {
		siteDefaults = payload.site ?? {};
		siteSettings = payload.site_settings ?? siteSettings;
		mediaUpload = payload.media_upload ?? mediaUpload;
		userOverrides = payload.user ?? {};
	});

	async function reload(): Promise<void> {
		const payload = await getPreferences();
		init(payload);
	}

	function patchUser(key: keyof PreferenceValues, value: unknown): void {
		queueUserPatch(key as string, value);
		if (value === null) {
			const next = { ...userOverrides };
			delete (next as Record<string, unknown>)[key as string];
			userOverrides = next;
		} else {
			userOverrides = { ...userOverrides, [key]: value };
		}
	}

	function effectiveDefault<K extends keyof PreferenceValues>(key: K): PreferenceValues[K] {
		const site = siteDefaults as Partial<PreferenceValues>;
		if (site[key] !== undefined && site[key] !== null) {
			return site[key] as PreferenceValues[K];
		}
		return BUILTIN_DEFAULTS[key];
	}

	/**
	 * Paint the site's default font and size from the boot config without
	 * touching the server: the sign-in screen uses it once nobody is signed in.
	 */
	function paintSiteDefaults(): void {
		const site = bootConfigAppearance();
		fontFamily = site.fontFamily ?? BUILTIN_DEFAULTS.fontFamily;
		fontSize = site.fontSize ?? BUILTIN_DEFAULTS.fontSize;
		helpMode = asHelpMode(site.helpMode);
		applyFont(fontFamily);
		applyFontSize(fontSize);
		applyHelpMode(helpMode);
	}

	async function resetToSiteDefault(key: keyof PreferenceValues): Promise<void> {
		patchUser(key, null);
		const fallback = effectiveDefault(key);
		switch (key) {
			case 'fontFamily': fontFamily = fallback as FontFamily; applyFont(fontFamily); break;
			case 'fontSize': fontSize = fallback as FontSize; applyFontSize(fontSize); break;
			case 'helpMode': helpMode = asHelpMode(fallback); applyHelpMode(helpMode); break;
			case 'editorMode': editorMode = fallback as EditorMode; break;
			case 'editorKeymap': editorKeymap = fallback as EditorKeymap; break;
			case 'editorFont': editorFont = asEditorFont(fallback); break;
			case 'editorStickyToolbar': editorStickyToolbar = fallback as boolean; break;
			case 'editorFixedHeight': editorFixedHeight = fallback as number; break;
			case 'adminLanguage': adminLanguage = fallback as string; break;
			case 'pagesPerPage': pagesPerPage = fallback as number; break;
			case 'pagesViewMode': pagesViewMode = fallback as PagesViewMode; break;
			case 'usersViewMode': usersViewMode = fallback as AccountsViewMode; break;
			case 'groupsViewMode': groupsViewMode = fallback as AccountsViewMode; break;
			case 'pluginsViewMode': pluginsViewMode = fallback as AccountsViewMode; break;
			case 'themesViewMode': themesViewMode = fallback as AccountsViewMode; break;
			case 'flexAfterSave': flexAfterSave = fallback as FlexAfterSave; break;
			case 'sidebarLayout': sidebarLayout = asSidebarLayout(fallback); break;
			case 'sidebarFolded': sidebarFolded = asIdList(fallback); break;
			// colorMode / accentHue / accentSaturation / darkShade live in the theme store.
			default: break;
		}
	}

	async function resetAllToSiteDefaults(): Promise<PreferencesResponse> {
		const payload = await apiResetUserPreferences();
		init(payload);
		return payload;
	}

	function isUserOverridden(key: keyof PreferenceValues): boolean {
		const v = (userOverrides as Record<string, unknown>)[key as string];
		return v !== undefined && v !== null;
	}

	return {
		// ── Tier B: server-synced, user-overridable ────────────────────────
		get fontFamily() { return fontFamily; },
		set fontFamily(v: FontFamily) { fontFamily = v; applyFont(v); patchUser('fontFamily', v); },

		get fontSize() { return fontSize; },
		set fontSize(v: FontSize) { fontSize = v; applyFontSize(v); patchUser('fontSize', v); },

		get helpMode() { return helpMode; },
		set helpMode(v: HelpMode) { helpMode = asHelpMode(v); applyHelpMode(helpMode); patchUser('helpMode', helpMode); },

		get editorMode() { return editorMode; },
		set editorMode(v: EditorMode) { editorMode = v; patchUser('editorMode', v); },

		get editorKeymap() { return editorKeymap; },
		set editorKeymap(v: EditorKeymap) { editorKeymap = v; patchUser('editorKeymap', v); },

		get editorFont() { return editorFont; },
		set editorFont(v: EditorFont) { editorFont = asEditorFont(v); patchUser('editorFont', editorFont); },

		get editorStickyToolbar() { return editorStickyToolbar; },
		set editorStickyToolbar(v: boolean) { editorStickyToolbar = v; patchUser('editorStickyToolbar', v); },

		get editorFixedHeight() { return editorFixedHeight; },
		set editorFixedHeight(v: number) { editorFixedHeight = v; patchUser('editorFixedHeight', v); },

		get adminLanguage() { return adminLanguage; },
		set adminLanguage(v: string) {
			const canonical = normalizeLang(v);
			adminLanguage = canonical;
			patchUser('adminLanguage', canonical);
		},

		get pagesPerPage() { return pagesPerPage; },
		set pagesPerPage(v: number) { pagesPerPage = v; patchUser('pagesPerPage', v); },

		get pagesViewMode() { return pagesViewMode; },
		set pagesViewMode(v: PagesViewMode) { pagesViewMode = v; patchUser('pagesViewMode', v); },

		get usersViewMode() { return usersViewMode; },
		set usersViewMode(v: AccountsViewMode) { usersViewMode = v; patchUser('usersViewMode', v); },

		get groupsViewMode() { return groupsViewMode; },
		set groupsViewMode(v: AccountsViewMode) { groupsViewMode = v; patchUser('groupsViewMode', v); },

		get pluginsViewMode() { return pluginsViewMode; },
		set pluginsViewMode(v: AccountsViewMode) { pluginsViewMode = v; patchUser('pluginsViewMode', v); },

		get themesViewMode() { return themesViewMode; },
		set themesViewMode(v: AccountsViewMode) { themesViewMode = v; patchUser('themesViewMode', v); },

		get flexAfterSave() { return flexAfterSave; },
		set flexAfterSave(v: FlexAfterSave) { flexAfterSave = v; patchUser('flexAfterSave', v); },

		get sidebarLayout() { return sidebarLayout; },
		set sidebarLayout(v: SidebarLayout) { sidebarLayout = v; patchUser('sidebarLayout', v); },

		get sidebarFolded() { return sidebarFolded; },
		isSidebarGroupOpen(id: string): boolean { return !sidebarFolded.includes(id); },
		toggleSidebarGroup(id: string): void {
			sidebarFolded = sidebarFolded.includes(id) ? sidebarFolded.filter((g) => g !== id) : [...sidebarFolded, id];
			patchUser('sidebarFolded', sidebarFolded);
		},

		// ── Tier A2: site-only — read-only ─────────────────────────────────
		get autoSaveEnabled() { return autoSaveEnabled; },
		get autoSaveToolbarUndo() { return autoSaveToolbarUndo; },
		get autoSaveBatchWindowMs() { return autoSaveBatchWindowMs; },
		get collabEnabled() { return collabEnabled; },
		get menubarLinks() { return menubarLinks; },

		// ── Tier D: device-local ───────────────────────────────────────────
		get mediaViewMode() { return mediaViewMode; },
		set mediaViewMode(v: MediaViewMode) { mediaViewMode = v; persistLocal(); },

		get sidebarCollapsed() { return sidebarCollapsed; },
		set sidebarCollapsed(v: boolean) { sidebarCollapsed = v; persistLocal(); },

		get pageSidebarCollapsed() { return pageSidebarCollapsed; },
		set pageSidebarCollapsed(v: boolean) { pageSidebarCollapsed = v; persistLocal(); },

		get pagesChunkSize() { return pagesChunkSize; },
		set pagesChunkSize(v: PagesChunkSize) { pagesChunkSize = v; persistLocal(); },

		get popularityRange() { return popularityRange; },
		set popularityRange(v: PopularityRangeKey) { popularityRange = v; persistLocal(); },
		/** A Flex list's chosen columns for `<username>:<type>`, or null for the directory's own. */
		flexColumnsFor(key: string): string[] | null { return flexColumns[key] ?? null; },
		/** Save (or, with null, forget) a Flex list's chosen columns. */
		setFlexColumns(key: string, columns: string[] | null): void {
			const next = { ...flexColumns };
			if (columns && columns.length > 0) next[key] = [...columns];
			else delete next[key];
			flexColumns = next;
			persistLocal();
		},
		isEditorCardCollapsed(id: string): boolean { return collapsedEditorCards.includes(id); },
		toggleEditorCard(id: string): void {
			collapsedEditorCards = collapsedEditorCards.includes(id)
				? collapsedEditorCards.filter((c) => c !== id)
				: [...collapsedEditorCards, id];
			persistLocal();
		},

		// ── Server-payload mirrors / metadata ──────────────────────────────
		get siteDefaults() { return siteDefaults; },
		get siteSettings() { return siteSettings; },
		get userOverrides() { return userOverrides; },
		get canEditSite() { return canEditSite; },
		/** Upload constraints from the admin plugin's `pagemedia` config. */
		get mediaUpload() { return mediaUpload; },
		get loaded() { return loaded; },

		// ── Lifecycle ──────────────────────────────────────────────────────
		init,
		reload,
		paintSiteDefaults,
		resetToSiteDefault,
		resetAllToSiteDefaults,
		isUserOverridden,
		effectiveDefault,
	};
}

export const prefs = createPreferencesStore();
