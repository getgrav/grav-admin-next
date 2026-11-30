<script lang="ts">
	import { goto } from '$app/navigation';
	import { pageEditUrl } from '$lib/utils/pageEditUrl';
	import { getChildren, getPageNeighbors, pageApiRoute, isAncestorOnly } from '$lib/api/endpoints/pages';
	import type { PageNeighbors, PageSummary } from '$lib/api/endpoints/pages';
	import { contentLang } from '$lib/stores/contentLang.svelte';
	import { ChevronUp, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-svelte';
	import { i18n } from '$lib/stores/i18n.svelte';

	interface Props {
		route: string;
		hasChildren: boolean;
	}

	let { route, hasChildren }: Props = $props();

	// The API's neighbors endpoint answers with just the pages the pad needs.
	// On an API without it, `siblings` holds the whole folder instead (the
	// old way), and prev/next come from the current page's position in it.
	let neighbors = $state<PageNeighbors | null>(null);
	let siblings = $state<PageSummary[]>([]);
	let loading = $state(true);
	let loadToken = 0;

	const parentRoute = $derived(() => {
		const parts = route.split('/').filter(Boolean);
		if (parts.length <= 1) return '/';
		return '/' + parts.slice(0, -1).join('/');
	});

	// A page the user can't read can be listed as a way down to pages they can
	// (admin2#209). The pad never steps onto one: the editor would answer 403.
	const openable = (p: PageSummary | null | undefined): PageSummary | null => (p && !isAncestorOnly(p) ? p : null);
	// `siblings` is also filled when a neighbor is such a page, so prev/next
	// can step over it to the next page that opens.
	const currentIndex = $derived(siblings.findIndex(s => s.route === route || pageApiRoute(s) === route));
	const useSiblings = $derived(!neighbors || siblings.length > 0);
	const prevSibling = $derived(
		!useSiblings ? openable(neighbors?.prev) : currentIndex > 0 ? siblings[currentIndex - 1] : null
	);
	const nextSibling = $derived(
		!useSiblings
			? openable(neighbors?.next)
			: currentIndex >= 0 && currentIndex < siblings.length - 1 ? siblings[currentIndex + 1] : null
	);
	// The endpoint's parent carries its structural route, which is right even
	// when the home page is hidden from URLs; without it, trim the route.
	const upTarget = $derived(neighbors?.parent ? pageApiRoute(neighbors.parent) : parentRoute());
	const parentLocked = $derived(isAncestorOnly(neighbors?.parent));
	const canUp = $derived(neighbors ? neighbors.parent !== null && upTarget !== '/' && !parentLocked : parentRoute() !== '/');
	const canDown = $derived(hasChildren);
	// In RTL the d-pad's left quadrant means "next" and right means "previous".
	// Keep the chevrons pointing the same physical direction; swap the targets.
	const leftSibling = $derived(i18n.dir === 'rtl' ? nextSibling : prevSibling);
	const rightSibling = $derived(i18n.dir === 'rtl' ? prevSibling : nextSibling);
	const canLeft = $derived(leftSibling !== null);
	const canRight = $derived(rightSibling !== null);
	const siblingTitle = (sibling: PageSummary | null, next: boolean): string => {
		if (!sibling) return next ? i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.NO_NEXT') : i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.NO_PREVIOUS');
		const title = sibling.menu || sibling.title;
		return next
			? i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.NEXT', { title })
			: i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.PREVIOUS', { title });
	};
	const leftTitle = $derived(siblingTitle(leftSibling, i18n.dir === 'rtl'));
	const rightTitle = $derived(siblingTitle(rightSibling, i18n.dir !== 'rtl'));

	// Load the page's neighbors on mount / route change. A reply for a route
	// the editor has already left is dropped.
	$effect(() => {
		const current = route;
		const parent = parentRoute();
		const lang = contentLang.activeLang || undefined;
		const token = ++loadToken;
		loading = true;
		getPageNeighbors(current, lang)
			.then(async (found) => {
				if (token !== loadToken) return;
				neighbors = found;
				siblings = [];
				if (found && !isAncestorOnly(found.prev) && !isAncestorOnly(found.next)) return;
				const folder = found?.parent ? pageApiRoute(found.parent) : parent;
				const pages = await getChildren(folder, 'default', 'asc', lang, undefined, { summary: true });
				if (token === loadToken) siblings = pages.filter((p) => !isAncestorOnly(p));
			})
			.catch(() => {
				if (token !== loadToken) return;
				neighbors = null;
				siblings = [];
			})
			.finally(() => {
				if (token === loadToken) loading = false;
			});
	});

	function navigate(target: string) {
		goto(pageEditUrl(target));
	}

	async function goDown() {
		if (!hasChildren) return;
		if (neighbors?.first_child && !isAncestorOnly(neighbors.first_child)) {
			navigate(pageApiRoute(neighbors.first_child));
			return;
		}
		try {
			const children = await getChildren(route, 'default', 'asc', contentLang.activeLang || undefined, undefined, { summary: true });
			const first = children.find((p) => !isAncestorOnly(p));
			if (first) {
				navigate(pageApiRoute(first));
			}
		} catch { /* ignore */ }
	}

	// Dragging state — persist position across sessions
	const POS_KEY = 'grav_admin_navigator_pos';
	let dragging = $state(false);
	let pos = $state(loadPos());
	let dragStart = { x: 0, y: 0, px: 0, py: 0 };

	function loadPos(): { x: number; y: number } {
		try {
			const raw = localStorage.getItem(POS_KEY);
			return raw ? JSON.parse(raw) : { x: 0, y: 0 };
		} catch { return { x: 0, y: 0 }; }
	}

	function savePos() {
		localStorage.setItem(POS_KEY, JSON.stringify(pos));
	}

	function onPointerDown(e: PointerEvent) {
		if ((e.target as HTMLElement).closest('button')) return;
		dragging = true;
		dragStart = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
	}

	function onPointerMove(e: PointerEvent) {
		if (!dragging) return;
		pos = {
			x: dragStart.px + (e.clientX - dragStart.x),
			y: dragStart.py + (e.clientY - dragStart.y),
		};
	}

	function onPointerUp() {
		dragging = false;
		savePos();
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="fixed z-50 select-none"
	style="bottom: {80 - pos.y}px; inset-inline-end: {80 - pos.x}px;"
>
	<div class="nav-pad relative h-[110px] w-[110px] rounded-full border-2 border-primary/40 bg-card shadow-xl ring-1 ring-primary/10 overflow-hidden">

		<!-- Quadrant buttons — each covers a full quarter of the circle -->
		<!-- Up (parent) -->
		<button
			class="nav-quadrant nav-up {canUp ? '' : 'nav-disabled'}"
			disabled={!canUp}
			onclick={() => navigate(upTarget)}
			title={canUp
				? i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.PARENT', { route: upTarget })
				: parentLocked
					? i18n.t('ADMIN_NEXT.PAGES.ANCESTOR_ONLY_PARENT')
					: i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.NO_PARENT')}
		>
			<ChevronUp size={22} strokeWidth={2.5} />
		</button>

		<!-- Down (first child) -->
		<button
			class="nav-quadrant nav-down {canDown ? '' : 'nav-disabled'}"
			disabled={!canDown}
			onclick={goDown}
			title={canDown ? i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.FIRST_CHILD') : i18n.t('ADMIN_NEXT.PAGES.PAGE_NAVIGATOR.NO_CHILDREN')}
		>
			<ChevronDown size={22} strokeWidth={2.5} />
		</button>

		<!-- Left quadrant: prev in LTR, next in RTL -->
		<button
			class="nav-quadrant nav-left {canLeft ? '' : 'nav-disabled'}"
			disabled={!canLeft}
			onclick={() => leftSibling && navigate(pageApiRoute(leftSibling))}
			title={leftTitle}
		>
			<ChevronLeft size={22} strokeWidth={2.5} />
		</button>

		<!-- Right quadrant: next in LTR, prev in RTL -->
		<button
			class="nav-quadrant nav-right {canRight ? '' : 'nav-disabled'}"
			disabled={!canRight}
			onclick={() => rightSibling && navigate(pageApiRoute(rightSibling))}
			title={rightTitle}
		>
			<ChevronRight size={22} strokeWidth={2.5} />
		</button>

		<!-- Divider lines (45deg diagonal) -->
		<div class="pointer-events-none absolute inset-0">
			<div class="absolute left-1/2 top-1/2 h-px w-[141%] -translate-x-1/2 -translate-y-1/2 rotate-45 bg-muted-foreground/40"></div>
			<div class="absolute left-1/2 top-1/2 h-px w-[141%] -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-muted-foreground/40"></div>
		</div>

		<!-- Center drag handle -->
		<div
			class="absolute left-1/2 top-1/2 z-10 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-card
				{dragging ? 'cursor-grabbing' : 'cursor-grab'}"
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerUp}
		>
			<div class="flex h-full w-full items-center justify-center">
				<div class="h-1 w-1 rounded-full bg-muted-foreground/50"></div>
			</div>
		</div>
	</div>
</div>

<style>
	.nav-quadrant {
		position: absolute;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		height: 100%;
		border: none;
		background: transparent;
		color: var(--foreground);
		cursor: pointer;
		transition: background 0.15s;
		padding: 0;
	}
	.nav-quadrant:not(:disabled):hover {
		background: color-mix(in srgb, var(--accent, #f4f4f5) 80%, transparent);
	}
	.nav-quadrant:not(:disabled):active {
		background: color-mix(in srgb, var(--primary, #3b82f6) 15%, transparent);
	}
	.nav-disabled {
		color: color-mix(in srgb, var(--muted-foreground, #71717a) 25%, transparent);
		cursor: not-allowed;
	}

	/* Clip each quadrant to its quarter of the circle */
	.nav-up {
		clip-path: polygon(0 0, 100% 0, 50% 50%);
		align-items: start;
		padding-top: 8%;
	}
	.nav-down {
		clip-path: polygon(0 100%, 100% 100%, 50% 50%);
		align-items: end;
		padding-bottom: 8%;
	}
	.nav-left {
		clip-path: polygon(0 0, 0 100%, 50% 50%);
		justify-content: start;
		padding-left: 8%;
	}
	.nav-right {
		clip-path: polygon(100% 0, 100% 100%, 50% 50%);
		justify-content: end;
		padding-right: 8%;
	}
</style>
