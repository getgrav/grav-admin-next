import { api, ApiRequestError } from '../client';
import type { FlexOverviewEntry } from './flexObjects';
import { keptCache } from '$lib/utils/kept-cache';
import { invalidations } from '$lib/stores/invalidation.svelte';

/**
 * The collection builder (Flex Objects 2.0, super admins only): reads, previews,
 * saves and creates flat, short-form blueprints in user/blueprints/flex-objects/.
 * Only offered when `GET /flex-objects` lists `builder` in `meta.features`.
 */

/** A list hint: not listed, a plain column, or a column that opens the item. `null`: kept as written. */
export type BuilderListHint = false | 'column' | 'link' | null;

export type BuilderOnDelete = 'restrict' | 'nullify' | 'cascade';

export interface BuilderRelation {
	to: string;
	multiple: boolean;
	on_delete: BuilderOnDelete | string;
	/** The reverse list's name; `false` hides it, `null` uses the default name. */
	inverse: string | false | null;
}

export interface BuilderOption {
	value: string;
	label: string;
}

/**
 * One field of the model. A setting the builder can't represent comes back as
 * `null` and stays in `extra` under its own name, written back as read.
 */
export interface BuilderField {
	name: string;
	type: string;
	label: string | null;
	required: boolean | null;
	default: string | number | boolean | null;
	help: string | null;
	placeholder: string | null;
	options: BuilderOption[] | null;
	list: BuilderListHint;
	search: boolean | null;
	filter: boolean | null;
	index: boolean | null;
	relation: BuilderRelation | null;
	/**
	 * One value per language (Flex Objects 2 Phase 5B). Present only from a
	 * server whose palette lists `translate` in the type's `props`.
	 */
	translate?: boolean | null;
	/** A field type outside the palette: moved and removed, never edited. */
	locked: boolean;
	extra: Record<string, unknown>;
}

export interface BuilderTrash {
	enabled: boolean;
	days: number;
}

export interface BuilderModel {
	type: string;
	title: string | null;
	description: string | null;
	icon: string | null;
	label: string | null;
	export: boolean | null;
	trash: BuilderTrash | null;
	storage: string | null;
	/**
	 * The language the base data is written in, for a collection with
	 * translatable fields (Flex Objects 2 Phase 5B): written as the top-level
	 * `translate: { source }`. Absent from older servers.
	 */
	translate?: BuilderTranslate | null;
	fields: BuilderField[];
	extra: Record<string, unknown>;
}

export interface BuilderTranslate {
	source: string | null;
}

export interface BuilderPaletteType {
	type: string;
	/** Settings the builder edits for this type. */
	props: string[];
	/** Offered only when every object keeps its own media folder. */
	media: boolean;
}

export interface BuilderPalette {
	types: BuilderPaletteType[];
	/** Collections a relation may point at. */
	directories: { type: string; title: string }[];
	storages: string[];
	on_delete: string[];
	type_pattern: string;
	name_pattern: string;
	reserved_names: string[];
	defaults: BuilderModel;
}

/** Why the builder won't edit a blueprint. */
export type BuilderRefusal = 'builtin' | 'not_user_blueprint' | 'unreadable' | 'full_form' | 'layout' | string;

export interface BuilderNote {
	code: string;
	message: string;
	storage?: string;
	command?: string;
}

export interface BuilderLoad {
	type: string;
	blueprint: string;
	enabled: boolean;
	editable: boolean;
	reason: BuilderRefusal | null;
	model: BuilderModel | null;
	yaml: string | null;
	hash: string | null;
	media: boolean;
	notes: BuilderNote[];
}

export interface BuilderProblem {
	level: 'error' | 'warning' | 'info' | string;
	message: string;
	hint?: string;
	code?: string;
	field?: string;
}

export interface BuilderWarning {
	code: string;
	message: string;
	field?: string;
}

export interface BuilderPreview {
	yaml_old: string;
	yaml_new: string;
	doctor: BuilderProblem[];
	warnings: BuilderWarning[];
	model: BuilderModel;
	hash: string | null;
}

export type BuilderSaved = BuilderLoad & { warnings?: BuilderWarning[] };

/** Per-directory builder status on `GET /flex-objects` (super admins). */
export interface BuilderStatus {
	editable: boolean;
	reason: BuilderRefusal | null;
}

export async function getBuilderPalette(): Promise<BuilderPalette> {
	return api.get<BuilderPalette>('/flex-objects/builder/palette');
}

export async function getBuilder(type: string): Promise<BuilderLoad> {
	return api.get<BuilderLoad>(`/flex-objects/${encodeURIComponent(type)}/builder`);
}

export async function previewBuilder(type: string, model: BuilderModel, isNew: boolean): Promise<BuilderPreview> {
	return api.post<BuilderPreview>('/flex-objects/builder/preview', { type, model, new: isNew });
}

export async function saveBuilder(type: string, model: BuilderModel, hash: string): Promise<BuilderSaved> {
	return api.put<BuilderSaved>(`/flex-objects/${encodeURIComponent(type)}/builder`, { model, hash });
}

export async function createCollection(model: BuilderModel, enable: boolean): Promise<BuilderSaved> {
	return api.post<BuilderSaved>('/flex-objects/builder', { model, enable });
}

/** The extra fields of a refused builder request (problem+json). */
export interface BuilderErrorInfo {
	status: number;
	code: string;
	detail: string;
	reason?: string;
	hash?: string;
	doctor: BuilderProblem[];
	warnings: BuilderWarning[];
}

export function readBuilderError(err: unknown): BuilderErrorInfo | null {
	if (!(err instanceof ApiRequestError)) return null;
	const body = err.error as unknown as Record<string, unknown>;
	return {
		status: err.status,
		code: typeof body.code === 'string' ? body.code : '',
		detail: typeof body.detail === 'string' ? body.detail : err.message,
		reason: typeof body.reason === 'string' ? body.reason : undefined,
		hash: typeof body.hash === 'string' ? body.hash : undefined,
		doctor: Array.isArray(body.doctor) ? (body.doctor as BuilderProblem[]) : [],
		warnings: Array.isArray(body.warnings) ? (body.warnings as BuilderWarning[]) : [],
	};
}

/** What `GET /flex-objects` says about the builder: whether it's offered, and each directory's status. */
export interface CollectionsOverview {
	entries: (FlexOverviewEntry & { builder?: BuilderStatus })[];
	features: string[];
}

/**
 * The collections overview with the server's feature list. A 1.4.x or Phase 2
 * server sends no `meta.features`, so the builder never shows there.
 */
export async function getCollectionsOverview(includeAvailable = true): Promise<CollectionsOverview> {
	const body = await api.getFullBody<{ data?: unknown; meta?: { features?: unknown } }>(
		'/flex-objects',
		includeAvailable ? { include: 'available' } : undefined,
	);
	const entries = Array.isArray(body?.data) ? (body.data as CollectionsOverview['entries']) : [];
	const features = Array.isArray(body?.meta?.features) ? body.meta.features.filter((f): f is string => typeof f === 'string') : [];
	return { entries, features };
}

/** The overview kept briefly, per account and server; a failed load is not kept. */
const statusCache = keptCache<CollectionsOverview>();
for (const pattern of ['flex-objects:*:builder', 'flex-objects:*:create', 'plugins:*', 'config:*']) {
	invalidations.subscribe(pattern, () => statusCache.clear());
}

function keptOverview(maxAgeMs = 30_000): Promise<CollectionsOverview | null> {
	return statusCache.get(api.cacheScope(), () => getCollectionsOverview(true), maxAgeMs).catch(() => null);
}

/**
 * A directory's builder status for the list toolbar, from a briefly kept copy
 * of the overview. `null` when the server doesn't offer the builder to this
 * user, or the answer isn't one.
 */
export async function getBuilderStatus(type: string, maxAgeMs = 30_000): Promise<BuilderStatus | null> {
	const overview = await keptOverview(maxAgeMs);
	if (!overview || !overview.features.includes('builder')) return null;
	const entry = overview.entries.find((e) => e.type === type);
	return entry?.builder ?? null;
}

/** A collection's title from the same kept overview, for pages that have no model to read it from. */
export async function getCollectionTitle(type: string): Promise<string | null> {
	const overview = await keptOverview();
	return overview?.entries.find((e) => e.type === type)?.title ?? null;
}

/** Forget the kept overview, after the builder changed a collection. */
export function forgetBuilderStatus(): void {
	statusCache.clear();
}
