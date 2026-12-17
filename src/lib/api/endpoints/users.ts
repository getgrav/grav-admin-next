import { api } from '../client';
import { base } from '$app/paths';
import { extractEtag } from '$lib/utils/etag';
import type { IconSpec } from '$lib/utils/icon-spec';
import type { PasskeyCreationOptionsJSON, PasskeyCredentialJSON, PasskeyStart } from '$lib/utils/webauthn';

/**
 * The built-in account fields the API always returns. A site can extend the
 * account blueprint (user/blueprints/user/account.yaml) with fields of its own
 * and the API returns those alongside these (admin2#138); they're read through
 * a cast rather than an index signature, so typos on the fields below still get
 * caught.
 */
export interface UserInfo {
	username: string;
	email: string | null;
	fullname: string | null;
	title: string | null;
	state: 'enabled' | 'disabled';
	access: Record<string, unknown>;
	groups: string[];
	/** Admin UI language, '' when the user hasn't picked one. */
	language: string;
	/** Preferred content editor, '' when the user hasn't picked one. */
	content_editor: string;
	avatar_url: string | null;
	/**
	 * A new address the account owner asked for that is still waiting for the
	 * link mailed to it to be opened (Login plugin 3.10.0 and API plugin 1.0.50
	 * or later). `email` keeps the old address until then. Only present while a
	 * change is waiting.
	 */
	email_pending?: string;
	twofa_enabled: boolean;
	twofa_secret: boolean;
	/**
	 * System capability flag — true if plugins.login.twofa_enabled is on
	 * globally, meaning per-user 2FA is actually enforced at login. Only
	 * set on single-user detail responses, not the list endpoint.
	 */
	twofa_global_enabled?: boolean;
	/**
	 * Whether the account has a password of its own. One created by a sign-in
	 * service may not, and then changing your own password needs no current
	 * one. Only on single-user responses (API plugin 1.0.58 or later).
	 */
	has_password?: boolean;
	/** How many passkeys the account holds (API plugin with passkey support). */
	passkeys?: number;
	created: string | null;
	modified: string | null;
	/**
	 * Plugin-owned scalar values for any custom columns declared via
	 * onApiUserListColumns (getgrav/grav-plugin-admin2#111). Keyed by a column's
	 * `field`; present only on the list endpoint, and only for users a plugin
	 * returned data for. Always scalars — the API strips anything else.
	 */
	extra?: Record<string, string | number | boolean | null>;
}

export interface UsersPage {
	users: UserInfo[];
	total: number;
	page: number;
	perPage: number;
	totalPages: number;
}

interface PaginatedUsersBody {
	data?: UserInfo[];
	meta?: { pagination?: { total?: number; page?: number; per_page?: number; total_pages?: number } };
}

export interface UserListFilters {
	/** Free-text search across username/email/fullname/title (server-side). */
	search?: string;
	/** Permission key — keeps users effectively granted it (incl. via group/super). */
	access?: string;
	/** Group name — keeps users belonging to that group. */
	group?: string;
	/**
	 * Active Users-tab id (see getUserFilters). Sent to the server as `filter`,
	 * which fires onApiUserListFilter so a plugin can narrow the listing before
	 * pagination. `all` (or empty) means the unfiltered list.
	 */
	filter?: string;
}

/**
 * A tab in the Users-list nav row. The built-in `all` tab is always returned
 * first; the rest come from plugins via the onApiUserListFilters event.
 */
export interface UserFilterTab {
	id: string;
	plugin: string;
	label: string;
	icon?: IconSpec;
	priority?: number;
	badge?: string | number | null;
	/** API path returning { count: N }, refreshed live (mirrors sidebar badges). */
	badgeEndpoint?: string;
}

/**
 * The Users-list filter policy: the tab row plus which tab the client lands on
 * with no `?filter` in the URL, and whether the built-in "All Users" tab is
 * present (a plugin can suppress it via showAll:false on onApiUserListFilters).
 */
export interface UserFilterPolicy {
	tabs: UserFilterTab[];
	defaultFilter: string;
	showAll: boolean;
}

/**
 * Fetch the filter policy for the Users list. Requires api.users.read; callers
 * without it should not render the tab row. Selecting a non-default tab adds its
 * id as the `filter` param on getUsers().
 *
 * Tolerates the pre-1.0.4 API shape (a bare tab array) so a newer admin2 still
 * works against an older API plugin.
 */
export async function getUserFilters(): Promise<UserFilterPolicy> {
	const res = await api.get<UserFilterPolicy | UserFilterTab[]>('/users/filters');
	if (Array.isArray(res)) {
		return { tabs: res, defaultFilter: 'all', showAll: true };
	}
	return {
		tabs: res.tabs ?? [],
		defaultFilter: res.defaultFilter ?? 'all',
		showAll: res.showAll ?? true,
	};
}

/**
 * A client-side renderer a plugin column may name. The server validates this
 * against the same whitelist, so an unknown value never reaches us — but we
 * default to 'text' anyway. No renderer function or HTML crosses the wire.
 */
export type ColumnFormatter = 'text' | 'link' | 'date' | 'datetime' | 'boolean' | 'number' | 'badge';

/**
 * A plugin-declared extra column for the Users list (onApiUserListColumns).
 * Admin owns the table; the plugin only describes the column. Per-user values
 * ride along inside each UserInfo.extra, keyed by `field`.
 */
export interface UserColumn {
	id: string;
	plugin: string;
	label: string;
	/** Key into each user's `extra` map. */
	field: string;
	formatter: ColumnFormatter;
	/** Optional label key for link formatter; falls back to `field`. */
	labelField?: string;
	/** Client-side sort, current page only (data is page-scoped). */
	sortable?: boolean;
	priority?: number;
}

/**
 * Fetch the plugin-declared column set for the Users list. Requires
 * api.users.read. Tolerates an API plugin that predates the columns contract
 * (404 / no `columns` key) by returning an empty list, so a newer admin2 still
 * works against an older API.
 */
export async function getUserColumns(): Promise<UserColumn[]> {
	try {
		const res = await api.get<{ columns?: UserColumn[] } | UserColumn[]>('/users/columns');
		if (Array.isArray(res)) return res;
		return res.columns ?? [];
	} catch {
		return [];
	}
}

/**
 * A plugin-declared per-user action button for the Users list
 * (onApiUserListRowActions, getgrav/grav-plugin-admin2#115). Admin owns the
 * table and the row identity; the plugin only describes the button. No HTML or
 * renderer function crosses the wire — the server strips anything but this
 * descriptor. Invoked via executeUserRowAction(), which re-authorizes the
 * action against the target username server-side.
 */
export interface UserRowAction {
	id: string;
	plugin: string;
	label: string;
	/** Font Awesome icon class (e.g. "fa-user-secret" or "user-secret"). */
	icon?: string;
	/** Verb the server passes back to the handler; opaque to the client. */
	action?: string;
	/** Optional confirmation prompt shown before the action runs. */
	confirm?: string;
	priority?: number;
	/** Show only for accounts with a password, or only for those without one. */
	when?: 'has_password' | 'no_password';
}

/** The fixed result shape returned by POST /users/{username}/row-action. */
export interface UserRowActionResult {
	status: 'success' | 'error';
	message?: string;
	/** Safe same-origin redirect the client opens in a new tab (server-validated). */
	url?: string;
}

/**
 * Fetch the plugin-declared row actions for the Users list. Requires
 * api.users.read. Tolerant of an API plugin that predates the row-actions
 * contract (404 / no `actions` key) by returning an empty list.
 */
export async function getUserRowActions(): Promise<UserRowAction[]> {
	try {
		const res = await api.get<{ actions?: UserRowAction[] } | UserRowAction[]>('/users/row-actions');
		if (Array.isArray(res)) return res;
		return res.actions ?? [];
	} catch {
		return [];
	}
}

/**
 * Execute a plugin-declared row action against one user. The server re-checks
 * the action's `authorize` and the plugin handler re-authorizes against the
 * target username, so this is safe even though the button's visibility was a
 * client-side hint.
 */
export async function executeUserRowAction(username: string, id: string): Promise<UserRowActionResult> {
	// The admin's own URL, so an action that emails a link (Send Password
	// Reset) can point it at this Admin2 rather than the site's front end.
	const body: Record<string, unknown> = { id };
	if (typeof window !== 'undefined') body.admin_base_url = window.location.origin + base;
	return api.post<UserRowActionResult>(`/users/${encodeURIComponent(username)}/row-action`, body);
}

/**
 * Get paginated list of users. Uses getFullBody to preserve pagination meta.
 *
 * Search and the access/group filters are applied server-side so they span the
 * whole account set, not just the loaded page.
 */
export async function getUsers(page = 1, perPage = 20, filters: UserListFilters = {}): Promise<UsersPage> {
	const params: Record<string, string> = {
		page: String(page),
		per_page: String(perPage),
	};
	if (filters.search) params.search = filters.search;
	if (filters.access) params.access = filters.access;
	if (filters.group) params.group = filters.group;
	if (filters.filter && filters.filter !== 'all') params.filter = filters.filter;

	const body = await api.getFullBody<PaginatedUsersBody>('/users', params);

	const users: UserInfo[] = body.data ?? [];
	const meta = body.meta?.pagination ?? {};

	return {
		users,
		total: meta.total ?? users.length,
		page: meta.page ?? page,
		perPage: meta.per_page ?? perPage,
		totalPages: meta.total_pages ?? 1,
	};
}

export async function getUser(username: string): Promise<{ user: UserInfo; etag: string }> {
	const { data, headers } = await api.requestRaw<UserInfo>('GET', `/users/${encodeURIComponent(username)}`);
	return {
		user: data,
		etag: extractEtag(headers),
	};
}

export async function createUser(data: {
	username: string;
	/** Optional: an account created without one is invited to choose it. */
	password?: string;
	email: string;
	fullname?: string;
	title?: string;
	state?: string;
	access?: Record<string, unknown>;
}): Promise<UserInfo> {
	return api.post<UserInfo>('/users', data);
}

export async function updateUser(
	username: string,
	data: Record<string, unknown>,
	etag?: string,
): Promise<{ user: UserInfo; etag: string; meta?: unknown }> {
	const headers: Record<string, string> = {};
	if (etag) headers['If-Match'] = `"${etag}"`;
	const result = await api.requestRaw<UserInfo>('PATCH', `/users/${encodeURIComponent(username)}`, {
		body: data,
		headers,
	});
	return {
		user: result.data,
		etag: extractEtag(result.headers),
		meta: result.meta,
	};
}

/**
 * Drop the caller's own waiting email change; the account keeps its current
 * address. Own account only. Goes through requestRaw so a rate limit answers
 * at once, instead of waiting out the retries `api.delete()` makes on a 429.
 */
export async function cancelEmailChange(
	username: string,
): Promise<{ user: UserInfo; etag: string; meta?: unknown }> {
	const result = await api.requestRaw<UserInfo>('DELETE', `/users/${encodeURIComponent(username)}/email-change`);
	return { user: result.data, etag: extractEtag(result.headers), meta: result.meta };
}

/** Mail the confirmation link for the caller's own waiting email change again. */
export async function resendEmailChange(
	username: string,
): Promise<{ user: UserInfo; etag: string; meta?: unknown }> {
	const result = await api.requestRaw<UserInfo>('POST', `/users/${encodeURIComponent(username)}/email-change/resend`);
	return { user: result.data, etag: extractEtag(result.headers), meta: result.meta };
}

export async function deleteUser(username: string): Promise<void> {
	await api.delete(`/users/${encodeURIComponent(username)}`);
}

export async function uploadAvatar(username: string, file: File): Promise<UserInfo> {
	return api.uploadFile<UserInfo>(`/users/${encodeURIComponent(username)}/avatar`, file, {
		fieldName: 'avatar',
	});
}

export async function deleteAvatar(username: string): Promise<UserInfo> {
	return api.delete<UserInfo>(`/users/${encodeURIComponent(username)}/avatar`);
}

export interface TwoFactorData {
	secret: string;
	qr_code: string;
}

/**
 * Make a new 2FA secret. Replacing your own while 2FA is on takes the current
 * `code` (API plugin 1.0.58 or later); the new secret switches 2FA off until a
 * code for it is verified.
 */
export async function generate2fa(username: string, code?: string): Promise<TwoFactorData> {
	return api.post<TwoFactorData>(`/users/${encodeURIComponent(username)}/2fa`, code ? { code } : undefined);
}

export async function enable2fa(username: string, code: string): Promise<{ twofa_enabled: true }> {
	return api.post<{ twofa_enabled: true }>(`/users/${encodeURIComponent(username)}/2fa/enable`, { code });
}

export async function disable2fa(username: string, code?: string): Promise<{ twofa_enabled: false }> {
	const body: Record<string, string> = {};
	if (code) body.code = code;
	return api.post<{ twofa_enabled: false }>(`/users/${encodeURIComponent(username)}/2fa/disable`, body);
}

// --- Passkeys ---

export interface PasskeyInfo {
	id: string;
	name: string;
	/** Unix seconds. */
	created: number | null;
	/** Unix seconds, or null when it hasn't signed in yet. */
	last_used: number | null;
	/** Kept in a password manager that syncs it across devices. */
	synced: boolean;
}

export interface PasskeyList {
	/** False when the site doesn't offer passkeys; hide the card then. */
	enabled: boolean;
	/**
	 * What changing your own passkeys asks for. 'unavailable': the account has
	 * neither a password nor 2FA, so it can't change its passkeys yet.
	 */
	proof: 'password' | 'code' | 'unavailable' | null;
	passkeys: PasskeyInfo[];
}

/** The proof for changing your own passkeys, as the request body wants it. */
export type PasskeyProof = { current_password: string } | { code: string } | Record<string, never>;

export async function getPasskeys(username: string): Promise<PasskeyList> {
	const data = await api.get<Partial<PasskeyList>>(`/users/${encodeURIComponent(username)}/passkeys`);
	return {
		enabled: data?.enabled === true,
		proof: data?.proof === 'password' || data?.proof === 'code' || data?.proof === 'unavailable' ? data.proof : null,
		passkeys: Array.isArray(data?.passkeys) ? data.passkeys : [],
	};
}

/*
 * The calls below go through requestRaw so a 429 (too many wrong passwords)
 * comes straight back to the card instead of being retried.
 */

/** Start adding a passkey to your own account. Wrong proof answers 422. */
export async function startAddPasskey(
	username: string,
	proof: PasskeyProof,
): Promise<PasskeyStart<PasskeyCreationOptionsJSON>> {
	const { data } = await api.requestRaw<PasskeyStart<PasskeyCreationOptionsJSON>>(
		'POST',
		`/users/${encodeURIComponent(username)}/passkeys/options`,
		{ body: proof },
	);
	return data;
}

/** Finish adding it: the browser's answer with the ticket from startAddPasskey(). */
export async function finishAddPasskey(
	username: string,
	ticket: string,
	credential: PasskeyCredentialJSON,
): Promise<PasskeyInfo> {
	const { data } = await api.requestRaw<PasskeyInfo>('POST', `/users/${encodeURIComponent(username)}/passkeys`, {
		body: { ticket, credential },
	});
	return data;
}

/** Rename one of your own passkeys. */
export async function renamePasskey(username: string, id: string, name: string): Promise<{ id: string; name: string }> {
	const { data } = await api.requestRaw<{ id: string; name: string }>(
		'PATCH',
		`/users/${encodeURIComponent(username)}/passkeys/${encodeURIComponent(id)}`,
		{ body: { name } },
	);
	return data;
}

/**
 * Remove a passkey. Your own takes the same proof as adding one; someone
 * else's (a lost device) takes api.users.write and no proof.
 */
export async function removePasskey(username: string, id: string, proof: PasskeyProof = {}): Promise<void> {
	await api.requestRaw('DELETE', `/users/${encodeURIComponent(username)}/passkeys/${encodeURIComponent(id)}`, { body: proof });
}

// --- API Keys ---

export interface ApiKeyInfo {
	id: string;
	name: string;
	prefix: string;
	scopes: string[] | Record<string, unknown>;
	active: boolean;
	created: number | null;
	last_used: number | null;
	expires: number | null;
}

export interface ApiKeyCreated extends ApiKeyInfo {
	api_key: string;
}

export async function getApiKeys(username: string): Promise<ApiKeyInfo[]> {
	return api.get<ApiKeyInfo[]>(`/users/${encodeURIComponent(username)}/api-keys`);
}

export async function createApiKey(
	username: string,
	name: string,
	expiryDays?: number,
): Promise<ApiKeyCreated> {
	const body: Record<string, unknown> = { name };
	if (expiryDays && expiryDays > 0) body.expiry_days = expiryDays;
	return api.post<ApiKeyCreated>(`/users/${encodeURIComponent(username)}/api-keys`, body);
}

export async function deleteApiKey(username: string, keyId: string): Promise<void> {
	await api.delete(`/users/${encodeURIComponent(username)}/api-keys/${keyId}`);
}
