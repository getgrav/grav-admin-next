import { untrack } from 'svelte';
import { auth, decodeJwtExp } from '$lib/stores/auth.svelte';
import { authSession, type PendingRequest } from '$lib/stores/auth-session.svelte';
import { invalidations } from '$lib/stores/invalidation.svelte';
import { debug, parseServerTiming } from '$lib/stores/debug.svelte';
import { i18n } from '$lib/stores/i18n.svelte';
import { errorText } from '$lib/utils/api-error-body';
import {
	OVERRIDABLE_METHODS,
	SERVER_PAGE_CODE,
	isMethodRefusal,
	isServerPageRejection,
} from '$lib/utils/server-page-error';

import type { ToastHint } from '$lib/utils/toast-hint';

/** One per-field validation failure, as emitted by the API's 422 response. */
export interface ValidationFieldError {
	/** Blueprint leaf path, e.g. `pages.dateformat.long`. */
	field: string;
	message: string;
}

export interface ApiError {
	status: number;
	title: string;
	detail: string;
	/** Stable machine-readable code, when the server supplies one (e.g. `demo_mode_write_blocked`). */
	code?: string;
	errors?: ValidationFieldError[];
	/** Optional plugin-supplied toast override (message/duration/dismissible). */
	toast?: ToastHint;
}

/** Server error code for a write blocked by demo mode (see grav-plugin-api DemoModeException). */
const DEMO_BLOCKED_CODE = 'demo_mode_write_blocked';

/**
 * Normalize a non-OK response body into an ApiError, special-casing the demo
 * write-block so it surfaces as a friendly, localized toast instead of the raw
 * server string. Matches on the stable `code`, not the (localizable) title.
 */
function buildApiError(body: unknown, response: Response): ApiError {
	const error: ApiError = {
		status: response.status,
		...(body && typeof body === 'object' && !Array.isArray(body) ? (body as Partial<ApiError>) : {}),
		...errorText(body, response.status, response.statusText),
	};
	if (response.status === 403 && error.code === DEMO_BLOCKED_CODE) {
		error.detail = i18n.t('ADMIN_NEXT.TOASTS.DEMO_MODE_BLOCKED');
		error.toast = { message: error.detail, type: 'warning' };
	}
	return error;
}

/**
 * The explanation for a 4xx page the web server or a firewall in front of it
 * wrote instead of the API (getgrav/grav#4362), for callers that see the raw
 * response themselves, such as Uppy's XHR uploads.
 */
export function serverPageMessage(status: number): string {
	return i18n.t('ADMIN_NEXT.API_CLIENT.SERVER_PAGE_DETAIL', { status });
}

export class ApiRequestError extends Error {
	constructor(
		public readonly error: ApiError,
		public readonly response: Response
	) {
		super(ApiRequestError.composeMessage(error));
		this.name = 'ApiRequestError';
	}

	/**
	 * Build the human-facing message. A 422 blueprint-validation failure carries
	 * a generic `detail` ("The submitted data did not pass blueprint validation")
	 * plus a per-field `errors[]` array that names the actual cause. Surfacing
	 * only `detail` left a save failure undebuggable — it said validation failed
	 * without saying what or why. When field errors are present, show those
	 * instead so the cause is visible (getgrav/grav#4178).
	 */
	private static composeMessage(error: ApiError): string {
		const parts = (error.errors ?? [])
			.map((e) => e.message?.trim() || e.field)
			.filter(Boolean);
		if (parts.length > 0) {
			return parts.join('; ');
		}
		return error.detail || error.title;
	}

	get status() {
		return this.error.status;
	}
}

/**
 * Codes the client assigns itself when a response arrived but can't be used,
 * so callers (and the console) can tell them apart from an HTTP error (a
 * non-2xx status) and a network error (status 0).
 */
export const INVALID_JSON_CODE = 'invalid_json_response';
export const UNEXPECTED_RESPONSE_CODE = 'unexpected_response_type';

/** How much of an unusable body to log from each end. */
const BODY_SNIPPET_CHARS = 200;

/** The API's JSON envelope. Some endpoints return a bare value instead. */
interface ApiEnvelope {
	data?: unknown;
	meta?: unknown;
}

/** The same explanation as an error, for a reply the API didn't write. */
function serverPageError(status: number): ApiError {
	return {
		status,
		title: i18n.t('ADMIN_NEXT.API_CLIENT.SERVER_PAGE_TITLE'),
		detail: serverPageMessage(status),
		code: SERVER_PAGE_CODE,
	};
}

/**
 * Read a response body as JSON. An empty body reads as `null`, as before.
 *
 * A body that isn't valid JSON used to be swallowed into `null` as well, so a
 * 200 whose JSON was followed by a PHP fatal-error block (or preceded by a
 * stray warning) *resolved* with `null`. Callers then crashed on the null
 * somewhere downstream and left their spinners running with no error shown
 * (getgrav/grav-plugin-admin2#173). Now the body is logged, head and tail,
 * because the stray output can sit at either end, and a 2xx rejects with an
 * INVALID_JSON_CODE error. A non-2xx 4xx page that isn't JSON comes back as
 * a ready-made ApiError naming the web server (see server-page-error.ts); any
 * other non-2xx still reads as `null`, so the caller's status-based error
 * applies unchanged.
 */
async function readJsonBody(response: Response, method: string, path: string): Promise<unknown> {
	const text = await response.text();
	if (text.trim() === '') {
		// The API explains every 403 in JSON, so an empty one is the web server's
		return response.status === 403 ? serverPageError(response.status) : null;
	}
	try {
		return JSON.parse(text);
	} catch (err) {
		const head = text.slice(0, BODY_SNIPPET_CHARS);
		const tail = text.length > BODY_SNIPPET_CHARS * 2 ? text.slice(-BODY_SNIPPET_CHARS) : '';
		console.error(
			`[api] ${method} ${path} returned HTTP ${response.status} with a body that is not valid JSON ` +
				`(${err instanceof Error ? err.message : String(err)}). ` +
				`Content-Type: ${response.headers.get('content-type') ?? 'none'}, ${text.length} characters.`,
			{ head, tail }
		);
		if (!response.ok) {
			// A 4xx page the web server or its firewall wrote, not the API
			// (getgrav/grav#4362). Becomes the error itself via buildApiError.
			if (isServerPageRejection(response.status, text)) {
				return serverPageError(response.status);
			}
			return null;
		}
		throw new ApiRequestError(
			{
				status: response.status,
				title: i18n.t('ADMIN_NEXT.API_CLIENT.INVALID_JSON_TITLE'),
				detail: i18n.t('ADMIN_NEXT.API_CLIENT.INVALID_JSON_DETAIL'),
				code: INVALID_JSON_CODE,
			},
			response
		);
	}
}

/**
 * Check that a response carried the list an endpoint promises. Valid JSON of
 * another type (an object, a string, null) would otherwise flow into code that
 * calls array methods on it and crash there, far from the cause. Logs what
 * arrived and rejects with an UNEXPECTED_RESPONSE_CODE error.
 */
export function expectArray<T>(value: unknown, method: string, path: string): T[] {
	if (Array.isArray(value)) return value as T[];
	throw unexpectedResponse(value, method, path, 'a list');
}

/**
 * The error for a reply an endpoint can't read (`expected` says what it
 * wanted, as "a list"). Logs what arrived; the error says so in the admin's
 * language.
 */
export function unexpectedResponse(value: unknown, method: string, path: string, expected: string): ApiRequestError {
	let preview = '';
	try {
		preview = (JSON.stringify(value) ?? '').slice(0, BODY_SNIPPET_CHARS);
	} catch {
		/* not serializable; the type below is enough */
	}
	console.error(
		`[api] ${method} ${path} returned ${value === null ? 'null' : typeof value} where ${expected} was expected.`,
		preview
	);
	return new ApiRequestError(
		{
			status: 200,
			title: i18n.t('ADMIN_NEXT.API_CLIENT.UNEXPECTED_RESPONSE_TITLE'),
			detail: i18n.t('ADMIN_NEXT.API_CLIENT.UNEXPECTED_RESPONSE_DETAIL'),
			code: UNEXPECTED_RESPONSE_CODE,
		},
		Response.error()
	);
}

interface RequestOptions {
	body?: unknown;
	params?: Record<string, string>;
	headers?: Record<string, string>;
	/** Internal — disables refresh retry on recursion. */
	retry?: boolean;
	/** Internal — disables method-override retry on recursion. */
	overrideRetry?: boolean;
	/** Internal — send this request as POST + X-HTTP-Method-Override. */
	forceOverride?: boolean;
	/** Internal — counts 429 backoff retries so recursion is bounded. */
	rateAttempt?: number;
	/** Receives the headers of the successful response (see `requestWithHeaders`). */
	onHeaders?: (headers: Headers) => void;
}

/** How long `getCached()` reuses an answer unless told otherwise. */
const SHORT_CACHE_TTL_MS = 2 * 60 * 1000;

/**
 * A private copy of a parsed JSON reply, so callers sharing one request or
 * cache entry cannot change each other's data.
 */
function cloneResult(value: unknown): unknown {
	if (value === null || typeof value !== 'object') return value;
	try {
		return structuredClone(value);
	} catch {
		return value;
	}
}

/**
 * The body of a response as text without consuming it, for checks that run
 * before the real body handling. Only read for statuses a method refusal can
 * have, so ordinary responses are never buffered twice.
 */
async function peekText(response: Response): Promise<string> {
	if (![403, 405, 501].includes(response.status)) return '';
	try {
		return await response.clone().text();
	} catch {
		return '';
	}
}

/** Refresh proactively if the access token expires within this window. */
const PRE_EXPIRY_MS = 60_000;

/**
 * Shared hosts sometimes refuse DELETE/PATCH/PUT before the request reaches
 * PHP: nginx with a 405, Apache on OVH with its stock 403 page
 * (getgrav/grav-plugin-admin2#219). We retry once as POST +
 * X-HTTP-Method-Override and, when that gets through, remember the fallback for
 * the rest of the session so the double round-trip only happens once.
 */
const METHOD_OVERRIDE_FLAG = 'grav_admin_method_override';

function methodOverrideNeeded(): boolean {
	try {
		return sessionStorage.getItem(METHOD_OVERRIDE_FLAG) === '1';
	} catch {
		return false;
	}
}

function rememberMethodOverride(): void {
	try {
		sessionStorage.setItem(METHOD_OVERRIDE_FLAG, '1');
	} catch {
		/* storage disabled — retry-per-request still works, just without the cache */
	}
}

/**
 * Transient-failure retry: a single editor load fans out a large burst of
 * requests, which a busy backend answers with 429 (rate limited) or 503/502/504
 * (workers momentarily exhausted). These clear on their own, so we retry with a
 * short exponential backoff plus jitter, capped so a genuinely down server fails
 * fast instead of hanging the UI.
 *
 * 429 is always safe to retry (the request was rejected before processing).
 * 5xx-busy is only retried for idempotent methods, since the server may have
 * begun processing a mutation before giving up.
 */
const RATE_LIMIT_MAX_RETRIES = 4;
const SERVER_BUSY_STATUSES = new Set([502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD']);

function isRetryableStatus(status: number, method: string): boolean {
	if (status === 429) return true;
	return SERVER_BUSY_STATUSES.has(status) && IDEMPOTENT_METHODS.has(method.toUpperCase());
}

function rateLimitBackoffMs(attempt: number): number {
	// 0 → ~400-700ms, 1 → ~800ms-1.4s, 2 → ~1.6-2.8s, 3 → ~3.2-4s (capped).
	const base = Math.min(400 * 2 ** attempt, 4000);
	return base * (0.7 + Math.random() * 0.6);
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Cap how many API requests are in flight at once. Opening an editor fans out
 * ~30 authenticated calls (page, blueprint, a fleet of component scripts, plus
 * sidebar/menubar/widgets/panels/configs); firing them all in parallel exhausts
 * the PHP-FPM pool and the overflow comes back 503. A modest cap smooths the
 * burst into a few quick waves without a noticeable slowdown.
 *
 * Two endpoint classes are exempt and bypass the gate entirely:
 *  - Long-poll / continuous endpoints (`/sync/`): they stay open by design, so a
 *    slot would never free up and would starve every other request.
 *  - Auth (`/auth/`): a slotted request can await a token refresh, so refresh
 *    must never wait on a slot or the whole gate deadlocks.
 */
const API_MAX_CONCURRENCY = 8;
let apiSlotsInUse = 0;
const apiSlotWaiters: Array<() => void> = [];

function isConcurrencyExempt(path: string): boolean {
	return path.includes('/sync/') || path.includes('/auth/');
}

function acquireApiSlot(): Promise<void> {
	if (apiSlotsInUse < API_MAX_CONCURRENCY) {
		apiSlotsInUse++;
		return Promise.resolve();
	}
	return new Promise((resolve) => apiSlotWaiters.push(resolve));
}

function releaseApiSlot(): void {
	const next = apiSlotWaiters.shift();
	// Hand the slot straight to the next waiter; only drop the count if idle.
	if (next) next();
	else apiSlotsInUse = Math.max(0, apiSlotsInUse - 1);
}

/**
 * localStorage cache for immutable admin-next component scripts (custom fields,
 * widgets, panels, plugin pages, etc.). The body is keyed by URL with its ETag;
 * we revalidate with If-None-Match on every load, so an unchanged script comes
 * back as a 304 and is served from cache (no multi-KB re-download) while a
 * rebuilt one returns 200 and refreshes the entry — correct even mid-development.
 */
const SCRIPT_CACHE_PREFIX = 'gan:script:';

interface CachedScript {
	etag: string;
	body: string;
}

function readScriptCache(url: string): CachedScript | null {
	try {
		const raw = localStorage.getItem(SCRIPT_CACHE_PREFIX + url);
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed.etag === 'string' && typeof parsed.body === 'string') {
			return parsed as CachedScript;
		}
	} catch {
		/* corrupt entry or storage disabled */
	}
	return null;
}

function writeScriptCache(url: string, entry: CachedScript): void {
	try {
		localStorage.setItem(SCRIPT_CACHE_PREFIX + url, JSON.stringify(entry));
	} catch {
		// Quota exceeded or storage disabled. Drop our own cached scripts to free
		// space and carry on uncached — correctness doesn't depend on the cache.
		try {
			for (let i = localStorage.length - 1; i >= 0; i--) {
				const key = localStorage.key(i);
				if (key && key.startsWith(SCRIPT_CACHE_PREFIX)) localStorage.removeItem(key);
			}
		} catch {
			/* ignore */
		}
	}
}

class ApiClient {
	/**
	 * Every read of the auth store in this client goes through `untrack()`.
	 *
	 * Callers routinely start a request from inside an `$effect`: the page
	 * editor's load effect calls `loadPage()`, which reaches `request()` and
	 * `ensureFreshToken()` synchronously, before the first `await`. Everything
	 * read on that synchronous path becomes a dependency of the caller's
	 * effect. That made the hourly JWT refresh — which swaps `accessToken` —
	 * re-run those effects and refetch the record from disk on top of the
	 * user's unsaved edits, with no prompt and no way back (admin2#156).
	 *
	 * The client's auth state is transport plumbing, not reactive UI input, so
	 * nothing that reads it here should ever create a UI dependency.
	 */
	get baseUrl(): string {
		const url = untrack(() => auth.serverUrl);
		const prefix = untrack(() => auth.apiPrefix) || '/api/v1';
		return `${url}${prefix}`;
	}

	private get headers(): Record<string, string> {
		const h: Record<string, string> = {
			'Content-Type': 'application/json',
			Accept: 'application/json'
		};

		// Use X-API-Token instead of Authorization: Bearer. FPM / FastCGI /
		// CGI setups (notably MAMP) silently strip the Authorization header
		// before it reaches PHP; any X-* header passes through cleanly. The
		// server also accepts Authorization: Bearer for external clients.
		const token = untrack(() => auth.accessToken);
		if (token) {
			h['X-API-Token'] = token;
		}

		this.applyEnvironmentHeaders(h);

		return h;
	}

	private get authHeaders(): Record<string, string> {
		const h: Record<string, string> = { Accept: 'application/json' };
		const token = untrack(() => auth.accessToken);
		if (token) h['X-API-Token'] = token;
		this.applyEnvironmentHeaders(h);
		return h;
	}

	/**
	 * Drive both environment headers from the single session environment
	 * (`auth.environment`, '' = base/"Default"). Base maps to the reserved
	 * `default` sentinel so both headers are always non-empty — empty header
	 * values can be stripped by FPM/proxies, which would silently fall back to
	 * server-side auto-detection and target the wrong place.
	 *
	 *   X-Grav-Environment  → reinitializes Grav for the request, so config (and
	 *     everything else) reads under the selected env. `default` has no
	 *     user/env/default/ folder, so Grav resolves base-only.
	 *   X-Config-Environment → the explicit config write target; the server maps
	 *     the `default` sentinel back to a base (user/config) write.
	 *
	 * A call's own `headers` are spread after these in request()/requestRaw(),
	 * so one call can target another layer without touching the session
	 * (revertConfig's `environment` option relies on this).
	 */
	private applyEnvironmentHeaders(h: Record<string, string>): void {
		const headerEnv = untrack(() => auth.gravEnvironment);
		h['X-Grav-Environment'] = headerEnv;
		h['X-Config-Environment'] = headerEnv;
	}

	/**
	 * Parse the X-Invalidates response header and emit events.
	 * Tags are comma-separated, e.g. "pages:update:/blog/post-1, pages:list".
	 */
	private parseInvalidates(response: Response): void {
		const header = response.headers.get('X-Invalidates');
		if (!header) return;
		const tags = header
			.split(',')
			.map((t) => t.trim())
			.filter(Boolean);
		if (tags.length > 0) {
			invalidations.emit(tags);
			// Plugin web components can't reach the bus, so they get the same tags
			// on window: a field can refresh what it shows after the page is saved.
			window.dispatchEvent(new CustomEvent('grav:invalidate', { detail: { tags } }));
		}
	}

	/**
	 * JWT pre-check — if the token is within PRE_EXPIRY_MS of expiry, refresh
	 * before sending. Avoids unnecessary 401 round-trips.
	 */
	private async ensureFreshToken(path: string): Promise<void> {
		// Don't pre-check on auth endpoints (login/refresh/revoke).
		if (path.startsWith('/auth/')) return;
		const token = untrack(() => auth.accessToken);
		if (!token) return;

		const jwtExp = decodeJwtExp(token) ?? untrack(() => auth.expiresAt);
		if (!jwtExp) return;

		const msUntilExpiry = jwtExp - Date.now();
		if (msUntilExpiry > PRE_EXPIRY_MS) return;

		await this.tryRefresh();
	}

	private async handleResponse<T>(response: Response, method: string, path: string): Promise<T> {
		// 2xx: always parse invalidation header before returning.
		if (response.ok) {
			this.parseInvalidates(response);
		}

		if (response.status === 204) {
			return undefined as T;
		}

		const body = (await readJsonBody(response, method, path)) as ApiEnvelope | null;

		if (!response.ok) {
			throw new ApiRequestError(buildApiError(body, response), response);
		}

		return (body?.data !== undefined ? body.data : body) as T;
	}

	private async request<T>(
		method: string,
		path: string,
		options: RequestOptions = {}
	): Promise<T> {
		await this.ensureFreshToken(path);

		let url = `${this.baseUrl}${path}`;

		if (options.params) {
			const searchParams = new URLSearchParams(options.params);
			url += `?${searchParams.toString()}`;
		}

		// If a prior request in this session already hit a proxy that 405s
		// mutation verbs, go straight to POST + override. Skips the wasted
		// first round-trip on every subsequent DELETE/PATCH/PUT.
		const upperMethod = method.toUpperCase();
		const useOverride =
			OVERRIDABLE_METHODS.has(upperMethod) && (options.forceOverride === true || methodOverrideNeeded());

		const headers: Record<string, string> = {
			...this.headers,
			...options.headers,
		};
		if (useOverride) {
			headers['X-HTTP-Method-Override'] = upperMethod;
		}

		const fetchOptions: RequestInit = {
			method: useOverride ? 'POST' : method,
			headers,
		};

		if (options.body !== undefined) {
			fetchOptions.body = JSON.stringify(options.body);
		}

		let response: Response;
		const startedAt = performance.now();
		// Gate the actual round-trip through the global concurrency limiter. The
		// slot is released as soon as the response headers arrive (the server has
		// done its work by then); body parsing and any retry happen unslotted.
		const limited = !isConcurrencyExempt(path);
		if (limited) await acquireApiSlot();
		try {
			response = await fetch(url, fetchOptions);
		} catch (err) {
			// Record the failed round-trip too, so the debug panel shows network
			// errors (status 0) alongside successful calls.
			debug.record({
				method: upperMethod,
				path,
				status: 0,
				durationMs: Math.round(performance.now() - startedAt),
				clockworkId: null,
				serverTiming: null,
				at: Date.now(),
			});
			throw new ApiRequestError(
				{
					status: 0,
					title: 'Network Error',
					detail: 'Unable to connect to the server. Check your connection and server URL.'
				},
				// `new Response(null, { status: 0 })` throws a RangeError (status
				// must be 200-599), which replaced this error with one no caller
				// could read. Response.error() is the real status-0 response.
				Response.error()
			);
		} finally {
			if (limited) releaseApiSlot();
		}

		// Log every actual round-trip (including 401/405 retries below — each is a
		// real request). The X-Clockwork-Id header is present whenever Grav's
		// debugger is enabled (admin2#66).
		debug.record({
			method: upperMethod,
			path,
			status: response.status,
			durationMs: Math.round(performance.now() - startedAt),
			clockworkId: response.headers.get('x-clockwork-id'),
			serverTiming: parseServerTiming(response.headers.get('server-timing')),
			at: Date.now(),
		});

		// Auto-refresh on 401 (but not for auth endpoints or if already retrying)
		if (response.status === 401 && !path.startsWith('/auth/') && options.retry !== false) {
			const refreshed = await this.tryRefresh();
			if (refreshed) {
				return this.request<T>(method, path, { ...options, retry: false });
			}
			// Hard expiry — enqueue for modal retry instead of logging out.
			return this.enqueueForReauth<T>(method, path, options);
		}

		// Method refusal fallback: some hosts reject DELETE/PATCH/PUT at the
		// edge. Retry once as POST + override before showing the failure.
		if (
			!useOverride &&
			options.overrideRetry !== false &&
			isMethodRefusal(upperMethod, response.status, await peekText(response))
		) {
			const result = await this.request<T>(method, path, {
				...options,
				overrideRetry: false,
				forceOverride: true,
			});
			rememberMethodOverride();
			return result;
		}

		// Rate limited (429) or server momentarily busy (5xx): back off briefly
		// and retry rather than failing the call — these clear on their own.
		if (isRetryableStatus(response.status, upperMethod)) {
			const attempt = options.rateAttempt ?? 0;
			if (attempt < RATE_LIMIT_MAX_RETRIES) {
				await sleep(rateLimitBackoffMs(attempt));
				return this.request<T>(method, path, { ...options, rateAttempt: attempt + 1 });
			}
		}

		if (response.ok) options.onHeaders?.(response.headers);

		return this.handleResponse<T>(response, upperMethod, path);
	}

	/**
	 * Stash the failed request and open ReauthModal. Returns a promise that
	 * resolves when the modal successfully re-auths and retries, or rejects
	 * if the user signs out.
	 */
	private enqueueForReauth<T>(
		method: string,
		path: string,
		options: RequestOptions
	): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			const pending: PendingRequest = {
				method,
				path,
				body: options.body,
				params: options.params,
				headers: options.headers,
				resolve: resolve as (v: unknown) => void,
				reject,
			};
			authSession.enqueuePendingRequest(pending);
		});
	}

	/** Exposed so ReauthModal can retry queued requests after re-login. */
	async retryPending(pending: PendingRequest): Promise<unknown> {
		return this.request(pending.method, pending.path, {
			body: pending.body,
			params: pending.params,
			headers: pending.headers,
			retry: false,
		});
	}

	private async tryRefresh(): Promise<boolean> {
		if (!auth.refreshToken) return false;

		// Deduplication lives in authSession.performRefresh(), which coalesces
		// every caller in the tab — including the scheduled pre-expiry timer,
		// which never passes through this client. Deduping here as well only
		// looked safe: the timer could still fire its own refresh alongside a
		// request-triggered one, and since the server revokes a refresh token as
		// soon as it is spent, whichever landed second came back 401 and put a
		// re-auth prompt in front of a live session.
		return authSession.performRefresh();
	}

	/**
	 * Same as `get`/`patch`/..., through the same retry, method-override and
	 * debug-panel handling, and also returns the response headers (for the
	 * ETag). `headers` is empty when the call was queued behind a re-login
	 * and replayed, so a caller must treat a missing ETag as "unknown".
	 */
	async requestWithHeaders<T>(
		method: string,
		path: string,
		options: { body?: unknown; params?: Record<string, string>; headers?: Record<string, string> } = {},
	): Promise<{ data: T; headers: Headers }> {
		let headers = new Headers();
		const data = await this.request<T>(method, path, {
			...options,
			onHeaders: (h) => {
				headers = h;
			},
		});
		return { data, headers };
	}

	/**
	 * Make a request and return both parsed data and response headers.
	 * Useful for extracting ETag headers for optimistic concurrency.
	 *
	 * A caller that sends its own `If-None-Match` gets a 304 back as
	 * `{ status: 304, data: undefined }` rather than an error. Pass `signal` to
	 * cancel a request a newer one has made obsolete (it rejects with the
	 * fetch AbortError).
	 */
	async requestRaw<T>(
		method: string,
		path: string,
		options: {
			body?: unknown;
			params?: Record<string, string>;
			headers?: Record<string, string>;
			retry?: boolean;
			overrideRetry?: boolean;
			forceOverride?: boolean;
			signal?: AbortSignal;
		} = {}
	): Promise<{ data: T; meta?: unknown; headers: Headers; status: number }> {
		await this.ensureFreshToken(path);

		let url = `${this.baseUrl}${path}`;

		if (options.params) {
			const searchParams = new URLSearchParams(options.params);
			url += `?${searchParams.toString()}`;
		}

		// Same proxy 405 fallback as request(): config saves and the plugin
		// toggle PATCH through here and need it on hosts that reject PATCH.
		const upperMethod = method.toUpperCase();
		const useOverride =
			OVERRIDABLE_METHODS.has(upperMethod) && (options.forceOverride === true || methodOverrideNeeded());
		const headers: Record<string, string> = { ...this.headers, ...options.headers };
		if (useOverride) {
			headers['X-HTTP-Method-Override'] = upperMethod;
		}

		const fetchOptions: RequestInit = {
			method: useOverride ? 'POST' : method,
			headers,
			signal: options.signal,
		};

		if (options.body !== undefined) {
			fetchOptions.body = JSON.stringify(options.body);
		}

		// Same concurrency gate as request() — list endpoints (pages, users,
		// media) come through here and are exactly the burst-prone calls the
		// slot cap exists for.
		let response: Response;
		const limited = !isConcurrencyExempt(path);
		if (limited) await acquireApiSlot();
		try {
			response = await fetch(url, fetchOptions);
		} finally {
			if (limited) releaseApiSlot();
		}

		if (response.status === 401 && !path.startsWith('/auth/') && options.retry !== false) {
			const refreshed = await this.tryRefresh();
			if (refreshed) {
				return this.requestRaw<T>(method, path, { ...options, retry: false });
			}
			return new Promise((resolve, reject) => {
				authSession.enqueuePendingRequest({
					method,
					path,
					body: options.body,
					params: options.params,
					headers: options.headers,
					resolve: (v) => resolve(v as { data: T; headers: Headers; status: number }),
					reject,
				});
			});
		}

		if (
			!useOverride &&
			options.overrideRetry !== false &&
			isMethodRefusal(upperMethod, response.status, await peekText(response))
		) {
			const result = await this.requestRaw<T>(method, path, {
				...options,
				overrideRetry: false,
				forceOverride: true,
			});
			rememberMethodOverride();
			return result;
		}

		// Inline body handling (mirrors handleResponse) so callers can read the
		// envelope's `meta` alongside `data` — e.g. config reads carry
		// meta.overrides / meta.fallback for the per-field override indicators.
		if (response.ok) this.parseInvalidates(response);
		if (response.status === 204 || response.status === 304) {
			return { data: undefined as T, headers: response.headers, status: response.status };
		}
		const body = (await readJsonBody(response, method, path)) as ApiEnvelope | null;
		if (!response.ok) {
			throw new ApiRequestError(buildApiError(body, response), response);
		}
		const data = (body?.data !== undefined ? body.data : body) as T;
		return { data, meta: body?.meta, headers: response.headers, status: response.status };
	}

	/**
	 * GET request that returns the full response body (data + meta + links)
	 * without unwrapping. Useful for paginated endpoints with extra metadata.
	 */
	async getFullBody<T = unknown>(
		path: string,
		params?: Record<string, string>,
		options: { retry?: boolean; rateAttempt?: number } = {},
	): Promise<T> {
		await this.ensureFreshToken(path);

		let url = `${this.baseUrl}${path}`;
		if (params) {
			const searchParams = new URLSearchParams(params);
			url += `?${searchParams.toString()}`;
		}

		let response: Response;
		const limited = !isConcurrencyExempt(path);
		if (limited) await acquireApiSlot();
		try {
			response = await fetch(url, {
				method: 'GET',
				headers: this.headers
			});
		} finally {
			if (limited) releaseApiSlot();
		}

		if (response.status === 401 && !path.startsWith('/auth/') && options.retry !== false) {
			const refreshed = await this.tryRefresh();
			if (refreshed) {
				return this.getFullBody<T>(path, params, { ...options, retry: false });
			}
			return new Promise((resolve, reject) => {
				authSession.enqueuePendingRequest({
					method: 'GET_FULL',
					path,
					params,
					resolve: (v) => resolve(v as T),
					reject,
				});
			});
		}

		// Rate limited or momentarily busy: back off and retry, as request()
		// does. The combined requests (boot, dashboard) use this, and a failed
		// one makes every part fall back to its own endpoint: ten requests
		// against a server that just said it has too many.
		if (isRetryableStatus(response.status, 'GET')) {
			const attempt = options.rateAttempt ?? 0;
			if (attempt < RATE_LIMIT_MAX_RETRIES) {
				await sleep(rateLimitBackoffMs(attempt));
				return this.getFullBody<T>(path, params, { ...options, rateAttempt: attempt + 1 });
			}
		}

		if (response.ok) this.parseInvalidates(response);

		const body = await readJsonBody(response, 'GET', path);

		if (!response.ok) {
			throw new ApiRequestError(buildApiError(body, response), response);
		}

		return body as T;
	}

	/**
	 * Ensure the access token is fresh. Returns true if the call succeeded
	 * (token was either valid or successfully refreshed). Used by external
	 * uploaders (Uppy, etc.) that don't go through ApiClient but still need
	 * a valid Bearer token.
	 */
	async ensureAuth(): Promise<boolean> {
		if (!untrack(() => auth.accessToken)) return false;
		await this.ensureFreshToken('/ensure-auth');
		return !!untrack(() => auth.accessToken);
	}

	/**
	 * GETs in flight, keyed by URL plus the headers that change the answer.
	 * Two components asking for the same thing at once (two selects with the
	 * same data-options, a store and a page both loading stats) share one
	 * round-trip. The entry goes as soon as the request settles.
	 */
	private inflight = new Map<string, { promise: Promise<unknown>; callers: number }>();

	/** Short-lived GET results for `getCached()`, keyed like `inflight`. */
	private shortCache = new Map<string, { value: unknown; expires: number }>();
	/** Bumped on every clear, so a reply that started before it is not cached. */
	private shortCacheGeneration = 0;
	private shortCacheHooked = false;

	private requestKey(path: string, params: Record<string, string> | undefined, withToken: boolean): string {
		const query = params ? new URLSearchParams(params).toString() : '';
		const env = untrack(() => auth.gravEnvironment);
		// The token only matters while a request is in flight: a cached value
		// should survive the hourly refresh, but not a different account.
		const who = withToken ? untrack(() => auth.accessToken) : untrack(() => auth.username);
		// The server too: the login page can switch servers while a GET to the
		// previous one is still on its way, and must not get that one's answer.
		// Last, so clearShortCache() can still match keys by path prefix.
		return `${path}${query ? `?${query}` : ''}|${env}|${who}|${this.baseUrl}`;
	}

	/**
	 * Who and where answers come from (environment, account, server), for
	 * caches kept outside this client: an answer kept for one account or
	 * server is not reused for another.
	 */
	cacheScope(): string {
		return this.requestKey('', undefined, false);
	}

	async get<T>(path: string, params?: Record<string, string>): Promise<T> {
		const key = this.requestKey(path, params, true);
		const pending = this.inflight.get(key);
		if (pending) {
			pending.callers++;
			// Each extra caller gets its own copy: callers are free to mutate
			// what they receive, and must not see each other's changes.
			return pending.promise.then((value) => cloneResult(value) as T);
		}

		const promise = this.request<T>('GET', path, { params });
		const entry = { promise: promise as Promise<unknown>, callers: 1 };
		this.inflight.set(key, entry);
		const settle = () => {
			if (this.inflight.get(key) === entry) this.inflight.delete(key);
		};
		promise.then(settle, settle);
		// The first caller keeps the original unless someone joined, in which
		// case it gets a copy too and nobody holds the shared object.
		return promise.then((value) => (entry.callers > 1 ? (cloneResult(value) as T) : value));
	}

	/**
	 * A GET whose answer is reused for `ttlMs` (default two minutes). For
	 * reads that rarely change and are asked for on every visit: page
	 * blueprints, page types, data-options. Plugin, theme and config changes
	 * clear it, as does switching the admin language; a reload always starts
	 * fresh because it lives in memory only.
	 */
	async getCached<T>(path: string, params?: Record<string, string>, ttlMs = SHORT_CACHE_TTL_MS): Promise<T> {
		this.hookShortCache();
		const key = this.requestKey(path, params, false);
		const hit = this.shortCache.get(key);
		if (hit && hit.expires > Date.now()) return cloneResult(hit.value) as T;

		const generation = this.shortCacheGeneration;
		const value = await this.get<T>(path, params);
		if (generation === this.shortCacheGeneration) {
			this.shortCache.set(key, { value: cloneResult(value), expires: Date.now() + ttlMs });
		}
		return value;
	}

	/** Drop cached GETs, all of them or those whose path starts with `prefix`. */
	clearShortCache(prefix?: string): void {
		this.shortCacheGeneration++;
		if (!prefix) {
			this.shortCache.clear();
			return;
		}
		for (const key of this.shortCache.keys()) {
			if (key.startsWith(prefix)) this.shortCache.delete(key);
		}
	}

	/**
	 * Plugin, theme and config changes can change any blueprint or option
	 * list. Subscribed when the client is created, before any component, so
	 * the cache is already empty when a component's own handler for the same
	 * event asks for the blueprint again (handlers run in subscription order).
	 */
	private readonly clearOnInvalidation = (() => {
		const clear = () => this.clearShortCache();
		for (const pattern of ['plugins:*', 'themes:*', 'config:*', 'gpm:*']) {
			invalidations.subscribe(pattern, clear);
		}
		return clear;
	})();

	/**
	 * Labels can come back translated, so a language switch clears the cache
	 * too. Hooked on first use rather than at module load: the i18n store and
	 * this client import each other, and touching `i18n` while the modules are
	 * still initialising would throw.
	 */
	private hookShortCache(): void {
		if (this.shortCacheHooked) return;
		this.shortCacheHooked = true;
		i18n.subscribeLocale(this.clearOnInvalidation);
	}

	async post<T>(path: string, body?: unknown): Promise<T> {
		return this.request<T>('POST', path, { body });
	}

	async patch<T>(path: string, body?: unknown): Promise<T> {
		return this.request<T>('PATCH', path, { body });
	}

	/** Full replacement, as opposed to `patch`'s partial merge. */
	async put<T>(path: string, body?: unknown): Promise<T> {
		return this.request<T>('PUT', path, { body });
	}

	async delete<T>(path: string, body?: unknown): Promise<T> {
		return this.request<T>('DELETE', path, { body });
	}

	/**
	 * Multipart POST with auth and 401 handling. Used by Uppy, avatar upload,
	 * file fields, and media manager. Unifies the 3+ direct-fetch upload paths.
	 *
	 * - `file` can be a single File or pre-built FormData; if FormData is passed,
	 *   `fields` are ignored (caller manages all form data).
	 * - `fieldName` controls the name of the file field when `file` is a File.
	 */
	async uploadFile<T = unknown>(
		path: string,
		file: File | FormData,
		options: {
			fieldName?: string;
			fields?: Record<string, string | Blob>;
			method?: string;
			retry?: boolean;
		} = {},
	): Promise<T> {
		await this.ensureFreshToken(path);

		const url = `${this.baseUrl}${path}`;
		const method = options.method ?? 'POST';

		let formData: FormData;
		if (file instanceof FormData) {
			formData = file;
		} else {
			formData = new FormData();
			formData.append(options.fieldName ?? 'file', file);
			if (options.fields) {
				for (const [key, val] of Object.entries(options.fields)) {
					formData.append(key, val);
				}
			}
		}

		let response: Response;
		try {
			response = await fetch(url, {
				method,
				headers: this.authHeaders, // no Content-Type — browser adds multipart boundary
				body: formData,
			});
		} catch {
			throw new ApiRequestError(
				{
					status: 0,
					title: 'Network Error',
					detail: 'Unable to connect to the server. Check your connection and server URL.',
				},
				Response.error(),
			);
		}

		if (response.status === 401 && !path.startsWith('/auth/') && options.retry !== false) {
			const refreshed = await this.tryRefresh();
			if (refreshed) {
				return this.uploadFile<T>(path, file, { ...options, retry: false });
			}
			return new Promise((resolve, reject) => {
				authSession.enqueuePendingRequest({
					method: 'UPLOAD',
					path,
					body: file,
					headers: options as Record<string, unknown> as Record<string, string>,
					resolve: (v) => resolve(v as T),
					reject,
				});
			});
		}

		return this.handleResponse<T>(response, method, path);
	}

	/**
	 * Authenticated blob fetch — used by download actions that expose a file
	 * + Content-Disposition header. Pre-refreshes the token and routes through
	 * the same 401 → refresh → retry → modal flow as JSON requests.
	 */
	async fetchBlob(
		urlOrPath: string,
		options: { retry?: boolean } = {},
	): Promise<{ blob: Blob; headers: Headers }> {
		const isAbsolute = /^https?:\/\//i.test(urlOrPath);
		const url = isAbsolute ? urlOrPath : `${this.baseUrl}${urlOrPath}`;
		if (!isAbsolute) await this.ensureFreshToken(urlOrPath);

		const response = await fetch(url, {
			method: 'GET',
			headers: this.authHeaders,
		});

		if (response.status === 401 && options.retry !== false) {
			const refreshed = await this.tryRefresh();
			if (refreshed) return this.fetchBlob(urlOrPath, { retry: false });
			return new Promise((resolve, reject) => {
				authSession.enqueuePendingRequest({
					method: 'BLOB',
					path: urlOrPath,
					resolve: (v) => resolve(v as { blob: Blob; headers: Headers }),
					reject,
				});
			});
		}

		if (!response.ok) {
			throw new ApiRequestError(
				{
					status: response.status,
					title: response.statusText,
					detail: `Download failed (status ${response.status})`,
				},
				response,
			);
		}

		const blob = await response.blob();
		return { blob, headers: response.headers };
	}

	/**
	 * Authenticated text fetch — used for loading JS bundles (widget loader,
	 * custom-field modules, plugin page wrappers). Returns the raw response
	 * text; callers eval/import as they see fit.
	 */
	async fetchScript(
		urlOrPath: string,
		options: { retry?: boolean } = {},
	): Promise<string> {
		// Accept either absolute URLs or paths relative to baseUrl.
		const isAbsolute = /^https?:\/\//i.test(urlOrPath);
		const url = isAbsolute ? urlOrPath : `${this.baseUrl}${urlOrPath}`;

		// Only pre-check token for our API; external URLs skip the check.
		if (!isAbsolute) await this.ensureFreshToken(urlOrPath);

		// Revalidate against the localStorage cache for our own component scripts.
		const cached = isAbsolute ? null : readScriptCache(url);
		const headers: Record<string, string> = { ...this.authHeaders };
		if (cached) headers['If-None-Match'] = cached.etag;

		for (let attempt = 0; ; attempt++) {
			// Hold a concurrency slot across the fetch AND the body read — these
			// scripts run to several MB, so capping the parallel downloads matters.
			await acquireApiSlot();
			let response: Response;
			let body: string | null = null;
			try {
				response = await fetch(url, { method: 'GET', headers });
				// Unchanged since last load — serve the body straight from cache.
				if (response.status === 304 && cached) {
					return cached.body;
				}
				if (response.ok) {
					body = await response.text();
				}
			} finally {
				releaseApiSlot();
			}

			if (body !== null) {
				// Cache for next load when the server provided a validator.
				const etag = response.headers.get('etag');
				if (!isAbsolute && etag) writeScriptCache(url, { etag, body });
				return body;
			}

			if (response.status === 401 && options.retry !== false) {
				const refreshed = await this.tryRefresh();
				if (refreshed) return this.fetchScript(urlOrPath, { ...options, retry: false });
				return new Promise((resolve, reject) => {
					authSession.enqueuePendingRequest({
						method: 'SCRIPT',
						path: urlOrPath,
						resolve: (v) => resolve(v as string),
						reject,
					});
				});
			}

			// Rate limited / server momentarily busy: back off and retry (capped).
			if (isRetryableStatus(response.status, 'GET') && attempt < RATE_LIMIT_MAX_RETRIES) {
				await sleep(rateLimitBackoffMs(attempt));
				continue;
			}

			// Retries exhausted (or a non-retryable error). These scripts are
			// immutable per plugin version, so a valid cached copy is still correct
			// — serve it rather than failing, keeping the editor working through a
			// transient server hiccup.
			if (cached) return cached.body;

			throw new ApiRequestError(
				{
					status: response.status,
					title: response.statusText,
					detail: `Failed to fetch script (status ${response.status})`,
				},
				response,
			);
		}
	}

	/**
	 * Fire-and-forget POST that survives page unload.
	 *
	 * Uses fetch with `keepalive: true` so the browser holds the request
	 * open across navigation/close. We can't use `navigator.sendBeacon`
	 * because it can't set custom headers and our auth lives in
	 * `X-API-Token` (FPM/FastCGI strips `Authorization`, see headers
	 * comment above). Caller does not get a result — this is intended
	 * for cleanup signals like presence-leave on tab close, where the
	 * server is fine to act on a best-effort basis.
	 */
	beaconPost(path: string, body: unknown): void {
		try {
			const url = `${this.baseUrl}${path}`;
			void fetch(url, {
				method: 'POST',
				headers: this.headers,
				body: JSON.stringify(body),
				keepalive: true,
			});
		} catch {
			/* unloading; nothing more to do */
		}
	}
}

export const api = new ApiClient();

/**
 * Register a retry callback for the ReauthModal.
 * The modal picks this up via window so it doesn't have to import the client
 * directly (avoids circular dependency concerns with auth-session).
 */
if (typeof window !== 'undefined') {
	(window as unknown as { __apiClientRetry__?: (req: PendingRequest) => Promise<unknown> })
		.__apiClientRetry__ = (req) => {
			if (req.method === 'UPLOAD') {
				return api.uploadFile(
					req.path,
					req.body as File | FormData,
					(req.headers as unknown) as { fieldName?: string; fields?: Record<string, string | Blob>; method?: string },
				);
			}
			if (req.method === 'SCRIPT') {
				return api.fetchScript(req.path);
			}
			if (req.method === 'BLOB') {
				return api.fetchBlob(req.path);
			}
			if (req.method === 'GET_FULL') {
				return api.getFullBody(req.path, req.params);
			}
			return api.retryPending(req);
		};
}
