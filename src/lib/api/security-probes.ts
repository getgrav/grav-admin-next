export interface SecuritySentinel {
	url: string;
	token: string;
	available: boolean;
	location?: string;
	extension?: string;
}

/**
 * Why a probe was inconclusive, so the dashboard can say what came back instead of
 * leaving the site owner to guess (getgrav/grav#4454):
 * - `status`: an HTTP status other than 2xx, 403 or 404 (401, 406, 429, 5xx, 508…).
 * - `not-file`: a 2xx answer that wasn't the test file (a challenge page, a soft 404,
 *   or a redirect that ended on another page such as the home page).
 * - `timeout`: no answer within PROBE_TIMEOUT_MS.
 * - `network`: the request failed in the browser (offline, a redirect to another
 *   origin without CORS, a Content-Security-Policy block, an extension).
 */
export type ProbeFailure = 'status' | 'not-file' | 'timeout' | 'network';

export interface ProbeResult {
	location: string;
	extension: string;
	/** true = served, false = blocked (403/404), null = inconclusive. */
	exposed: boolean | null;
	/** The URL that was requested, without the cache-busting query. */
	url?: string;
	/** The HTTP status of the final response, when there was one. */
	status?: number;
	/** Set only when `exposed` is null for a probe that was requested. */
	failure?: ProbeFailure;
	/** The URL the request ended on, when it was redirected. */
	redirectedTo?: string;
}

export const PROBE_TIMEOUT_MS = 5000;

/**
 * A probe with no answer in time gets one more try, on its own and with longer to answer.
 * All probes go out at once, beside the dashboard's own API calls, and a shared host short
 * of PHP processes can hold the later ones in the queue past the first limit even though
 * each would be answered with a 403 straight away (getgrav/grav#4454).
 */
export const PROBE_RETRY_TIMEOUT_MS = 15000;

export interface ExposureCheck {
	exposed: boolean | null;
	exposedFiles: string[];
	/**
	 * Probes that were requested but answered with neither the sentinel nor a 403/404:
	 * a bot-challenge page, a login page, a redirect, a server error or a network failure.
	 * They can't count as blocked, so the dashboard says the check couldn't be completed.
	 */
	unverifiedFiles?: string[];
	results?: ProbeResult[];
}

/**
 * What the pattern of served and blocked probes points to, so the banner can name the likely fix:
 * - `tmp`: only tmp/ was served, the other folders were blocked (server rules older than 2.1.7).
 * - `by-type`: a folder blocked some file types and served others (a static-file layer in front).
 * - `all`: every probe was served (the rules are not applied at all).
 * - `unknown`: anything else, including older APIs without per-probe locations.
 */
export type ExposurePattern = 'tmp' | 'by-type' | 'all' | 'unknown';

export function classifyExposure(results: ProbeResult[] = []): ExposurePattern {
	const known = results.filter((r) => r.location && r.exposed !== null);
	const served = known.filter((r) => r.exposed);
	if (!served.length) return 'unknown';

	const mixed = [...new Set(served.map((r) => r.location))].some((location) =>
		known.some((r) => r.location === location && r.exposed === false)
	);
	if (mixed) return 'by-type';

	const locations = new Set(known.map((r) => r.location));
	if (served.length === known.length && locations.size > 1) return 'all';

	const isTmp = (location: string) => location === 'tmp' || location.endsWith('/tmp');
	if (served.every((r) => isTmp(r.location)) && known.some((r) => !isTmp(r.location))) return 'tmp';

	return 'unknown';
}

/** A stable key for a set of exposed files, so a snooze or collapse ends when the set changes. */
export function exposureSignature(exposedFiles: string[]): string {
	return [...exposedFiles].sort().join('|');
}

export const SNOOZE_MS = 24 * 60 * 60 * 1000;

export interface BannerState {
	signature: string;
	collapsed?: boolean;
	snoozedUntil?: number;
}

/** Whether the saved state still applies: it only does for the same set of exposed files. */
export function bannerStateFor(saved: BannerState | null, signature: string, now = Date.now()) {
	if (!saved || saved.signature !== signature) return { collapsed: false, snoozed: false };
	return { collapsed: !!saved.collapsed, snoozed: (saved.snoozedUntil ?? 0) > now };
}

/**
 * A unique query string on every request, so a CDN answers from the origin rather than a
 * copy it cached before the server's rules changed. `cache: 'no-store'` only skips the
 * browser's own cache.
 */
function cacheBusted(url: string): string {
	return `${url}${url.includes('?') ? '&' : '?'}_=${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

/**
 * The probe URL on the admin page's own origin. The API builds it from Grav's view of
 * the request, which can name another origin: behind a proxy that ends TLS (Caddy in
 * front of Anubis, a load balancer) Grav sees http unless `system.http_x_forwarded.protocol`
 * is on, its port is the backend's, and `system.custom_base_url` can name another host.
 * A request to another origin goes without the browser's cookies, and the probe files
 * send no CORS headers, so its answer can't be read either way. Admin2 is served by the
 * same Grav, so the same path on the page's origin reaches the same files.
 */
export function onPageOrigin(url: string, origin?: string): string {
	if (!origin || origin === 'null') return url;
	try {
		const target = new URL(url, origin);
		return `${origin}${target.pathname}${target.search}`;
	} catch {
		return url;
	}
}

function probeLabel(probe: SecuritySentinel): string {
	return probe.location && probe.extension ? `${probe.location}/*.${probe.extension}` : 'user/data';
}

/**
 * Only a matching sentinel confirms exposure; only 403/404 confirms a blocked probe.
 *
 * Requests carry the browser's cookies for the site's own origin. A proxy that
 * challenges unknown clients (Anubis, a Cloudflare challenge) or asks for a login
 * on the whole site lets a visitor through once they have passed it, and the
 * admin's browser has passed it, so the probe sees what such a visitor gets
 * instead of the challenge page. The probe files are static, so Grav's own
 * session cookie never changes the answer. Cookies only go with a request to the
 * page's own origin, so the probe is sent there (see onPageOrigin).
 */
export async function checkSecuritySentinels(
	probes: SecuritySentinel[],
	fetcher: typeof fetch = fetch,
	origin: string | undefined = globalThis.location?.origin
): Promise<ExposureCheck> {
	type Outcome = Pick<ProbeResult, 'exposed' | 'url' | 'status' | 'failure' | 'redirectedTo'>;
	const probeOnce = async (probe: SecuritySentinel, timeoutMs: number): Promise<Outcome> => {
		if (!probe.available || !probe.url || !probe.token) return { exposed: null };
		const url = onPageOrigin(probe.url, origin);
		try {
			const response = await fetcher(cacheBusted(url), {
				credentials: 'same-origin',
				cache: 'no-store',
				signal: AbortSignal.timeout(timeoutMs)
			});
			const status = response.status;
			const redirectedTo = response.redirected ? withoutCacheBuster(response.url) : undefined;
			if (status === 403 || status === 404) return { exposed: false, url, status };
			if (!response.ok) return { exposed: null, url, status, failure: 'status', redirectedTo };
			return (await response.text()).includes(probe.token)
				? { exposed: true, url, status }
				: { exposed: null, url, status, failure: 'not-file', redirectedTo };
		} catch (error) {
			const timedOut = (error as { name?: string } | null)?.name === 'TimeoutError';
			return { exposed: null, url, failure: timedOut ? 'timeout' : 'network' };
		}
	};
	const outcomes = await Promise.all(probes.map((probe) => probeOnce(probe, PROBE_TIMEOUT_MS)));
	// Retries go one at a time. If one still gets no answer the host isn't answering at all,
	// so the rest keep their timeout rather than waiting another 15 seconds each.
	for (const [i, outcome] of outcomes.entries()) {
		if (outcome.failure !== 'timeout') continue;
		outcomes[i] = await probeOnce(probes[i], PROBE_RETRY_TIMEOUT_MS);
		if (outcomes[i].failure === 'timeout') break;
	}
	const results = outcomes.map((o) => o.exposed);
	return {
		exposed: results.includes(true)
			? true
			: results.length > 0 && results.every((r) => r === false)
				? false
				: null,
		exposedFiles: probes.filter((_, i) => results[i] === true).map(probeLabel),
		unverifiedFiles: probes.filter((_, i) => outcomes[i].failure).map(probeLabel),
		results: probes.map((p, i) => ({
			location: p.location ?? '',
			extension: p.extension ?? '',
			...outcomes[i]
		}))
	};
}

/** The address a redirect ended on, minus the probe's own cache-busting parameter. */
function withoutCacheBuster(url: string): string {
	return url
		.replace(/([?&])_=[a-z0-9]+(&|$)/, (_, lead, tail) => (tail ? lead : ''))
		.replace(/[?&]$/, '');
}
