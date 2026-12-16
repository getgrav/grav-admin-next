<script module lang="ts">
	import type { MediaItem as RecentMediaItem } from '$lib/api/endpoints/media';
	import { invalidations as recentInvalidations } from '$lib/stores/invalidation.svelte';

	// The page editor can mount this list twice for one page in quick
	// succession (the form is rebuilt once the page and blueprint load).
	// A list fetched for the same source a moment ago is reused instead of
	// asked for again; any media or page change drops it.
	const RECENT_MS = 5_000;
	// Plain object on purpose: nothing renders from it.
	let recentLists: Record<string, { items: RecentMediaItem[]; at: number }> = {};
	let recentHooked = false;
	function hookRecentLists(): void {
		if (recentHooked || typeof window === 'undefined') return;
		recentHooked = true;
		recentInvalidations.subscribe('media:*', () => { recentLists = {}; });
		recentInvalidations.subscribe('pages:*', () => { recentLists = {}; });
	}
</script>

<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import RetinaBadge from './RetinaBadge.svelte';
	import { onMount } from 'svelte';
	import { Uppy } from '@uppy/core';
	import XHRUpload from '@uppy/xhr-upload';
	import { useUploadConstraints } from '$lib/utils/uppyImageConstraints';
	import ImageEditor from '@uppy/image-editor';
	import { auth } from '$lib/stores/auth.svelte';
	import { resolveSiteUrl } from '$lib/utils/site-url';
	import { api, ApiRequestError, serverPageMessage } from '$lib/api/client';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { pageMediaWrite, pageMediaTags } from '$lib/utils/page-media-writes';
	import { getPageMedia, deletePageMedia, getObjectMedia, deleteObjectMedia, getPageMediaMeta, savePageMediaMeta, batchSavePageMediaMeta, encodeMediaFileUrl, mediaMarkdown, type MediaItem, type MediaMetaResponse, type MediaMetaValues } from '$lib/api/endpoints/media';
	import { toast } from 'svelte-sonner';
	import { isApiForbiddenUpload, uploadErrorMessage } from '$lib/utils/upload-error';
	import { SERVER_PAGE_CODE } from '$lib/utils/server-page-error';
	import { canWrite } from '$lib/utils/permissions';
	import { Upload, X, ImagePlus, ArrowUpDown, Info, Plus, Check } from 'lucide-svelte';
	import MediaMetadataModal from './MediaMetadataModal.svelte';

	interface Props {
		route?: string;
		/**
		 * Relative API base for a non-page media source (e.g. a flex object:
		 * `flex-objects/contacts/abc123`). When set, all media operations target
		 * `${apiBase}/media` instead of the page-route endpoint. `null` means the
		 * source isn't resolved yet (skip requests).
		 */
		apiBase?: string | null;
		/** Invalidation channels to emit after upload/delete (apiBase mode). */
		invalidationKeys?: string[];
		onMediaChange?: (items: MediaItem[]) => void;
		/** External media items from shared context — when updated externally, syncs into local state */
		externalItems?: MediaItem[];
		/**
		 * Persist a manual media ordering as the page's `header.media_order`.
		 * Receives the ordered filename list. Only wired in page mode (a page
		 * header exists to hold the value); absent in flex/object mode.
		 */
		onOrderChange?: (filenames: string[]) => void;
		/** True when the page already has a `media_order` in effect, so uploads/deletes keep it synced. */
		orderActive?: boolean;
		/** Heading in place of "Page Media", e.g. a blueprint field's own `label`. */
		title?: string;
		/**
		 * The user may view the page but not change it (its `update` capability
		 * is false), so its media is view-only too: files can be opened and
		 * their links copied, nothing else (admin2#209).
		 */
		pageReadonly?: boolean;
		/**
		 * The page's own content can't be edited (a user with media rights on
		 * a page they may not update): the media stays changeable, but
		 * there is nothing to insert it into.
		 */
		contentReadonly?: boolean;
	}

	let { route = '/', apiBase, invalidationKeys, onMediaChange, externalItems, onOrderChange, orderActive = false, title, pageReadonly = false, contentReadonly = false }: Props = $props();

	// True when this instance addresses a non-page source via apiBase. The
	// `apiBase` prop being present (even if null) signals flex/object mode.
	const objectMode = $derived(apiBase !== undefined);

	// Read-only when the account can't write media (page mode), or is a demo
	// account editing flex/object media (never in the demo writable allowlist).
	// Uploads here are immediate (Uppy autoProceed), so the controls must be gone
	// entirely — a disabled Save button wouldn't stop a drop-to-upload.
	const readonly = $derived(pageReadonly || !canWrite('media') || (objectMode && auth.demoMode));

	// Manual drag-to-reorder is only meaningful in page mode, where the ordered
	// filename list is saved to `header.media_order` and read back by core.
	const reorderEnabled = $derived(!objectMode && !!onOrderChange);

	// Reorder is an explicit mode rather than a hidden grip handle: in 1.7 you
	// just dragged the image to reorder, so here a toggle flips what dragging a
	// tile does — into the editor (default) vs reordering within the grid. They
	// can't share one drag gesture, hence the mode.
	let reordering = $state(false);

	// In-grid reorder drag state (distinct from the drag-OUT-to-editor on the tile body).
	let draggingIndex = $state<number | null>(null);
	let dragOverIndex = $state<number | null>(null);
	let dropPos = $state<'before' | 'after'>('before');

	let mediaItems = $state<MediaItem[]>([]);

	// The toggle only appears when reorder is possible and there's more than one
	// item to sort. Declared after mediaItems so the derived can read it.
	const canReorder = $derived(reorderEnabled && mediaItems.length > 1);
	// Reorder is actually active only while the toggle is on AND still possible
	// (e.g. deleting down to one item silently exits the mode).
	const inReorderMode = $derived(reordering && canReorder);

	// Sync from external context when it changes (e.g. FileField uploaded a file)
	$effect(() => {
		if (externalItems && externalItems.length > 0) {
			mediaItems = externalItems;
		}
	});
	let loading = $state(true);
	let uploading = $state(false);
	let uploadProgress = $state<Map<string, number>>(new Map());
	let dragOver = $state(false);
	let dragCounter = $state(0);

	// Image editor state
	let editingFile = $state<{ id: string; name: string; url: string } | null>(null);

	// Metadata editor state. Editing the `.meta.yaml` sidecar is a page-media
	// concept (keyed by page route + filename), so it's offered in page mode
	// only — not for flex/object media sources, which have no such endpoint.
	let metaItem = $state<MediaItem | null>(null);
	const canEditMeta = $derived(!objectMode && route !== '/' && route !== '');

	// Batch metadata: the filenames selected on the tiles. One file opens the
	// usual editor; two or more switch the form to "apply the changed fields to
	// all", the same flow site media uses. Page mode only, like the editor.
	let selectedFiles = $state<string[]>([]);
	const selectionCount = $derived(selectedFiles.length);

	// Drop names that no longer exist (deleted here or in another browser).
	$effect(() => {
		const names = new Set(mediaItems.map((item) => item.filename));
		if (selectedFiles.some((name) => !names.has(name))) {
			selectedFiles = selectedFiles.filter((name) => names.has(name));
		}
	});

	function isSelected(filename: string): boolean {
		return selectedFiles.includes(filename);
	}

	function toggleSelected(filename: string): void {
		selectedFiles = isSelected(filename)
			? selectedFiles.filter((name) => name !== filename)
			: [...selectedFiles, filename];
	}

	function clearSelection(): void {
		selectedFiles = [];
	}

	/** Open the editor on the first selected file; the form does the rest. */
	function openSelectedMeta(): void {
		const first = mediaItems.find((item) => selectedFiles.includes(item.filename));
		if (first) metaItem = first;
	}

	/** Apply only the changed fields to every selected file in one request. */
	async function saveBatchMeta(values: MediaMetaValues) {
		const files = [...selectedFiles];
		if (files.length < 2 || !canEditMeta) return { successful: 0, failed: 0 };
		const result = await pageMediaWrite(() => batchSavePageMediaMeta(route, files, values));
		await loadMedia(true);
		return result;
	}

	// Uppy instance
	let uppy: Uppy | undefined;
	let dropzoneEl: HTMLDivElement;
	let fileInputEl: HTMLInputElement;

	// `route` starts out as `/` when the user lands on `/pages/edit/` without
	// an explicit slug — the host page resolves the home alias and replaces
	// the URL with the structural route (`/home`). Until that resolves we
	// treat the route as "not yet ready": API calls are skipped and Uppy's
	// endpoint is an unreachable placeholder (the user can't drop files
	// during that short window anyway because the dropzone hasn't mounted
	// fully yet).
	// Resolved relative API base (no leading slash, no trailing /media). In
	// object mode it's the supplied apiBase; in page mode it's derived from
	// the route once the route resolves to a concrete structural path.
	const resolvedBase = $derived.by(() => {
		if (objectMode) return apiBase ?? null;
		if (route === '' || route === '/') return null;
		return `pages/${route.startsWith('/') ? route.slice(1) : route}`;
	});
	const routeReady = $derived(resolvedBase !== null);

	function getUploadEndpoint() {
		if (!resolvedBase) return `${auth.serverUrl}${auth.apiPrefix}/pages/__unresolved__/media`;
		return `${auth.serverUrl}${auth.apiPrefix}/${resolvedBase}/media`;
	}

	function getAuthHeaders(): Record<string, string> {
		const h: Record<string, string> = {};
		if (auth.accessToken) h['X-API-Token'] = auth.accessToken;
		h['X-Grav-Environment'] = auth.gravEnvironment;
		return h;
	}

	function initUppy() {
		uppy = new Uppy({
			id: 'page-media',
			autoProceed: true,
			restrictions: {
				maxFileSize: 64 * 1024 * 1024,
			},
		});

		uppy.use(XHRUpload, {
			endpoint: getUploadEndpoint(),
			fieldName: 'file',
			headers: getAuthHeaders,
		});

		uppy.use(ImageEditor, {
			quality: 0.8,
			actions: {
				revert: true,
				rotate: true,
				granularRotate: true,
				flip: true,
				zoomIn: true,
				zoomOut: true,
				cropSquare: true,
				cropWidescreen: true,
				cropWidescreenVertical: true,
			},
		});

		// Pre-check token so Uppy's XHR uploads don't fail silently on expiry.
		// Shrink oversized images and enforce resolution rules before upload,
		// matching classic admin's Dropzone resizer.
		useUploadConstraints(uppy);

		uppy.addPreProcessor(async () => {
			await api.ensureAuth();
		});

		uppy.on('upload-start', () => {
			uploading = true;
		});

		uppy.on('upload-progress', (file, progress) => {
			if (file) {
				const total = progress.bytesTotal ?? 0;
				const pct = total > 0
					? Math.round((progress.bytesUploaded / total) * 100)
					: 0;
				uploadProgress = new Map(uploadProgress.set(file.id, pct));
			}
		});

		uppy.on('upload-success', (file) => {
			if (file) {
				uploadProgress.delete(file.id);
				uploadProgress = new Map(uploadProgress);
			}
		});

		uppy.on('upload-error', (file, error, request) => {
			// A page whose rules deny this user `update` refuses its media too
			// (admin2#209); say that rather than the API's generic wording. Only
			// the API's own 403 means that: a firewall in front of the site
			// (a Cloudflare challenge, mod_security) answers with its own page.
			if (isApiForbiddenUpload(error, request as XMLHttpRequest | undefined)) {
				toast.error(i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.NOT_ALLOWED'));
				return;
			}
			const message = uploadErrorMessage(error, request as XMLHttpRequest | undefined, serverPageMessage);
			toast.error(file ? i18n.t('ADMIN_NEXT.MEDIA.UPLOAD_FAILED', { filename: file.name ?? '', message }) : message);
		});

		uppy.on('complete', async () => {
			uploading = false;
			uploadProgress = new Map();
			// XHRUpload bypasses our API client, so emit invalidation manually.
			void pageMediaWrite(() => invalidations.emit(getInvalidationKeys()));
			// Refresh media list after uploads complete
			await loadMedia();
			// Record the newly uploaded file(s) into a saved ordering so they
			// don't drift back to natural sort on the next reload.
			if (orderActive) emitOrder();
			// Clear Uppy's file list so the dropzone is ready for new files
			uppy?.cancelAll();
		});

		uppy.on('file-editor:complete', () => {
			editingFile = null;
		});

		uppy.on('file-editor:cancel', () => {
			editingFile = null;
		});
	}

	function getInvalidationKeys(): string[] {
		if (objectMode) return invalidationKeys ?? [];
		return pageMediaTags(route);
	}

	let destroyed = false;

	/** `reuse` accepts a list fetched for the same source a moment ago. */
	async function loadMedia(reuse = false) {
		if (!resolvedBase) {
			// Source not resolved yet — page host is still resolving the home
			// alias, or a flex object hasn't been saved. Defer until the base
			// resolves; the $effect below re-fires loadMedia once it does.
			return;
		}
		const base = resolvedBase;
		hookRecentLists();
		const recent = reuse ? recentLists[base] : undefined;
		if (recent && Date.now() - recent.at < RECENT_MS) {
			mediaItems = structuredClone(recent.items);
			onMediaChange?.(mediaItems);
			loading = false;
			return;
		}
		try {
			const items = objectMode
				? await getObjectMedia(base)
				: await getPageMedia(route);
			recentLists[base] = { items: structuredClone(items), at: Date.now() };
			// The editor moved to another page or object while this loaded:
			// handing it this list would put one page's files next to another
			// page's form values, and file pickers clear values they can't find.
			if (destroyed || base !== resolvedBase) return;
			mediaItems = items;
			onMediaChange?.(mediaItems);
		} catch (err) {
			console.error('[PageMedia] Failed to load media:', err);
		} finally {
			loading = false;
		}
	}

	// Re-load whenever the route flips from placeholder (`/`) to a real
	// structural path, and keep Uppy's endpoint in sync.
	//
	// The load waits a tick: when the page editor navigates to another page,
	// this instance sees the new route just before the editor tears the form
	// down to load that page, and would otherwise fetch media it never shows.
	// A destroyed instance cancels its pending load.
	$effect(() => {
		if (routeReady) {
			const base = resolvedBase;
			const timer = setTimeout(() => {
				if (base === resolvedBase) void loadMedia(true);
			}, 0);
			const xhr = uppy?.getPlugin('XHRUpload');
			if (xhr && typeof xhr.setOptions === 'function') {
				xhr.setOptions({ endpoint: getUploadEndpoint() });
			}
			return () => clearTimeout(timer);
		}
	});

	/** A media change refused because the user may not change this page (admin2#209). */
	function isForbidden(err: unknown): boolean {
		return err instanceof ApiRequestError && err.status === 403
			&& err.error.code !== 'demo_mode_write_blocked' && err.error.code !== SERVER_PAGE_CODE;
	}

	async function handleDelete(item: MediaItem) {
		try {
			if (objectMode) {
				if (!resolvedBase) return;
				await deleteObjectMedia(resolvedBase, item.filename);
			} else {
				await pageMediaWrite(() => deletePageMedia(route, item.filename));
			}
			mediaItems = mediaItems.filter(m => m.filename !== item.filename);
			onMediaChange?.(mediaItems);
			// Keep a saved ordering coherent after removing a file.
			if (orderActive) emitOrder();
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.FILE_DELETED', { name: item.filename }));
		} catch (err) {
			toast.error(isForbidden(err)
				? i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.NOT_ALLOWED')
				: err instanceof ApiRequestError && err.error.code === SERVER_PAGE_CODE
					? err.message
					: i18n.t('ADMIN_NEXT.TOASTS.FILE_DELETE_FAILED', { name: item.filename }));
		}
	}

	// Drag-and-drop zone handlers
	function handleDragEnter(e: DragEvent) {
		e.preventDefault();
		dragCounter++;
		if (e.dataTransfer?.types.includes('Files')) {
			dragOver = true;
		}
	}

	function handleDragLeave() {
		dragCounter--;
		if (dragCounter <= 0) {
			dragCounter = 0;
			dragOver = false;
		}
	}

	function handleDragOver(e: DragEvent) {
		e.preventDefault();
		if (draggingIndex !== null) {
			// An in-grid reorder drag is effectAllowed 'move'; answering it with
			// 'copy' over the gaps and empty space makes the browser refuse the
			// drop outright, so the tile snaps back instead of landing. Tiles stop
			// their own dragover, so this only runs over everything that isn't one.
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
			aimAtNearestTile(e);
			return;
		}
		if (e.dataTransfer) {
			e.dataTransfer.dropEffect = 'copy';
		}
	}

	// Over a gap, the padding or the empty space after the last tile, aim the
	// insertion line at the closest tile (before or after it by which side of its
	// centre the pointer is on), so dropping past the last tile puts the item last.
	function aimAtNearestTile(e: DragEvent) {
		if (!dropzoneEl) return;
		let best: { index: number; rect: DOMRect } | null = null;
		let bestDist = Infinity;
		for (const el of dropzoneEl.querySelectorAll<HTMLElement>('[data-reorder-tile]')) {
			const rect = el.getBoundingClientRect();
			const dx = Math.max(rect.left - e.clientX, 0, e.clientX - rect.right);
			const dy = Math.max(rect.top - e.clientY, 0, e.clientY - rect.bottom);
			const dist = dx * dx + dy * dy;
			if (dist < bestDist) {
				bestDist = dist;
				best = { index: Number(el.dataset.reorderTile), rect };
			}
		}
		if (!best) return;
		dropPos = e.clientX > best.rect.left + best.rect.width / 2 ? 'after' : 'before';
		dragOverIndex = best.index;
	}

	function handleDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		dragCounter = 0;
		// A reorder drag released over a gap, the padding or the empty space after
		// the last tile lands where the insertion line shows. Drops straight onto a
		// tile are handled, and stopped, by the tile itself.
		if (draggingIndex !== null) {
			if (dragOverIndex !== null) handleReorderDrop(e, dragOverIndex);
			else handleReorderEnd();
			return;
		}
		// Uploads are immediate — never accept a drop when media isn't writable.
		if (readonly) return;

		const files = e.dataTransfer?.files;
		if (!files || files.length === 0) return;

		addFilesToUppy(Array.from(files));
	}

	function handleFileInput(e: Event) {
		const input = e.target as HTMLInputElement;
		if (!input.files || input.files.length === 0) return;
		addFilesToUppy(Array.from(input.files));
		input.value = '';
	}

	function addFilesToUppy(files: File[]) {
		if (!uppy) return;
		for (const file of files) {
			try {
				uppy.addFile({
					name: file.name,
					type: file.type,
					data: file,
					source: 'local',
				});
			} catch (err) {
				console.warn('Could not add file:', err);
			}
		}
	}

	// Dragging a tile means different things by mode: reorder within the grid
	// when reorder mode is on, otherwise drag-OUT into the markdown editor.
	function handleTileDragStart(e: DragEvent, item: MediaItem, index: number) {
		if (inReorderMode) {
			handleReorderStart(e, index);
		} else {
			handleThumbnailDragStart(e, item);
		}
	}

	// Fold freshly-saved metadata back into the grid item so a following insert
	// (or drag) uses the new alt/title without waiting for a reload — the modal
	// only writes the sidecar on disk, it doesn't refresh the listing.
	function applySavedMeta(filename: string, meta: MediaMetaResponse) {
		const field = (key: string) => {
			const v = meta.fields.find((f) => f.key === key)?.value;
			return typeof v === 'string' ? v : '';
		};
		const alt = field('alt');
		const title = field('title');
		mediaItems = mediaItems.map((m) =>
			m.filename === filename ? { ...m, alt, title } : m,
		);
	}

	// Insert-at-cursor: the 1.7 (+) affordance. Sidesteps drag-and-drop (which
	// is awkward when the media list is scrolled away from the editor) by asking
	// the active editor to drop the markdown at its cursor via a window event.
	// The CodeMirror editor listens for this; editor-pro will be wired up later.
	function handleInsert(item: MediaItem) {
		window.dispatchEvent(
			new CustomEvent('grav:editor:insert-content', {
				detail: { content: mediaMarkdown(item), mode: 'insert-at-cursor' },
			}),
		);
		toast.success(i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.INSERTED', { filename: item.filename }));
	}

	// Drag-OUT: drag media thumbnail into the markdown editor
	function handleThumbnailDragStart(e: DragEvent, item: MediaItem) {
		if (!e.dataTransfer) return;
		const mdText = mediaMarkdown(item);
		e.dataTransfer.setData('text/plain', mdText);
		e.dataTransfer.setData('application/x-grav-media', JSON.stringify(item));
		e.dataTransfer.effectAllowed = 'copy';
	}

	// Emit the current ordering to the host as `header.media_order`.
	function emitOrder() {
		onOrderChange?.(mediaItems.map((m) => m.filename));
	}

	// In-grid reorder, with the whole tile as both the drag source and the drag
	// ghost (so the image moves, not a tiny handle — matching 1.7's feel).
	function handleReorderStart(e: DragEvent, index: number) {
		if (!reorderEnabled || !e.dataTransfer) return;
		draggingIndex = index;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('application/x-grav-reorder', String(index));
		const tile = e.currentTarget as HTMLElement | null;
		if (tile) e.dataTransfer.setDragImage(tile, tile.clientWidth / 2, tile.clientHeight / 2);
	}

	function handleReorderOver(e: DragEvent, index: number) {
		if (draggingIndex === null) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		dropPos = e.clientX - rect.left > rect.width / 2 ? 'after' : 'before';
		dragOverIndex = index;
	}

	function handleReorderDrop(e: DragEvent, index: number) {
		if (draggingIndex === null) return;
		e.preventDefault();
		e.stopPropagation();
		const from = draggingIndex;
		const pos = dropPos;
		handleReorderEnd();
		let to = pos === 'after' ? index + 1 : index;
		if (from < to) to -= 1;
		if (from === to) return;
		const next = [...mediaItems];
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		mediaItems = next;
		onMediaChange?.(mediaItems);
		emitOrder();
	}

	function handleReorderEnd() {
		draggingIndex = null;
		dragOverIndex = null;
	}

	function resolveUrl(url: string): string {
		return resolveSiteUrl(encodeMediaFileUrl(url), auth.serverUrl, auth.apiPrefix);
	}

	function resolveApiUrl(url: string): string {
		if (url.startsWith('http')) return url;
		// API-relative URLs (e.g. /api/v1/thumbnails/...) need serverUrl prefix
		return `${auth.serverUrl}${url}`;
	}

	function getThumbnailUrl(item: MediaItem): string {
		if (item.thumbnail_url) return resolveApiUrl(item.thumbnail_url);
		return resolveUrl(item.url);
	}

	// Absolute URL to the file itself, for the copy row and Open link in the
	// metadata modal — those are pasted elsewhere, so a server-relative path
	// is not enough when the admin is served from another origin.
	function getAbsoluteUrl(item: MediaItem): string {
		return resolveSiteUrl(encodeMediaFileUrl(item.url), auth.serverUrl, auth.apiPrefix);
	}

	function isImage(item: MediaItem): boolean {
		return item.type.startsWith('image/');
	}

	function formatSize(bytes: number): string {
		if (bytes < 1024) return `${bytes}B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
	}

	onMount(() => {
		initUppy();
		// The $effect above owns the initial load: it runs once routeReady is
		// (or becomes) true. Calling loadMedia() here too double-fetches media
		// whenever the route is already resolved at mount.
		return () => {
			destroyed = true;
			uppy?.cancelAll();
		};
	});
</script>

<div class="space-y-3">
	<div class="flex items-center justify-between">
		<h3 class="text-sm font-semibold text-foreground">
			{title || i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.PAGE_MEDIA')}
			{#if mediaItems.length > 0}
				<span class="ms-1 font-normal text-muted-foreground">({mediaItems.length})</span>
			{/if}
		</h3>
		<div class="flex items-center gap-1">
			{#if canReorder && !readonly}
				<button
					type="button"
					class="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors {reordering
						? 'bg-primary text-primary-foreground hover:bg-primary/90'
						: 'text-muted-foreground hover:bg-accent hover:text-foreground'}"
					aria-pressed={reordering}
					title={i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.REORDER')}
					onclick={() => {
						reordering = !reordering;
						if (reordering) clearSelection();
					}}
				>
					<ArrowUpDown size={13} />
					{reordering
						? i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.REORDER_DONE')
						: i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.REORDER_MODE')}
				</button>
			{/if}
			{#if !readonly}
				<button
					type="button"
					class="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					onclick={() => fileInputEl?.click()}
				>
					<ImagePlus size={13} />
					{i18n.t('ADMIN_NEXT.ADD')}
				</button>
			{/if}
		</div>
		<input
			bind:this={fileInputEl}
			type="file"
			multiple
			class="hidden"
			onchange={handleFileInput}
		/>
	</div>

	{#if canEditMeta && !readonly && selectionCount > 0}
		<div class="flex items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/5 px-2.5 py-1.5">
			<span class="text-[0.6875rem] leading-snug text-primary-text">
				{i18n.t('ADMIN_NEXT.FIELDS.MEDIA.SELECTED_COUNT', { count: selectionCount })}
			</span>
			<div class="flex items-center gap-1">
				<button
					type="button"
					class="inline-flex h-6 items-center gap-1 rounded-md bg-primary px-2 text-[0.6875rem] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
					onclick={openSelectedMeta}
				>
					<Info size={12} />
					{i18n.t('ADMIN_NEXT.MEDIA.METADATA.EDIT')}
				</button>
				<button
					type="button"
					class="inline-flex h-6 w-6 items-center justify-center rounded-md text-primary-text transition-colors hover:bg-primary/10"
					aria-label={i18n.t('ADMIN_NEXT.CANCEL')}
					onclick={clearSelection}
				>
					<X size={12} />
				</button>
			</div>
		</div>
	{/if}

	{#if inReorderMode}
		<p class="-mt-1 text-xs text-muted-foreground">
			{i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.REORDER_HINT')}
		</p>
	{/if}

	<!-- Drop zone + media grid (unified container) -->
	<div
		bind:this={dropzoneEl}
		class="rounded-lg transition-colors {readonly
			? 'border border-border'
			: dragOver
				? 'border-2 border-dashed border-primary bg-primary/5'
				: 'border-2 border-dashed border-border hover:border-muted-foreground/40'}"
		ondragenter={handleDragEnter}
		ondragleave={handleDragLeave}
		ondragover={handleDragOver}
		ondrop={handleDrop}
	>
		{#if uploading && uploadProgress.size > 0}
			<!-- Upload progress -->
			<div class="space-y-2 p-3">
				{#each [...uploadProgress] as [id, pct]}
					<div class="space-y-1">
						<div class="flex items-center justify-between text-xs text-muted-foreground">
							<span class="truncate">{uppy?.getFile(id)?.name ?? i18n.t('ADMIN_NEXT.MEDIA.UPLOADING')}</span>
							<span>{pct}%</span>
						</div>
						<div class="h-1.5 overflow-hidden rounded-full bg-secondary">
							<div
								class="h-full rounded-full bg-primary transition-[width] duration-200"
								style:width="{pct}%"
							></div>
						</div>
					</div>
				{/each}
			</div>
		{/if}

		<!-- Thumbnail grid -->
		{#if loading}
			<div class="grid grid-cols-[repeat(auto-fill,minmax(min(9rem,100%),11rem))] gap-1.5 p-2">
				{#each [1, 2, 3, 4, 5, 6] as _}
					<div class="aspect-square animate-pulse rounded-md bg-muted"></div>
				{/each}
			</div>
		{:else if mediaItems.length > 0}
			<div class="grid grid-cols-[repeat(auto-fill,minmax(min(9rem,100%),11rem))] gap-1.5 p-2">
				{#each mediaItems as item, index (item.filename)}
					<!-- Outer cell (unclipped) so the insertion line shows in the gap -->
					<div class="relative">
					{#if dragOverIndex === index && draggingIndex !== index}
						<div
							class="pointer-events-none absolute inset-y-0 z-20 w-1 rounded-full bg-primary {dropPos === 'before' ? '-left-1' : '-right-1'}"
						></div>
					{/if}
					<div
						class="group relative aspect-square overflow-hidden rounded-md border bg-muted/50 transition-shadow hover:shadow-md active:cursor-grabbing {inReorderMode
							? 'cursor-move border-primary/50 ring-1 ring-primary/40'
							: 'cursor-grab border-border'} {draggingIndex === index ? 'opacity-40' : ''}"
						draggable="true"
						data-reorder-tile={index}
						ondragstart={(e) => handleTileDragStart(e, item, index)}
						ondragend={handleReorderEnd}
						ondragover={(e) => handleReorderOver(e, index)}
						ondrop={(e) => handleReorderDrop(e, index)}
						title={inReorderMode
							? i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.REORDER')
							: `${item.filename} (${formatSize(item.size)}) — ${i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.DRAG_INTO_EDITOR')}`}
					>
						{#if canEditMeta && !readonly && !inReorderMode}
							<button
								type="button"
								class="absolute start-1.5 top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded border-2 shadow-md transition-colors focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring {isSelected(
									item.filename
								)
									? 'border-primary bg-primary text-primary-foreground opacity-100'
									: 'border-foreground/60 bg-background/85 opacity-0 group-hover:opacity-100'}"
								aria-pressed={isSelected(item.filename)}
								aria-label={item.filename}
								onclick={(e) => {
									e.stopPropagation();
									toggleSelected(item.filename);
								}}
							>
								{#if isSelected(item.filename)}<Check size={12} strokeWidth={3} />{/if}
							</button>
						{/if}

						{#if isImage(item)}
							<img
								src={getThumbnailUrl(item)}
								alt={item.filename}
								class="h-full w-full object-cover"
								loading="lazy"
							/>
							{#if item.retina?.length}
								<div class="pointer-events-none absolute end-1.5 top-1.5 z-10">
									<RetinaBadge scales={item.retina} overlay />
								</div>
							{/if}
						{:else}
							<div class="flex h-full w-full flex-col items-center justify-center gap-1 p-2">
								<span class="text-lg text-muted-foreground">
									{item.filename.split('.').pop()?.toUpperCase()}
								</span>
								<span class="max-w-full truncate text-[0.625rem] text-muted-foreground">
									{item.filename}
								</span>
							</div>
						{/if}

						<!-- Overlay on hover -->
						<div class="absolute inset-0 flex items-end bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 transition-opacity group-hover:opacity-100">
							<div class="flex w-full items-center justify-between gap-1 p-1.5">
								<span class="min-w-0 flex-1 truncate text-[0.625rem] text-white/90">
									{item.filename}
								</span>
								<div class="flex flex-shrink-0 items-center gap-0.5">
									{#if !inReorderMode && !pageReadonly && !contentReadonly}
										<button
											type="button"
											class="inline-flex h-5 w-5 items-center justify-center rounded-sm text-white/80 transition-colors hover:bg-white/20 hover:text-white"
											onclick={(e) => { e.stopPropagation(); handleInsert(item); }}
											title={i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.INSERT_AT_CURSOR')}
										>
											<Plus size={12} />
										</button>
									{/if}
									{#if canEditMeta && !inReorderMode}
										<button
											type="button"
											class="inline-flex h-5 w-5 items-center justify-center rounded-sm text-white/80 transition-colors hover:bg-white/20 hover:text-white"
											onclick={(e) => { e.stopPropagation(); clearSelection(); metaItem = item; }}
											title={readonly
												? i18n.t('ADMIN_NEXT.MEDIA.FILE_DETAILS.TITLE')
												: i18n.t('ADMIN_NEXT.MEDIA.METADATA.EDIT')}
										>
											<Info size={12} />
										</button>
									{/if}
									{#if !readonly}
										<button
											type="button"
											class="inline-flex h-5 w-5 items-center justify-center rounded-sm text-white/80 transition-colors hover:bg-red-500 hover:text-white"
											onclick={(e) => { e.stopPropagation(); handleDelete(item); }}
											title={i18n.t('ADMIN_NEXT.DELETE')}
										>
											<X size={12} />
										</button>
									{/if}
								</div>
							</div>
						</div>

					</div>
					</div>
				{/each}
			</div>
		{/if}

		<!-- Drop prompt (hidden when media isn't writable; say there's nothing
		     instead of leaving an empty box) -->
		{#if readonly && !loading && mediaItems.length === 0}
			<p class="px-3 py-3 text-center text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.NO_FILES')}</p>
		{/if}
		{#if !readonly}
			<button
				type="button"
				class="flex w-full items-center justify-center gap-1.5 px-3 py-3 text-center"
				onclick={() => fileInputEl?.click()}
			>
				<Upload size={14} class="text-muted-foreground/60" />
				<p class="text-xs text-muted-foreground">
					{dragOver
						? i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.DROP_FILES_HERE')
						: mediaItems.length > 0
							? i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.DROP_OR_CLICK_TO_ADD_MORE')
							: i18n.t('ADMIN_NEXT.MEDIA.PAGE_MEDIA.DROP_FILES_OR_CLICK_TO_UPLOAD')}
				</p>
			</button>
		{/if}
	</div>
</div>

{#if metaItem}
	{@const target = metaItem}
	<MediaMetadataModal
		open={true}
		filename={target.filename}
		file={target}
		path={route}
		copyRows={[
			{ label: i18n.t('ADMIN_NEXT.MEDIA.FILE_DETAILS.URL'), value: getAbsoluteUrl(target) },
			{ label: i18n.t('ADMIN_NEXT.MEDIA.FILE_DETAILS.MARKDOWN'), value: mediaMarkdown(target) },
		]}
		openUrl={getAbsoluteUrl(target)}
		load={() => getPageMediaMeta(route, target.filename)}
		save={(values) => pageMediaWrite(() => savePageMediaMeta(route, target.filename, values))}
		batchCount={selectionCount}
		saveBatch={selectionCount > 1 ? saveBatchMeta : undefined}
		{readonly}
		onsaved={(meta) => applySavedMeta(target.filename, meta)}
		onclose={() => (metaItem = null)}
	/>
{/if}

<style>
	/* Uppy image editor modal styles */
	:global(.uppy-image-editor-container) {
		position: fixed;
		inset: 0;
		z-index: 50;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgb(0 0 0 / 0.5);
	}
</style>
