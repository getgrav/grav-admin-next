<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { ShieldAlert, ShieldQuestion, ChevronDown, ChevronUp, BellOff } from 'lucide-svelte';
	import { Button } from '$lib/components/ui/button';
	import { scopedKey } from '$lib/utils/scopedStorage';
	import {
		PROBE_TIMEOUT_MS,
		SNOOZE_MS,
		bannerStateFor,
		classifyExposure,
		exposureSignature,
		type BannerState,
		type ProbeResult
	} from '$lib/api/security-probes';

	// The warning shows only for a confirmed exposure. Without one, probes that came
	// back with something other than the file or a 403/404 (a bot-challenge page, a
	// login, an error) get a quieter notice: the check could not tell either way, and
	// silence would read as "no problems".
	let {
		exposed = false,
		exposedFiles = [],
		unverifiedFiles = [],
		results = []
	}: {
		exposed?: boolean;
		exposedFiles?: string[];
		unverifiedFiles?: string[];
		results?: ProbeResult[];
	} = $props();

	// Collapse and snooze are per-browser conveniences, tied to the set of exposed
	// files: if that set changes, the banner comes back in full.
	const STORAGE_KEY = scopedKey('grav_admin_security_banner');

	function load(): BannerState | null {
		try {
			return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
		} catch {
			return null;
		}
	}

	function save(state: BannerState) {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
		} catch {
			// Storage unavailable: the change still holds for this page view.
		}
	}

	let saved = $state<BannerState | null>(load());

	const unverified = $derived(!exposed && unverifiedFiles.length > 0);
	// A separate signature, so snoozing the "couldn't verify" notice never hides a later warning.
	const signature = $derived(
		unverified
			? `unverified:${exposureSignature(unverifiedFiles)}`
			: exposureSignature(exposedFiles)
	);
	const view = $derived(bannerStateFor(saved, signature));
	const pattern = $derived(classifyExposure(results));
	// Each inconclusive probe with its URL and what came back (getgrav/grav#4454).
	// Older result sets without `failure` fall back to the plain folder list.
	const unverifiedResults = $derived(results.filter((r) => r.failure && r.url));

	function failureText(probe: ProbeResult): string {
		const params = { status: probe.status ?? 0, url: probe.redirectedTo ?? '' };
		switch (probe.failure) {
			case 'timeout':
				return i18n.t('ADMIN_NEXT.SECURITY_CHECK.PROBE_TIMEOUT', {
					seconds: PROBE_TIMEOUT_MS / 1000
				});
			case 'network':
				return i18n.t('ADMIN_NEXT.SECURITY_CHECK.PROBE_NETWORK');
			case 'not-file':
				return probe.redirectedTo
					? i18n.t('ADMIN_NEXT.SECURITY_CHECK.PROBE_REDIRECTED', params)
					: i18n.t('ADMIN_NEXT.SECURITY_CHECK.PROBE_NOT_FILE', params);
			default:
				return i18n.t('ADMIN_NEXT.SECURITY_CHECK.PROBE_STATUS', params);
		}
	}

	const BODY_KEYS = {
		tmp: 'ADMIN_NEXT.SECURITY_CHECK.STORAGE_EXPOSED_TMP',
		'by-type': 'ADMIN_NEXT.SECURITY_CHECK.STORAGE_EXPOSED_BY_TYPE',
		all: 'ADMIN_NEXT.SECURITY_CHECK.STORAGE_EXPOSED_ALL',
		unknown: 'ADMIN_NEXT.SECURITY_CHECK.STORAGE_EXPOSED_BODY'
	} as const;

	function setCollapsed(collapsed: boolean) {
		saved = { signature, collapsed };
		save(saved);
	}

	function snooze() {
		saved = { signature, collapsed: view.collapsed, snoozedUntil: Date.now() + SNOOZE_MS };
		save(saved);
	}
</script>

{#if exposed && !view.snoozed}
	<div
		class="mb-4 rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-950/40 {view.collapsed
			? 'px-4 py-2'
			: 'p-4'}"
		role="alert"
	>
		<div class="flex items-start gap-3">
			{#if view.collapsed}
				<ShieldAlert size={16} class="mt-1 shrink-0 text-amber-600 dark:text-amber-300" />
			{:else}
				<div
					class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300"
				>
					<ShieldAlert size={20} />
				</div>
			{/if}
			<div class="min-w-0 flex-1">
				<div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
					<p class="min-w-0 pt-1 text-sm font-semibold text-amber-800 dark:text-amber-200">
						{i18n.t('ADMIN_NEXT.SECURITY_CHECK.STORAGE_EXPOSED_TITLE')}
						{#if view.collapsed && exposedFiles.length}
							<span class="ms-1 font-normal text-amber-700 dark:text-amber-200/80">
								({i18n.t('ADMIN_NEXT.SECURITY_CHECK.STORAGE_EXPOSED_COUNT', {
									n: exposedFiles.length
								})})
							</span>
						{/if}
					</p>
					<div class="-me-2 flex shrink-0 items-center gap-1">
						<Button
							variant="ghost"
							size="sm"
							class="h-7 text-amber-800 hover:bg-amber-100 hover:text-amber-900 dark:text-amber-200 dark:hover:bg-amber-500/20 dark:hover:text-amber-100"
							aria-expanded={!view.collapsed}
							onclick={() => setCollapsed(!view.collapsed)}
						>
							{#if view.collapsed}
								<ChevronDown size={14} />
								{i18n.t('ADMIN_NEXT.SECURITY_CHECK.SHOW_DETAILS')}
							{:else}
								<ChevronUp size={14} />
								{i18n.t('ADMIN_NEXT.SECURITY_CHECK.COLLAPSE')}
							{/if}
						</Button>
						<Button
							variant="ghost"
							size="sm"
							class="h-7 text-amber-800 hover:bg-amber-100 hover:text-amber-900 dark:text-amber-200 dark:hover:bg-amber-500/20 dark:hover:text-amber-100"
							title={i18n.t('ADMIN_NEXT.SECURITY_CHECK.SNOOZE_HINT')}
							onclick={snooze}
						>
							<BellOff size={14} />
							{i18n.t('ADMIN_NEXT.SECURITY_CHECK.SNOOZE')}
						</Button>
					</div>
				</div>
				{#if !view.collapsed}
					<p class="mt-1 text-sm text-amber-700 dark:text-amber-200/90">
						{i18n.t(BODY_KEYS[pattern])}
					</p>
					{#if exposedFiles.length}
						<ul class="mt-2 list-inside list-disc text-sm text-amber-800 dark:text-amber-200">
							{#each exposedFiles as path}
								<li><code>{path}</code></li>
							{/each}
						</ul>
					{/if}
					<p class="mt-2 text-sm text-amber-700 dark:text-amber-200/90">
						{i18n.t('ADMIN_NEXT.SECURITY_CHECK.STORAGE_EXPOSED_CDN')}
					</p>
					<a
						href="https://learn.getgrav.org/security/user-folder-exposure"
						target="_blank"
						rel="noopener noreferrer"
						class="mt-2 inline-block text-sm font-medium text-amber-800 underline underline-offset-2 hover:no-underline dark:text-amber-200"
					>
						{i18n.t('ADMIN_NEXT.SECURITY_CHECK.USER_FOLDER_EXPOSED_LEARN_MORE')}
					</a>
				{/if}
			</div>
		</div>
	</div>
{/if}
{#if unverified && !view.snoozed}
	<div
		class="mb-4 rounded-lg border border-border bg-muted/50 {view.collapsed ? 'px-4 py-2' : 'p-4'}"
		role="status"
	>
		<div class="flex items-start gap-3">
			<ShieldQuestion size={view.collapsed ? 16 : 20} class="mt-1 shrink-0 text-muted-foreground" />
			<div class="min-w-0 flex-1">
				<div class="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
					<p class="min-w-0 pt-1 text-sm font-semibold text-foreground">
						{i18n.t('ADMIN_NEXT.SECURITY_CHECK.STORAGE_UNVERIFIED_TITLE')}
					</p>
					<div class="-me-2 flex shrink-0 items-center gap-1">
						<Button
							variant="ghost"
							size="sm"
							class="h-7"
							aria-expanded={!view.collapsed}
							onclick={() => setCollapsed(!view.collapsed)}
						>
							{#if view.collapsed}
								<ChevronDown size={14} />
								{i18n.t('ADMIN_NEXT.SECURITY_CHECK.SHOW_DETAILS')}
							{:else}
								<ChevronUp size={14} />
								{i18n.t('ADMIN_NEXT.SECURITY_CHECK.COLLAPSE')}
							{/if}
						</Button>
						<Button
							variant="ghost"
							size="sm"
							class="h-7"
							title={i18n.t('ADMIN_NEXT.SECURITY_CHECK.SNOOZE_HINT')}
							onclick={snooze}
						>
							<BellOff size={14} />
							{i18n.t('ADMIN_NEXT.SECURITY_CHECK.SNOOZE')}
						</Button>
					</div>
				</div>
				{#if !view.collapsed}
					<p class="mt-1 text-sm text-muted-foreground">
						{i18n.t('ADMIN_NEXT.SECURITY_CHECK.STORAGE_UNVERIFIED_BODY')}
					</p>
					<ul class="mt-2 list-inside list-disc text-sm text-foreground">
						{#each unverifiedResults as probe}
							<li class="break-words">
								<a
									href={probe.url}
									target="_blank"
									rel="noopener noreferrer"
									class="font-mono underline underline-offset-2 hover:no-underline"
									>{probe.location}/grav-security-probe.{probe.extension}</a
								>
								<span class="text-muted-foreground">: {failureText(probe)}</span>
							</li>
						{:else}
							{#each unverifiedFiles as path}
								<li><code>{path}</code></li>
							{/each}
						{/each}
					</ul>
					<a
						href="https://learn.getgrav.org/security/user-folder-exposure"
						target="_blank"
						rel="noopener noreferrer"
						class="mt-2 inline-block text-sm font-medium text-foreground underline underline-offset-2 hover:no-underline"
					>
						{i18n.t('ADMIN_NEXT.SECURITY_CHECK.USER_FOLDER_EXPOSED_LEARN_MORE')}
					</a>
				{/if}
			</div>
		</div>
	</div>
{/if}
