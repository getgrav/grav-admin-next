import { api, unexpectedResponse } from '../client';
import {
	readRestoreResult,
	readTrashDetail,
	readTrashItem,
	readTrashSettings,
	type TrashDetail,
	type TrashItem,
	type TrashRestoreResult,
	type TrashSettings,
} from '$lib/utils/flex-trash';

/**
 * The trash of a Flex directory (Flex Objects 2.0, directories with `trash`
 * on). Every route answers 404 on servers without it, so callers only use
 * these after `metadata.trash.enabled` said the directory has one.
 */

export interface TrashPage {
	items: TrashItem[];
	total: number;
	page: number;
	perPage: number;
	totalPages: number;
	/** The directory's trash settings, as of this answer. */
	settings: TrashSettings | null;
}

interface TrashListBody {
	data?: unknown[];
	meta?: {
		pagination?: { total?: number; page?: number; per_page?: number; total_pages?: number };
		trash?: unknown;
	};
}

function path(type: string, id?: string): string {
	return `/flex-objects/${encodeURIComponent(type)}/trash${id ? `/${encodeURIComponent(id)}` : ''}`;
}

export async function listTrash(type: string, options: { page?: number; perPage?: number; search?: string } = {}): Promise<TrashPage> {
	const params: Record<string, string> = {};
	if (options.page) params.page = String(options.page);
	if (options.perPage) params.per_page = String(options.perPage);
	if (options.search) params.search = options.search;
	const body = await api.getFullBody<TrashListBody>(path(type), params);
	const items = (body.data ?? []).map(readTrashItem).filter((i): i is TrashItem => i !== null);
	const meta = body.meta?.pagination ?? {};
	return {
		items,
		total: meta.total ?? items.length,
		page: meta.page ?? options.page ?? 1,
		perPage: meta.per_page ?? options.perPage ?? 20,
		totalPages: meta.total_pages ?? 1,
		settings: readTrashSettings(body.meta?.trash),
	};
}

export async function getTrashEntry(type: string, id: string): Promise<TrashDetail> {
	const raw = await api.get<unknown>(path(type, id));
	const detail = readTrashDetail(raw);
	if (!detail) throw unexpectedResponse(raw, 'GET', path(type, id), 'a trash entry');
	return detail;
}

/** Restore an entry's whole batch (`batch`, the default) or only the entry. */
export async function restoreTrash(type: string, id: string, scope: 'batch' | 'entry' = 'batch'): Promise<TrashRestoreResult> {
	return readRestoreResult(await api.post<unknown>(`${path(type, id)}/restore`, { scope }));
}

/** Purge an entry's whole batch for good; answers how many entries went. */
export async function purgeTrash(type: string, id: string): Promise<number> {
	const data = await api.delete<{ purged?: number }>(path(type, id));
	return data?.purged ?? 0;
}

/** Empty the directory's trash; answers how many entries went. */
export async function emptyTrash(type: string): Promise<number> {
	const data = await api.delete<{ purged?: number }>(path(type));
	return data?.purged ?? 0;
}
