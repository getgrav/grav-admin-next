import { api } from './client';
import { auth, type DemoModeInfo } from '$lib/stores/auth.svelte';
import { resetBoot, takeBootPart } from '$lib/stores/boot';
import { clearEditorButtonsCache } from './endpoints/editorButtons';
import { clearEditorDecorationsCache } from './endpoints/editorDecorations';
import { base } from '$app/paths';
import type { PasswordPolicy } from '$lib/utils/passwordStrength';
import type { PasskeyCredentialJSON, PasskeyRequestOptionsJSON, PasskeyStart } from '$lib/utils/webauthn';

interface TokenResponse {
	access_token: string;
	refresh_token: string;
	expires_in: number;
	token_type: string;
	user?: UserProfile;
}

interface ChallengeResponse {
	requires_2fa: true;
	challenge_token: string;
	expires_in: number;
	token_type: 'Challenge';
}

export interface LoginResult {
	requires2fa: boolean;
	challengeToken?: string;
}

interface UserProfile {
	username: string;
	email: string | null;
	fullname: string | null;
	avatar_url: string | null;
	super_admin?: boolean;
	access?: Record<string, boolean>;
	content_editor?: string;
	grav_version?: string;
	admin_version?: string;
	demo_mode?: DemoModeInfo;
}

function parseJwtSubject(token: string): string {
	try {
		const payload = JSON.parse(atob(token.split('.')[1]));
		return payload.sub ?? '';
	} catch {
		return '';
	}
}

async function finalizeLogin(data: TokenResponse, fallbackSubject: string): Promise<void> {
	// A fresh sign-in boots the shell through one request again.
	resetBoot();
	// Editor buttons and highlights are filtered per user (`authorize`), and
	// signing in again after a logout keeps the page, so drop the last user's.
	clearEditorButtonsCache();
	clearEditorDecorationsCache();
	auth.setTokens(data.access_token, data.refresh_token, data.expires_in);

	const sub = parseJwtSubject(data.access_token) || fallbackSubject;

	// If the token response includes the user block (new API), use it directly
	if (data.user) {
		auth.setUser(
			data.user.username || sub,
			data.user.fullname || sub,
			data.user.email || '',
			data.user.avatar_url || '',
			data.user.content_editor || '',
		);
		auth.setPermissions(data.user.super_admin ?? false, data.user.access ?? {});
		auth.setDemoMode(data.user.demo_mode ?? { enabled: false });
		return;
	}

	// Fallback: fetch user profile separately (older API without user block)
	try {
		const profile = await api.get<UserProfile>(`/users/${encodeURIComponent(sub)}`);
		auth.setUser(
			sub,
			profile.fullname || sub,
			profile.email || '',
			profile.avatar_url || '',
		);
		auth.setPermissions(profile.super_admin ?? false, profile.access ?? {});
		auth.setDemoMode(profile.demo_mode ?? { enabled: false });
	} catch {
		auth.setUser(sub, sub);
		auth.setPermissions(false, {});
		auth.setDemoMode({ enabled: false });
	}
}

export async function login(
	username: string,
	password: string,
	captchaToken?: string,
): Promise<LoginResult> {
	const data = await api.post<TokenResponse | ChallengeResponse>('/auth/token', {
		username,
		password,
		...(captchaToken ? { captcha_token: captchaToken } : {}),
	});

	if ('requires_2fa' in data && data.requires_2fa) {
		return { requires2fa: true, challengeToken: data.challenge_token };
	}

	await finalizeLogin(data as TokenResponse, username);
	return { requires2fa: false };
}

export type CaptchaProvider = 'cap' | 'turnstile' | 'recaptcha';

export interface CaptchaConfig {
	enabled: boolean;
	provider: CaptchaProvider | null;
	mode: 'invisible' | 'checkbox';
	/** Body field the solved token goes in. */
	tokenField: string;
	/** Which unauthenticated flows the server gates. */
	flows: { login: boolean; forgotPassword: boolean; setup: boolean };
	/** Public widget key — turnstile and recaptcha only. */
	siteKey: string;
	/** Configured reCAPTCHA version, e.g. '2-checkbox' or '3'. */
	version: string;
}

export const CAPTCHA_DISABLED: CaptchaConfig = {
	enabled: false,
	provider: null,
	mode: 'invisible',
	tokenField: 'captcha_token',
	flows: { login: false, forgotPassword: false, setup: false },
	siteKey: '',
	version: '',
};

/**
 * Ask the server which captcha (if any) guards the unauthenticated auth
 * endpoints. Best-effort, like getLoginOptions(): if this can't be reached we
 * render no challenge. That's not a hole — the server still rejects a login
 * with no token, so the failure is visible rather than silent.
 */
export async function getCaptchaConfig(): Promise<CaptchaConfig> {
	try {
		const data = await api.get<{
			enabled?: boolean;
			provider?: string | null;
			mode?: string;
			token_field?: string;
			flows?: { login?: boolean; forgot_password?: boolean; setup?: boolean };
			site_key?: string;
			version?: string;
		}>('/auth/captcha');

		if (!data?.enabled || !data.provider) return CAPTCHA_DISABLED;

		return {
			enabled: true,
			provider: data.provider as CaptchaProvider,
			mode: data.mode === 'checkbox' ? 'checkbox' : 'invisible',
			tokenField: data.token_field || 'captcha_token',
			flows: {
				login: Boolean(data.flows?.login),
				forgotPassword: Boolean(data.flows?.forgot_password),
				setup: Boolean(data.flows?.setup),
			},
			siteKey: data.site_key ?? '',
			version: data.version ?? '',
		};
	} catch {
		return CAPTCHA_DISABLED;
	}
}

export interface SsoProvider {
	id: string;
	label: string;
	icon: string;
	plugin: string;
}

export interface LoginOptions {
	providers: SsoProvider[];
	/** Whether the login screens show the username and password form. */
	showPasswordForm: boolean;
	/** False when the server couldn't be asked; the rest are then the defaults. */
	ok: boolean;
}

/** How long to wait before asking an unreachable server again, per retry. */
const LOGIN_OPTIONS_RETRY_MS = [1000, 3000];

/**
 * The SSO/OAuth login providers the server offers (public, pre-auth), and
 * whether the password form shows: the API's show_password_form, which a plugin
 * turns off e.g. to enforce SSO. Never off without a provider, so there is
 * always a way in.
 *
 * Best-effort: an unreachable server is asked twice more, then this settles
 * for no buttons and the password form, with `ok: false` so the caller can
 * try again later. A server that answers with an error (an older API without
 * the endpoint) has answered. `signal` stops the retries.
 */
export async function getLoginOptions(signal?: AbortSignal): Promise<LoginOptions> {
	for (let attempt = 0; ; attempt++) {
		try {
			const data = await api.get<{ providers: SsoProvider[]; show_password_form?: boolean }>('/auth/sso/providers');
			const providers = Array.isArray(data?.providers) ? data.providers : [];
			return { providers, showPasswordForm: data?.show_password_form !== false || providers.length === 0, ok: true };
		} catch (err) {
			const status = (err as { status?: number } | null)?.status ?? 0;
			const answered = status > 0 && status < 500;
			const delay = LOGIN_OPTIONS_RETRY_MS[attempt];
			if (answered || delay === undefined || signal?.aborted) {
				return { providers: [], showPasswordForm: true, ok: answered };
			}
			await new Promise((resolve) => setTimeout(resolve, delay));
			if (signal?.aborted) return { providers: [], showPasswordForm: true, ok: false };
		}
	}
}

/**
 * Trade the one-time code from an SSO callback for a real session. Returns the
 * same shape as login() — a finalized session, or a pending 2FA challenge the
 * caller hands to the existing 2FA stage.
 */
export async function exchangeSsoCode(code: string): Promise<LoginResult> {
	const data = await api.post<TokenResponse | ChallengeResponse>('/auth/sso/exchange', { code });

	if ('requires_2fa' in data && data.requires_2fa) {
		return { requires2fa: true, challengeToken: data.challenge_token };
	}

	await finalizeLogin(data as TokenResponse, '');
	return { requires2fa: false };
}

/**
 * Whether the site offers passkey sign-in (public, pre-auth). Best-effort, like
 * getLoginOptions(): if this can't be reached the login page shows no passkey
 * button and the password form works as before.
 */
export async function getPasskeyEnabled(): Promise<boolean> {
	try {
		const data = await api.get<{ enabled?: boolean }>('/auth/passkey');
		return data?.enabled === true;
	} catch {
		return false;
	}
}

/**
 * Start a passkey sign-in. `sign-in` is a passkey alone; `two-step` is a
 * passkey in place of the 2FA code, and its options list only that account's
 * passkeys (an empty `allowCredentials` means it has none). The ticket is good
 * for one answer within five minutes.
 *
 * These calls go through requestRaw so a 429 comes straight back instead of
 * being retried: the person should see it, and a retry would only count
 * against the same limit.
 */
export async function startPasskeySignIn(
	step: 'sign-in' | 'two-step',
	challengeToken?: string,
): Promise<PasskeyStart<PasskeyRequestOptionsJSON>> {
	const body: Record<string, string> = { for: step };
	if (step === 'two-step' && challengeToken) body.challenge_token = challengeToken;
	const { data } = await api.requestRaw<PasskeyStart<PasskeyRequestOptionsJSON>>('POST', '/auth/passkey/options', { body });
	return data;
}

/**
 * Send the browser's answer and finish signing in, the same way a password
 * sign-in does. A passkey proves both steps, so there's never a 2FA challenge
 * after it. 401 when the passkey didn't check out, 429 when rate-limited.
 */
export async function finishPasskeySignIn(
	step: 'sign-in' | 'two-step',
	ticket: string,
	credential: PasskeyCredentialJSON,
	challengeToken?: string,
): Promise<void> {
	const body: Record<string, unknown> = { for: step, ticket, credential };
	if (step === 'two-step' && challengeToken) body.challenge_token = challengeToken;
	const { data } = await api.requestRaw<TokenResponse>('POST', '/auth/passkey', { body });
	await finalizeLogin(data, '');
}

export interface SetupStatus {
	setup_required: boolean;
	password_policy?: PasswordPolicy;
}

export async function getSetupStatus(): Promise<SetupStatus> {
	const data = await api.get<SetupStatus>('/auth/setup');
	return {
		setup_required: Boolean(data?.setup_required),
		password_policy: data?.password_policy,
	};
}

export async function getPasswordPolicy(): Promise<PasswordPolicy> {
	return api.get<PasswordPolicy>('/auth/password-policy');
}

export interface SetupData {
	username: string;
	password: string;
	email: string;
	fullname?: string;
}

export async function setupFirstUser(input: SetupData, captchaToken?: string): Promise<void> {
	const data = await api.post<TokenResponse>('/auth/setup', {
		...input,
		...(captchaToken ? { captcha_token: captchaToken } : {}),
	});
	await finalizeLogin(data, input.username);
}

export async function verify2fa(challengeToken: string, code: string): Promise<void> {
	const data = await api.post<TokenResponse>('/auth/2fa/verify', {
		challenge_token: challengeToken,
		code,
	});
	await finalizeLogin(data, '');
}

export async function forgotPassword(
	email: string,
	captchaToken?: string,
): Promise<{ message: string }> {
	// Send the admin-next origin + base path so the backend can build a
	// reset link that points back into this admin UI (not the Grav frontend
	// login plugin's /reset_password page, and not wherever the API happens
	// to be served from — which can differ when vite proxies in dev).
	const adminBaseUrl =
		typeof window !== 'undefined' ? window.location.origin + base : undefined;
	const body: Record<string, string> = { email };
	if (adminBaseUrl) body.admin_base_url = adminBaseUrl;
	if (captchaToken) body.captcha_token = captchaToken;
	return api.post<{ message: string }>('/auth/forgot-password', body);
}

export async function resetPassword(
	username: string,
	token: string,
	password: string,
): Promise<{ message: string }> {
	return api.post<{ message: string }>('/auth/reset-password', {
		username,
		token,
		password,
	});
}

export interface InviteValidation {
	valid: boolean;
	expired: boolean;
	email: string;
	fullname?: string;
}

/**
 * Validate an invite token (public). Returns the locked email + optional
 * fullname prefill, and whether the token is still valid. Never returns the
 * pre-set permissions/groups.
 */
export async function validateInvite(token: string): Promise<InviteValidation> {
	const data = await api.get<InviteValidation>(`/auth/invite/${encodeURIComponent(token)}`);
	return {
		valid: Boolean(data?.valid),
		expired: Boolean(data?.expired),
		email: data?.email ?? '',
		fullname: data?.fullname ?? '',
	};
}

export interface AcceptInviteData {
	username: string;
	password: string;
	fullname?: string;
	title?: string;
}

/**
 * Accept an invite (public): create the account with the admin-preset
 * permissions and auto-login, mirroring setupFirstUser.
 */
export async function acceptInvite(token: string, input: AcceptInviteData): Promise<void> {
	const data = await api.post<TokenResponse>(`/auth/invite/${encodeURIComponent(token)}`, input);
	await finalizeLogin(data, input.username);
}

/**
 * Refresh the current user's profile and resolved permissions from GET /me.
 * Called on app startup and after re-authentication to keep permissions fresh.
 */
export async function refreshMe(fromBoot = false): Promise<void> {
	try {
		// The startup call takes the profile from the boot request when it has it.
		const boot = fromBoot ? await takeBootPart<UserProfile>('me') : null;
		const profile = boot ? boot.value : await api.get<UserProfile>('/me');
		auth.setUser(
			profile.username || auth.username,
			profile.fullname || auth.username,
			profile.email || '',
			profile.avatar_url || undefined,
			profile.content_editor || '',
		);
		auth.setPermissions(profile.super_admin ?? false, profile.access ?? {});
		auth.setDemoMode(profile.demo_mode ?? { enabled: false });
		auth.setVersions(profile.grav_version, profile.admin_version);
	} catch {
		// Non-critical — keep existing permissions
	}
}

export async function logout(): Promise<void> {
	try {
		if (auth.refreshToken) {
			await api.post('/auth/revoke', { refresh_token: auth.refreshToken });
		}
	} catch {
		// Revocation failure is non-critical
	} finally {
		auth.logout();
		clearEditorButtonsCache();
		clearEditorDecorationsCache();
	}
}
