<script lang="ts">
	import { untrack } from 'svelte';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { goto } from '$app/navigation';
	import { slugify, sanitizeSlugInput } from '$lib/utils/slug';
	import { page as pageStore } from '$app/state';
	import { base } from '$app/paths';
	import { pageEditUrl } from '$lib/utils/pageEditUrl';
	import { createPage } from '$lib/api/endpoints/pages';
	import { getPageTypes, getPageBlueprint, emptyDateFieldKeys, publishedDefault, type PageType, type BlueprintSchema } from '$lib/api/endpoints/blueprints';
	import { getChildren, getPage, pageApiRoute, isAncestorOnly, type PageSummary } from '$lib/api/endpoints/pages';
	import { createPageSearch } from '$lib/utils/page-search.svelte';
	import { contentLang } from '$lib/stores/contentLang.svelte';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import { canWrite, pageCan } from '$lib/utils/permissions';
	import type { PagePermissions } from '$lib/api/endpoints/pages';
	import { toast } from 'svelte-sonner';
	import {
		FilePlus, Loader2, Save,
		ChevronDown, Folder, FolderOpen, File,
		Check, Search, X, ChevronsUpDown, RefreshCw, Lock,
	} from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';

	// `?kind=page|folder|module` selects which classic-admin variant of
	// add-page this form represents. Keeps a single form file but lets the
	// labels, fields, and create payload diverge per kind.
	type Kind = 'page' | 'folder' | 'module';
	const kind = $derived<Kind>(((): Kind => {
		const k = pageStore.url.searchParams.get('kind');
		return k === 'folder' || k === 'module' ? k : 'page';
	})());

	// ── Form state ──────────────────────────────────────────────────
	// Optional deep-link seeds let a plugin (e.g. a "New Article" menubar
	// button) preset the parent, template, and title:
	//   /pages/new?parent=/blog&template=item&title=My%20Post
	// `?template=` also locks the template picker, so the button creates the
	// intended page type — the admin-next equivalent of the classic
	// "custom page creation modal" cookbook recipe. It outranks the parent's
	// own `child_type` preselection below.
	const initialParams = pageStore.url.searchParams;
	let title = $state(initialParams.get('title') ?? '');
	let slug = $state(initialParams.get('title') ? slugify(initialParams.get('title') as string, i18n.lang) : '');
	let slugManuallyEdited = $state(false);
	// A module only shows inside the modular page above it, so it never
	// starts at (or can pick) the site root: it starts with no parent until
	// one is chosen, unless the link that opened the form names one.
	// Only an account that may write pages site-wide adds one at the top level.
	// A page's own `create` rule covers the pages under that page alone
	// (getgrav/grav-plugin-admin2#226), so such an account starts with no
	// parent and the picker leaves the root out.
	const canCreateAtRoot = $derived(canWrite('pages'));
	const initialParent = initialParams.get('parent') || (canWrite('pages') ? '/' : '');
	let parentRoute = $state(initialParams.get('kind') === 'module' && initialParent === '/' ? '' : initialParent);
	let template = $state(initialParams.get('template') || 'default');
	const templateLocked = initialParams.has('template');
	// Set once the author touches the template selector. From then on their
	// pick outranks anything the parent page would otherwise preselect
	// (getgrav/grav-plugin-admin2#175).
	let templatePickedByUser = $state(false);
	// The template the currently selected parent asked its children to use, or
	// null when it asked for nothing.
	let parentChildType = $state<string | null>(null);
	let visible = $state<'auto' | 'yes' | 'no'>('auto');
	let published = $state(false);
	let saving = $state(false);

	// ── Data ────────────────────────────────────────────────────────
	let pageTypes = $state<PageType[]>([]);
	let pageTypesLoading = $state(true);

	// Parent page picker state
	let parentOpen = $state(false);
	let parentFilter = $state('');
	let rootPages = $state<PageSummary[]>([]);
	let childrenCache = $state<Record<string, PageSummary[]>>({});
	let expandedRoutes = $state<Set<string>>(new Set());
	let loadingRoutes = $state<Set<string>>(new Set());
	let rootLoading = $state(false);
	let filterInputEl = $state<HTMLInputElement | null>(null);

	// ── Parent create permission ────────────────────────────────────
	// The selected parent's `permissions`: picker rows carry them, and a parent
	// that came in through `?parent=` is fetched once.
	let parentPermissions = $state<{ permissions?: PagePermissions } | null>(null);
	let parentLookup = 0;
	$effect(() => {
		const route = parentRoute;
		untrack(() => { void loadParentPermissions(route); });
	});
	async function loadParentPermissions(route: string): Promise<void> {
		const lookup = ++parentLookup;
		parentPermissions = null;
		if (route === '/' || route === '') return;
		const found = findCachedPage(rootPages, route) ?? await getPage(route, { summary: true }).catch(() => null);
		if (lookup === parentLookup) parentPermissions = found;
	}

	// Whether the selected parent takes new pages: the root needs site-wide
	// `api.pages.write`, any other page its own `permissions.create`, which a
	// page rule can grant without that permission (admin2#226). The server
	// checks the same thing on submit.
	const parentCreatable = $derived(
		parentRoute === '/'
			? canCreateAtRoot
			: parentRoute !== '' && parentPermissions !== null && pageCan(parentPermissions, 'create'),
	);

	// ── Derived ─────────────────────────────────────────────────────
	// Folder kind has no Title field (no .md, no frontmatter); page/module do
	// and also need a template.
	const needsModularParent = $derived(kind === 'module' && (parentRoute === '' || parentRoute === '/'));
	const canSave = $derived(
		parentCreatable
		&& slug.trim().length > 0
		&& !needsModularParent
		&& (kind === 'folder' || (title.trim().length > 0 && template.length > 0))
	);

	// Only claim the parent set the template while the selector is actually
	// still sitting on that template — if `loadPageTypes()` later rejects it, or
	// the author changes it, the hint has to go with it.
	const childTypeHint = $derived(
		!templateLocked && parentChildType !== null && template === parentChildType
			? (pageTypes.find(t => t.type === parentChildType)?.label ?? parentChildType)
			: null,
	);

	const parentLabel = $derived(() => {
		if (parentRoute === '') return i18n.t(kind === 'module' ? 'ADMIN_NEXT.PAGES.NEW.PICK_MODULAR_PAGE' : 'ADMIN_NEXT.PAGES.NEW.PICK_PARENT_PAGE');
		if (parentRoute === '/') return '<root> /';
		const found = findPageTitle([...rootPages], parentRoute)
			?? (pickedParent?.route === parentRoute ? pickedParent.title : null);
		return found ? `${parentRoute} — ${found}` : parentRoute;
	});

	// ── Init ────────────────────────────────────────────────────────
	// Re-load templates whenever `kind` flips between page/module so the
	// dropdown reflects the right template set. Folder mode skips template
	// loading entirely (no .md gets written).
	$effect(() => {
		if (kind === 'folder') {
			pageTypesLoading = false;
			pageTypes = [];
			// Folders default to "no prefix" — a folder-only page is almost
			// never something authors want to surface in nav, and the
			// numeric prefix would otherwise also alphabetize it among real
			// pages. Authors can flip to Auto if they really do want it.
			// Untracked: reading `visible` here made this effect depend on it,
			// so every click on Auto re-ran it and snapped back to None
			// (admin2#239). Only a change of `kind` resets the default.
			untrack(() => { if (visible !== 'no') visible = 'no'; });
		} else {
			loadPageTypes(kind === 'module');
			// Module: drop the unsupported 'yes' option.
			untrack(() => { if (kind === 'module' && visible === 'yes') visible = 'auto'; });
		}
		// Switching to a module (the kind can change without a reload) drops
		// the root as its parent.
		if (kind === 'module' && untrack(() => parentRoute) === '/') parentRoute = '';
	});

	async function loadPageTypes(modular: boolean) {
		pageTypesLoading = true;
		try {
			pageTypes = await getPageTypes(modular);
			// Reset template choice to a sensible default for the current set.
			if (pageTypes.length > 0) {
				if (!pageTypes.find(t => t.type === template)) {
					template = pageTypes.find(t => t.type === 'default')?.type ?? pageTypes[0].type;
				}
			}
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.PAGES.NEW.FAILED_TO_LOAD_PAGE_TEMPLATES'));
		} finally {
			pageTypesLoading = false;
		}
	}

	// ── Parent child_type ───────────────────────────────────────────
	// A listing page can declare the template its children should use, either
	// as a `child_type:` frontmatter header or as a root `child_type` in its
	// blueprint. Classic admin watched the parent field and set the template
	// select from it; admin-next ignored it entirely, so every Quark-based blog
	// (`blueprints/blog.yaml` ships `child_type: item`) created plain `default`
	// children. getgrav/grav-plugin-admin2#175.
	//
	// This PRESELECTS and never locks: core enforces `child_type` nowhere, and a
	// listing page does legitimately get the odd child that is not a listing
	// item, so the selector stays enabled exactly as classic left it.

	/** Bumped per lookup so a slow reply for a parent the author has already moved off is discarded. */
	let childTypeLookup = 0;

	/** The page behind `route`, from the picker's cache when it is already there. */
	function findCachedPage(pages: PageSummary[], route: string, seen = new Set<string>()): PageSummary | null {
		for (const p of pages) {
			const apiRoute = pageApiRoute(p);
			if (apiRoute === route) return p;
			if (seen.has(apiRoute)) continue;
			seen.add(apiRoute);
			const cached = childrenCache[apiRoute];
			if (cached) {
				const found = findCachedPage(cached, route, seen);
				if (found) return found;
			}
		}
		return null;
	}

	/**
	 * The template a parent wants for its children, resolved in the same order
	 * classic admin used (`$parent->childType() ?: $parent->blueprints()->get('child_type', 'default')`):
	 *   1. the parent page's own `child_type:` frontmatter header
	 *   2. the parent blueprint's root `child_type`
	 * `default` means "no preference" and is dropped, which is what classic's
	 * `add.js` did before touching the select.
	 */
	async function resolveChildType(route: string): Promise<string | null> {
		const parent = findCachedPage(rootPages, route) ?? await getPage(route).catch(() => null);
		if (!parent) return null;

		const fromHeader = parent.header?.child_type;
		if (typeof fromHeader === 'string' && fromHeader !== '') return fromHeader;

		if (!parent.template) return null;
		const schema = await getPageBlueprint(parent.template).catch(() => null);
		const fromBlueprint = schema?.child_type;
		return typeof fromBlueprint === 'string' && fromBlueprint !== '' ? fromBlueprint : null;
	}

	async function applyParentChildType(route: string): Promise<void> {
		const lookup = ++childTypeLookup;
		parentChildType = null;

		// An explicit `?template=` deep link is the caller's stated intent and
		// wins outright; folders have no template at all; and once the author
		// has picked for themselves, nothing overrides them.
		if (templateLocked || templatePickedByUser || kind === 'folder') return;
		// `/` is the pages root, not a page — there is no parent to ask.
		if (route === '/' || route === '') return;

		const childType = await resolveChildType(route);
		// A newer parent selection started while this one was in flight.
		if (lookup !== childTypeLookup) return;
		if (!childType || childType === 'default') return;
		if (templatePickedByUser) return;
		// Drop a child_type the current list cannot offer — a standard type
		// under a module parent, or one whose template was since removed —
		// rather than selecting something that is not there.
		if (pageTypes.length > 0 && !pageTypes.some(t => t.type === childType)) return;

		template = childType;
		parentChildType = childType;
	}

	// Keyed on the parent route alone: every other piece of form state changes
	// without re-running this, so a manual template pick survives.
	$effect(() => {
		const route = parentRoute;
		untrack(() => { void applyParentChildType(route); });
	});

	// ── Slugify ─────────────────────────────────────────────────────

	function handleTitleInput(e: Event) {
		title = (e.target as HTMLInputElement).value;
		if (!slugManuallyEdited) {
			slug = slugify(title, i18n.lang);
		}
	}

	function handleSlugInput(e: Event) {
		slug = sanitizeSlugInput((e.target as HTMLInputElement).value);
		slugManuallyEdited = true;
	}

	function regenerateSlug() {
		slug = slugify(title, i18n.lang);
		slugManuallyEdited = false;
	}

	// ── Parent page picker ──────────────────────────────────────────
	// Compare/select on the page's *structural* route (raw_route) rather than
	// its public route. When `system.home.alias` is set, the aliased page's
	// route() returns `/` while its rawRoute() returns the real folder route
	// (e.g. `/blog`). Selecting on the public route would (a) make the home
	// page and `<root>` both look selected, and (b) cause creates to land in
	// /pages root instead of inside the aliased folder.
	// `seen` keeps the walk from re-entering a list it is already inside: if a
	// row's route ever matches a cache key that holds one of its own ancestors —
	// as the home page's public `/` did against the root list before we switched
	// to raw_route — the walk would otherwise recurse until the stack blew, and
	// the "too much recursion" exception would kill the click handler
	// mid-selection (getgrav/grav-plugin-admin2#145).
	function findPageTitle(pages: PageSummary[], route: string): string | null {
		return findCachedPage(pages, route)?.title ?? null;
	}

	async function loadRoot() {
		if (rootPages.length > 0) return;
		rootLoading = true;
		try {
			rootPages = await getChildren('/', 'title', 'asc');
			childrenCache = { '/': rootPages };
		} catch { /* handled */ }
		finally { rootLoading = false; }
	}

	async function loadChildren(route: string) {
		if (childrenCache[route]) return;
		loadingRoutes = new Set([...loadingRoutes, route]);
		try {
			const children = await getChildren(route, 'title', 'asc');
			childrenCache = { ...childrenCache, [route]: children };
		} catch {
			childrenCache = { ...childrenCache, [route]: [] };
		} finally {
			const next = new Set(loadingRoutes);
			next.delete(route);
			loadingRoutes = next;
		}
	}

	async function toggleExpand(route: string, e: Event) {
		e.stopPropagation();
		const next = new Set(expandedRoutes);
		if (next.has(route)) {
			next.delete(route);
		} else {
			next.add(route);
			await loadChildren(route);
		}
		expandedRoutes = next;
	}

	function selectParent(route: string) {
		parentRoute = route;
		parentOpen = false;
		parentFilter = '';
	}

	function handleParentOpen() {
		parentOpen = !parentOpen;
		if (parentOpen) {
			loadRoot();
			requestAnimationFrame(() => filterInputEl?.focus());
		}
	}

	function handleParentKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			parentOpen = false;
			parentFilter = '';
		}
	}

	function handleParentClickOutside(e: MouseEvent) {
		const target = e.target as HTMLElement;
		if (!target.closest('.parent-picker')) {
			parentOpen = false;
			parentFilter = '';
		}
	}

	// Typing searches the whole site, as in the blueprint pages field
	// (grav-admin-next#50): filtering the loaded tree never found a page below
	// a folder unless the folder's own name matched too.
	const parentSearch = createPageSearch({ debounceMs: 200, editable: false });
	const parentSearching = $derived(parentFilter.trim().length > 0);
	const parentResults = $derived(parentSearch.results.filter((p) => !isAncestorOnly(p) && pageCan(p, 'create')));
	$effect(() => {
		parentSearch.run(parentFilter);
	});
	$effect(() => () => parentSearch.dispose());

	// Title of a parent picked from search results, which may sit in a folder
	// the tree never loaded, so findPageTitle() can't see it.
	let pickedParent = $state<{ route: string; title: string } | null>(null);

	function selectParentResult(pg: PageSummary) {
		pickedParent = { route: pageApiRoute(pg), title: pg.title };
		selectParent(pageApiRoute(pg));
	}

	$effect(() => {
		if (parentOpen) {
			document.addEventListener('mousedown', handleParentClickOutside);
			return () => document.removeEventListener('mousedown', handleParentClickOutside);
		}
	});

	// ── Date seeding ────────────────────────────────────────────────
	/**
	 * Current time as `d-m-Y H:i` — the same storage format DateTimeField
	 * writes, so a seeded date is indistinguishable from one picked by hand.
	 */
	function formatNowForStorage(): string {
		const d = new Date();
		const p = (n: number) => String(n).padStart(2, '0');
		return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
	}

	/** Set a (possibly nested) header key, never clobbering an existing value. */
	function seedHeaderValue(header: Record<string, unknown>, path: string, value: unknown): void {
		const parts = path.split('.');
		let cur = header;
		for (let i = 0; i < parts.length - 1; i++) {
			const k = parts[i];
			if (typeof cur[k] !== 'object' || cur[k] === null) cur[k] = {};
			cur = cur[k] as Record<string, unknown>;
		}
		const last = parts[parts.length - 1];
		if (cur[last] === undefined) cur[last] = value;
	}

	/**
	 * Seed empty datetime fields with "now" so a new page carries a date the
	 * author never had to type — matching Grav 1.7's datetime widget.
	 */
	function seedDateDefaults(header: Record<string, unknown>, schema: BlueprintSchema | null): void {
		if (!schema) return;
		const keys = emptyDateFieldKeys(schema);
		if (keys.length === 0) return;
		const now = formatNowForStorage();
		for (const key of keys) seedHeaderValue(header, key, now);
	}

	// ── Create ──────────────────────────────────────────────────────
	async function handleCreate() {
		if (!canSave || saving || needsModularParent) return;
		saving = true;
		try {
			const route = parentRoute === '/' ? `/${slug}` : `${parentRoute}/${slug}`;
			// `auto` defers to the server: it scans the parent's children and
			// assigns the next free numeric prefix, or omits one when no
			// siblings carry a prefix. `yes` forces visibility — request
			// `auto` so the server still picks the next free number, then add
			// `header.visible: true` so the page shows in nav even when the
			// parent has no numerically ordered children.
			//
			// `header.visible` only applies to regular pages — modular sub-pages
			// never show in nav (they're embedded inside a modular parent), and
			// folder-only pages have no .md to carry a header. For those kinds
			// the toggle is repurposed as a pure ordering control.
			const order: number | 'auto' | undefined =
				visible === 'no' ? undefined : 'auto';
			const header: Record<string, unknown> = {};

			// One fetch serves both the published default and the datetime seeds
			// below. Folder-only pages have no .md/frontmatter, so there is nothing
			// to read a default for or to seed. Best effort otherwise: a blueprint
			// that fails to load skips both rather than blocking the create.
			const schema: BlueprintSchema | null =
				kind === 'folder' ? null : await getPageBlueprint(template).catch(() => null);

			if (kind === 'page') {
				// Only write an explicit `published:` when the author's choice differs
				// from the template's own default. `header.published` is toggleable, so
				// leaving it alone keeps new pages free of a key they never used to
				// carry, and keeps a blueprint `default:` working (admin2#49).
				const blueprintDefault = (schema ? publishedDefault(schema) : undefined) ?? true;
				if (published !== blueprintDefault) header.published = published;

				if (visible === 'yes') header.visible = true;
				if (visible === 'no') header.visible = false;
			}

			// Pages and modules pick up their template's empty datetime defaults
			// (e.g. `header.date`) stamped with the current time.
			seedDateDefaults(header, schema);

			const created = await createPage({
				route,
				// The server requires a `title`, but folder-only pages have no
				// .md to carry one. Fall back to the slug so the create call
				// validates; the value is discarded server-side for folder kind.
				title: kind === 'folder' ? slug : title,
				kind,
				template: kind === 'folder' ? undefined : template,
				order,
				header,
				lang: contentLang.activeLang || undefined,
			});

			// Server may rewrite the route (e.g. module kind adds `_` prefix
			// to the slug). Use the server-returned route when present.
			const finalRoute = (created as { route?: string }).route ?? route;
			const successKey = kind === 'folder'
				? 'ADMIN_NEXT.PAGES.NEW.FOLDER_CREATED'
				: kind === 'module'
					? 'ADMIN_NEXT.PAGES.NEW.MODULE_CREATED'
					: 'ADMIN_NEXT.PAGES.NEW.PAGE_CREATED';
			// Folders have no Title field; their string names the folder.
			toast.success(i18n.t(successKey, { title: kind === 'folder' ? slug.trim() : title }));
			if (kind === 'folder') {
				goto(`${base}/pages`);
			} else {
				goto(pageEditUrl(finalRoute));
			}
		} catch (err: unknown) {
			const message = err && typeof err === 'object' && 'message' in err
				? (err as { message: string }).message
				: i18n.t('ADMIN_NEXT.PAGES.NEW.FAILED_TO_CREATE');
			toast.error(message);
		} finally {
			saving = false;
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 's') {
			e.preventDefault();
			if (canSave && !saving) handleCreate();
		}
	}
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.PAGES.NEW.ADD_PAGE_GRAV_ADMIN')}</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div class="flex h-full flex-col">
	<!-- Header -->
	<StickyHeader>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="flex items-center gap-3">
						<button
							type="button"
							class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							onclick={() => goto(`${base}/pages`)}
						>
							<DirectionalIcon name="arrow-back" size={16} />
						</button>
						{#if !scrolled}
							<div class="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary-text">
								<FilePlus size={16} />
							</div>
						{/if}
						<h1 class="font-semibold text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-lg'}">{i18n.t(
							kind === 'folder' ? 'ADMIN_NEXT.PAGES.ADD_FOLDER'
								: kind === 'module' ? 'ADMIN_NEXT.PAGES.ADD_MODULE'
									: 'ADMIN_NEXT.PAGES.ADD_PAGE'
						)}</h1>
					</div>

					<Button
						size="sm"
						onclick={handleCreate}
						disabled={!canSave || saving}
					>
						{#if saving}
							<Loader2 size={14} class="me-1.5 animate-spin" />
						{:else}
							<Save size={14} class="me-1.5" />
						{/if}
						{i18n.t('ADMIN_NEXT.PAGES.NEW.CONTINUE')}
					</Button>
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	<!-- Content -->
	<div class="flex-1 overflow-y-auto">
		<div class="mx-auto max-w-2xl space-y-6 px-6 py-6">
			<div class="rounded-xl border border-border bg-card p-5">
				<h2 class="text-sm font-semibold text-foreground">{i18n.t(
					kind === 'folder' ? 'ADMIN_NEXT.PAGES.NEW.FOLDER_DETAILS' : 'ADMIN_NEXT.PAGES.NEW.PAGE_DETAILS'
				)}</h2>
				<div class="mt-4 space-y-5">

					{#if kind !== 'folder'}
						<!-- Page Title (hidden for folder — folder-only pages have
							 no .md so there's no title to set in frontmatter) -->
						<div>
							<label for="page-title" class="block text-xs font-medium text-muted-foreground">
								{i18n.t('ADMIN_NEXT.PAGES.NEW.PAGE_TITLE')} <span class="text-destructive">*</span>
							</label>
							<input
								id="page-title"
								type="text"
								value={title}
								oninput={handleTitleInput}
								placeholder={i18n.t('ADMIN_NEXT.PAGES.NEW.MY_NEW_PAGE')}
								class="mt-1 h-10 w-full rounded-lg border border-input bg-muted/50 px-3 text-sm text-foreground shadow-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
							/>
						</div>
					{/if}

					<!-- Folder Name (Slug) -->
					<div>
						<label for="page-slug" class="block text-xs font-medium text-muted-foreground">
							{i18n.t('ADMIN_NEXT.PAGES.NEW.FOLDER_NAME')} <span class="text-destructive">*</span>
						</label>
						<p class="mt-0.5 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.NEW.URL_SAFE_FOLDER_NAME_FOR_THIS_PAGE')}</p>
						<div class="mt-1 flex items-stretch">
							<input
								id="page-slug"
								type="text"
								value={slug}
								oninput={handleSlugInput}
								placeholder={i18n.t('ADMIN_NEXT.PAGES.NEW.FOLDER_NAME_PLACEHOLDER')}
								class="flex h-10 min-w-0 flex-1 {kind === 'folder' ? 'rounded-lg border' : 'rounded-l-lg border border-r-0'} border-input bg-muted/50 px-3 font-mono text-sm text-foreground shadow-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
							/>
							{#if kind !== 'folder'}
								<button
									type="button"
									class="flex h-10 w-10 shrink-0 items-center justify-center rounded-r-lg border border-input bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
									onclick={regenerateSlug}
									title={i18n.t('ADMIN_NEXT.FIELDS.REGENERATE_SLUG')}
								>
									<RefreshCw size={14} />
								</button>
							{/if}
						</div>
					</div>

					<!-- Parent Page -->
					<div>
						<label class="block text-xs font-medium text-muted-foreground">
							{i18n.t('ADMIN_NEXT.PAGES.NEW.PARENT_PAGE')} <span class="text-destructive">*</span>
						</label>
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div class="parent-picker relative mt-1" onkeydown={handleParentKeydown}>
							<button
								type="button"
								class="flex h-10 w-full items-center justify-between rounded-lg border border-input bg-muted/50 px-3 py-2 text-sm shadow-sm transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
								onclick={handleParentOpen}
							>
								<span class={parentRoute === '' ? 'text-muted-foreground' : 'text-foreground'}>{parentLabel()}</span>
								<ChevronsUpDown size={14} class="shrink-0 text-muted-foreground" />
							</button>

							{#if parentOpen}
								<div class="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-border bg-popover shadow-lg">
									<div class="flex items-center gap-2 border-b border-border px-3 py-2">
										<Search size={14} class="shrink-0 text-muted-foreground" />
										<input
											bind:this={filterInputEl}
											type="text"
											class="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
											placeholder={i18n.t('ADMIN_NEXT.PAGES.NEW.FILTER_PAGES')}
											bind:value={parentFilter}
										/>
										{#if parentFilter}
											<button
												type="button"
												class="shrink-0 text-muted-foreground hover:text-foreground"
												onclick={() => { parentFilter = ''; filterInputEl?.focus(); }}
											>
												<X size={14} />
											</button>
										{/if}
									</div>

									<div class="max-h-72 overflow-y-auto p-1">
										{#if parentSearching}
											{#if parentSearch.loading}
												<div class="flex items-center justify-center py-6 text-sm text-muted-foreground">
													<Loader2 size={16} class="me-2 animate-spin" />
													{i18n.t('ADMIN_NEXT.PAGES.PAGES_TREE_VIEW.SEARCHING')}
												</div>
											{:else if parentResults.length === 0}
												<div class="py-4 text-center text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.NO_PAGES')}</div>
											{:else}
												{#each parentResults as pg (pageApiRoute(pg))}
													{@const apiRoute = pageApiRoute(pg)}
													<button
														type="button"
														class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm transition-colors
															{parentRoute === apiRoute ? 'bg-primary/10 text-primary-text' : 'text-foreground hover:bg-accent'}"
														onclick={() => selectParentResult(pg)}
													>
														<File size={14} class="shrink-0 text-muted-foreground" />
														<span class="min-w-0 truncate">
															{pg.title}
															<span class="text-muted-foreground">{apiRoute}</span>
														</span>
														{#if parentRoute === apiRoute}
															<Check size={14} class="ms-auto shrink-0 text-primary-text" />
														{/if}
													</button>
												{/each}
												{#if parentSearch.hasMore}
													<button
														type="button"
														class="w-full px-2 py-1.5 text-start text-xs font-medium text-primary-text hover:underline disabled:opacity-50"
														disabled={parentSearch.loadingMore}
														onclick={() => parentSearch.more()}
													>
														{i18n.t('ADMIN_NEXT.PAGES.SEARCH_SHOW_MORE')}
													</button>
												{/if}
											{/if}
										{:else if rootLoading}
											<div class="flex items-center justify-center py-6 text-sm text-muted-foreground">
												<Loader2 size={16} class="me-2 animate-spin" />
												{i18n.t('ADMIN_NEXT.PAGES.LOADING')}
											</div>
										{:else}
											<!-- Root option. Not offered for a module: nothing draws a
											     module that has no modular page above it. -->
											{#if kind !== 'module' && canCreateAtRoot}
											<button
												type="button"
												class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm transition-colors
													{parentRoute === '/' ? 'bg-primary/10 text-primary-text' : 'text-foreground hover:bg-accent'}"
												onclick={() => selectParent('/')}
											>
												<Folder size={14} class="shrink-0 text-muted-foreground" />
												<span class="truncate">{i18n.t('ADMIN_NEXT.PAGES.NEW.ROOT')}</span>
												{#if parentRoute === '/'}
													<Check size={14} class="ms-auto shrink-0 text-primary-text" />
												{/if}
											</button>
											{/if}

											{#each rootPages as pg (pageApiRoute(pg))}
												{@render parentNode(pg, 0)}
											{/each}
										{/if}
									</div>
								</div>
							{/if}
						</div>
						{#if needsModularParent}
							<p class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.NEW.MODULE_NEEDS_PARENT')}</p>
						{/if}
					</div>

					{#if kind !== 'folder'}
						<!-- Page Template (hidden for folder kind — folder-only
							 pages have no .md and therefore no template) -->
						<div>
							<label for="page-template" class="block text-xs font-medium text-muted-foreground">
								{i18n.t('ADMIN_NEXT.PAGES.NEW.PAGE_TEMPLATE')} <span class="text-destructive">*</span>
							</label>
							<select
								id="page-template"
								bind:value={template}
								onchange={() => templatePickedByUser = true}
								disabled={pageTypesLoading || templateLocked}
								class="mt-1 h-10 w-full rounded-lg border border-input bg-muted/50 px-3 text-sm text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
							>
								{#if pageTypesLoading}
									<option value="">{i18n.t('ADMIN_NEXT.PAGES.NEW.LOADING_TEMPLATES')}</option>
								{:else}
									{#each pageTypes as pt}
										<option value={pt.type}>{pt.label}</option>
									{/each}
								{/if}
							</select>
							{#if childTypeHint}
								<!-- Say why the template moved on its own, so it is not a
								     surprise that it changed when the parent did. -->
								<p class="mt-1 text-xs text-muted-foreground">
									{i18n.t('ADMIN_NEXT.PAGES.NEW.CHILD_TYPE_HINT', { template: childTypeHint })}
								</p>
							{/if}
						</div>
					{/if}

					{#if kind === 'page'}
						<!-- New content starts as a draft unless the author explicitly
							 chooses to publish it during creation. -->
						<fieldset>
							<legend class="block text-xs font-medium text-muted-foreground">
								{i18n.t('ADMIN_NEXT.PAGES.HEADER_STATUS')} <span class="text-destructive">*</span>
							</legend>
							<p class="mt-0.5 text-xs text-muted-foreground">
								{i18n.t('ADMIN_NEXT.PAGES.NEW.STATUS_HELP')}
							</p>
							<div class="mt-2 inline-flex rounded-lg border border-input">
								{#each ([false, true] as const) as opt (opt)}
									<button
										type="button"
										aria-pressed={published === opt}
										class="px-4 py-1.5 text-sm font-medium transition-colors first:rounded-s-lg last:rounded-e-lg
											{published === opt
												? 'bg-primary text-primary-foreground'
												: 'bg-muted/50 text-foreground hover:bg-muted'}"
										onclick={() => published = opt}
									>
										{opt
											? i18n.t('ADMIN_NEXT.PAGES.PUBLISHED')
											: i18n.t('ADMIN_NEXT.PAGES.DRAFT')}
									</button>
								{/each}
							</div>
						</fieldset>
					{/if}

					<!-- Visible / Ordering toggle. For regular pages this controls
						 nav-menu visibility (and implicitly numeric prefix). For
						 modules and folder-only pages, "visibility" is meaningless,
						 so the same control becomes a pure ordering picker
						 (Auto = numeric prefix, None = no prefix). -->
					{#if kind === 'page'}
						<div>
							<label class="block text-xs font-medium text-muted-foreground">
								{i18n.t('ADMIN_NEXT.PAGES.NEW.VISIBLE')} <span class="text-destructive">*</span>
							</label>
							<p class="mt-0.5 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.NEW.CONTROLS_WHETHER_THIS_PAGE_APPEARS_IN')}</p>
							<div class="mt-2 inline-flex rounded-lg border border-input">
								{#each (['auto', 'yes', 'no'] as const) as opt}
									<button
										type="button"
										class="px-4 py-1.5 text-sm font-medium capitalize transition-colors first:rounded-l-lg last:rounded-r-lg
											{visible === opt
												? 'bg-primary text-primary-foreground'
												: 'bg-muted/50 text-foreground hover:bg-muted'}"
										onclick={() => visible = opt}
									>
										{opt === 'auto'
											? i18n.t('PLUGIN_ADMIN.AUTO')
											: opt === 'yes'
												? i18n.t('PLUGIN_ADMIN.YES')
												: i18n.t('PLUGIN_ADMIN.NO')}
									</button>
								{/each}
							</div>
						</div>
					{:else}
						<div>
							<label class="block text-xs font-medium text-muted-foreground">
								{i18n.t('ADMIN_NEXT.PAGES.NEW.ORDERING')}
							</label>
							<p class="mt-0.5 text-xs text-muted-foreground">{i18n.t(
								kind === 'module'
									? 'ADMIN_NEXT.PAGES.NEW.ORDERING_HELP_MODULE'
									: 'ADMIN_NEXT.PAGES.NEW.ORDERING_HELP_FOLDER'
							)}</p>
							<div class="mt-2 inline-flex rounded-lg border border-input">
								{#each (['auto', 'no'] as const) as opt}
									<button
										type="button"
										class="px-4 py-1.5 text-sm font-medium capitalize transition-colors first:rounded-l-lg last:rounded-r-lg
											{visible === opt
												? 'bg-primary text-primary-foreground'
												: 'bg-muted/50 text-foreground hover:bg-muted'}"
										onclick={() => visible = opt}
									>
										{opt === 'auto'
											? i18n.t('PLUGIN_ADMIN.AUTO')
											: i18n.t('ADMIN_NEXT.PAGES.NEW.ORDERING_NONE')}
									</button>
								{/each}
							</div>
						</div>
					{/if}

				</div>
			</div>
		</div>
	</div>
</div>

{#snippet parentNode(pg: PageSummary, depth: number)}
	{@const apiRoute = pageApiRoute(pg)}
	{@const isExpanded = expandedRoutes.has(apiRoute)}
	{@const isLoading = loadingRoutes.has(apiRoute)}
	{@const isSelected = parentRoute === apiRoute}
	{@const children = childrenCache[apiRoute]}
	{@const filtered = children ?? []}
	<!-- A page the user can't read is listed only as a way to the pages inside
	     it (admin2#209): clicking it opens it instead of choosing it. -->
	{@const unreadable = isAncestorOnly(pg)}
	<!-- A page the user may not add pages under is a way down only, too
	     (admin2#226). -->
	{@const passThrough = unreadable || !pageCan(pg, 'create')}

	<div style="padding-left: {depth * 16}px">
		<button
			type="button"
			class="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-start text-sm transition-colors
				{isSelected ? 'bg-primary/10 text-primary-text' : passThrough ? 'text-muted-foreground hover:bg-accent/50' : 'text-foreground hover:bg-accent'}"
			title={unreadable ? i18n.t('ADMIN_NEXT.PAGES.ANCESTOR_ONLY_HINT') : undefined}
			onclick={(e) => { if (!passThrough) selectParent(apiRoute); else if (pg.has_children) toggleExpand(apiRoute, e); }}
		>
			{#if pg.has_children}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<span
					class="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
					onclick={(e) => toggleExpand(apiRoute, e)}
					role="button"
					tabindex="-1"
				>
					{#if isLoading}
						<Loader2 size={12} class="animate-spin" />
					{:else if isExpanded}
						<ChevronDown size={12} />
					{:else}
						<DirectionalIcon name="chevron-forward" size={12} />
					{/if}
				</span>
			{:else}
				<span class="w-5 shrink-0"></span>
			{/if}

			{#if pg.has_children}
				{#if isExpanded}
					<FolderOpen size={14} class="shrink-0 text-muted-foreground" />
				{:else}
					<Folder size={14} class="shrink-0 text-muted-foreground" />
				{/if}
			{:else}
				<File size={14} class="shrink-0 text-muted-foreground" />
			{/if}

			<span class="min-w-0 truncate">
				<span class="text-muted-foreground">({pg.slug})</span>
				{pg.title}
			</span>
			{#if passThrough}
				<Lock size={11} class="shrink-0 text-muted-foreground/70" aria-hidden="true" />
			{/if}

			{#if isSelected}
				<Check size={14} class="ms-auto shrink-0 text-primary-text" />
			{/if}
		</button>
	</div>

	{#if isExpanded && children}
		{#each filtered as child (pageApiRoute(child))}
			{@render parentNode(child, depth + 1)}
		{/each}
	{/if}
{/snippet}
