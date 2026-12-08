import { api, expectArray, ApiRequestError } from '../client';
import { extractEtag } from '$lib/utils/etag';
import { readOverrideMeta, type ConfigResponse } from './config';
import { readShadowed, type EnabledSource, type ShadowedEntry } from '$lib/utils/config-shadowed';

export interface PackageAuthor {
	name: string | null;
	email: string | null;
	url: string | null;
}

export interface PluginInfo {
	slug: string;
	name: string;
	version: string;
	type: 'plugin' | 'theme';
	description: string | null;
	/** Description rendered to safe HTML (inline markdown resolved). Null if no description. */
	description_html?: string | null;
	author: PackageAuthor | null;
	homepage: string | null;
	/** Blueprint `docs` — documentation URL. Absent when the blueprint omits it. */
	docs?: string | null;
	/** Blueprint `bugs` — issue tracker URL. Absent when the blueprint omits it. */
	bugs?: string | null;
	enabled: boolean;
	available_version?: string;
	updatable?: boolean;
	premium?: boolean;
	is_symlink?: boolean;
	dependencies?: string[];
	/** Compatibility metadata from the blueprint. Common keys: `grav` (string array), `php`, `api`. */
	compatibility?: Record<string, string | string[]>;
	keywords?: string[];
	icon?: string;
	/** Custom admin-next field types provided by this plugin (type → type name) */
	custom_fields?: Record<string, string>;
	/**
	 * Set when the plugin keeps its settings on an admin page, at this hash
	 * route inside it. `/plugins/<slug>` redirects there and the Plugins list
	 * sends Configure to the same place, so there is one set of settings
	 * rather than two.
	 */
	settings_route?: string;
	/**
	 * The plugin's own admin page, when it has one besides its settings. The
	 * settings screen links to it from its header.
	 */
	admin_page?: { route: string; title: string };
	/**
	 * The plugin whose page draws those settings, when it is not this one.
	 * An add-on with no admin page of its own is edited inside the page of the
	 * plugin it extends.
	 */
	settings_page?: string;
	/**
	 * Set when the live `enabled` value comes from a layer above base: the
	 * booted environment's file for this plugin, or a GRAV_CONFIG server
	 * variable. Null (or absent on an older API) when base decides.
	 */
	enabled_source?: EnabledSource | null;
}

/**
 * Get all installed plugins.
 */
export async function getInstalledPlugins(): Promise<PluginInfo[]> {
	return api.get<PluginInfo[]>('/gpm/plugins');
}

/**
 * Get a single installed plugin's details.
 */
export async function getPlugin(slug: string): Promise<PluginInfo> {
	return api.get<PluginInfo>(`/gpm/plugins/${encodeURIComponent(slug)}`);
}

/**
 * Enable or disable a plugin by updating its config. Returns the keys a layer
 * above the write target sets (see ShadowedEntry), so the caller can warn when
 * `enabled` is one of them and the toggle will not change what the site does.
 */
export async function setPluginEnabled(slug: string, enabled: boolean): Promise<{ shadowed: ShadowedEntry[] }> {
	const { meta } = await api.requestRaw('PATCH', `/config/plugins/${encodeURIComponent(slug)}`, { body: { enabled } });
	return { shadowed: readShadowed(meta) };
}

/**
 * Get a plugin's README.md content.
 */
export async function getPluginReadme(slug: string): Promise<string> {
	const result = await api.get<{ content: string }>(`/gpm/plugins/${encodeURIComponent(slug)}/readme`);
	return result.content;
}

/**
 * Get a plugin's CHANGELOG.md content.
 */
export async function getPluginChangelog(slug: string): Promise<string> {
	const result = await api.get<{ content: string }>(`/gpm/plugins/${encodeURIComponent(slug)}/changelog`);
	return result.content;
}

/**
 * Get what an update to an installed plugin would change: the changelog entries
 * newer than the installed version. A 404 means there are none to show. An older
 * API plugin ignores the flag and returns the installed CHANGELOG.md instead.
 */
export async function getPluginAvailableChangelog(slug: string): Promise<string> {
	const result = await api.get<{ content: string }>(`/gpm/plugins/${encodeURIComponent(slug)}/changelog`, { available: 'true' });
	return result.content;
}

/**
 * Get the Grav core changelog for versions newer than the one installed.
 */
export async function getGravChangelog(): Promise<string> {
	const result = await api.get<{ content: string }>(`/gpm/grav/changelog`);
	return result.content;
}

/**
 * Get plugin configuration data (with ETag for concurrency).
 */
export async function getPluginConfig(slug: string): Promise<ConfigResponse> {
	const { data, meta, headers } = await api.requestRaw<Record<string, unknown>>('GET', `/config/plugins/${encodeURIComponent(slug)}`);
	return {
		data,
		etag: extractEtag(headers),
		...readOverrideMeta(meta),
	};
}

/**
 * Save plugin configuration data (with ETag for conflict detection).
 */
export async function savePluginConfig(
	slug: string,
	config: Record<string, unknown>,
	etag?: string,
): Promise<{ shadowed: ShadowedEntry[] }> {
	const headers: Record<string, string> = {};
	if (etag) headers['If-Match'] = `"${etag}"`;
	const { meta } = await api.requestRaw('PATCH', `/config/plugins/${encodeURIComponent(slug)}`, { body: config, headers });
	return { shadowed: readShadowed(meta) };
}

// ---------------------------------------------------------------------------
// Repository / GPM operations
// ---------------------------------------------------------------------------

export interface RepositoryPlugin {
	slug: string;
	name: string;
	version: string;
	type: 'plugin' | 'theme';
	description: string | null;
	/** Description rendered to safe HTML (inline markdown resolved). Null if no description. */
	description_html?: string | null;
	author: PackageAuthor | null;
	homepage: string | null;
	installed: boolean;
	premium?: boolean;
	licensed?: boolean;
	purchase_url?: string;
	dependencies?: string[];
	/** Compatibility metadata from the blueprint. Common keys: `grav` (string array), `php`, `api`. */
	compatibility?: Record<string, string | string[]>;
	keywords?: string[];
	icon?: string;
}

/**
 * Fetch every page of a GPM repository listing. The feed outgrew a single
 * 500-row page (512 plugins in October 2026), and whatever sat past the
 * cut never showed in the install modal.
 *
 * Keyed by slug, so a package that comes back on two pages is listed once.
 * An API older than 1.0.50 on a site whose api.yaml still caps max_per_page
 * below 500 overlaps its pages, and a repeated slug crashes the modal's
 * keyed list (getgrav/grav-admin-next#38).
 */
async function getAllRepositoryPages<T extends { slug: string }>(path: string): Promise<T[]> {
	const bySlug = new Map<string, T>();
	for (let page = 1; ; page++) {
		const { data, meta } = await api.requestRaw<unknown>('GET', path, {
			params: { per_page: '500', page: String(page) }
		});
		for (const pkg of expectArray<T>(data, 'GET', path)) {
			if (!bySlug.has(pkg.slug)) bySlug.set(pkg.slug, pkg);
		}
		const totalPages = Number(
			(meta as { pagination?: { total_pages?: number } } | undefined)?.pagination?.total_pages ?? 1
		);
		if (!(page < totalPages)) return [...bySlug.values()];
	}
}

/**
 * Get available plugins from the GPM repository, every page of them.
 */
export async function getRepositoryPlugins(): Promise<RepositoryPlugin[]> {
	return getAllRepositoryPages<RepositoryPlugin>('/gpm/repository/plugins');
}

export interface InstallPackageResult {
	message: string;
	package: string;
	type: 'plugin' | 'theme';
	/** Slugs of dependency packages that were installed alongside the main package. */
	dependencies: string[];
}

/**
 * Install a plugin by slug. Returns the installed package plus any dependencies
 * that were also installed.
 */
export async function installPlugin(slug: string): Promise<InstallPackageResult> {
	return api.post<InstallPackageResult>('/gpm/install', { package: slug, type: 'plugin' });
}

/**
 * Remove/delete a plugin by slug.
 */
export async function removePlugin(slug: string): Promise<void> {
	await api.post('/gpm/remove', { package: slug });
}

/**
 * Check for available updates (flush=true refreshes GPM cache).
 */
export async function checkUpdates(flush = true): Promise<{ total: number }> {
	return api.get<{ total: number }>('/gpm/updates', { flush: flush ? 'true' : 'false' });
}

export interface UpdatePackageResult {
	message: string;
	package: string;
	type: 'plugin' | 'theme';
	/** Slugs of dependency packages that were installed alongside the updated package. */
	dependencies: string[];
}

export interface UpdateAllResult {
	updated: string[];
	failed: { package: string; error: string }[];
	/** Packages that became up-to-date because an earlier iteration cascaded their update. */
	skipped: { package: string; reason: string }[];
	/** Slugs of dependency packages updated/installed as cascade deps of others in the batch. */
	cascaded_dependencies: string[];
}

export interface GravUpgradeResult {
	message: string;
	previous_version: string;
	new_version: string;
}

/** A plugin or theme named by the pre-upgrade compatibility check. */
export interface GravPreflightPackage {
	type?: string;
	version?: string;
	compatibility?: { grav?: string[] };
	enabled?: boolean;
}

/**
 * The report POST /gpm/upgrade returns with HTTP 409 when the checks that run
 * before an upgrade stop it. `blocking` holds core's own reasons; the packages
 * behind the compatibility reason are in `incompatible_packages.blocking`.
 */
export interface GravPreflightReport {
	status: 'preflight_failed';
	message?: string;
	blocking: string[];
	warnings?: string[];
	/** PHP serializes an empty report as `[]` rather than `{}`. */
	incompatible_packages?: { blocking?: Record<string, GravPreflightPackage>; target?: string } | [];
	can_override?: boolean;
}

/**
 * Update a single package (plugin or theme). Type is auto-detected server-side.
 */
export async function updatePackage(slug: string): Promise<UpdatePackageResult> {
	return api.post<UpdatePackageResult>('/gpm/update', { package: slug });
}

/**
 * Update all updatable plugins and themes in a single request, or only the
 * plugins or only the themes when `type` is given (plugins a theme depends on
 * are still installed or updated with it).
 */
export async function updateAllPackages(type?: 'plugin' | 'theme'): Promise<UpdateAllResult> {
	return api.post<UpdateAllResult>('/gpm/update-all', type ? { type } : {});
}

/**
 * Self-upgrade Grav core. Refuses when Grav is installed via symlink. Pass
 * `override` to go ahead despite the pre-upgrade checks (see gravPreflightReport()).
 */
export async function upgradeGrav(override = false): Promise<GravUpgradeResult> {
	return api.post<GravUpgradeResult>('/gpm/upgrade', override ? { override: true } : {});
}

/**
 * The pre-upgrade report carried by a 409 from upgradeGrav(), or null for any
 * other failure. The 409 body is a normal `{ data }` envelope rather than an
 * error document, so it arrives on the ApiRequestError as `error.data`.
 */
export function gravPreflightReport(err: unknown): GravPreflightReport | null {
	if (!(err instanceof ApiRequestError) || err.response.status !== 409) return null;
	const data = (err.error as unknown as { data?: Partial<GravPreflightReport> } | null)?.data;
	if (data?.status !== 'preflight_failed') return null;
	return { ...data, status: 'preflight_failed', blocking: Array.isArray(data.blocking) ? data.blocking : [] };
}

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------

export interface ThemeInfo {
	slug: string;
	name: string;
	version: string;
	type: 'theme';
	description: string | null;
	/** Description rendered to safe HTML (inline markdown resolved). Null if no description. */
	description_html?: string | null;
	author: PackageAuthor | null;
	homepage: string | null;
	/** Blueprint `docs` — documentation URL. Absent when the blueprint omits it. */
	docs?: string | null;
	/** Blueprint `bugs` — issue tracker URL. Absent when the blueprint omits it. */
	bugs?: string | null;
	enabled: boolean;
	available_version?: string;
	updatable?: boolean;
	premium?: boolean;
	is_symlink?: boolean;
	dependencies?: string[];
	/** Compatibility metadata from the blueprint. Common keys: `grav` (string array), `php`, `api`. */
	compatibility?: Record<string, string | string[]>;
	keywords?: string[];
	icon?: string;
	thumbnail?: string | null;
	screenshot?: string | null;
	/** Custom admin-next field types this theme provides (fieldType → label). */
	custom_fields?: Record<string, string>;
}

export async function getInstalledThemes(): Promise<ThemeInfo[]> {
	return api.get<ThemeInfo[]>('/gpm/themes');
}

export async function getTheme(slug: string): Promise<ThemeInfo> {
	return api.get<ThemeInfo>(`/gpm/themes/${encodeURIComponent(slug)}`);
}

/**
 * Activate a theme by setting it as the system theme.
 */
export async function setActiveTheme(slug: string): Promise<void> {
	await api.patch('/config/system', { pages: { theme: slug } });
}

export async function getThemeReadme(slug: string): Promise<string> {
	const result = await api.get<{ content: string }>(`/gpm/themes/${encodeURIComponent(slug)}/readme`);
	return result.content;
}

export async function getThemeChangelog(slug: string): Promise<string> {
	const result = await api.get<{ content: string }>(`/gpm/themes/${encodeURIComponent(slug)}/changelog`);
	return result.content;
}

/**
 * Get what an update to an installed theme would change (see getPluginAvailableChangelog).
 */
export async function getThemeAvailableChangelog(slug: string): Promise<string> {
	const result = await api.get<{ content: string }>(`/gpm/themes/${encodeURIComponent(slug)}/changelog`, { available: 'true' });
	return result.content;
}

export async function getThemeConfig(slug: string): Promise<ConfigResponse> {
	const { data, meta, headers } = await api.requestRaw<Record<string, unknown>>('GET', `/config/themes/${encodeURIComponent(slug)}`);
	return {
		data,
		etag: extractEtag(headers),
		...readOverrideMeta(meta),
	};
}

export async function saveThemeConfig(
	slug: string,
	config: Record<string, unknown>,
	etag?: string,
): Promise<{ shadowed: ShadowedEntry[] }> {
	const headers: Record<string, string> = {};
	if (etag) headers['If-Match'] = `"${etag}"`;
	const { meta } = await api.requestRaw('PATCH', `/config/themes/${encodeURIComponent(slug)}`, { body: config, headers });
	return { shadowed: readShadowed(meta) };
}

export interface RepositoryTheme {
	slug: string;
	name: string;
	version: string;
	type: 'theme';
	description: string | null;
	/** Description rendered to safe HTML (inline markdown resolved). Null if no description. */
	description_html?: string | null;
	author: PackageAuthor | null;
	homepage: string | null;
	installed: boolean;
	premium?: boolean;
	licensed?: boolean;
	purchase_url?: string;
	dependencies?: string[];
	/** Compatibility metadata from the blueprint. Common keys: `grav` (string array), `php`, `api`. */
	compatibility?: Record<string, string | string[]>;
	keywords?: string[];
	icon?: string;
	screenshot?: string | null;
}

export async function getRepositoryThemes(): Promise<RepositoryTheme[]> {
	return getAllRepositoryPages<RepositoryTheme>('/gpm/repository/themes');
}

export async function installTheme(slug: string): Promise<InstallPackageResult> {
	return api.post<InstallPackageResult>('/gpm/install', { package: slug, type: 'theme' });
}

export async function removeTheme(slug: string): Promise<void> {
	await api.post('/gpm/remove', { package: slug });
}
