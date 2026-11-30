<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { onMount, onDestroy } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { getLogs, getLogFiles, clearLog } from '$lib/api/endpoints/tools';
	import type { LogEntry, LogFile } from '$lib/api/endpoints/tools';
	import { auth } from '$lib/stores/auth.svelte';
	import { Button } from '$lib/components/ui/button';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import { usePoll } from '$lib/utils/poll.svelte';
	import { RefreshCw, Search, Trash2, X } from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';

	let entries = $state<LogEntry[]>([]);
	let loading = $state(true);
	let total = $state(0);
	let expandedRows = $state<Set<number>>(new Set());

	// Available log files (populated via /system/logs/files on mount)
	let files = $state<LogFile[]>([]);
	let selectedFile = $state('grav.log');

	// Filters — persist level, lines, and selected file in localStorage
	const stored = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem('grav_logs_prefs') || '{}') : {};
	let level = $state(stored.level ?? '');
	let perPage = $state(Number(stored.perPage) || 50);
	const storedFile = stored.file ?? '';
	let page = $state(1);
	let search = $state('');
	let searchInput = $state('');
	let searchTimeout: ReturnType<typeof setTimeout> | null = null;
	let autoRefresh = $state(false);
	const poller = usePoll(() => load(), 5000, { runImmediately: false });

	// Clearing a log is super-admin-only on the server (DELETE /system/logs);
	// hide the button rather than let anyone else hit a 403.
	const canClear = $derived(auth.isSuperAdmin);
	let confirmClear = $state(false);
	let clearing = $state(false);

	const selectedLabel = $derived(files.find((f) => f.file === selectedFile)?.label ?? selectedFile);

	function persistPrefs() {
		localStorage.setItem('grav_logs_prefs', JSON.stringify({ level, perPage: Number(perPage), file: selectedFile }));
	}

	function toggleAutoRefresh() {
		autoRefresh = !autoRefresh;
		if (autoRefresh) poller.start();
		else poller.stop();
	}

	onDestroy(() => poller.stop());

	const totalPages = $derived(Math.max(1, Math.ceil(total / perPage)));

	// Generate visible page numbers
	const visiblePages = $derived((() => {
		const pages: number[] = [];
		const maxVisible = 7;
		if (totalPages <= maxVisible) {
			for (let i = 1; i <= totalPages; i++) pages.push(i);
		} else {
			pages.push(1);
			let start = Math.max(2, page - 2);
			let end = Math.min(totalPages - 1, page + 2);
			if (page <= 3) end = Math.min(5, totalPages - 1);
			if (page >= totalPages - 2) start = Math.max(2, totalPages - 4);
			if (start > 2) pages.push(-1); // ellipsis
			for (let i = start; i <= end; i++) pages.push(i);
			if (end < totalPages - 1) pages.push(-1); // ellipsis
			pages.push(totalPages);
		}
		return pages;
	})());

	const levelColors: Record<string, string> = {
		EMERGENCY: 'bg-red-600/10 text-red-700 dark:bg-red-500/15 dark:text-red-300',
		ALERT: 'bg-red-600/10 text-red-700 dark:bg-red-500/15 dark:text-red-300',
		CRITICAL: 'bg-red-600/10 text-red-700 dark:bg-red-500/15 dark:text-red-300',
		ERROR: 'bg-red-600/10 text-red-700 dark:bg-red-500/15 dark:text-red-300',
		WARNING: 'bg-amber-600/10 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
		NOTICE: 'bg-blue-600/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
		INFO: 'bg-primary-600/10 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300',
		DEBUG: 'bg-muted text-muted-foreground',
	};

	async function loadFiles() {
		try {
			const result = await getLogFiles();
			files = result.files || [];
			// Honor stored pref only if it's still in the registered whitelist
			// (a plugin may have been disabled since last visit).
			const validStored = storedFile && files.some((f) => f.file === storedFile);
			selectedFile = validStored ? storedFile : (result.default || files[0]?.file || 'grav.log');
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.TOOLS.LOGS.FAILED_TO_LOAD_LOG_FILES'));
			// Fall back to grav.log so the viewer still works on server error.
			files = [{ file: 'grav.log', label: 'Grav System Log' }];
			selectedFile = 'grav.log';
		}
	}

	async function load() {
		loading = true;
		try {
			const result = await getLogs({ page, per_page: perPage, level: level || undefined, search: search || undefined, file: selectedFile });
			entries = result.data || [];
			total = result.meta?.pagination?.total ?? 0;
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.TOOLS.LOGS.FAILED_TO_LOAD_LOGS'));
		} finally {
			loading = false;
		}
	}

	async function handleClear() {
		confirmClear = false;
		clearing = true;
		// Live polling would race the clear and re-render the old page of
		// entries; stop it and let the caller turn it back on deliberately.
		const wasLive = autoRefresh;
		if (wasLive) toggleAutoRefresh();
		try {
			await clearLog(selectedFile);
			toast.success(i18n.t('ADMIN_NEXT.TOOLS.LOGS.LOG_CLEARED', { file: selectedLabel }));
			page = 1;
			expandedRows = new Set();
			await load();
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.TOOLS.LOGS.FAILED_TO_CLEAR_LOG'));
		} finally {
			clearing = false;
		}
	}

	function handleFilterChange() {
		page = 1;
		persistPrefs();
		load();
	}

	function handleSearchInput(e: Event) {
		searchInput = (e.target as HTMLInputElement).value;
		if (searchTimeout) clearTimeout(searchTimeout);
		searchTimeout = setTimeout(() => {
			search = searchInput;
			handleFilterChange();
		}, 400);
	}

	function clearSearch() {
		searchInput = '';
		search = '';
		handleFilterChange();
	}

	function goToPage(p: number) {
		page = p;
		expandedRows = new Set();
		load();
	}

	function toggleRow(i: number) {
		const next = new Set(expandedRows);
		if (next.has(i)) next.delete(i); else next.add(i);
		expandedRows = next;
	}

	function formatDate(dateStr: string): string {
		const d = new Date(dateStr);
		return d.toLocaleString(undefined, {
			month: 'short', day: 'numeric',
			hour: '2-digit', minute: '2-digit', second: '2-digit',
		});
	}

	onMount(async () => {
		await loadFiles();
		await load();
	});
</script>

<div class="space-y-4">
	<!-- Filters -->
	<div class="flex flex-wrap items-center gap-3">
		<!-- Search -->
		<div class="relative">
			<Search size={14} class="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
			<input
				type="text"
				class="h-9 rounded-md border border-input bg-background ps-8 pe-8 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
				style="width: 220px;"
				placeholder={i18n.t('ADMIN_NEXT.TOOLS.LOGS.SEARCH_MESSAGES')}
				value={searchInput}
				oninput={handleSearchInput}
				onkeydown={(e) => { if (e.key === 'Escape') clearSearch(); }}
			/>
			{#if searchInput}
				<button
					class="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
					onclick={clearSearch}
				>
					<X size={14} />
				</button>
			{/if}
		</div>

		{#if files.length > 1}
			<select
				class="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
				aria-label={i18n.t('ADMIN_NEXT.TOOLS.LOGS.LOG_FILE')}
				bind:value={selectedFile}
				onchange={handleFilterChange}
			>
				{#each files as f (f.file)}
					<option value={f.file}>{f.label}</option>
				{/each}
			</select>
		{/if}

		<select
			class="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
			bind:value={level}
			onchange={handleFilterChange}
		>
			<option value="">{i18n.t('ADMIN_NEXT.TOOLS.LOGS.ALL_LEVELS')}</option>
			<option value="EMERGENCY">{i18n.t('ADMIN_NEXT.TOOLS.LOGS.EMERGENCY')}</option>
			<option value="ALERT">Alert</option>
			<option value="CRITICAL">{i18n.t('ADMIN_NEXT.TOOLS.LOGS.CRITICAL')}</option>
			<option value="ERROR">Error</option>
			<option value="WARNING">{i18n.t('ADMIN_NEXT.TOOLS.LOGS.WARNING')}</option>
			<option value="NOTICE">{i18n.t('ADMIN_NEXT.TOOLS.LOGS.NOTICE')}</option>
			<option value="INFO">Info</option>
			<option value="DEBUG">Debug</option>
		</select>

		<select
			class="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
			bind:value={perPage}
			onchange={handleFilterChange}
		>
			<option value={25}>{i18n.t('ADMIN_NEXT.TOOLS.LOGS.25_LINES')}</option>
			<option value={50}>{i18n.t('ADMIN_NEXT.TOOLS.LOGS.50_LINES')}</option>
			<option value={100}>{i18n.t('ADMIN_NEXT.TOOLS.LOGS.100_LINES')}</option>
			<option value={200}>{i18n.t('ADMIN_NEXT.TOOLS.LOGS.200_LINES')}</option>
		</select>

		<Button size="sm" variant="outline" onclick={load}>
			<RefreshCw size={14} />
			{i18n.t('ADMIN_NEXT.TOOLS.LOGS.REFRESH')}
		</Button>

		<button
			class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors
				{autoRefresh
					? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
					: 'border-border text-muted-foreground hover:bg-accent hover:text-accent-foreground'}"
			onclick={toggleAutoRefresh}
		>
			<span class="relative flex h-2 w-2">
				{#if autoRefresh}
					<span class="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
				{/if}
				<span class="relative inline-flex h-2 w-2 rounded-full {autoRefresh ? 'bg-emerald-500' : 'bg-muted-foreground/40'}"></span>
			</span>
			Live
		</button>

		{#if canClear}
			<!-- Red pair rather than `text-destructive`: that token is a dark fill
			     meant to sit behind white text, so as a text colour it reads as
			     near-black against the dark background. These are the same shades the
			     log-level badges use, legible in both themes. -->
			<Button
				size="sm"
				variant="outline"
				class="border-red-600/30 text-red-700 hover:border-red-600/50 hover:bg-red-600/10 hover:text-red-800 dark:border-red-500/30 dark:text-red-300 dark:hover:border-red-500/50 dark:hover:bg-red-500/15 dark:hover:text-red-200"
				disabled={clearing}
				onclick={() => (confirmClear = true)}
			>
				<Trash2 size={14} />
				{i18n.t('ADMIN_NEXT.TOOLS.LOGS.CLEAR_LOG')}
			</Button>
		{/if}

		<span class="ms-auto text-xs text-muted-foreground">
			{search
				? i18n.t('ADMIN_NEXT.TOOLS.LOGS.ENTRY_COUNT_MATCHING', { count: total, search })
				: i18n.t('ADMIN_NEXT.TOOLS.LOGS.ENTRY_COUNT', { count: total })}
		</span>
	</div>

	<!-- Log Table -->
	<div class="rounded-lg border border-border bg-card">
		{#if loading}
			<div class="p-8 text-center text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.TOOLS.LOGS.LOADING_LOGS')}</div>
		{:else if entries.length === 0}
			<div class="p-8 text-center text-sm text-muted-foreground">
				{search
					? i18n.t('ADMIN_NEXT.TOOLS.LOGS.NO_ENTRIES_MATCHING', { search })
					: i18n.t('ADMIN_NEXT.TOOLS.LOGS.NO_ENTRIES')}
			</div>
		{:else}
			<div class="overflow-x-auto">
				<table class="w-full text-sm">
					<thead>
						<tr class="border-b border-border text-start text-xs font-medium text-muted-foreground">
							<th class="whitespace-nowrap px-4 py-3">Date</th>
							<th class="px-4 py-3">Level</th>
							<th class="px-4 py-3">{i18n.t('ADMIN_NEXT.TOOLS.LOGS.MESSAGE')}</th>
						</tr>
					</thead>
					<tbody>
						{#each entries as entry, i (i)}
							<tr
								class="border-b border-border last:border-0 cursor-pointer hover:bg-muted/30"
								onclick={() => toggleRow(i)}
							>
								<td class="whitespace-nowrap px-4 py-2.5 align-top font-mono text-xs text-muted-foreground">
									{formatDate(entry.date)}
								</td>
								<td class="px-4 py-2.5 align-top">
									<span class="inline-flex items-center rounded-md px-2 py-0.5 text-[0.6875rem] font-medium {levelColors[entry.level] ?? 'bg-muted text-muted-foreground'}">
										{entry.level}
									</span>
								</td>
								<td class="px-4 py-2.5 text-foreground {expandedRows.has(i) ? 'whitespace-pre-wrap break-all' : 'max-w-[600px] truncate'}">
									{entry.message}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</div>

	<!-- Pagination -->
	{#if totalPages > 1}
		<div class="flex items-center justify-between text-sm">
			<span class="text-xs text-muted-foreground">
				Showing {((page - 1) * perPage) + 1}–{Math.min(page * perPage, total)} of {total.toLocaleString()}
			</span>
			<div class="flex items-center gap-1">
				<Button size="sm" variant="outline" disabled={page <= 1} onclick={() => goToPage(page - 1)}>
					<DirectionalIcon name="chevron-back" size={14} />
				</Button>
				{#each visiblePages as p, idx (idx)}
					{#if p === -1}
						<span class="px-1.5 text-xs text-muted-foreground">...</span>
					{:else}
						<button
							class="inline-flex h-8 min-w-[2rem] items-center justify-center rounded-md text-xs font-medium transition-colors
								{p === page ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}"
							onclick={() => goToPage(p)}
						>
							{p}
						</button>
					{/if}
				{/each}
				<Button size="sm" variant="outline" disabled={page >= totalPages} onclick={() => goToPage(page + 1)}>
					<DirectionalIcon name="chevron-forward" size={14} />
				</Button>
			</div>
		</div>
	{/if}
</div>

<ConfirmModal
	open={confirmClear}
	title={i18n.t('ADMIN_NEXT.TOOLS.LOGS.CLEAR_LOG')}
	message={i18n.t('ADMIN_NEXT.TOOLS.LOGS.CLEAR_LOG_CONFIRM', { file: selectedLabel })}
	confirmLabel={i18n.t('ADMIN_NEXT.TOOLS.LOGS.CLEAR_LOG')}
	cancelLabel={i18n.t('ADMIN_NEXT.CANCEL')}
	variant="destructive"
	onconfirm={handleClear}
	oncancel={() => { confirmClear = false; }}
/>
