<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { base } from '$app/paths';
	import { isModifiedClick } from '$lib/utils/navLink';
	import { getUsers, getUserFilters, getUserColumns, getUserRowActions, executeUserRowAction, type UserInfo, type UsersPage, type UserFilterTab, type UserColumn, type UserRowAction } from '$lib/api/endpoints/users';
	import { getDirectoryMetadata, type FlexDetailConfig } from '$lib/api/endpoints/flexObjects';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { onMount } from 'svelte';
	import { resolveAvatarUrl } from '$lib/utils/avatar';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import { toast } from 'svelte-sonner';
	import { faIconClass } from '$lib/utils/fa-icon';
	import { canRunUserRowActions, confirmUserRowAction, userRowActionsFor } from '$lib/utils/user-row-action';
	import {
		Search, User, Plus, Loader2,
		Mail, MailPlus, Shield, ShieldCheck, ShieldOff, BadgeCheck,
		LayoutGrid, Table as TableIcon, Pencil, Trash2, KeyRound, UsersRound
	} from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import UsersTabNav from '$lib/components/users/UsersTabNav.svelte';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import UsersTableView from '$lib/components/users/UsersTableView.svelte';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import TypeaheadFilter from '$lib/components/ui/TypeaheadFilter.svelte';
	import { deleteUser, updateUser } from '$lib/api/endpoints/users';
	import { getPermissionsBlueprint } from '$lib/api/endpoints/blueprints';
	import { getAllGroups, type GroupInfo } from '$lib/api/endpoints/groups';
	import { prefs } from '$lib/stores/preferences.svelte';
	import { canWrite } from '$lib/utils/permissions';
	import { auth } from '$lib/stores/auth.svelte';
	import {
		flattenAccess,
		isSuperAdmin,
		hasBackendAccess,
		permissionFilterOptions,
		type AccessFilterOption,
	} from '$lib/utils/user-access';

	const canEditUsers = $derived(canWrite('users'));

	let data = $state<UsersPage | null>(null);
	let loading = $state(true);
	let search = $state('');
	let accessFilter = $state<string | null>(null);
	let groupFilter = $state<string | null>(null);
	let currentPage = $state(1);
	// Plugin-contributed Users-list tabs (onApiUserListFilters). The built-in
	// "all" tab is present unless a plugin suppresses it (showAll:false); the row
	// only renders when there's more than one tab to choose between.
	let filterTabs = $state<UserFilterTab[]>([]);
	// The tab the client lands on with no ?filter in the URL. A plugin can
	// nominate one via defaultFilter; core validates it against the caller's tabs.
	let defaultFilter = $state('all');
	// The filter is route state: read it from ?filter=, fall back to the plugin
	// default. Deriving from the URL makes hard-loaded links, refresh, and
	// back/forward all resolve to the right tab (grav-plugin-admin2#51).
	const activeFilter = $derived(page.url.searchParams.get('filter') ?? defaultFilter);
	// Gate the first list fetch on the filter policy so the initial request
	// already carries the right filter — no unfiltered flash then re-fetch.
	let filtersReady = $state(false);
	let selectedUsername = $state<string | null>(null);
	let pendingDelete = $state<string | null>(null);
	let confirmDeleteOpen = $state(false);
	let usersDetail = $state<FlexDetailConfig | null>(null);
	// Plugin-declared extra columns (onApiUserListColumns). Their per-user values
	// arrive inside each UserInfo.extra on the list response — no extra fetch.
	let userColumns = $state<UserColumn[]>([]);
	// Plugin-declared per-user action buttons (onApiUserListRowActions). Rendered
	// in the table's Actions cell; each executes server-side via POST.
	let userRowActions = $state<UserRowAction[]>([]);
	// Key `${username}:${actionId}` of the row action currently running, so only
	// that one button shows a spinner.
	let runningRowAction = $state<string | null>(null);
	// The site's groups, so an account that is super through a group can be told
	// apart: only a super admin can run its row actions (canRunUserRowActions).
	let siteGroups = $state<GroupInfo[]>([]);
	const perPage = 20;

	// Filter sources for the type-ahead controls (loaded once).
	let permissionOptions = $state<AccessFilterOption[]>([]);
	let groupOptions = $state<AccessFilterOption[]>([]);
	let filtersLoading = $state(true);

	const hasActiveFilters = $derived(!!search.trim() || !!accessFilter || !!groupFilter);

	// Search + access + group are all resolved server-side, so the list the API
	// returns is already the filtered set for this page.
	const filtered = $derived(data?.users ?? []);

	const selectedUser = $derived(
		selectedUsername ? data?.users.find((u) => u.username === selectedUsername) ?? null : null,
	);

	function currentFilters() {
		return {
			search: search.trim() || undefined,
			access: accessFilter ?? undefined,
			group: groupFilter ?? undefined,
			filter: activeFilter !== 'all' ? activeFilter : undefined,
		};
	}

	async function loadUsers(page = 1) {
		loading = true;
		try {
			data = await getUsers(page, perPage, currentFilters());
			currentPage = data.page;
			// Keep a valid selection: the previously selected user may have been
			// filtered out of the current page.
			if (selectedUsername && !data.users.some((u) => u.username === selectedUsername)) {
				selectedUsername = data.users[0]?.username ?? null;
			} else if (!selectedUsername && data.users.length > 0) {
				selectedUsername = data.users[0].username;
			}
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.USERS.FAILED_TO_LOAD_USERS'));
		} finally {
			loading = false;
		}
	}

	async function loadFilterTabs() {
		try {
			const policy = await getUserFilters();
			filterTabs = policy.tabs;
			defaultFilter = policy.defaultFilter || 'all';
		} catch {
			// No tabs (e.g. the caller lacks api.users.read) — the listing still
			// works; the tab row simply stays hidden.
			filterTabs = [];
			defaultFilter = 'all';
		} finally {
			filtersReady = true;
		}
	}

	// Reflect the chosen tab in the URL so refresh, deep-links, back/forward and
	// copied URLs all round-trip. activeFilter derives from the URL, so the goto
	// is what actually switches tabs. The default filter stays as the clean URL.
	function selectFilter(id: string) {
		const url = new URL(page.url);
		if (id === defaultFilter) {
			url.searchParams.delete('filter');
		} else {
			url.searchParams.set('filter', id);
		}
		goto(url, { keepFocus: true, noScroll: true });
	}

	async function loadUserColumns() {
		// Tolerant of an API plugin that predates the columns contract — returns
		// []. No columns simply means the table renders exactly as before.
		userColumns = await getUserColumns();
	}

	async function loadUserRowActions() {
		// Tolerant of an API plugin that predates the row-actions contract —
		// returns []. No actions means the Actions cell renders as before.
		userRowActions = await getUserRowActions();
	}

	// Execute a plugin-declared row action against one user. The button's
	// visibility is only a hint — the server re-authorizes the action and its
	// handler re-checks the target — so we just fire and reflect the result:
	// a toast for the message, a new-tab (noopener) open for any safe url the
	// server returned, then a list refresh in case the action changed state.
	async function handleRowAction(action: UserRowAction, user: UserInfo) {
		if (!(await confirmUserRowAction(action, user))) return;

		const key = `${user.username}:${action.id}`;
		runningRowAction = key;
		try {
			const result = await executeUserRowAction(user.username, action.id);
			if (result.message) {
				(result.status === 'error' ? toast.error : toast.success)(result.message);
			}
			if (result.url) {
				window.open(result.url, '_blank', 'noopener');
			}
			// Reflect any state the action changed (e.g. enable/disable, metadata).
			loadUsers(currentPage);
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.USER_ROW_ACTION_FAILED', { label: action.label }));
		} finally {
			if (runningRowAction === key) runningRowAction = null;
		}
	}

	async function loadUsersDetailMetadata() {
		try {
			const metadata = await getDirectoryMetadata('user-accounts');
			usersDetail = metadata.list.detail?.enabled ? metadata.list.detail : null;
		} catch {
			usersDetail = null;
		}
	}

	async function loadFilterOptions() {
		filtersLoading = true;
		try {
			const [perms, allGroups] = await Promise.all([
				getPermissionsBlueprint(),
				getAllGroups(),
			]);
			permissionOptions = permissionFilterOptions(perms);
			siteGroups = allGroups;
			groupOptions = allGroups.map((g) => ({
				value: g.groupname,
				label: g.readableName || g.groupname,
				hint: g.groupname,
			}));
		} catch {
			// Filter controls degrade to empty option lists; the listing still works.
		} finally {
			filtersLoading = false;
		}
	}

	function clearFilters() {
		search = '';
		accessFilter = null;
		groupFilter = null;
	}

	// Below the lg breakpoint the detail panel is hidden, so a single tap
	// would otherwise do nothing visible. Navigate straight to edit instead.
	const hasDetailPanel = () =>
		typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;

	function selectUser(username: string) {
		if (!hasDetailPanel()) {
			openUserEdit(username);
			return;
		}
		selectedUsername = username;
	}

	function openUserEdit(username: string) {
		goto(`${base}/users/${encodeURIComponent(username)}`);
	}

	function requestDelete(username: string) {
		pendingDelete = username;
		confirmDeleteOpen = true;
	}

	async function confirmDelete() {
		const username = pendingDelete;
		confirmDeleteOpen = false;
		pendingDelete = null;
		if (!username) return;
		try {
			await deleteUser(username);
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.USER_DELETED', { username }));
			loadUsers(currentPage);
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.USER_DELETE_FAILED', { username }));
		}
	}

	let togglingUsername = $state<string | null>(null);

	async function handleToggleState(user: UserInfo) {
		const next = user.state === 'enabled' ? 'disabled' : 'enabled';
		togglingUsername = user.username;
		try {
			await updateUser(user.username, { state: next });
			toast.success(
				next === 'enabled'
					? i18n.t('ADMIN_NEXT.TOASTS.USER_ENABLED', { username: user.username })
					: i18n.t('ADMIN_NEXT.TOASTS.USER_DISABLED', { username: user.username })
			);
			loadUsers(currentPage);
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err);
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.USER_STATE_FAILED', { username: user.username, detail }));
		} finally {
			togglingUsername = null;
		}
	}

	function getInitials(user: UserInfo): string {
		if (user.fullname) {
			return user.fullname
				.split(' ')
				.map((n) => n[0])
				.join('')
				.toUpperCase()
				.slice(0, 2);
		}
		return user.username.slice(0, 2).toUpperCase();
	}

	function formatDate(iso: string | null): string {
		if (!iso) return '—';
		return new Date(iso).toLocaleDateString(undefined, {
			year: 'numeric',
			month: 'short',
			day: 'numeric',
		});
	}

	// Reload (resetting to page 1) whenever search or a filter changes. Search
	// text is debounced; filter picks resolve on the next tick. Callers without
	// api.users.read get an auto-filtered listing (just their own row) from the
	// API, so the list page renders for everyone.
	let reloadTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		// Track the filter inputs so this effect re-runs on any change.
		void search;
		void accessFilter;
		void groupFilter;
		void activeFilter;
		// Hold the first fetch until the filter policy resolves, so the initial
		// request already carries the deep-linked/default filter.
		if (!filtersReady) return;
		clearTimeout(reloadTimer);
		reloadTimer = setTimeout(() => loadUsers(1), 250);
		return () => clearTimeout(reloadTimer);
	});

	// Refetch when any user mutation happens elsewhere or on tab refocus.
	onMount(() => {
		loadFilterOptions();
		loadFilterTabs();
		loadUserColumns();
		loadUserRowActions();
		loadUsersDetailMetadata();
		const unsubUsers = invalidations.subscribe('users:*', () => loadUsers(currentPage));
		const unsubFocus = invalidations.subscribe('*:focus', () => loadUsers(currentPage));
		return () => { unsubUsers(); unsubFocus(); };
	});
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.USERS.USERS_GRAV_ADMIN')}</title>
</svelte:head>

<div class="flex h-full flex-col">
	<!-- Header -->
	<StickyHeader noBorder>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div>
						<h1 class="font-semibold tracking-tight text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-xl'}">Users</h1>
						{#if !scrolled && data}
							<p class="mt-0.5 text-xs text-muted-foreground">{data.total} account{data.total !== 1 ? 's' : ''}</p>
						{/if}
					</div>
					{#if canEditUsers}
					<div class="flex items-center gap-2">
						<Button variant="outline" size="sm" onclick={() => goto(`${base}/users/invite`)}>
							<MailPlus size={14} class="me-1.5" />
							{i18n.t('ADMIN_NEXT.INVITATIONS.INVITE')}
						</Button>
						<Button size="sm" onclick={() => goto(`${base}/users/new`)}>
							<Plus size={14} />
							{i18n.t('ADMIN_NEXT.USERS.ADD_USER')}
						</Button>
					</div>
					{/if}
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	<UsersTabNav />

	<!-- Plugin-contributed list filter tabs (onApiUserListFilters). Hidden until
	     a plugin adds at least one tab alongside the built-in "All Users". -->
	{#if filterTabs.length > 1}
		<Tabs items={filterTabs} active={activeFilter} onchange={selectFilter} />
	{/if}

	{#if loading && !data}
		<div class="flex flex-1 items-center justify-center">
			<Loader2 size={24} class="animate-spin text-muted-foreground" />
		</div>
	{:else}
		<!-- Toolbar -->
		<div class="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
			<div class="relative min-w-[12rem] flex-1">
				<Search size={14} class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
				<input
					type="text"
					class="h-8 w-full rounded-md border border-input bg-muted/50 ps-9 pe-8 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
					placeholder={i18n.t('ADMIN_NEXT.USERS.SEARCH_USERS')}
					bind:value={search}
				/>
				{#if loading}
					<Loader2 size={14} class="absolute end-3 top-1/2 -translate-y-1/2 animate-spin text-muted-foreground" />
				{/if}
			</div>

			<!-- Permission / group filters -->
			<TypeaheadFilter
				label={i18n.t('ADMIN_NEXT.USERS_FILTER.PERMISSION')}
				options={permissionOptions}
				loading={filtersLoading}
				bind:value={accessFilter}
			>
				{#snippet icon()}<KeyRound size={14} />{/snippet}
			</TypeaheadFilter>
			<TypeaheadFilter
				label={i18n.t('ADMIN_NEXT.USERS_FILTER.GROUP')}
				options={groupOptions}
				loading={filtersLoading}
				bind:value={groupFilter}
			>
				{#snippet icon()}<UsersRound size={14} />{/snippet}
			</TypeaheadFilter>
			{#if hasActiveFilters}
				<button
					type="button"
					class="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[0.75rem] font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
					onclick={clearFilters}
				>
					{i18n.t('ADMIN_NEXT.USERS_FILTER.CLEAR_ALL')}
				</button>
			{/if}

			<div class="ms-auto inline-flex rounded-md border border-border shadow-sm">
				<button
					class="inline-flex h-8 items-center gap-1.5 px-3 text-[0.75rem] font-medium transition-colors first:rounded-l-md last:rounded-r-md
						{prefs.usersViewMode === 'cards'
							? 'bg-accent text-accent-foreground'
							: 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'}"
					onclick={() => prefs.usersViewMode = 'cards'}
					title={i18n.t('ADMIN_NEXT.USERS_TABLE.CARDS')}
				>
					<LayoutGrid size={14} />
					<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.USERS_TABLE.CARDS')}</span>
				</button>
				<button
					class="inline-flex h-8 items-center gap-1.5 px-3 text-[0.75rem] font-medium transition-colors first:rounded-l-md last:rounded-r-md
						{prefs.usersViewMode === 'table'
							? 'bg-accent text-accent-foreground'
							: 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'}"
					onclick={() => prefs.usersViewMode = 'table'}
					title={i18n.t('ADMIN_NEXT.USERS_TABLE.TABLE')}
				>
					<TableIcon size={14} />
					<span class="hidden sm:inline">{i18n.t('ADMIN_NEXT.USERS_TABLE.TABLE')}</span>
				</button>
			</div>
		</div>

		{#if !data || (filtered.length === 0 && hasActiveFilters)}
			<div class="flex flex-1 flex-col items-center justify-center gap-1 px-4 py-12 text-center">
				<p class="text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.USERS_FILTER.NO_MATCHES_FILTERS')}</p>
				<button
					type="button"
					class="text-xs font-medium text-primary-text hover:underline"
					onclick={clearFilters}
				>
					{i18n.t('ADMIN_NEXT.USERS_FILTER.CLEAR_ALL')}
				</button>
			</div>
		{:else if prefs.usersViewMode === 'table'}
			<div class="flex-1 overflow-y-auto">
				<UsersTableView
					users={filtered}
					canEdit={canEditUsers}
					detail={usersDetail}
					columns={userColumns}
					rowActions={userRowActions}
					canRunRowActions={(user) => canRunUserRowActions(user, siteGroups)}
					{togglingUsername}
					{runningRowAction}
					onEdit={openUserEdit}
					onDelete={canEditUsers ? requestDelete : undefined}
					onToggleState={canEditUsers ? handleToggleState : undefined}
					onRowAction={handleRowAction}
					onFilterPermission={(perm) => { accessFilter = perm; groupFilter = null; }}
				/>
				{#if data.totalPages > 1}
					<div class="flex items-center justify-between border-t border-border px-4 py-2">
						<span class="text-xs text-muted-foreground">
							{i18n.t('ADMIN_NEXT.PAGINATION.PAGE_OF', { current: currentPage, total: data.totalPages })}
						</span>
						<div class="flex items-center gap-1">
							<Button variant="outline" size="icon" disabled={currentPage <= 1} onclick={() => loadUsers(currentPage - 1)} class="h-7 w-7">
								<DirectionalIcon name="chevron-back" size={14} />
							</Button>
							<Button variant="outline" size="icon" disabled={currentPage >= data.totalPages} onclick={() => loadUsers(currentPage + 1)} class="h-7 w-7">
								<DirectionalIcon name="chevron-forward" size={14} />
							</Button>
						</div>
					</div>
				{/if}
			</div>
		{:else}
		<!-- Main content: list + detail panel -->
		<div class="flex flex-1 overflow-hidden">
			<!-- User list -->
			<div class="flex w-full flex-col border-e border-border lg:w-[400px] xl:w-[440px]">
				<div class="flex-1 overflow-y-auto">
					{#each filtered as user (user.username)}
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<div
							class="flex w-full items-center gap-3 border-b border-border px-4 py-3 text-start transition-colors
								{selectedUsername === user.username ? 'bg-accent' : 'hover:bg-muted/50'}"
							onclick={() => selectUser(user.username)}
							ondblclick={() => openUserEdit(user.username)}
						>
							<!-- Avatar -->
							<img
								src={resolveAvatarUrl(user.avatar_url, user.email, user.fullname, user.username)}
								alt={user.fullname ?? user.username}
								class="h-10 w-10 shrink-0 rounded-full object-cover"
							/>

							<!-- Info -->
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-1.5">
									<span class="truncate text-sm font-medium text-foreground">
										{user.fullname || user.username}
									</span>
									{#if isSuperAdmin(user)}
										<span class="inline-flex shrink-0" title={i18n.t('ADMIN_NEXT.USERS.SUPER_ADMIN')}>
											<ShieldCheck size={13} class="text-amber-500" />
										</span>
									{:else if hasBackendAccess(user)}
										<span class="inline-flex shrink-0" title={i18n.t('ADMIN_NEXT.USERS_FILTER.BACKEND_ACCESS')}>
											<Shield size={13} class="text-sky-500" />
										</span>
									{/if}
								</div>
								<p class="truncate text-xs text-muted-foreground">{user.email ?? user.username}</p>
							</div>

							<!-- State toggle. Not on your own row: the API refuses to let you
							     disable yourself, so it shows as a plain badge there. -->
							{#if canEditUsers && user.username !== auth.username}
								<button
									type="button"
									class="shrink-0 rounded-full px-2.5 py-0.5 text-[0.625rem] font-medium transition-colors
										{user.state === 'enabled'
											? 'bg-green-500/15 text-green-600 hover:bg-green-500/25 dark:text-green-400'
											: 'bg-red-500/15 text-red-600 hover:bg-red-500/25 dark:text-red-400'}"
									onclick={(e) => { e.stopPropagation(); handleToggleState(user); }}
									disabled={togglingUsername === user.username}
									title={user.state === 'enabled' ? i18n.t('ADMIN_NEXT.USERS_TABLE.DISABLED') : i18n.t('ADMIN_NEXT.USERS_TABLE.ENABLED')}
								>
									{#if togglingUsername === user.username}
										<Loader2 size={10} class="inline animate-spin" />
									{:else}
										{user.state === 'enabled' ? i18n.t('ADMIN_NEXT.USERS_TABLE.ENABLED') : i18n.t('ADMIN_NEXT.USERS_TABLE.DISABLED')}
									{/if}
								</button>
							{:else}
								<span class="shrink-0 rounded-full px-2.5 py-0.5 text-[0.625rem] font-medium
									{user.state === 'enabled'
										? 'bg-green-500/15 text-green-600 dark:text-green-400'
										: 'bg-red-500/15 text-red-600 dark:text-red-400'}">
									{user.state === 'enabled' ? i18n.t('ADMIN_NEXT.USERS_TABLE.ENABLED') : i18n.t('ADMIN_NEXT.USERS_TABLE.DISABLED')}
								</span>
							{/if}

							{#if canEditUsers}
								<a
									class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
									href="{base}/users/{encodeURIComponent(user.username)}"
									onclick={(e) => {
										e.stopPropagation();
										if (isModifiedClick(e)) return;
										e.preventDefault();
										openUserEdit(user.username);
									}}
									aria-label={i18n.t('ADMIN_NEXT.USERS_TABLE.EDIT')}
									title={i18n.t('ADMIN_NEXT.USERS_TABLE.EDIT')}
								>
									<Pencil size={12} />
								</a>
								<button
									type="button"
									class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
									onclick={(e) => { e.stopPropagation(); requestDelete(user.username); }}
									aria-label={i18n.t('ADMIN_NEXT.USERS_TABLE.DELETE')}
									title={i18n.t('ADMIN_NEXT.USERS_TABLE.DELETE')}
								>
									<Trash2 size={12} />
								</button>
							{/if}
						</div>
					{/each}

					{#if filtered.length === 0}
						<div class="px-4 py-8 text-center text-sm text-muted-foreground">
							{search ? 'No users match your search' : 'No users found'}
						</div>
					{/if}
				</div>

				<!-- Pagination -->
				{#if data.totalPages > 1}
					<div class="flex items-center justify-between border-t border-border px-4 py-2">
						<span class="text-xs text-muted-foreground">
							Page {currentPage} of {data.totalPages}
						</span>
						<div class="flex items-center gap-1">
							<Button
								variant="outline"
								size="icon"
								disabled={currentPage <= 1}
								onclick={() => loadUsers(currentPage - 1)}
								class="h-7 w-7"
							>
								<DirectionalIcon name="chevron-back" size={14} />
							</Button>
							<Button
								variant="outline"
								size="icon"
								disabled={currentPage >= data.totalPages}
								onclick={() => loadUsers(currentPage + 1)}
								class="h-7 w-7"
							>
								<DirectionalIcon name="chevron-forward" size={14} />
							</Button>
						</div>
					</div>
				{/if}
			</div>

			<!-- Detail panel -->
			<div class="hidden flex-1 overflow-y-auto lg:block">
				{#if selectedUser}
					<div class="p-6">
						<!-- User header -->
						<div class="flex items-start gap-4">
							<img
								src={resolveAvatarUrl(selectedUser.avatar_url, selectedUser.email, selectedUser.fullname, selectedUser.username)}
								alt={selectedUser.fullname ?? selectedUser.username}
								class="h-16 w-16 shrink-0 rounded-full object-cover shadow-md"
							/>
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-2">
									<h2 class="text-lg font-semibold text-foreground">
										{selectedUser.fullname || selectedUser.username}
									</h2>
									{#if isSuperAdmin(selectedUser)}
										<span class="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
											<ShieldCheck size={11} />
											{i18n.t('ADMIN_NEXT.USERS.SUPER_ADMIN')}
										</span>
									{:else if hasBackendAccess(selectedUser)}
										<span class="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-xs font-medium text-sky-600 dark:text-sky-400">
											<Shield size={11} />
											{i18n.t('ADMIN_NEXT.USERS_FILTER.BACKEND_ACCESS')}
										</span>
									{/if}
								</div>
								<p class="mt-0.5 text-sm text-muted-foreground">@{selectedUser.username}</p>
							</div>
							<div class="flex items-center gap-2">
								{#if canEditUsers}
									{#if selectedUser.username !== auth.username}
									<button
										type="button"
										class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium transition-colors disabled:opacity-50
											{selectedUser.state === 'enabled'
												? 'text-green-600 hover:bg-green-500/10 dark:text-green-400'
												: 'text-red-600 hover:bg-red-500/10 dark:text-red-400'}"
										onclick={() => handleToggleState(selectedUser)}
										disabled={togglingUsername === selectedUser.username}
									>
										{#if togglingUsername === selectedUser.username}
											<Loader2 size={13} class="animate-spin" />
										{:else if selectedUser.state === 'enabled'}
											<ShieldCheck size={13} />
										{:else}
											<ShieldOff size={13} />
										{/if}
										{selectedUser.state === 'enabled' ? i18n.t('ADMIN_NEXT.USERS_TABLE.ENABLED') : i18n.t('ADMIN_NEXT.USERS_TABLE.DISABLED')}
									</button>
									{/if}
									<button
										type="button"
										class="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
										onclick={() => requestDelete(selectedUser.username)}
										aria-label={i18n.t('ADMIN_NEXT.USERS_TABLE.DELETE')}
										title={i18n.t('ADMIN_NEXT.USERS_TABLE.DELETE')}
									>
										<Trash2 size={14} />
									</button>
								{/if}
								<!-- Plugin-declared actions (onApiUserListRowActions), icon only like the
								     table rows' and Delete. The server lists only the ones the caller may
								     run, and checks again when one runs. -->
								{#each canRunUserRowActions(selectedUser, siteGroups) ? userRowActionsFor(userRowActions, selectedUser) : [] as action (action.id)}
									{@const running = runningRowAction === `${selectedUser.username}:${action.id}`}
									<button
										type="button"
										class="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
										onclick={() => handleRowAction(action, selectedUser)}
										disabled={running}
										aria-label={action.label}
										title={action.label}
									>
										{#if running}
											<Loader2 size={14} class="animate-spin" />
										{:else}
											<i class="{faIconClass(action.icon) || 'fa-solid fa-list'} text-[0.8125rem] leading-none"></i>
										{/if}
									</button>
								{/each}
								<button
									type="button"
									class="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
									onclick={() => openUserEdit(selectedUser.username)}
								>
									Edit
									<DirectionalIcon name="chevron-forward" size={14} />
								</button>
							</div>
						</div>

						<!-- Metadata grid -->
						<div class="mt-6 grid grid-cols-2 gap-4">
							{#if selectedUser.email}
								<div>
									<dt class="text-xs font-medium text-muted-foreground">Email</dt>
									<dd class="mt-0.5 flex items-center gap-1 text-sm text-foreground">
										<Mail size={12} class="text-muted-foreground" />
										{selectedUser.email}
									</dd>
								</div>
							{/if}

							{#if selectedUser.title}
								<div>
									<dt class="text-xs font-medium text-muted-foreground">Title</dt>
									<dd class="mt-0.5 text-sm text-foreground">{selectedUser.title}</dd>
								</div>
							{/if}

							<div>
								<dt class="text-xs font-medium text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.HEADER_STATUS')}</dt>
								<dd class="mt-0.5 text-sm">
									<span class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium
										{selectedUser.state === 'enabled'
											? 'bg-green-500/15 text-green-600 dark:text-green-400'
											: 'bg-red-500/15 text-red-600 dark:text-red-400'}">
										{selectedUser.state === 'enabled' ? 'Enabled' : 'Disabled'}
									</span>
								</dd>
							</div>

							<div>
								<dt class="text-xs font-medium text-muted-foreground">{i18n.t('ADMIN_NEXT.USERS.CREATED')}</dt>
								<dd class="mt-0.5 text-sm text-foreground">{formatDate(selectedUser.created)}</dd>
							</div>
						</div>

						<!-- Groups -->
						{#if selectedUser.groups?.length}
							<div class="mt-5">
								<dt class="text-xs font-medium text-muted-foreground">{i18n.t('ADMIN_NEXT.USERS_FILTER.GROUPS')}</dt>
								<dd class="mt-1.5 flex flex-wrap gap-1.5">
									{#each selectedUser.groups as group}
										<button
											type="button"
											class="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs transition-colors hover:bg-accent"
											onclick={() => { groupFilter = group; accessFilter = null; }}
											title={i18n.t('ADMIN_NEXT.USERS_FILTER.FILTER_BY_GROUP')}
										>
											<UsersRound size={10} class="text-muted-foreground" />
											<span class="text-foreground">{group}</span>
										</button>
									{/each}
								</dd>
							</div>
						{/if}

						<!-- Permissions summary -->
						{#if flattenAccess(selectedUser.access).length}
							<div class="mt-5">
								<dt class="text-xs font-medium text-muted-foreground">{i18n.t('ADMIN_NEXT.USERS.PERMISSIONS')}</dt>
								<dd class="mt-1.5 flex flex-wrap gap-1.5">
									{#each flattenAccess(selectedUser.access) as perm}
										<button
											type="button"
											class="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs transition-colors hover:bg-accent"
											onclick={() => { accessFilter = perm; groupFilter = null; }}
											title={i18n.t('ADMIN_NEXT.USERS_FILTER.FILTER_BY_PERMISSION')}
										>
											<Shield size={10} class="text-muted-foreground" />
											<span class="text-foreground">{perm}</span>
										</button>
									{/each}
								</dd>
							</div>
						{/if}
					</div>
				{:else}
					<div class="flex h-full items-center justify-center text-sm text-muted-foreground">
						{i18n.t('ADMIN_NEXT.USERS.SELECT_A_USER_TO_VIEW_DETAILS')}
					</div>
				{/if}
			</div>
		</div>
		{/if}
	{/if}
</div>

<ConfirmModal
	open={confirmDeleteOpen}
	title={i18n.t('ADMIN_NEXT.USERS.DELETE_USER')}
	message={pendingDelete ? i18n.t('ADMIN_NEXT.USERS.CONFIRM_DELETE_USER', { username: pendingDelete }) : ''}
	confirmLabel={i18n.t('ADMIN_NEXT.DELETE')}
	variant="destructive"
	onconfirm={confirmDelete}
	oncancel={() => { confirmDeleteOpen = false; pendingDelete = null; }}
/>
