import { api, ApiRequestError } from '../client';
import type { PageDeleteResult } from '$lib/utils/page-delete';
import { extractEtag } from '$lib/utils/etag';

export interface PageSummary {
	route: string;
	/**
	 * Structural route for the page — for the home page this is the actual
	 * folder route (e.g. `/home`) rather than the public alias `/`. All API
	 * calls that address a specific page must use this value. `route` is the
	 * public URL and is only meant for display or for matching visible state.
	 */
	raw_route?: string;
	/**
	 * Structural route of the page's parent, from the real hierarchy — `/` for a
	 * genuine top-level page. Use this (not a string-split of the public `route`)
	 * when moving/reparenting: under home.hide_in_urls a home child's public
	 * route drops the home segment, so deriving the parent from it yields `/` and
	 * relocates the page to the site root (admin2#132).
	 */
	parent_route?: string;
	title: string;
	menu: string;
	template: string;
	slug: string;
	/** On-disk folder basename, including any numeric ordering prefix (e.g. `01.consulting`). `slug` is the prefix-stripped name. */
	folder?: string;
	language: string | null;
	header: Record<string, unknown>;
	taxonomy: Record<string, string[]>;
	published: boolean;
	/**
	 * Date the page becomes public, from `header.publish_date`. Null when the
	 * page carries no schedule.
	 *
	 * Sent by API plugin 1.0.35 and later; absent before that, which is why
	 * `pageStatus()` in `$lib/utils/pageStatus` falls back to the `published`
	 * boolean alone.
	 */
	publish_date?: string | null;
	/** Date the page comes back down, from `header.unpublish_date`. API >= 1.0.35. */
	unpublish_date?: string | null;
	/**
	 * Publication state with the two dates above already applied, so a page
	 * waiting on a future `publish_date` reads as `scheduled` rather than as a
	 * published page nobody can see. API >= 1.0.35.
	 */
	publish_state?: 'published' | 'unpublished' | 'scheduled' | 'expired';
	/**
	 * Raw route of the parent page that hides this one: an unpublished page
	 * with `cascade_unpublish` (Grav 2.2.29+). Null when no parent does.
	 * `published` and `publish_state` stay the page's own setting.
	 * API >= 1.1.18.
	 */
	unpublished_by?: string | null;
	visible: boolean;
	routable: boolean;
	date: string;
	modified: string;
	order: string | null;
	has_children: boolean;
	translated_languages?: Record<string, string>;
	untranslated_languages?: string[];
	/** True when the page has an untyped base file (e.g. `default.md`) that acts as implicit default-language content. */
	has_default_file?: boolean;
	/** Language codes that have an explicit `{template}.{lang}.md` file on disk. Languages in `translated_languages` but NOT in this list are served by the implicit `default.md` fallback. */
	explicit_language_files?: string[];
	/**
	 * What THIS user may do to THIS page, after the page's own
	 * `header.permissions` rules are applied on top of their account
	 * permissions (admin2#150). Absent on older API versions — treat a missing
	 * value as "fall back to the account-wide check", which is what
	 * `pageCan()` in `$lib/utils/permissions` does.
	 */
	permissions?: PagePermissions;
	/**
	 * True when a plugin keeps deleted pages so they can be restored (the
	 * API's `onApiPageDeleteInfo`), so a delete confirmation can say so.
	 * API >= 1.1.3; absent before.
	 */
	delete_recoverable?: boolean;
	/**
	 * True for a page the caller can't read, listed only because a page they
	 * can read sits somewhere below it, so a folder listing (`children_of`,
	 * `root`) can still be expanded down to it (admin2#209). It can't be
	 * opened: the editor, preview and media would all answer 403. Also set on a
	 * page the caller can read but not edit, listed under `editable=true`; that
	 * one opens. Absent on older APIs and on every other row; see
	 * `isAncestorOnly()`.
	 */
	ancestor_only?: boolean;
}

/**
 * Whether a listed page is only there as a way down to pages the caller can
 * read (admin2#209). Such a row can be expanded but not opened.
 *
 * The API flags a row `ancestor_only` when it isn't one of the pages the
 * listing asked for. With the admin's "only pages I can edit" setting on
 * (`editable=true`) that includes a page the user can read but not edit, and
 * that one opens, read-only, like any other: only a row the user can't read is
 * a pass-through. So a row opens when `!ancestor_only || permissions.read`.
 */
export function isAncestorOnly(
	page: { ancestor_only?: boolean; permissions?: { read?: boolean } } | null | undefined,
): boolean {
	return page?.ancestor_only === true && page.permissions?.read !== true;
}

/** Per-page capabilities, as resolved by the API for the current user. */
export interface PagePermissions {
	create: boolean;
	read: boolean;
	update: boolean;
	delete: boolean;
	publish: boolean;
	list: boolean;
	/**
	 * May change this page's media (upload, delete, edit metadata). Sent on a
	 * single page's record only, and separate from `update`: an account with
	 * `api.media.write` can change the media of a page without rules while
	 * its fields stay read-only (admin2#209). Absent on older APIs and on
	 * listing rows; see `pageMediaReadonly()`.
	 */
	media?: boolean;
}

/**
 * Returns the route that should be used when calling the API for a specific
 * page (fetching, editing, moving, copying, etc). Prefers `raw_route` so the
 * home page resolves to `/home` instead of its public alias `/`.
 */
export function pageApiRoute(page: { route: string; raw_route?: string | null }): string {
	return page.raw_route || page.route;
}

/**
 * Something a page create or update did that the caller should know about,
 * though it went through. `template_missing`: a module was created or switched
 * to a template the site doesn't have (getgrav/grav-plugin-api#55).
 */
export interface PageWarning {
	field: string;
	code: string;
	message: string;
}

export interface PageDetail extends PageSummary {
	/**
	 * True for a module whose template doesn't exist on the site, so the page it
	 * belongs to shows core's "template not found" error. Always false for an
	 * ordinary page. On single-page details and create/update responses, not on
	 * lists. API >= 1.0.45.
	 */
	template_missing?: boolean;
	/** Only on create and update responses, and only when there is something to say. API >= 1.0.45. */
	warnings?: PageWarning[];
	content?: string;
	content_html?: string;
	summary?: string;
	media?: PageMedia[];
	children?: PageSummary[];
	translated_languages?: Record<string, string>;
	untranslated_languages?: string[];
	has_default_file?: boolean;
	explicit_language_files?: string[];
}

export interface PageMedia {
	filename: string;
	url: string;
	thumbnail_url?: string;
	type: string;
	size: number;
	/** Scales of the `@Nx` retina files grouped under this image, e.g. [2, 3] (admin2#222). */
	retina?: number[];
}

export interface PaginatedPages {
	data: PageSummary[];
	meta: {
		pagination: {
			page: number;
			per_page: number;
			total: number;
			total_pages: number;
		};
	};
	links: Record<string, string>;
}

export interface PageListParams {
	page?: number;
	per_page?: number;
	sort?: 'date' | 'title' | 'slug' | 'modified' | 'order';
	order?: 'asc' | 'desc';
	published?: boolean;
	template?: string;
	routable?: boolean;
	visible?: boolean;
	parent?: string;
	children_of?: string;
	root?: boolean;
	lang?: string;
	translations?: boolean;
	search?: string;
	/**
	 * `summary` leaves each row's `header` (the full frontmatter) out of the
	 * reply. Rows keep every flattened field the lists read; `header` is
	 * about half of a big listing. APIs older than 1.0.40 ignore it and send
	 * the header anyway, which is harmless.
	 */
	fields?: 'summary';
	/**
	 * Only pages the caller can update, plus (in folder listings) the
	 * `ancestor_only` folders leading to them. Sent when the site turns on
	 * admin2's `pages.only_editable` (admin2#209); older APIs ignore it.
	 * `'create'` keeps the pages the caller may add pages under instead
	 * (admin2#226); APIs before it ignore that value too.
	 */
	editable?: boolean | 'create';
}

/**
 * Rows without `header`, for views that never read it: the page tree, list
 * and columns, search results, pickers and sibling lookups.
 */
export const SUMMARY_FIELDS = 'summary';

/** Strip the last segment of a route to get its parent. Root is '/'. */
export function parentRouteOf(route: string): string {
	const parts = route.split('/').filter(Boolean);
	if (parts.length <= 1) return '/';
	return '/' + parts.slice(0, -1).join('/');
}

/**
 * Every child of a page, fetching further chunks in parallel.
 *
 * Pass `summary: true` when nothing reads the rows' `header`: the reply is
 * about half the size (see SUMMARY_FIELDS).
 */
export async function getChildren(parentRoute: string, sort: string = 'order', order: string = 'asc', lang?: string, translations?: boolean, options?: { summary?: boolean }): Promise<PageSummary[]> {
	const perPage = 200;
	const baseParams: Record<string, string> = {
		children_of: parentRoute,
		sort,
		order,
		per_page: String(perPage),
	};
	if (lang) baseParams.lang = lang;
	if (translations) baseParams.translations = 'true';
	if (options?.summary) baseParams.fields = SUMMARY_FIELDS;

	type ChildrenBody = {
		data?: PageSummary[];
		meta?: { pagination?: { total_pages?: number } };
	};

	const first = await api.getFullBody<ChildrenBody>('/pages', { ...baseParams, page: '1' });
	const totalPages = Math.max(1, first.meta?.pagination?.total_pages ?? 1);
	const all: PageSummary[] = [...(first.data ?? [])];

	if (totalPages > 1) {
		const rest = await Promise.all(
			Array.from({ length: totalPages - 1 }, (_, i) =>
				api
					.getFullBody<ChildrenBody>('/pages', { ...baseParams, page: String(i + 2) })
					.then((body) => body.data ?? []),
			),
		);
		for (const batch of rest) all.push(...batch);
	}

	return all;
}

/** A page's place among its siblings, from `GET /pages/{route}/neighbors`. */
export interface PageNeighbors {
	parent: PageSummary | null;
	prev: PageSummary | null;
	next: PageSummary | null;
	first_child: PageSummary | null;
	/** Zero-based position among its siblings. */
	index: number;
	total: number;
}

/** Set once an API has shown it has no neighbors endpoint; lasts until reload. */
let neighborsUnsupported = false;

/**
 * The parent, previous and next sibling and first child of a page, in one
 * small request instead of loading every sibling. Resolves to `null` when the
 * API predates the endpoint, so callers can fall back to `getChildren()`; the
 * endpoint is not asked again until the admin reloads. A page that does not
 * exist rejects with the API's 404.
 */
export async function getPageNeighbors(route: string, lang?: string): Promise<PageNeighbors | null> {
	if (neighborsUnsupported) return null;
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	if (!cleanRoute) return null;
	try {
		const result = await api.get<PageNeighbors>(`/pages/${cleanRoute}/neighbors`, lang ? { lang } : undefined);
		// An older API with a real child page called `neighbors` answers with
		// that page instead; it has none of these fields.
		if (!result || typeof result !== 'object' || !('prev' in result) || !('next' in result)) {
			neighborsUnsupported = true;
			return null;
		}
		return result;
	} catch (err) {
		if (err instanceof ApiRequestError && isMissingEndpoint(err)) {
			neighborsUnsupported = true;
			return null;
		}
		throw err;
	}
}

/**
 * Tell "this API has no neighbors endpoint" from "this page does not exist".
 * On an older API `GET /pages/a/b/neighbors` is read as the page
 * `/a/b/neighbors`, so its 404 names a route ending in `/neighbors`; a
 * router that has no GET for the path at all answers 405. The endpoint's own
 * not-found names the page's route, without the suffix.
 */
function isMissingEndpoint(err: ApiRequestError): boolean {
	if (err.status === 405 || err.status === 501) return true;
	if (err.status !== 404) return false;
	return /\/neighbors\b/.test(`${err.error.detail ?? ''} ${err.message}`);
}

export interface CreatePageBody {
	route: string;
	title: string;
	/** 'page' = folder + <template>.md (default). 'folder' = folder only, no
	 *  .md written. 'module' = folder gets a leading `_` (Grav's modular
	 *  sub-page convention) and .md is still written. */
	kind?: 'page' | 'folder' | 'module';
	template?: string;
	content?: string;
	header?: Record<string, unknown>;
	order?: number | 'auto';
	lang?: string;
}

export interface UpdatePageBody {
	title?: string;
	content?: string;
	template?: string;
	published?: boolean;
	visible?: boolean;
	header?: Record<string, unknown>;
	// Expert (raw-frontmatter) mode sends the complete header and sets this to
	// 'replace' so the API replaces the header wholesale instead of merging —
	// otherwise deleted keys survive the merge and reappear (admin2#102).
	header_mode?: 'replace';
}

function toParams(p: PageListParams): Record<string, string> {
	const params: Record<string, string> = {};
	if (p.page) params.page = String(p.page);
	if (p.per_page) params.per_page = String(p.per_page);
	if (p.sort) params.sort = p.sort;
	if (p.order) params.order = p.order;
	if (p.published !== undefined) params.published = String(p.published);
	if (p.template) params.template = p.template;
	if (p.routable !== undefined) params.routable = String(p.routable);
	if (p.visible !== undefined) params.visible = String(p.visible);
	if (p.parent) params.parent = p.parent;
	if (p.children_of) params.children_of = p.children_of;
	if (p.root) params.root = 'true';
	if (p.lang) params.lang = p.lang;
	if (p.translations) params.translations = 'true';
	if (p.search) params.search = p.search;
	if (p.fields) params.fields = p.fields;
	if (p.editable) params.editable = p.editable === 'create' ? 'create' : 'true';
	return params;
}

export async function getPages(params: PageListParams = {}): Promise<PaginatedPages> {
	// For paginated response, we need the full envelope (not just data)
	const result = await api.get<PageSummary[]>('/pages', toParams(params));
	// The API client unwraps data, but we need pagination meta too
	// For now, wrap it back — we'll refine this later
	return { data: result, meta: { pagination: { page: params.page ?? 1, per_page: params.per_page ?? 20, total: 0, total_pages: 0 } }, links: {} };
}

export async function getPagesList(params: PageListParams = {}): Promise<PageSummary[]> {
	return api.get<PageSummary[]>('/pages', toParams(params));
}

/** One page of full-site search results, plus how many pages match in all. */
export interface PageSearchResult {
	pages: PageSummary[];
	total: number;
}

/**
 * Full-site page search (server-side). The API matches the title, the menu
 * label and the slug, on Flex and regular page sites alike. Returns one page
 * of matches (100 by default) and the total, so a view can offer the rest.
 *
 * Pass `signal` and abort it when the query changes: a slow reply for an
 * older query must never replace the results of a newer one.
 */
export async function searchPages(
	query: string,
	options?: { lang?: string; translations?: boolean; per_page?: number; page?: number; signal?: AbortSignal; editable?: boolean },
): Promise<PageSearchResult> {
	const { data, meta } = await api.requestRaw<PageSummary[]>('GET', '/pages', {
		params: toParams({
			search: query,
			per_page: options?.per_page ?? 100,
			page: options?.page,
			lang: options?.lang,
			translations: options?.translations,
			fields: SUMMARY_FIELDS,
			editable: options?.editable,
		}),
		signal: options?.signal,
	});
	const pages = Array.isArray(data) ? data : [];
	const total = (meta as { pagination?: { total?: number } } | undefined)?.pagination?.total;
	return { pages, total: typeof total === 'number' ? total : pages.length };
}

/**
 * The most recently modified pages. With `editable`, only pages the caller can
 * update (admin2's `pages.only_editable`, admin2#209). A row the caller can
 * only pass through is dropped, since there is nothing to open.
 */
export async function getRecentPages(limit = 5, options?: { editable?: boolean }): Promise<PageSummary[]> {
	const params: Record<string, string> = {
		sort: 'modified',
		order: 'desc',
		per_page: String(limit),
		fields: SUMMARY_FIELDS,
	};
	if (options?.editable) params.editable = 'true';
	return toRecentPages(await api.get<PageSummary[]>('/pages', params));
}

/** Recent pages without the ones listed only as the way to an editable page. */
export function toRecentPages(rows: PageSummary[]): PageSummary[] {
	return Array.isArray(rows) ? rows.filter((row) => !isAncestorOnly(row)) : rows;
}

export interface PageReadOptions {
	render?: boolean;
	summary?: boolean;
	summary_size?: number;
	children?: boolean;
	children_depth?: number;
	translations?: boolean;
	lang?: string;
}

/**
 * `resource=page` tells the API the whole route is the page, so a page whose
 * route ends like a sub-resource (`/ref/languages`, `/blog/media`) isn't read,
 * saved or deleted as that sub-resource of its parent (admin2#213).
 */
const PAGE_ITSELF = 'resource=page';

function pageReadParams(options?: PageReadOptions): Record<string, string> {
	const params: Record<string, string> = { resource: 'page' };
	if (options?.render) params.render = 'true';
	if (options?.summary) params.summary = 'true';
	if (options?.summary_size) params.summary_size = String(options.summary_size);
	if (options?.children) params.children = 'true';
	if (options?.children_depth) params.children_depth = String(options.children_depth);
	if (options?.translations) params.translations = 'true';
	if (options?.lang) params.lang = options.lang;
	return params;
}

export async function getPage(route: string, options?: PageReadOptions): Promise<PageDetail> {
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	return api.get<PageDetail>(`/pages/${cleanRoute}`, pageReadParams(options));
}

/**
 * Load a page together with its ETag, for the editor to send back as
 * `If-Match` on save. The API hashes the page itself, so the value is the same
 * whatever the read asked to have added (translations, children, ...).
 */
export async function getPageWithEtag(route: string, options?: PageReadOptions): Promise<{ page: PageDetail; etag: string }> {
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	const { data, headers } = await api.requestWithHeaders<PageDetail>('GET', `/pages/${cleanRoute}`, {
		params: pageReadParams(options),
	});
	return { page: data, etag: extractEtag(headers) };
}

export async function createPage(body: CreatePageBody): Promise<PageDetail> {
	return api.post<PageDetail>('/pages', body);
}

/**
 * Mint a short-lived, route-scoped token that lets the front-end render this
 * page even when it is unpublished, so the editor's preview works for drafts
 * (getgrav/grav-plugin-admin2#100). The token is appended to the preview URL
 * alongside `admin_preview=1`; the API plugin validates it and force-publishes
 * only this one page for that request.
 *
 * `route` is the page the preview should actually load, and `anchor` the
 * fragment that scrolls to the part being previewed. Both differ from the
 * requested page only for a module, which has no page of its own and is drawn
 * inside its parent (getgrav/grav-plugin-admin2#170). The server resolves them
 * from the page tree, so the client never derives a parent route itself: with
 * `system.home.hide_in_urls` a route cannot be had by trimming a child's
 * (getgrav/grav-plugin-admin2#132).
 */
export async function getPagePreviewToken(
	route: string,
	lang?: string
): Promise<{ token: string; expires_in: number; route?: string; anchor?: string | null }> {
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	const path = lang ? `/pages/${cleanRoute}/preview-token?lang=${encodeURIComponent(lang)}` : `/pages/${cleanRoute}/preview-token`;
	return api.post<{ token: string; expires_in: number; route?: string; anchor?: string | null }>(
		path,
		{}
	);
}

/**
 * Save a page. With `etag` the API answers 409 when the page changed since the
 * ETag was read, instead of overwriting the other writer's changes. The
 * returned `etag` is the saved page's, or empty when the response carried none.
 */
export async function updatePage(route: string, body: UpdatePageBody, etag?: string, lang?: string): Promise<{ page: PageDetail; etag: string }> {
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	const path = lang ? `/pages/${cleanRoute}?${PAGE_ITSELF}&lang=${encodeURIComponent(lang)}` : `/pages/${cleanRoute}?${PAGE_ITSELF}`;
	const headers: Record<string, string> = {};
	if (etag) headers['If-Match'] = `"${etag}"`;
	const { data, headers: responseHeaders } = await api.requestWithHeaders<PageDetail>('PATCH', path, { body, headers });
	return { page: data, etag: extractEtag(responseHeaders) };
}

/**
 * Delete a page, or one language of it. Resolves `{ undo }` when a plugin
 * (a trash) attached a way to undo the delete, otherwise nothing (204).
 */
export async function deletePage(route: string, options?: { children?: boolean; lang?: string }): Promise<PageDeleteResult | undefined> {
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	const queryParts: string[] = [PAGE_ITSELF];
	if (options?.children !== undefined) queryParts.push(`children=${options.children}`);
	if (options?.lang) queryParts.push(`lang=${encodeURIComponent(options.lang)}`);
	const path = `/pages/${cleanRoute}?${queryParts.join('&')}`;
	return api.delete<PageDeleteResult | undefined>(path, undefined);
}

export async function movePage(route: string, body: { parent: string; slug?: string; order?: number | null }): Promise<PageDetail> {
	return (await movePageWithEtag(route, body)).page;
}

/** `movePage` plus the moved page's ETag, for the editor that keeps editing it. */
export async function movePageWithEtag(route: string, body: { parent: string; slug?: string; order?: number | null }): Promise<{ page: PageDetail; etag: string }> {
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	const { data, headers } = await api.requestWithHeaders<PageDetail>('POST', `/pages/${cleanRoute}/move`, { body });
	return { page: data, etag: extractEtag(headers) };
}

/** `published` writes the copy's own published state; left out, it keeps the source's. */
export async function copyPage(route: string, destination: string, options?: { published?: boolean }): Promise<PageDetail> {
	const cleanRoute = route.startsWith('/') ? route.slice(1) : route;
	return api.post<PageDetail>(`/pages/${cleanRoute}/copy`, { route: destination, ...options });
}

/**
 * High-level "Duplicate this page" — mirrors admin-classic's taskCopy(): walk
 * the parent's children to pick the next free `{slug}-N`, copy the folder,
 * then bump the trailing number in the title (or append ` 2`). Used by the
 * pages list/tree/columns hover actions and by the page editor's Copy button
 * so all four paths yield the same on-disk + frontmatter result.
 *
 * The copy starts unpublished, so an unfinished duplicate is never live
 * (getgrav/grav#4496).
 */
export async function duplicatePage(page: Pick<PageSummary, 'route' | 'raw_route' | 'slug' | 'title'>, lang?: string): Promise<PageDetail> {
	const sourceRoute = pageApiRoute(page);
	const parentRoute = sourceRoute === '/' ? '/' : (sourceRoute.substring(0, sourceRoute.lastIndexOf('/')) || '/');

	// Strip a trailing `-N` so `foo-3` duplicates to `foo-4`, not `foo-3-2`.
	const slugMatch = page.slug.match(/^(.*?)(?:-(\d+))?$/);
	const baseSlug = slugMatch?.[1] || page.slug;
	const startN = slugMatch?.[2] ? Number(slugMatch[2]) + 1 : 2;

	const siblings = await getChildren(parentRoute, 'order', 'asc', undefined, undefined, { summary: true });
	const existingSlugs = new Set(siblings.map((p) => p.slug));
	let n = startN;
	while (existingSlugs.has(`${baseSlug}-${n}`)) n++;
	const newSlug = `${baseSlug}-${n}`;
	const destination = parentRoute === '/' ? `/${newSlug}` : `${parentRoute}/${newSlug}`;

	const newPage = await copyPage(sourceRoute, destination, { published: false });

	// Increment a trailing number in the title (matches admin-classic). Title
	// bump is best-effort: a failure here still leaves the duplicated folder
	// in place, so the user just sees the source title until they edit it.
	const titleMatch = page.title.match(/^(.*?)(\d+)\s*$/);
	const newTitle = titleMatch ? `${titleMatch[1]}${Number(titleMatch[2]) + 1}` : `${page.title} 2`;
	try {
		await updatePage(newPage.route, { title: newTitle }, undefined, lang);
	} catch {
		/* non-fatal */
	}

	return newPage;
}

export interface ReorganizeOperation {
	route: string;
	parent?: string;
	position?: number;
}

export interface ReorganizeResult {
	route: string;
	slug: string;
	title: string;
	order: number | null;
	parent: string;
}

export async function reorganizePages(operations: ReorganizeOperation[]): Promise<ReorganizeResult[]> {
	return api.post<ReorganizeResult[]>('/pages/reorganize', { operations });
}
