import { api } from '../client';
import type { SidebarLayout } from '$lib/utils/sidebar-layout';

export type { SidebarLayout } from '$lib/utils/sidebar-layout';

export type ColorMode = '' | 'light' | 'dark';
/** How dark mode looks: dark greys, the old near-black, or a blue-black. */
export type DarkShade = 'graphite' | 'zinc' | 'midnight';
export type FontFamily = 'inter' | 'google-sans' | 'public-sans' | 'nunito-sans' | 'jost' | 'albert-sans';
export type FontSize = 'small' | 'normal' | 'large' | 'xlarge';
/** Where field help text goes: under the label, or in a tooltip behind a small info icon. */
export type HelpMode = 'inline' | 'tooltip';
export type EditorMode = 'normal' | 'expert';
export type EditorKeymap = 'default' | 'vim';
/** Markdown editor typeface: monospace, or the admin's own font at a reading size (admin2#243). */
export type EditorFont = 'mono' | 'prose' | 'prose-wide';
export type LogoMode = 'default' | 'text' | 'custom';
export type LogoVariant = 'light' | 'dark';
/** Upload/delete variants: the two logo slots plus the custom favicon. */
export type BrandingVariant = 'light' | 'dark' | 'favicon';
export type PagesViewMode = 'tree' | 'list' | 'miller';
export type AccountsViewMode = 'cards' | 'table';
/** Where the admin goes after saving a Flex object. '' = follow the blueprint. */
export type FlexAfterSave = '' | 'create-new' | 'edit' | 'list';

export interface MenubarLink {
	label: string;
	url: string;
	icon?: string;
	external?: boolean;
}

export interface SiteBranding {
	mode: LogoMode;
	text: string;
	logoLight: string;
	logoDark: string;
	/** Sidebar height of a custom logo in CSS px (16-44). 0 = the built-in 28px. */
	logoHeight: number;
	/** Custom sign-in heading + browser-tab title. Empty = built-in "Grav Admin". */
	title: string;
	/** Custom sign-in subtitle. Empty = built-in copy. */
	subtitle: string;
	/** Show the "Powered by Grav CMS" line on the login/setup screens. */
	showPoweredBy: boolean;
	/** Show the Trilby Media credit at the bottom of the sidebar. */
	showCredit: boolean;
	/** Custom favicon filename. Empty = the generated accent-coloured favicon. */
	favicon: string;
}

export interface BrandingUrls {
	light: string;
	dark: string;
	favicon: string;
}

/** Tier B — keys the user is allowed to override. */
export interface PreferenceValues {
	colorMode: ColorMode;
	accentHue: number;
	accentSaturation: number;
	darkShade: DarkShade;
	fontFamily: FontFamily;
	fontSize: FontSize;
	helpMode: HelpMode;
	editorMode: EditorMode;
	editorKeymap: EditorKeymap;
	editorFont: EditorFont;
	editorStickyToolbar: boolean;
	editorFixedHeight: number;
	adminLanguage: string;
	pagesPerPage: number;
	pagesViewMode: PagesViewMode;
	usersViewMode: AccountsViewMode;
	groupsViewMode: AccountsViewMode;
	pluginsViewMode: AccountsViewMode;
	themesViewMode: AccountsViewMode;
	flexAfterSave: FlexAfterSave;
	/** Sidebar order and hidden items. An empty order is the built-in one. */
	sidebarLayout: SidebarLayout;
	/** Plugin items (`plugin:<id>`) whose shortcuts are folded away under them. */
	sidebarFolded: string[];
}

/** Tier A2 — site-only behavioral settings (not per-user). */
export interface SiteSettings {
	autoSaveEnabled: boolean;
	autoSaveToolbarUndo: boolean;
	autoSaveBatchWindowMs: number;
	collabEnabled: boolean;
	menubarLinks: MenubarLink[];
}

/**
 * Media upload constraints, derived from the classic admin plugin's `pagemedia`
 * config (Admin -> Configuration -> Pages, "Page Media Resizer"). Read-only:
 * the admin plugin's config is the source of truth, so this is never PATCHed
 * back. All zeros means no constraint.
 */
export interface MediaUploadSettings {
	/** Target width in px for an on-device resize before upload. 0 = off. */
	resizeWidth: number;
	/** Target height in px. 0 = scale proportionally from the width. */
	resizeHeight: number;
	/** JPEG/WebP re-encode quality, 0 < q <= 1. */
	resizeQuality: number;
	/** Reject an image narrower/shorter than this. 0 = no minimum. */
	minWidth: number;
	minHeight: number;
	/**
	 * Reject an image wider/taller than this. Ignored when a resize is
	 * configured, matching classic admin: once we can shrink the image there is
	 * nothing to reject.
	 */
	maxWidth: number;
	maxHeight: number;
}

/** Merged Tier B + A2 — what every consumer reads at runtime. */
export interface EffectivePreferences extends PreferenceValues, SiteSettings {}

export type UserPreferencesPayload = Partial<PreferenceValues>;

export interface PreferencesResponse {
	branding: SiteBranding;
	branding_urls: BrandingUrls;
	site: Partial<PreferenceValues>;
	site_settings: SiteSettings;
	media_upload: MediaUploadSettings;
	user: UserPreferencesPayload;
	effective: EffectivePreferences;
	can_edit_site: boolean;
}

export async function getPreferences(): Promise<PreferencesResponse> {
	return api.get<PreferencesResponse>('/admin-next/preferences');
}

/**
 * PATCH user overrides. Send `null` for a key to remove that override
 * (i.e. fall back to the site default). Omit a key to leave it alone.
 */
export async function saveUserPreferences(
	payload: Record<string, unknown>,
): Promise<PreferencesResponse> {
	return api.patch<PreferencesResponse>('/admin-next/preferences/user', payload);
}

/** Clears the user's entire override block; the SPA reseeds from `effective`. */
export async function resetUserPreferences(): Promise<PreferencesResponse> {
	return api.delete<PreferencesResponse>('/admin-next/preferences/user');
}

/**
 * Super-admin: write site defaults. Accepts both Tier B keys (overridable
 * per-user, e.g. accent) and Tier A2 keys (site-only behavioral, e.g.
 * autoSaveEnabled). The backend routes each key to its own yaml destination.
 */
export async function saveSitePreferences(
	payload: Partial<PreferenceValues> & Partial<SiteSettings>,
): Promise<PreferencesResponse> {
	return api.patch<PreferencesResponse>('/admin-next/preferences/site', payload);
}

/**
 * Super-admin: put every site default (Tier B + A2) back to the ones Admin2
 * ships with. Branding and users' own overrides are kept.
 */
export async function resetSitePreferences(): Promise<PreferencesResponse> {
	return api.delete<PreferencesResponse>('/admin-next/preferences/site');
}

/** Super-admin: write site branding (mode/text + logo paths). */
export async function saveSiteBranding(
	payload: Partial<SiteBranding>,
): Promise<PreferencesResponse> {
	return api.patch<PreferencesResponse>('/admin-next/branding', payload);
}

/** Super-admin: upload a logo or favicon file (variant = light, dark, or favicon). */
export async function uploadBrandingLogo(
	variant: BrandingVariant,
	file: File,
): Promise<PreferencesResponse> {
	return api.uploadFile<PreferencesResponse>(`/admin-next/branding/logo?variant=${variant}`, file, {
		fieldName: 'file',
	});
}

/** Super-admin: delete a logo or favicon file (variant = light, dark, or favicon). */
export async function deleteBrandingLogo(variant: BrandingVariant): Promise<PreferencesResponse> {
	return api.delete<PreferencesResponse>(`/admin-next/branding/logo?variant=${variant}`);
}
