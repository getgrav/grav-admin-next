import { scopedKey } from '$lib/utils/scopedStorage';
import type {
	BrandingUrls,
	ColorMode,
	DarkShade,
	EditorMode,
	EditorKeymap,
	EditorFont,
	FontFamily,
	FontSize,
	HelpMode,
	PreferencesResponse,
	SidebarLayout,
	SiteBranding,
} from '$lib/api/endpoints/preferences';

/**
 * Tiny localStorage mirror of the last-resolved render values so we can paint
 * with the user's accent / font / logo on the first frame instead of
 * flashing the built-in Grav purple before the server fetch lands.
 *
 * This is render-only state. It is never written to the server and never
 * read as authoritative — `getPreferences()` always supersedes it once the
 * response arrives. If the cache disagrees with the server (e.g. the user
 * reset their prefs on another device), the flash is replaced by a single
 * settle once the server response arrives, which is the best we can do
 * without server-rendering the shell.
 */

const KEY = scopedKey('grav_admin_boot_cache');

export interface BootCache {
	colorMode: ColorMode;
	accentHue: number;
	accentSaturation: number;
	darkShade: DarkShade;
	fontFamily: FontFamily;
	fontSize: FontSize;
	helpMode: HelpMode;
	editorMode: EditorMode;
	editorKeymap: EditorKeymap;
	/** Missing in caches written before the editor font preference. */
	editorFont?: EditorFont;
	editorStickyToolbar: boolean;
	editorFixedHeight: number;
	/** Missing in caches written before the sidebar could be arranged. */
	sidebarLayout?: SidebarLayout;
	/** Missing in caches written before the sidebar's shortcuts could fold. */
	sidebarFolded?: string[];
	branding: SiteBranding;
	brandingUrls: BrandingUrls;
}

/**
 * The site's default appearance, injected pre-auth into `window.__GRAV_CONFIG__`
 * by admin2.php so a first visit and the sign-in screen paint with the
 * operator's accent, font and colour mode. The boot cache, when there is one,
 * is more specific (it is the user's own last-resolved look) and wins.
 */
export function bootConfigAppearance(): Partial<Pick<BootCache, 'colorMode' | 'accentHue' | 'accentSaturation' | 'darkShade' | 'fontFamily' | 'fontSize' | 'helpMode'>> {
	if (typeof window === 'undefined') return {};
	const cfg = (window as unknown as { __GRAV_CONFIG__?: { appearance?: Record<string, unknown> } }).__GRAV_CONFIG__;
	const a = cfg?.appearance;
	if (!a || typeof a !== 'object') return {};
	const out: Partial<Pick<BootCache, 'colorMode' | 'accentHue' | 'accentSaturation' | 'darkShade' | 'fontFamily' | 'fontSize' | 'helpMode'>> = {};
	if (a.colorMode === 'light' || a.colorMode === 'dark' || a.colorMode === '') out.colorMode = a.colorMode as ColorMode;
	if (typeof a.accentHue === 'number') out.accentHue = a.accentHue;
	if (typeof a.accentSaturation === 'number') out.accentSaturation = a.accentSaturation;
	if (a.darkShade === 'graphite' || a.darkShade === 'zinc' || a.darkShade === 'midnight') out.darkShade = a.darkShade;
	if (typeof a.fontFamily === 'string') out.fontFamily = a.fontFamily as FontFamily;
	if (typeof a.fontSize === 'string') out.fontSize = a.fontSize as FontSize;
	if (a.helpMode === 'inline' || a.helpMode === 'tooltip') out.helpMode = a.helpMode;
	return out;
}

export function saveBootCache(payload: PreferencesResponse): void {
	if (typeof localStorage === 'undefined') return;
	try {
		const cache: BootCache = {
			colorMode: payload.effective.colorMode,
			accentHue: payload.effective.accentHue,
			accentSaturation: payload.effective.accentSaturation,
			darkShade: payload.effective.darkShade,
			fontFamily: payload.effective.fontFamily,
			fontSize: payload.effective.fontSize,
			helpMode: payload.effective.helpMode,
			editorMode: payload.effective.editorMode,
			editorKeymap: payload.effective.editorKeymap,
			editorFont: payload.effective.editorFont,
			editorStickyToolbar: payload.effective.editorStickyToolbar,
			editorFixedHeight: payload.effective.editorFixedHeight,
			sidebarLayout: payload.effective.sidebarLayout,
			sidebarFolded: payload.effective.sidebarFolded,
			branding: payload.branding,
			brandingUrls: payload.branding_urls,
		};
		localStorage.setItem(KEY, JSON.stringify(cache));
	} catch {
		/* quota / disabled — non-fatal */
	}
}

/**
 * Forget the last-resolved look. The sign-in screen calls this so a browser
 * that signed out, or whose session expired, paints the site defaults rather
 * than the previous user's accent and font.
 */
export function clearBootCache(): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.removeItem(KEY);
	} catch {
		/* disabled storage — nothing to forget */
	}
}

export function loadBootCache(): BootCache | null {
	if (typeof localStorage === 'undefined') return null;
	try {
		const raw = localStorage.getItem(KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object') return null;
		return parsed as BootCache;
	} catch {
		return null;
	}
}
