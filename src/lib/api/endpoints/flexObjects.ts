import { api, ApiRequestError } from '../client';
import { extractEtag } from '$lib/utils/etag';
import type { BlueprintSchema } from './blueprints';
import type { FlexFilterKind } from '$lib/utils/flex-list';
import { mediaFailedNames } from '$lib/utils/draft-upload';
import { normalizeReferences, type FlexReferences } from '$lib/utils/flex-relations';
import { keptCache } from '$lib/utils/kept-cache';
import { invalidations } from '$lib/stores/invalidation.svelte';

// --- Directory config types ---

export interface FlexListFieldConfig {
	field?: { type: string; label?: string; format?: string };
	width?: number;
	link?: string;
	/** Image preview width for media columns, as a percentage of the column (`50%`). */
	thumb_size?: string | number;
}

export interface FlexListOptions {
	/** Initial page size for the list (overridden by an explicit per_page query). */
	per_page?: number;
	/** Initial sort applied when the user has not chosen a column. */
	order?: { by?: string; dir?: 'asc' | 'desc' };
}

export interface FlexListConfig {
	title?: string;
	fields: Record<string, FlexListFieldConfig>;
	options?: FlexListOptions;
	detail?: FlexDetailConfig;
}

export interface FlexEditConfig {
	title?: { template?: string };
}

/** How the Admin2 filter bar filters a field (Flex Objects 2.0). `null` = not filterable. */
export type { FlexFilterKind };

/** One data field of a directory, flattened in form order (Flex Objects 2.0 metadata). */
export interface FlexFieldInfo {
	/** Dotted name for nested fields, e.g. `address.city`. */
	name: string;
	label: string;
	type: string;
	options?: Record<string, string>;
	filter: FlexFilterKind | null;
	/** Whether the field is one of the directory's configured list columns. */
	list: boolean;
	/** Whether the current user may pick this field as a list column; absent on servers that don't say. */
	selectable?: boolean;
	sortable: boolean;
	/** Holds several values (multi-select, checkboxes); not in the 2.0 contract, honoured when sent. */
	multiple?: boolean;
	/** A relation field's target directory and whether it holds a list of keys (Flex Objects 2.0 relations). */
	relation?: { to: string; multiple: boolean };
	/** The field's values are kept in the directory index (relation fields and `index: true`). */
	index?: boolean;
}

/** What the signed-in user may do in a directory (Flex Objects 2.0). */
export interface FlexCan {
	list: boolean;
	read: boolean;
	create: boolean;
	update: boolean;
	delete: boolean;
	export: boolean;
}

export interface FlexDoctorItem {
	level: 'error' | 'warning' | 'info';
	message: string;
	hint?: string;
}

/**
 * Normalised export settings (Flex Objects 2.0). Older servers send the raw
 * `admin.export` config instead, with no `formats` list.
 */
export interface FlexExportInfo {
	enabled?: boolean;
	formats?: FlexExportFormat[];
	[key: string]: unknown;
}

export type FlexExportFormat = 'csv' | 'json' | 'yaml';

export interface FlexDirectoryInfo {
	type: string;
	title: string;
	description?: string;
	icon?: string;
	list: FlexListConfig;
	edit?: FlexEditConfig;
	search?: { fields?: string[]; options?: Record<string, unknown> };
	/** Maps list field names to their blueprint form field type (e.g., { website: 'url', published: 'toggle' }) */
	field_types?: Record<string, string>;
	/** Maps select/checkbox/radio list fields to their value→label option map, so cells can show labels instead of raw keys. */
	field_options?: Record<string, Record<string, string>>;
	export?: FlexExportInfo;
	// --- Flex Objects 2.0 additions; absent on 1.4.x, so always feature-detect. ---
	/** Every data field, flattened (metadata endpoint only). */
	fields?: FlexFieldInfo[];
	can?: FlexCan;
	media?: { per_object: boolean };
	/** Lint results: a list on the metadata endpoint (super admins only, else empty). */
	doctor?: FlexDoctorItem[] | FlexDoctorCounts;
	/** Object count (directory list only). */
	count?: number;
	/** Unix seconds of the newest change, or null (directory list only). */
	updated?: number | null;
	enabled?: boolean;
	blueprint?: string;
	/**
	 * Relations to and from this directory (Flex Objects 2.0 relations, metadata
	 * endpoint only). Raw from the server: read it with `normalizeRelations()`.
	 */
	relations?: unknown;
	/**
	 * The directory's trash (Flex Objects 2.0, metadata endpoint only):
	 * `{ enabled, days, count? }`. Raw from the server: read it with
	 * `readTrashSettings()`.
	 */
	trash?: unknown;
}

export interface FlexDoctorCounts {
	errors: number;
	warnings: number;
	/** Notes never count toward the badge; sent by newer servers only. */
	info?: number;
}

/**
 * A blueprint that is installed but not enabled, returned by
 * `GET /flex-objects?include=available` to users who may edit the
 * flex-objects plugin settings (Flex Objects 2.0).
 */
export interface FlexAvailableDirectory {
	type: string;
	title: string;
	description?: string;
	icon?: string;
	blueprint: string;
	enabled: false;
}

/** One row of the collections overview: an enabled directory or an available blueprint. */
export type FlexOverviewEntry = FlexDirectoryInfo | FlexAvailableDirectory;

export interface FlexDetailConfig {
	enabled: boolean;
	label?: string;
	title?: string;
	icon?: string;
	limit?: number;
	actions?: boolean;
	can_edit?: boolean;
	can_delete?: boolean;
	relation: {
		type: string;
		local_key: string;
		foreign_key: string;
		sort?: { by?: string; dir?: 'asc' | 'desc' };
	};
	fields: Record<string, FlexListFieldConfig>;
	field_types?: Record<string, string>;
	field_options?: Record<string, Record<string, string>>;
}

// --- Object types ---

/**
 * Read-only metadata the API returns under the reserved `__meta` key: the
 * identifier used in code/templates plus where the object lives on disk.
 * Never sent back on save (stripped in the edit view).
 */
export interface FlexObjectMeta {
	type: string;
	key: string;
	storageKey: string;
	storagePath?: string;
}

/**
 * List preview of a media column (file, avatar, pagemedia, filepicker),
 * returned under the reserved `__media` key: the field's first image (or
 * first file when it holds no image) and how many files it holds.
 */
export interface FlexMediaPreview {
	name: string;
	url: string;
	thumbnail_url: string | null;
	image: boolean;
	count: number;
}

export type FlexObject = Record<string, unknown> & {
	key: string;
	/** The object's display label (Flex Objects 2.0 relations). */
	__label?: string;
	/** Related object stubs per relation field (Flex Objects 2.0 relations); read with `normalizeRelated()`. */
	__related?: unknown;
	__meta?: FlexObjectMeta;
	__media?: Record<string, FlexMediaPreview>;
	__detail?: {
		type: string;
		title?: string;
		label?: string;
		filter?: Record<string, string | number | boolean>;
		limit?: number;
		sort?: { by?: string; dir?: 'asc' | 'desc' };
		actions?: boolean;
		can_edit?: boolean;
		can_delete?: boolean;
	};
};

export interface FlexObjectsPage {
	objects: FlexObject[];
	total: number;
	page: number;
	perPage: number;
	totalPages: number;
}

// --- API functions ---

export async function getDirectories(): Promise<FlexDirectoryInfo[]> {
	return api.get<FlexDirectoryInfo[]>('/flex-objects');
}

/**
 * Enabled directories plus, for users who may change the flex-objects
 * settings, the blueprints that are installed but switched off. A 1.4.x
 * server ignores `include` and returns only the enabled ones.
 */
export async function getDirectoriesOverview(): Promise<FlexOverviewEntry[]> {
	return api.get<FlexOverviewEntry[]>('/flex-objects', { include: 'available' });
}

export async function getDirectoryMetadata(type: string): Promise<FlexDirectoryInfo> {
	return api.get<FlexDirectoryInfo>(`/flex-objects/${type}/metadata`);
}

interface PaginatedFlexBody {
	data?: FlexObject[];
	meta?: {
		pagination?: {
			total?: number;
			page?: number;
			per_page?: number;
			total_pages?: number;
		};
	};
}

export async function getObjects(
	type: string,
	options: {
		page?: number;
		perPage?: number;
		search?: string;
		sort?: string;
		order?: 'asc' | 'desc';
		filters?: Record<string, string | number | boolean | null | undefined>;
		/** Ready-made `filters[...]` query params (Flex Objects 2.0 operators). */
		filterParams?: Record<string, string>;
		/** Data field names to return as columns (`fields=a,b,c`, Flex Objects 2.0); 1.4.x ignores it. */
		fields?: string[];
		/** Only these objects (`keys=a,b,c`). */
		keys?: string[];
	} = {},
): Promise<FlexObjectsPage> {
	const params: Record<string, string> = {};
	if (options.page) params.page = String(options.page);
	if (options.perPage) params.per_page = String(options.perPage);
	if (options.search) params.search = options.search;
	if (options.sort) params.sort = options.sort;
	if (options.order) params.order = options.order;
	if (options.filters) {
		for (const [field, value] of Object.entries(options.filters)) {
			if (value === null || value === undefined) continue;
			params[`filters[${field}]`] = String(value);
		}
	}
	if (options.filterParams) Object.assign(params, options.filterParams);
	if (options.fields?.length) params.fields = options.fields.join(',');
	if (options.keys?.length) params.keys = options.keys.join(',');

	const body = await api.getFullBody<PaginatedFlexBody>(
		`/flex-objects/${type}`,
		params,
	);

	const objects: FlexObject[] = body.data ?? [];
	const meta = body.meta?.pagination ?? {};

	return {
		objects,
		total: meta.total ?? objects.length,
		page: meta.page ?? (options.page ?? 1),
		perPage: meta.per_page ?? (options.perPage ?? 20),
		totalPages: meta.total_pages ?? 1,
	};
}

export async function getObject(
	type: string,
	key: string,
): Promise<{ object: FlexObject; etag: string }> {
	const { data, headers } = await api.requestRaw<FlexObject>(
		'GET',
		`/flex-objects/${type}/${key}`,
	);
	return {
		object: data,
		etag: extractEtag(headers),
	};
}

/**
 * Create an object. `mediaFailed` lists draft files the server couldn't move to
 * the new object (the object is still created and the draft kept); it is empty
 * on servers that don't report it.
 */
export async function createObject(
	type: string,
	data: Record<string, unknown>,
): Promise<{ object: FlexObject; mediaFailed: string[] }> {
	const result = await api.requestRaw<FlexObject>('POST', `/flex-objects/${type}`, { body: data });
	return { object: result.data, mediaFailed: mediaFailedNames(result.meta) };
}

export async function updateObject(
	type: string,
	key: string,
	data: Record<string, unknown>,
	etag?: string,
): Promise<{ object: FlexObject; etag: string }> {
	const headers: Record<string, string> = {};
	if (etag) headers['If-Match'] = `"${etag}"`;
	const result = await api.requestRaw<FlexObject>(
		'PATCH',
		`/flex-objects/${type}/${key}`,
		{ body: data, headers },
	);
	return {
		object: result.data,
		etag: extractEtag(result.headers),
	};
}

/**
 * Remove a file uploaded to a create-screen draft (Flex Objects 2.0), so it
 * doesn't move to the new object. A file the draft no longer has (404) is fine.
 */
export async function deleteDraftMedia(type: string, draft: string, filename: string): Promise<void> {
	try {
		await api.delete(`/flex-objects/${type}/drafts/${draft}/media/${encodeURIComponent(filename)}`);
	} catch (err) {
		if (err instanceof ApiRequestError && err.status === 404) return;
		throw err;
	}
}

/**
 * Delete an object. In a directory with a trash (Flex Objects 2.0) it moves to
 * the trash, and the answer is the trash entry that restores it (with
 * everything the delete cascaded to); `permanent` skips the trash. `null`
 * when nothing went to a trash, which is always the case on older servers.
 */
export async function deleteObject(type: string, key: string, options: { permanent?: boolean } = {}): Promise<string | null> {
	const { headers } = await api.requestWithHeaders<unknown>('DELETE', `/flex-objects/${type}/${key}`, {
		params: options.permanent ? { permanent: '1' } : undefined,
	});
	return headers.get('X-Flex-Trash-Entry') || null;
}

/**
 * What deleting an object would change through relations (Flex Objects 2.0):
 * what blocks it, what it also deletes, what it clears. `null` from a server
 * without relations (the route doesn't exist there) or when the answer isn't
 * one, so the caller falls back to the plain confirmation.
 */
export async function getReferences(type: string, key: string): Promise<FlexReferences | null> {
	try {
		const body = await api.getFullBody<unknown>(`/flex-objects/${type}/${encodeURIComponent(key)}/references`);
		return normalizeReferences(body);
	} catch (err) {
		if (err instanceof ApiRequestError && [403, 404, 405].includes(err.status)) return null;
		throw err;
	}
}

/**
 * Directory metadata kept for a short while, for relation pickers that need
 * to know whether the user may browse a target directory, and for delete
 * confirmations that need its trash settings. A failure (no access, unknown
 * type) answers `null` and is not kept. Kept per account and server, and
 * forgotten when a collection's blueprint or the plugins change.
 */
const metadataCache = keptCache<FlexDirectoryInfo>();
for (const pattern of ['flex-objects:*:builder', 'flex-objects:*:metadata', 'plugins:*', 'config:*']) {
	invalidations.subscribe(pattern, () => metadataCache.clear());
}

export function getDirectoryMetadataCached(type: string, maxAgeMs = 60_000): Promise<FlexDirectoryInfo | null> {
	return metadataCache.get(`${api.cacheScope()}|${type}`, () => getDirectoryMetadata(type), maxAgeMs).catch(() => null);
}

export async function getFlexBlueprint(type: string): Promise<BlueprintSchema> {
	return api.get<BlueprintSchema>(`/blueprints/flex-objects/${type}`);
}

export interface FlexBatchResult {
	/** A key a relation blocks carries `code: 'flex_restricted'` and its `blockers` (Flex Objects 2.0 relations). */
	results: { key: string; ok: boolean; error?: string; code?: string; blockers?: unknown; trash?: string }[];
	ok: number;
	failed: number;
}

/**
 * Delete or update many objects in one request (Flex Objects 2.0). The server
 * answers 200 even when some keys fail, with a result per key.
 */
export async function batchObjects(
	type: string,
	action: 'delete' | 'update',
	keys: string[],
	data?: Record<string, unknown>,
	options: { permanent?: boolean } = {},
): Promise<FlexBatchResult> {
	const body: Record<string, unknown> = { action, keys };
	if (data) body.data = data;
	// Deletes skip the trash with `permanent: true`; each deleted key's result carries its `trash` entry otherwise.
	if (options.permanent) body.permanent = true;
	return api.post<FlexBatchResult>(`/flex-objects/${type}/batch`, body);
}

/**
 * Download an export of a flex directory. With no options this is the whole
 * directory as YAML, which is all a 1.4.x server offers. On Flex Objects 2.0
 * `params` carries the list's format, search, filters, sort and selected keys
 * so the file matches what's on screen.
 */
export async function exportObjects(
	type: string,
	params: Record<string, string> = {},
): Promise<{ blob: Blob; filename: string }> {
	const query = new URLSearchParams(params).toString();
	const { blob, headers } = await api.fetchBlob(`/flex-objects/${type}/export${query ? `?${query}` : ''}`);
	const disposition = headers.get('content-disposition') ?? '';
	const match = disposition.match(/filename="?([^"]+)"?/);
	const ext = params.format ?? 'yaml';
	const filename = match?.[1] ?? `${type}-export.${ext}`;
	return { blob, filename };
}
