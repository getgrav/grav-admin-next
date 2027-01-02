<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { page } from '$app/state';
	import { beforeNavigate, goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { setContext, untrack } from 'svelte';
	import { getPageWithEtag, updatePage, deletePage, movePageWithEtag, duplicatePage, getChildren, getPagePreviewToken, pageApiRoute } from '$lib/api/endpoints/pages';
	import { createTranslation, syncTranslation, adoptPageLanguage } from '$lib/api/endpoints/languages';
	import { getPageBlueprint } from '$lib/api/endpoints/blueprints';
	import type { PageDetail } from '$lib/api/endpoints/pages';
	import type { BlueprintField, BlueprintSchema } from '$lib/api/endpoints/blueprints';
	import type { MediaItem } from '$lib/api/endpoints/media';
	import type { PageMediaContext } from '$lib/components/media/types';
	import BlueprintForm from '$lib/components/blueprint/BlueprintForm.svelte';
	import { checkRequiredOrToast, scrollToFirstError, validateFieldAt } from '$lib/utils/blueprint-validation';
	import { buildHeaderPatch, setByPath } from '$lib/utils/dot-path';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import LanguageSwitcher from '$lib/components/ui/LanguageSwitcher.svelte';
	import { toast } from 'svelte-sonner';
	import {
		Save, Trash2, Code, Copy as CopyIcon,
		AlertCircle, ChevronDown, Clock, Loader2, Eye, EyeOff, ExternalLink, X, Undo2, Languages, Move, TriangleAlert
	} from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';
	import PageNavigator from '$lib/components/pages/PageNavigator.svelte';
	import ModuleList from '$lib/components/pages/ModuleList.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { resolveSiteUrl } from '$lib/utils/site-url';
	import { prefs } from '$lib/stores/preferences.svelte';
	import { customFieldRegistry } from '$lib/stores/customFields.svelte';
	import { contentLang } from '$lib/stores/contentLang.svelte';
	import { createAutoSaveManager } from '$lib/utils/auto-save.svelte';
	import { effectivePageLang, pageFallbackState } from '$lib/utils/page-fallback';
	import { missingModuleTemplate } from '$lib/utils/module-template';
	import MarkdownEditor from '$lib/components/editors/MarkdownEditor.svelte';
	import CodeEditor from '$lib/components/editors/CodeEditor.svelte';
	import PageMedia from '$lib/components/media/PageMedia.svelte';
	import yaml from 'js-yaml';
	import ConfirmModal from '$lib/components/ui/ConfirmModal.svelte';
	import UnsavedChangesModal from '$lib/components/ui/UnsavedChangesModal.svelte';
	import UnsavedIndicator from '$lib/components/ui/UnsavedIndicator.svelte';
	import { createUnsavedGuard } from '$lib/utils/unsaved-guard.svelte';
	import { provideFormCommit } from '$lib/utils/form-commit.svelte';
	import { pageEditUrl } from '$lib/utils/pageEditUrl';
	import { pageStatus } from '$lib/utils/pageStatus';
	import { publishedOverridesDates } from '$lib/utils/publish-dates';
	import { deleteUndo, runDeleteUndo, pageDeleteText, displayLanguageName } from '$lib/utils/page-delete';
	import { sanitizeSlugInput } from '$lib/utils/slug';
	import Tabs from '$lib/components/ui/Tabs.svelte';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import PagesField from '$lib/components/blueprint/fields/PagesField.svelte';
	import SelectField from '$lib/components/blueprint/fields/SelectField.svelte';
	import { invalidations } from '$lib/stores/invalidation.svelte';
	import { onMount } from 'svelte';
	import ContextPanelTriggers from '$lib/components/context-panels/ContextPanelTriggers.svelte';
	import { pageCan, pageMediaReadonly } from '$lib/utils/permissions';
	import AccessDenied from '$lib/components/ui/AccessDenied.svelte';
	import { PollingProvider } from '$lib/sync/PollingProvider';
	import { MercureProvider } from '$lib/sync/MercureProvider';
	import { YDocManager, ORIGIN_REMOTE } from '$lib/sync/YDocManager';
	import { createFormBinding, type FormBinding } from '$lib/sync/bindings/formBinding';
	import { createEditorBinding, type EditorCollab } from '$lib/sync/bindings/editorBinding';
	import { tryInitRoom } from '$lib/sync/initRoom';
	import { activeEditorType, contentFieldType, nextEditorSince, resolveEditorLock } from '$lib/sync/editorLock';
	import { markSaved, reconcileWithDisk, recordSave, type DiskState } from '$lib/sync/savedState';
	import { isSyncUnavailable, markSyncUnavailable, isNotFoundError } from '$lib/sync/availability';
	import { subscribePageSaved, type PageSavedSubscriber } from '$lib/sync/pageSavedSubscriber';
	import type { Peer, SyncProvider, SyncStatus } from '$lib/sync/SyncProvider';
	import * as Y from 'yjs';
	import { api as apiClient, ApiRequestError } from '$lib/api/client';
	import { pageEditorBar } from '$lib/stores/pageEditorBar.svelte';
	import { translationActions, type TranslationAction, type TranslationActionContext } from '$lib/stores/translationActions.svelte';
	import { faIconClass } from '$lib/utils/fa-icon';
	import EditorLockNotice from '$lib/components/sync/EditorLockNotice.svelte';
	import TwigContentBanner from '$lib/components/pages/TwigContentBanner.svelte';
	import { pageFolderName } from '$lib/utils/page-folder';
	import { withFolderSettings } from '$lib/utils/room-snapshot';
	import { setPasteUploadTarget } from '$lib/utils/paste-upload';
	import { isPageMediaWriting } from '$lib/utils/page-media-writes';

	let accessDenied = $state(false);

	const route = $derived('/' + (page.params.route || ''));

	// Shared reactive media list — PageMedia writes to it, FilePickerField reads from it
	let pageMediaItems = $state<MediaItem[]>([]);
	function updatePageMedia(items: MediaItem[]) { pageMediaItems = items; }
	// The page the media list belongs to. Moving to another page (the arrow
	// pad, a link) empties the list before that page's values arrive: a file
	// picker clears any value missing from the list, so the previous page's
	// files would blank every picker on the new page and mark it changed.
	let pageMediaRoute = '';

	// Provide page route to child components (used by PageMedia field, etc.)
	setContext('pageRoute', () => route);
	// Scope for blueprint-upload destination resolution (`self@:` → page dir).
	setContext('blueprintScope', () => 'pages/' + route.replace(/^\//, ''));
	// File fields delete the files removed from them once the page is saved.
	// With auto-save on, that waits until the page is left: every change is
	// saved within a second, and Undo has to be able to bring the file back.
	const formCommit = provideFormCommit();
	beforeNavigate(({ willUnload }) => {
		if (prefs.autoSaveEnabled && !willUnload && !readOnly && !hasChanges) void formCommit.emit();
	});
	// Expose page route globally for custom field web components (e.g., editor-pro)
	$effect(() => {
		window.__GRAV_PAGE_ROUTE = route;
		return () => { window.__GRAV_PAGE_ROUTE = ''; };
	});
	// Expose the live page media list to web components (editor-pro's image
	// picker). Returns a plain snapshot with absolute thumbnail URLs and the
	// alt/title metadata, mirroring what the CodeMirror picker reads from context.
	$effect(() => {
		const abs = (u: string | undefined) => (u ? resolveSiteUrl(u, auth.serverUrl, auth.apiPrefix) : u);
		window.__GRAV_PAGE_MEDIA = () =>
			pageMediaItems.map((m) => ({
				filename: m.filename,
				type: m.type,
				thumb: abs(m.thumbnail_url ?? m.url),
				// Full-size URL for the editor to display; markdown still stores the
				// bare filename (editor-pro keeps it as data-src).
				url: abs(m.url),
				alt: m.alt ?? '',
				title: m.title ?? '',
			}));
		return () => { delete window.__GRAV_PAGE_MEDIA; };
	});
	// Images pasted or dropped into the content editor (markdown or Editor Pro)
	// upload to this page's media, and the list above picks up the new file
	// (grav-premium-issues#628). See $lib/utils/paste-upload.ts.
	$effect(() => setPasteUploadTarget({
		get route() { return route; },
		update: updatePageMedia,
	}));
	// Expose active content language for plugin scripts (e.g., ai-translate)
	$effect(() => {
		window.__GRAV_CONTENT_LANG = contentLang.activeLang;
		return () => { window.__GRAV_CONTENT_LANG = ''; };
	});

	// Editor integration events for floating widgets (e.g., AI chat)
	$effect(() => {
		function handleGetContent() {
			window.dispatchEvent(new CustomEvent('grav:editor:content-response', {
				detail: { content, route, title, template },
			}));
		}
		function handleInsertContent(e: CustomEvent) {
			const { content: newContent, mode } = e.detail || {};
			if (!newContent || readOnly) return;

			let updatedContent: string;
			if (mode === 'replace') {
				updatedContent = newContent;
			} else if (mode === 'append') {
				updatedContent = content + '\n\n' + newContent;
			} else {
				return; // 'insert-at-cursor' is handled by MarkdownEditor directly
			}
			// CodeMirror (MarkdownEditor) handles this event itself via its own listener.
			replaceMainContent(updatedContent, false);
		}
		window.addEventListener('grav:editor:get-content', handleGetContent);
		// Vim ex-commands (:w / :q / :wq) dispatch these on the shared bus;
		// route them to the same save and close actions the toolbar uses.
		const handleVimSave = () => triggerSave();
		const handleVimClose = () => goto(`${base}/pages`);
		window.addEventListener('grav:editor:insert-content', handleInsertContent as EventListener);
		window.addEventListener('grav:editor:save', handleVimSave);
		window.addEventListener('grav:editor:close', handleVimClose);
		return () => {
			window.removeEventListener('grav:editor:get-content', handleGetContent);
			window.removeEventListener('grav:editor:insert-content', handleInsertContent as EventListener);
			window.removeEventListener('grav:editor:save', handleVimSave);
			window.removeEventListener('grav:editor:close', handleVimClose);
		};
	});
	/**
	 * The editor-pro element editing the page body, if editor-pro is the
	 * content editor. Matched by field name: a page can have other editor-pro
	 * fields (a description, say), and the first one in the DOM isn't
	 * necessarily the body.
	 */
	function mainEditorPro(): (HTMLElement & { value?: string; replaceContent?: (md: string) => void }) | null {
		const all = Array.from(document.querySelectorAll('grav-editor-pro--editor-pro')) as Array<HTMLElement & { field?: { name?: string }; value?: string; replaceContent?: (md: string) => void }>;
		return all.find((el) => el.field?.name === 'content') ?? null;
	}

	/**
	 * Replace the page body as an edit: state, the visible editor, collab
	 * peers and the auto-save stack all follow.
	 *
	 * @param updateCodeMirror Also push the text into a collaborative
	 *   CodeMirror. Off for the `grav:editor:insert-content` event, which
	 *   CodeMirror listens for itself.
	 */
	function replaceMainContent(updatedContent: string, updateCodeMirror = true) {
		const oldContent = content;
		content = updatedContent;
		headerData = { ...headerData, content: updatedContent };
		hasLocalEdits = true;

		// editor-pro (TipTap): replaceContent() goes through TipTap's setContent,
		// so under collaborative mode it reaches peers via y-prosemirror. (The
		// plain `value =` setter bails out under collab to protect prop syncs.)
		const editorPro = mainEditorPro();
		if (editorPro) {
			if (typeof editorPro.replaceContent === 'function') {
				editorPro.replaceContent(updatedContent);
			} else {
				editorPro.value = updatedContent;
			}
		} else if (updateCodeMirror && editorCollab?.yText) {
			// A collaborative CodeMirror follows its Y.Text, not the `value`
			// prop, so the replacement has to go into the shared text.
			const yText = editorCollab.yText;
			const apply = () => {
				yText.delete(0, yText.length);
				yText.insert(0, updatedContent);
			};
			if (yText.doc) yText.doc.transact(apply);
			else apply();
		}

		autoSave.oncommit('content', updatedContent, oldContent);
	}

	/**
	 * The header the editor shows now, unsaved edits and title included.
	 * Throws in Expert mode while the YAML doesn't parse: the form state is
	 * stale there, and a plugin acting on it would overwrite the user's text.
	 */
	function currentHeader(): Record<string, unknown> {
		if (prefs.editorMode === 'expert') {
			let parsed: unknown;
			try {
				parsed = yaml.load(expertFrontmatter);
			} catch {
				throw new Error(i18n.t('ADMIN_NEXT.PAGES.EDIT.INVALID_YAML_FRONTMATTER'));
			}
			return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
		}
		return { ...((headerData.header as Record<string, unknown>) ?? {}), title };
	}

	// The open page, for plugin scripts (ai-translate's whole-page translation).
	// Reads give what the editor shows now; writes go through the same path as
	// typing in the form. See `__GRAV_PAGE_EDITOR` in app.d.ts.
	$effect(() => {
		const pageEditor: NonNullable<Window['__GRAV_PAGE_EDITOR']> = {
			getData: () => {
				const header = $state.snapshot(currentHeader()) as Record<string, unknown>;
				return {
					route,
					lang: contentLang.activeLang,
					template,
					slug: typeof header.slug === 'string' && header.slug !== '' ? header.slug : (pageData?.slug ?? ''),
					readOnly,
					isFallback,
					translatedLanguages: Object.keys(pageData?.translated_languages ?? {}),
					header,
					content,
					fields: $state.snapshot(blueprint?.fields ?? []) as BlueprintField[],
				};
			},
			applyChanges: (changes) => {
				if (!pageData || readOnly || isFallback || !changes || typeof changes !== 'object') return false;
				const header = changes.header && typeof changes.header === 'object' ? changes.header : {};

				if (prefs.editorMode === 'expert') {
					// Re-dumping the YAML drops comments, so leave it alone unless
					// the header actually changes.
					if (Object.keys(header).length > 0) {
						let parsed: Record<string, unknown>;
						try {
							parsed = currentHeader();
						} catch {
							return false;
						}
						for (const [path, value] of Object.entries(header)) {
							parsed = setByPath(parsed, path, value) as Record<string, unknown>;
						}
						const before = expertFrontmatter;
						expertFrontmatter = yaml.dump(parsed, { lineWidth: -1, noRefs: true }).trimEnd();
						if (expertFrontmatter !== before) {
							hasLocalEdits = true;
							autoSave.oncommit('expertFrontmatter', expertFrontmatter, before);
						}
					}
				} else {
					for (const [path, value] of Object.entries(header)) {
						const full = 'header.' + path;
						autoSave.oncommit(full, value, path === 'title' ? title : getHeaderValue(path));
						handleBlueprintChange(full, value);
					}
				}

				if (typeof changes.content === 'string' && changes.content !== content) {
					replaceMainContent(changes.content);
				}
				return true;
			},
		};
		window.__GRAV_PAGE_EDITOR = pageEditor;
		return () => {
			// Only remove our own: a newer editor may already have replaced it.
			if (window.__GRAV_PAGE_EDITOR === pageEditor) delete window.__GRAV_PAGE_EDITOR;
		};
	});

	function getHeaderValue(path: string): unknown {
		let cur: unknown = headerData.header;
		for (const part of path.split('.')) {
			if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
			cur = (cur as Record<string, unknown>)[part];
		}
		return cur;
	}

	// Provide page type context (standard vs modular) for template selectors
	// (`modular/<name>` is a module; the `modular` template itself is an ordinary page).
	setContext('pageType', () => template?.startsWith('modular/') ? 'modular' : 'standard');
	// Provide shared media list + updater so file pickers see uploads without saving
	setContext('pageMediaItems', {
		get items() { return pageMediaItems; },
		update: updatePageMedia,
		// Persist a manual media ordering into the page header. Core reads
		// `header.media_order` (comma-separated filenames) back when listing.
		setOrder: (filenames: string[]) => {
			handleBlueprintChange('header.media_order', filenames.join(', '));
		},
		get orderActive() {
			const header = headerData?.header as Record<string, unknown> | undefined;
			return Boolean(header?.media_order);
		},
		get readonly() { return readOnly; },
		get mediaReadonly() { return mediaReadOnly; },
	});

	let pageData = $state<PageDetail | null>(null);
	// The ETag of the page as last loaded or saved, sent back as `If-Match` so a
	// save made after someone else changed the page is refused (409) instead of
	// overwriting it (admin2#189). Empty when the server sent none.
	let pageEtag = $state('');

	// What this user may do to THIS page. A page can grant or deny update/delete
	// in its own `header.permissions` frontmatter, which the API resolves and
	// returns on the page record (admin2#150); until it loads these fall back to
	// the account-wide answer. Copy is gated on `update`, matching how Grav's
	// own page listing treats copy/move.
	const canUpdatePage = $derived(pageCan(pageData, 'update'));
	const canDeletePage = $derived(pageCan(pageData, 'delete'));
	// A page the user may read but not update opens read-only (admin2#209):
	// every field disabled, no Save, no autosave and nothing marked unsaved.
	// The API refuses the save anyway; this stops the user from making edits
	// they would only lose. Delete, copy and the rest keep their own checks.
	const readOnly = $derived(pageData !== null && !canUpdatePage);
	// The media panel has its own answer: an account that may change media but
	// not page content (a page without rules) gets a read-only form and a
	// working panel. An older API doesn't send it, and the panel follows the form.
	const mediaReadOnly = $derived(pageMediaReadonly(pageData));
	let blueprint = $state<BlueprintSchema | null>(null);
	let loading = $state(true);
	let saving = $state(false);
	let validationErrors = $state<Record<string, string>>({});
	let error = $state('');
	let showRawEditor = $state(false);
	let showNavigator = $state(false);

	// Guard against concurrent loadPage() calls — only the latest one applies
	let loadGeneration = 0;
	// Tracks the route the editor self-navigated to after a successful
	// move-with-rename. The post-save `goto()` updates `route`, which would
	// otherwise trigger the `$effect` below to re-fetch via the API. But
	// Grav's pages cache can briefly 404/500 on the new path while it
	// reindexes, and we already have authoritative data from the move
	// response — so we suppress that next load.
	let suppressLoadForRoute = $state<string | null>(null);

	// Route + content language currently loaded into the editor.
	//
	// The load `$effect` below re-runs whenever ANY state it read synchronously
	// changes, and `loadPage()` reaches into the API client before its first
	// `await`, so the effect can fire for reasons that have nothing to do with
	// which page is open — the hourly token refresh used to do exactly that and
	// silently replaced the editor buffer with the copy on disk (admin2#156).
	// Comparing identities makes such a re-run a no-op.
	//
	// Deliberately NOT a dirty check: once the leave guard is confirmed, `route`
	// changes while the outgoing page is still dirty, and the incoming page must
	// still load.
	let loadedIdentity: string | null = null;

	/** Route + language key identifying the page this effect should be showing. */
	function pageIdentity(lang?: string): string {
		const active = lang ?? (contentLang.enabled ? contentLang.activeLang : '');
		return `${route}::${active ?? ''}`;
	}

	// Preview
	let showFrontendPreview = $state(false);
	let previewLoading = $state(false);
	// A short-lived, route-scoped token that lets the front end render this page
	// even when it is unpublished (admin2#100). Minted fresh each time the preview
	// opens; null for published pages (which need no token) or if minting fails.
	let previewToken = $state<string | null>(null);
	// The route the preview actually loads, and the fragment that scrolls to the
	// part being previewed. Both come from the server and differ from this page's
	// own route only for a module, which has no page of its own and is drawn
	// inside its parent (admin2#170). Never derived here: a parent route cannot
	// be had by trimming a child's once `system.home.hide_in_urls` is on
	// (admin2#132).
	let previewRoute = $state<string | null>(null);
	let previewAnchor = $state<string | null>(null);
	const previewTargetRoute = $derived(previewRoute ?? pageData?.route ?? '');
	// The language the preview was minted for. The server prefixes `route` with
	// the URL prefix that language is served under (`/fr/...`), which the page's
	// own route never carries (admin2#188).
	let previewLang = $state<string | undefined>(undefined);
	// True when the preview is showing a different page from the one being
	// edited, i.e. a module rendered inside its parent. The language prefix is
	// not part of that comparison.
	const previewIsHostPage = $derived.by(() => {
		if (!previewRoute || !pageData) return false;
		if (previewRoute === pageData.route) return false;
		const prefix = previewLang ? `/${previewLang}` : '';
		if (prefix && (previewRoute === prefix || previewRoute.startsWith(`${prefix}/`))) {
			return (previewRoute.slice(prefix.length) || '/') !== pageData.route;
		}
		return true;
	});
	// `admin_preview` tells the API plugin to render this front-end page without
	// starting the shared front-end session, so opening the preview (iframe or
	// new tab) can't rotate or invalidate a visitor's `grav-site` session and log
	// them out of the public site in the same browser (admin2#88). `preview_token`
	// additionally unlocks an unpublished draft for this one request (admin2#100).
	const frontendPreviewUrl = $derived.by(() => {
		if (!pageData) return '';
		const sep = previewTargetRoute.includes('?') ? '&' : '?';
		let url = `${auth.serverUrl}${previewTargetRoute}${sep}admin_preview=1`;
		if (previewToken) url += `&preview_token=${encodeURIComponent(previewToken)}`;
		// Advisory: themes that give each module an anchor scroll straight to it,
		// and one that emits no such id just lands at the top of the parent.
		if (previewAnchor) url += `#${encodeURIComponent(previewAnchor)}`;
		return url;
	});

	// Header display URL: the clean page URL only, without the internal preview
	// params (admin_preview / the long, mildly sensitive preview_token). The link
	// and iframe still use the full frontendPreviewUrl so the draft renders.
	const frontendPreviewDisplayUrl = $derived.by(() => {
		if (!pageData) return '';
		return `${auth.serverUrl}${previewTargetRoute}`;
	});

	// Open the front-end preview. We mint the draft-preview token BEFORE showing
	// the modal so the iframe's first (and only) load already carries it —
	// otherwise an unpublished page would 404 in the iframe and never retry. A
	// failed mint still opens the preview: published pages render fine without a
	// token, and a draft simply falls back to the 404 it showed before.
	async function openFrontendPreview() {
		if (!pageData) return;
		previewLoading = true;
		previewToken = null;
		previewRoute = null;
		previewAnchor = null;
		try {
			const activeLang = contentLang.enabled ? contentLang.activeLang : undefined;
			previewLang = activeLang;
			// The structural route: the home page's public route is `/`, which
			// the API can't address as `/pages//preview-token`.
			const res = await getPagePreviewToken(pageApiRoute(pageData), activeLang);
			previewToken = res.token ?? null;
			previewRoute = res.route ?? null;
			previewAnchor = res.anchor ?? null;
		} catch {
			previewToken = null;
			previewRoute = null;
			previewAnchor = null;
		} finally {
			previewLoading = false;
			showFrontendPreview = true;
		}
	}

	// Editable fields
	let title = $state('');
	let content = $state('');
	let template = $state('');
	// The template as SAVED on disk. Both sync effects below key on this and never
	// on the live `template` state above: the server builds its own room id from
	// the page it reads off disk (grav-plugin-sync SyncController::resolveRoom ->
	// RoomRegistry::roomForPage), so the saved value is the only one that can match
	// the channel it publishes to. It also has to stay out of the effects'
	// dependency set on a live edit: a room log that contains a template change
	// replays one snapshot per stored update, so applyRemoteSnapshot writes the old
	// name back into `template` on every connect, which re-entered the effect and
	// reconnected, forever. Derived rather than read inline so a save that leaves
	// the template alone doesn't needlessly re-key the room. (grav-plugin-sync#3)
	const savedTemplate = $derived(pageData?.template || 'default');
	let headerData = $state<Record<string, unknown>>({});
	// The live header's `published` outranks its publish dates in core, so warn
	// while an explicit value keeps the dates from doing what they say (admin2#233).
	// Expert mode edits raw YAML that only reaches headerData on switching back,
	// so the notice is a Normal-mode one.
	const liveHeader = $derived((headerData.header as Record<string, unknown> | undefined) ?? {});
	const publishDatesOverridden = $derived(prefs.editorMode !== 'expert' && publishedOverridesDates(liveHeader));
	let headerChanges = $state<Record<string, unknown>>({});
	let headerYaml = $state('');
	let expertFrontmatter = $state('');
	let expertFrontmatterOriginal = $state('');

	// True once the user has made a local edit since the last baseline reset
	// (initial load, own save, or a peer's `page-saved` broadcast). This is
	// what the unsaved-leave guard and dirty indicator read — separate from
	// the net-diff `hasChanges` further down which the save handler uses to
	// decide whether to actually PATCH. In collab mode the two diverge:
	// peer-originated edits propagate into `content` / `headerData` via
	// Yjs without being our edits, so they must NOT trip the guard or the
	// dirty pip. Reset by `resetBaselinesFromPage()` after any save lands
	// (mine or a peer's).
	let hasLocalEdits = $state(false);

	// Source-of-truth snapshots taken once at page load. Used by
	// handleBlueprintChange to decide whether an incoming field value is a
	// real edit or a no-op echo (custom web components and ArrayField
	// re-emit their initial value on mount, which would otherwise mark the
	// form dirty before the user has touched anything).
	let originalHeader: Record<string, unknown> = {};
	let originalTitle = '';
	let originalContent = '';
	let originalTemplate = '';
	// Snapshots for blueprint Settings fields that live at the root of the
	// form data (not under `header.*`). Compared against headerData in
	// hasChanges and used to build the movePage payload on save.
	let originalFolder = '';
	let originalParent = '';
	let originalOrdering = false;
	let originalOrder: string | null = null;

	// Cheap deep-equal for blueprint values, which are always plain
	// JSON-serializable (strings, numbers, booleans, arrays, plain objects).
	function valuesEqual(a: unknown, b: unknown): boolean {
		if (a === b) return true;
		try {
			return JSON.stringify(a) === JSON.stringify(b);
		} catch {
			return false;
		}
	}

	// Resolve a dot-path against the original header snapshot.
	function getOriginalHeaderValue(headerPath: string): unknown {
		const parts = headerPath.split('.');
		let cur: unknown = originalHeader;
		for (const p of parts) {
			if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
			cur = (cur as Record<string, unknown>)[p];
		}
		return cur;
	}

	// Expert mode tabs & advanced fields
	let expertTab = $state<'content' | 'advanced'>('content');
	let expertFolder = $state('');
	let expertParent = $state('');

	// --- Collaborative editing (sync plugin) --------------------------
	// Per-tab stable client id so presence dedupes across reloads of the same tab.
	const syncClientId = (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
		? crypto.randomUUID()
		: Math.random().toString(36).slice(2);
	let syncBinding: FormBinding | null = null;
	/**
	 * Phase 6: editor-level collab artifacts (Y.XmlFragment + Awareness).
	 * Provided to web-component editors via Svelte context so y-prosemirror
	 * can take over TipTap's document state. Null when collab is off.
	 */
	let editorCollab = $state<EditorCollab | null>(null);
	setContext('editorCollab', (fieldName: string): EditorCollab | null => {
		// Only the 'content' field is collaborative at this time. Other
		// custom fields (icon pickers, pages fields, etc.) are unaffected.
		return fieldName === 'content' ? editorCollab : null;
	});
	let syncReady = $state(false);
	// Set when the collab handshake terminally fails (e.g. user lacks
	// api.pages.read so init/pull return 403). Stops `collabPending` from
	// blocking the editor mount forever — we fall through to solo mode.
	let syncFailed = $state(false);
	/**
	 * True while collab is enabled but the room hasn't connected/seeded yet.
	 * Editors that participate in collab read this via context and defer
	 * their first mount until it's false — avoiding a solo→collab remount
	 * that would otherwise flash stale content while the Y document
	 * settles (especially for editor-pro, where the Y.XmlFragment is
	 * separate from the Y.Text and only gets primed on first mount).
	 */
	const collabPending = $derived(prefs.collabEnabled && !syncReady && !syncFailed);
	setContext('collabPending', (fieldName: string): boolean => {
		return fieldName === 'content' && collabPending;
	});
	/**
	 * Guard flag: set while we're applying a remote sync snapshot to Svelte
	 * state so our own $effect watchers don't push the same values back out
	 * on the wire. Not needed for the (path, value) push-on-change callers
	 * (they only fire for user-driven changes), but important for the
	 * `content` prop-change watcher.
	 */
	let applyingRemote = false;

	// The preferred content editor. Mirror of FieldRenderer's resolution rule:
	// a registered custom-field preference (e.g. editor-pro) wins, otherwise
	// the built-in CodeMirror MarkdownEditor.
	const myEditorType = $derived.by(() => {
		const pref = auth.contentEditor || '';
		if (pref && pref !== 'default' && customFieldRegistry.has(pref)) return pref;
		return 'codemirror';
	});
	// The editor actually writing the content right now, which is what the lock
	// keys on: Expert mode is CodeMirror on Y.Text whatever the preference.
	const myActiveEditorType = $derived(activeEditorType(
		prefs.editorMode,
		myEditorType,
		blueprint ? contentFieldType(blueprint.fields) : null,
		(t) => customFieldRegistry.has(t),
	));
	// Set when this client switched editor during the session; its place in the
	// lock queue from then on (see editorLock.ts). Null: the server's joinedAt.
	let myEditorSince = $state<number | null>(null);
	// The provider of the live room, so a mode switch can re-advertise the type.
	let syncProvider: SyncProvider | null = null;
	let advertisedEditorType: string | null = null;
	// Records a save in the live room (see savedState.ts). Null without a room.
	let syncRecordSave: ((disk: DiskState) => void) | null = null;

	/** The page as the server has it, in the form the room stores it. */
	function diskStateOf(page: PageDetail): DiskState {
		return { content: page.content ?? '', header: { ...(page.header ?? {}), title: page.title } };
	}

	// Mixed CRDT shapes (Y.Text vs Y.XmlFragment) can't cross-sync at the
	// character level, so only one kind of editor may write the content at a
	// time; anyone using another kind gets the read-only view with a notice.
	// The owner is whoever has been on their current editor the longest, so the
	// user who switches into a conflict (e.g. to Expert mode while a peer is in
	// Editor Pro) is the one locked, immediately, from local state.
	const editorLock = $derived.by((): { ownerType: string; ownerName: string } | null => {
		if (!prefs.collabEnabled || !syncReady || syncPeers.length === 0) return null;
		// A switch not yet re-advertised by the effect below already takes the
		// back of the queue here, so the editor never mounts writable first.
		const switching = advertisedEditorType !== null && myActiveEditorType !== advertisedEditorType;
		const since = switching
			? nextEditorSince(syncPeers, { clientId: syncClientId, editorType: advertisedEditorType!, editorSince: myEditorSince })
			: myEditorSince;
		return resolveEditorLock(syncPeers, {
			clientId: syncClientId,
			editorType: myActiveEditorType,
			editorSince: since,
		});
	});

	// Re-advertise the editor when the user switches it mid-session (Normal ↔
	// Expert, or a preference change), taking the back of the lock queue.
	$effect(() => {
		const type = myActiveEditorType;
		if (!syncReady) return;
		untrack(() => {
			if (!syncProvider || type === advertisedEditorType) return;
			myEditorSince = nextEditorSince(syncPeers, {
				clientId: syncClientId,
				editorType: advertisedEditorType ?? type,
				editorSince: myEditorSince,
			});
			advertisedEditorType = type;
			syncProvider.setEditorType?.(type, myEditorSince);
		});
	});

	// Expose to descendant components (FieldRenderer reads this so the
	// content/markdown field can render a lock notice instead of mounting
	// the editor when we're locked out). Must be a getter so consumers
	// re-read after the derived recomputes.
	setContext('editorLock', () => editorLock);
	let syncStatus = $state<SyncStatus>('idle');
	let syncDetail = $state<string | undefined>(undefined);
	let syncPeers = $state<Peer[]>([]);

	// Drive a Y.Doc for this page whenever collab is enabled and the page is
	// loaded. Teardown on route change / disable / unmount.
	$effect(() => {
		const enabled = prefs.collabEnabled;
		// `pageData` is read via untrack() to avoid rebuilding the whole
		// Yjs room (new Y.Doc, new provider, new Awareness) on every save,
		// flipping collabPending back on, unmounting MarkdownEditor and losing
		// peer cursor state until the room reconnects.
		const loaded = !loading && untrack(() => pageData !== null);
		const currentRoute = route;
		const currentLang = contentLang.enabled ? contentLang.activeLang : null;
		const currentTemplate = savedTemplate;

		if (!enabled || !loaded || !currentRoute) return;
		// A read-only page has nothing to write into a shared session, so it
		// stays solo; the editor simply shows what's saved (admin2#209).
		if (untrack(() => readOnly)) { syncFailed = true; return; }
		// A previous page in this session already learned the API has no /sync
		// routes — skip collab wholesale so we don't restart the pollers and
		// re-flood 404s on every page open. Set syncFailed so collabPending
		// clears and the content field mounts in solo mode; the effect cleanup
		// resets this flag on every re-run, so without it the second page edit
		// of the session hangs forever on "Connecting…". (admin2#73, admin2#87)
		if (isSyncUnavailable()) { syncFailed = true; return; }

		// Room id format mirrors RoomRegistry on the server side:
		//   <route>@<template>            — default language
		//   <route>@<template>@<lang>     — explicit language
		// The server re-derives this from URL route + body lang, so the
		// value here is mostly local (provider state, awareness keys),
		// but we keep them aligned for log/debug consistency.
		const baseId = `${currentRoute.replace(/^\//, '')}@${currentTemplate}`;
		const roomId = currentLang ? `${baseId}@${currentLang}` : baseId;

		// All construction below happens inside an async IIFE because the
		// capability fetch (Polling vs Mercure) needs to settle before we
		// can pick a provider. References used by the cleanup closure are
		// declared in this outer scope so teardown can null-check them
		// regardless of which await point we were at.
		// Sync 1.1.1+ returns transports as structured objects
		// `[{id, name, priority, supports}, ...]`; older versions returned bare
		// strings `['polling', 'mercure']`. Accept both shapes so the editor
		// works against either rev of the sync plugin.
		type CapabilitiesTransport = string | { id?: string; name?: string };
		type Capabilities = {
			transports?: CapabilitiesTransport[];
			preferred?: string;
			mercure?: { hub: string };
			presence?: { ttl_seconds?: number };
		};

		let provider: SyncProvider | null = null;
		let mgr: YDocManager | null = null;
		let binding: FormBinding | null = null;
		let editorBoundary: ReturnType<typeof createEditorBinding> | null = null;
		let offRemote: (() => void) | null = null;

		let cancelled = false;

		(async () => {
			// 1) Pick the transport. Mercure when the API advertises it;
			//    polling otherwise. A 404 means the sync plugin isn't there.
			let useMercure = false;
			let presenceTtlMs: number | undefined;
			try {
				const caps = await apiClient.get<Capabilities>('/sync/capabilities');
				const ttl = Number(caps.presence?.ttl_seconds);
				if (Number.isFinite(ttl) && ttl > 0) presenceTtlMs = ttl * 1000;
				const hasMercure = Array.isArray(caps.transports)
					&& caps.transports.some(t =>
						(typeof t === 'string' && t === 'mercure')
						|| (typeof t === 'object' && t?.id === 'mercure')
					);
				useMercure =
					caps.preferred === 'mercure' &&
					hasMercure &&
					!!caps.mercure?.hub;
			} catch (e) {
				// A 404 here means grav-plugin-sync isn't installed. Every
				// released sync version (1.0.0+) serves /sync/capabilities, so
				// its absence is a reliable "no collab backend" signal. Latch it
				// and drop straight to solo mode: a site with collab enabled but
				// no sync plugin then behaves exactly as if collab were off — no
				// "Connecting…" flash, no /sync/* 404 burst from the pollers, and
				// normal full-header saves. collabEnabled stays on by default so
				// collab lights up automatically the moment sync is installed.
				// Any other failure (network / 5xx) falls through to polling,
				// which retries and latches via the pull path as before.
				if (isNotFoundError(e)) { markSyncUnavailable(); syncFailed = true; return; }
				/* fall back to polling */
			}
			if (cancelled) return;

			const providerOpts = {
				roomId,
				route: currentRoute,
				lang: currentLang,
				clientId: syncClientId,
				user: auth.fullname || auth.username || null,
				editorType: myActiveEditorType,
				presenceTtlMs,
			};
			provider = useMercure ? new MercureProvider(providerOpts) : new PollingProvider(providerOpts);
			advertisedEditorType = providerOpts.editorType;
			myEditorSince = null;
			provider.onStatus((s, d) => { syncStatus = s; syncDetail = d; });
			provider.onPeers((p) => { syncPeers = p; });

			// 2) Wire the YDocManager + FormBinding around the chosen provider.
			mgr = new YDocManager({
				roomId,
				clientId: syncClientId,
				user: auth.fullname || auth.username || null,
				provider,
			});
			binding = createFormBinding({
				doc: mgr.doc,
				blueprint,
				extraRichTextPaths: ['content'],
				localOrigin: mgr.localOrigin,
				remoteOrigin: Symbol('ydoc:remote-unused'),
			});

			// 3) Snapshot apply path. Defined here (closes over the local
			//    `editorBoundary` ref so the editor-active guard reads the
			//    right value).
			async function applyRemoteSnapshot(snap: Record<string, unknown>): Promise<void> {
				applyingRemote = true;
				try {
					const prevContent = content;
					const newContent = typeof snap.content === 'string' ? snap.content : content;
					const newHeader = (snap.header && typeof snap.header === 'object')
						? (snap.header as Record<string, unknown>)
						: {};
					const newTitle = typeof newHeader.title === 'string' ? newHeader.title : title;
					const newTemplate = typeof snap.name === 'string' ? snap.name : template;

					if (newContent !== content) content = newContent;
					if (newTitle !== title) title = newTitle;
					// The folder Settings stay as loaded from disk: the room can
					// hold a prefix from before a reorder (grav#4361).
					const nextData = withFolderSettings(snap, headerData);
					if (JSON.stringify(nextData) !== JSON.stringify(headerData)) {
						headerData = nextData;
					}
					// Do NOT update pageData.content here. pageData is the on-disk
					// baseline that hasChanges / handleSave diff against; advancing
					// it on every collab snapshot (including our own y-prosemirror
					// edits, which arrive via this path with a non-localOrigin tx)
					// would make hasChanges permanently false in collab mode.

					if (newTemplate !== template) {
						template = newTemplate;
						try { blueprint = await getPageBlueprint(newTemplate); } catch { blueprint = null; }
					}

					if (!editorCollab) {
						const editorPro = document.querySelector('grav-editor-pro--editor-pro') as (HTMLElement & { value?: string }) | null;
						if (editorPro && editorPro.value !== newContent) editorPro.value = newContent;
						type CmViewHandle = { state: { doc: { toString(): string; length: number } }; dispatch(tr: unknown): void };
						document.querySelectorAll<HTMLElement & { __cmView?: CmViewHandle }>('.cm-editor').forEach((el) => {
							const cm = el.__cmView;
							if (!cm) return;
							const doc = cm.state.doc.toString();
							if (doc !== prevContent || doc === newContent) return;
							cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: newContent } });
						});
					}
				} finally {
					applyingRemote = false;
				}
			}

			// Connecting replays the room's entire update log, one Yjs transaction per
			// stored update, and the form binding emits a full snapshot for each one.
			// Those intermediate states are history, not UI: on a room whose log
			// contains a template change they walk the editor back through the old
			// template, refetching a blueprint and re-rendering the form for each
			// step. Only the merged state at the end of the replay is meaningful, and
			// that is applied explicitly below. (grav-plugin-sync#3)
			let replaying = true;
			offRemote = binding.onRemote((snap) => {
				if (replaying) return;
				void applyRemoteSnapshot(snap);
			});

			// 4) Connect, seed-or-adopt, then build per-editor collab.
			try {
				await mgr.connect();
				if (cancelled) return;
				// connect() stands the provider down (and latches the session
				// flag) when the pull 404s because /sync isn't installed. Bail to
				// solo mode here so we don't fire the init POST at a 404 route.
				if (isSyncUnavailable()) { syncFailed = true; return; }
				if (binding.map.size === 0) {
					// Two clients opening the same fresh page would each see
					// an empty doc here and both push their own seed update,
					// double-applying initial state. The server arbitrates
					// under flock — we build the seed in a temp doc, post it,
					// and only apply locally on a confirmed win. The loser
					// path absorbs the winner's bytes inline so we don't need
					// an extra pull round-trip.
					const tempDoc = new Y.Doc();
					const tempBinding = createFormBinding({
						doc: tempDoc,
						blueprint,
						extraRichTextPaths: ['content'],
						localOrigin: Symbol('seed:local'),
						remoteOrigin: Symbol('seed:remote'),
					});
					// Seed must reflect the *room's* template (currentTemplate),
					// not whatever `headerData.name` happens to hold. The two
					// drift when the user changed template via a path that
					// only updates the local `template` state (e.g. the
					// Expert-mode template select). If we seed with a stale
					// `name`, applyRemoteSnapshot will read it back, decide
					// the template "changed", and flip us out of this room
					// in a tight loop.
					tempBinding.seed({ ...headerData, content, name: currentTemplate });
					if (pageData) markSaved(tempDoc, diskStateOf(pageData));
					const seedBytes = Y.encodeStateAsUpdate(tempDoc);
					tempBinding.dispose();
					tempDoc.destroy();

					await tryInitRoom({
						doc: mgr.doc,
						route: currentRoute,
						lang: currentLang,
						clientId: syncClientId,
						seedBytes,
						remoteOrigin: ORIGIN_REMOTE,
					});
					if (cancelled) return;
				}
				// Whether we won, lost, or the room was already populated,
				// the live doc now reflects the canonical state.
				// Bring in what changed in the page file since the room last
				// saved it (git pull, a text editor, an API write elsewhere):
				// adopted where the room has no unsaved edits. Where it has
				// unsaved edits AND the file changed too, the room is kept, since
				// unsaved work wins, and the user is warned that saving replaces
				// the file's version; nothing is merged. (savedState.ts)
				if (pageData) {
					const liveBinding = binding;
					const outcome = reconcileWithDisk(mgr.doc, diskStateOf(pageData), (p) => liveBinding.isText(p), mgr.localOrigin);
					if (outcome.content === 'conflict' || outcome.headerConflicts.length > 0) {
						toast.warning(i18n.t('ADMIN_NEXT.PAGES.EDIT.COLLAB_UNSAVED_DIFFERS_FROM_FILE'), { duration: 20000 });
					}
				}
				replaying = false;
				await applyRemoteSnapshot(binding.getValue());
				const contentText = binding.getText('content');
				if (contentText) {
					editorBoundary = createEditorBinding({
						doc: mgr.doc,
						clientId: syncClientId,
						userName: auth.fullname || auth.username || 'Anonymous',
						contentText,
					});
					editorCollab = editorBoundary.collab;
					provider.setAwareness?.(editorBoundary.collab.awareness);
				}
				syncBinding = binding;
				syncProvider = provider;
				const liveDoc = mgr.doc;
				const liveOrigin = mgr.localOrigin;
				const savedBinding = binding;
				syncRecordSave = (disk) => recordSave(liveDoc, disk, (p) => savedBinding.isText(p), liveOrigin);
				syncReady = true;
			} catch (e) {
				// Connect/seed failed (commonly 403 from missing api.pages.*).
				// A 404 means the /sync routes aren't installed at all — latch it
				// so the page-saved subscriber and later page opens stand down too
				// instead of retrying missing endpoints. (admin2#73)
				if (isNotFoundError(e)) markSyncUnavailable();
				// Unblock collabPending so the editor mounts in solo mode.
				if (!cancelled) syncFailed = true;
			}
		})();

		return () => {
			cancelled = true;
			offRemote?.();
			syncReady = false;
			syncFailed = false;
			syncBinding = null;
			syncProvider = null;
			syncRecordSave = null;
			advertisedEditorType = null;
			myEditorSince = null;
			editorCollab = null;
			syncStatus = 'idle';
			syncPeers = [];
			binding?.dispose();
			editorBoundary?.dispose();
			mgr?.dispose();
		};
	});

	// Subscribe to `sync:page-saved:<roomId>` broadcasts so a peer's save
	// advances our baseline (otherwise hasChanges stays true for the second
	// user even after the first user has saved their edits — see
	// getgrav/grav-plugin-admin2#25). Independent of the main sync effect:
	// the broadcast channel uses its own polling cadence and survives even
	// when the CRDT provider handshake fails.
	$effect(() => {
		if (!prefs.collabEnabled) return;
		if (isSyncUnavailable()) return; // no /sync routes — don't poll channels
		if (loading || pageData === null) return;
		const currentRoute = route;
		if (!currentRoute) return;
		const currentLang = contentLang.enabled ? contentLang.activeLang : null;
		// Same rule as the room effect: sync publishes to a channel built from the
		// page on disk, so an unsaved template pick subscribed us to a channel
		// nothing ever writes to. (grav-plugin-sync#3)
		const currentTemplate = savedTemplate;
		const baseId = `${currentRoute.replace(/^\//, '')}@${currentTemplate}`;
		const roomId = currentLang ? `${baseId}@${currentLang}` : baseId;

		const sub: PageSavedSubscriber = subscribePageSaved({
			roomId,
			onSaved: (event) => {
				void onPeerPageSaved(event);
			},
		});

		return () => sub.dispose();
	});

	// Expert-mode content editor writes directly to the `content` state
	// (bypassing handleBlueprintChange). Keep this $effect so those edits
	// still propagate through Yjs. Normal-mode field edits go through
	// handleBlueprintChange which calls syncBinding.pushLocal directly.
	$effect(() => {
		if (!syncReady || !syncBinding || applyingRemote) return;
		syncBinding.pushLocal('content', content);
		// Local-origin content change — typing, paste, AI insertion, etc.
		// applyingRemote already guards against echo from peer edits, but this
		// effect ALSO runs on its first pass and whenever the collab room
		// connects, when `content` still equals what we loaded. Only flip the
		// dirty flag on a genuine change, or every page would show as unsaved
		// the moment collab goes Live.
		if (!valuesEqual(content, originalContent)) hasLocalEdits = true;
	});

	function deriveParent(route: string, slug: string): string {
		if (route === '/' + slug) return '/';
		return route.slice(0, route.lastIndexOf('/')) || '/';
	}

	/**
	 * Structural parent route of a page. Prefers the server-provided
	 * `parent_route` (resolved from the real hierarchy) and only string-splits
	 * a route as a fallback — and then the *structural* `raw_route`, never the
	 * public one. Under home.hide_in_urls a home child's public route drops the
	 * home segment, so splitting it returns `/`: the Parent picker then shows
	 * the site root for a page that actually lives under home, and a subsequent
	 * /move relocates the page out to the site root (admin2#132, #143).
	 * `raw_route` keeps the home segment, so the fallback stays correct even
	 * against an API plugin too old to send `parent_route`.
	 */
	function pageParentRoute(page: { route: string; slug: string; raw_route?: string | null; parent_route?: string }): string {
		return page.parent_route ?? deriveParent(pageApiRoute(page), page.slug);
	}

	/**
	 * Whether a page's folder carries a numeric ordering prefix (e.g. `01.`).
	 * The API mirrors Grav's `order()`, which returns `false` for an unprefixed
	 * folder and a prefix string like `"01."` otherwise. A naive
	 * `order != null && order !== ''` check misreads `false` as "ordered"
	 * (it's neither null nor empty), which is why the toggle always showed
	 * Enabled — so test explicitly against the empty shapes.
	 */
	function hasNumericPrefix(order: unknown): boolean {
		return order !== null && order !== undefined && order !== false && order !== '';
	}

	/**
	 * Normalize the API's order value — `false`/`null`/`''` (no prefix) or a
	 * prefix like `"01."`/`1` — to a plain integer, or null when unprefixed.
	 * Comparing normalized values avoids false "moved" diffs: `String(false)`
	 * never equals `false`, which would otherwise flag every unprefixed page.
	 */
	function normalizeOrder(order: unknown): number | null {
		if (!hasNumericPrefix(order)) return null;
		const n = parseInt(String(order), 10);
		return Number.isNaN(n) ? null : n;
	}

	/**
	 * The order to assign when a page gains a numeric prefix: one past the
	 * highest prefix among its siblings, so a newly-ordered page sorts to the
	 * end of the folder by default. Falls back to 1 when no sibling is ordered.
	 */
	async function nextSiblingOrder(parentRoute: string): Promise<number> {
		try {
			const siblings = await getChildren(parentRoute, 'order', 'asc', undefined, undefined, { summary: true });
			let max = 0;
			for (const s of siblings) {
				const n = parseInt(String(s.order ?? ''), 10);
				if (!Number.isNaN(n) && n > max) max = n;
			}
			return max + 1;
		} catch {
			return 1;
		}
	}

	// Publish presence + Normal/Expert handles to the global topbar so the
	// AppShell renders them up there instead of cramming them into this
	// page's already-busy toolbar. Both slots clear when the route unmounts
	// so other pages get a clean header.
	$effect(() => {
		if (prefs.collabEnabled && syncReady) {
			pageEditorBar.setPresence({
				peers: syncPeers,
				clientId: syncClientId,
				status: syncStatus,
				detail: syncDetail,
			});
		} else {
			pageEditorBar.setPresence(null);
		}
	});
	$effect(() => {
		pageEditorBar.setModeToggle({
			onNormal: () => { if (prefs.editorMode === 'expert') switchToNormal(); },
			onExpert: () => { if (prefs.editorMode === 'normal') switchToExpert(); },
		});
		return () => {
			pageEditorBar.setModeToggle(null);
			pageEditorBar.setPresence(null);
		};
	});

	// Sync state when switching between Normal and Expert modes
	function switchToExpert() {
		// Serialize the CURRENT header. `headerData.header` is kept live by
		// handleBlueprintChange (Normal-mode edits) and switchToNormal (Expert
		// edits parsed back in), and — unlike `pageData.header` + `headerChanges`
		// — it correctly reflects keys the user DELETED. Rebuilding from the
		// saved baseline plus a change-only delta resurrected deleted header
		// fields on every mode toggle (admin2#102). Title is a top-level form
		// field, so fold its current value back into the YAML.
		const currentHeader = { ...((headerData.header as Record<string, unknown>) ?? {}), title };
		expertFrontmatter = yaml.dump(currentHeader, { lineWidth: -1, noRefs: true }).trimEnd();
		if (pageData) {
			expertFolder = pageFolderName(pageData);
			expertParent = pageParentRoute(pageData);
		}
		expertTab = 'content';
		prefs.editorMode = 'expert';
	}

	function switchToNormal() {
		// Parse YAML back into header data
		try {
			const parsed = yaml.load(expertFrontmatter) as Record<string, unknown>;
			if (parsed && typeof parsed === 'object') {
				title = (parsed.title as string) ?? title;
				headerData = {
					header: { ...parsed },
					content,
					folder: pageData ? pageFolderName(pageData) : '',
					name: template,
					route: originalParent,
					ordering: originalOrdering,
					order: originalOrder,
				};
				// Only stage keys whose Expert-edited value differs from the
				// original snapshot. Pre-seeding every parsed key (as the old
				// code did) marked the form dirty on Expert→Normal even when
				// Expert had no edits.
				const next: Record<string, unknown> = {};
				for (const [key, val] of Object.entries(parsed)) {
					if (key === 'title') continue;
					const orig = (originalHeader as Record<string, unknown>)[key];
					if (!valuesEqual(val, orig)) {
						next[key] = val;
					}
				}
				// Stage removals too: a top-level key present in the saved header
				// but absent from the Expert YAML is a deletion. Record it as null
				// so a later Normal-mode save drops it (mergePatch + stripNull);
				// otherwise the deletion would live only in Expert state and be
				// silently lost on save (admin2#102).
				for (const key of Object.keys(originalHeader as Record<string, unknown>)) {
					if (key === 'title') continue;
					if (!(key in parsed)) {
						next[key] = null;
					}
				}
				headerChanges = next;
			}
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.PAGES.EDIT.INVALID_YAML_FRONTMATTER'));
			return;
		}
		prefs.editorMode = 'normal';
	}

	// Blueprint Settings fields (folder, parent, ordering, order) live at the
	// root of the form data, not under `header.*`, so handleBlueprintChange
	// can't fold them into headerChanges. Diff them directly against snapshots.
	let normalMoveDirty = $derived(
		pageData !== null && prefs.editorMode === 'normal' && (
			(headerData.folder ?? originalFolder) !== originalFolder ||
			(headerData.route ?? originalParent) !== originalParent ||
			(headerData.ordering ?? originalOrdering) !== originalOrdering ||
			(headerData.order ?? originalOrder) !== originalOrder
		)
	);

	let hasChanges = $derived(
		pageData !== null && !readOnly && (
			content !== (pageData.content ?? '') ||
			template !== pageData.template ||
			(prefs.editorMode === 'expert'
				? expertFrontmatter !== expertFrontmatterOriginal ||
				  expertFolder !== pageFolderName(pageData) ||
				  expertParent !== pageParentRoute(pageData)
				: title !== pageData.title || Object.keys(headerChanges).length > 0 || normalMoveDirty)
		)
	);

	// Once the net diff returns to clean — the user typed something then deleted
	// it back to the loaded/saved state — drop the sticky local-edits flag so the
	// unsaved indicator and leave guard clear in step with the Save button, which
	// reads `hasChanges` directly (admin2#62). `hasChanges` is the authoritative
	// "differs from baseline" check; when it's false there is genuinely nothing
	// unsaved to lose — in collab too, since a peer's edit would keep it true.
	$effect(() => {
		if (!hasChanges && hasLocalEdits) {
			hasLocalEdits = false;
		}
	});

	const guard = createUnsavedGuard(() => {
		if (readOnly) return false;
		// In collab mode hasChanges is a net diff vs the last GET — it can
		// be true purely because of a peer's edits even when I haven't typed
		// anything. The leave guard should only fire on MY unsaved work, so
		// we use hasLocalEdits here.
		if (prefs.autoSaveEnabled) {
			return hasLocalEdits || autoSave.saving || autoSave.undoStack.some(e => !e.savedToServer);
		}
		return hasLocalEdits;
	});

	const autoSave = createAutoSaveManager({
		save: handleSave,
		getValue: (path: string) => {
			if (path === 'expertFolder') return expertFolder;
			if (path === 'expertParent') return expertParent;
			if (path === 'expertFrontmatter') return expertFrontmatter;
			const parts = path.split('.');
			let current: unknown = headerData;
			for (const part of parts) {
				if (current === null || current === undefined || typeof current !== 'object') return undefined;
				current = (current as Record<string, unknown>)[part];
			}
			return current;
		},
		applyChange: (path: string, value: unknown) => {
			if (path === 'expertFolder') { expertFolder = value as string; return; }
			if (path === 'expertParent') { expertParent = value as string; return; }
			if (path === 'expertFrontmatter') { expertFrontmatter = value as string; return; }
			handleBlueprintChange(path, value);
		},
		formName: i18n.t('ADMIN_NEXT.TOASTS.FORM_LABEL.PAGE'),
		// Block saves while viewing a translation fallback — otherwise the
		// PATCH would clobber the source-language file. Manual Save routes
		// to handleSaveAsTranslation instead (see Save button onclick).
		canSave: () => !isFallback && !readOnly,
	});

	let saveAsOpen = $state(false);
	let headerHeight = $state(0);
	// Treat null/empty language as the default language (file is e.g. default.md with no .en. extension)
	const effectiveLang = $derived(effectivePageLang(pageData, contentLang.defaultLang));
	const fallbackState = $derived(pageFallbackState({
		enabled: contentLang.enabled,
		activeLang: contentLang.activeLang,
		defaultLang: contentLang.defaultLang,
		page: pageData,
	}));
	let isFallback = $derived(fallbackState !== 'none');

	// Plugin actions for the Translations panel (see translationActions store).
	const translationActionCtx = $derived<TranslationActionContext | null>(pageData ? {
		route,
		lang: contentLang.activeLang,
		defaultLang: contentLang.defaultLang,
		translatedLanguages: Object.keys(pageData.translated_languages ?? {}),
		untranslatedLanguages: [...(pageData.untranslated_languages ?? [])],
		isFallback,
	} : null);
	const visibleTranslationActions = $derived(
		translationActionCtx && !readOnly ? translationActions.visibleFor(translationActionCtx) : []
	);

	async function runTranslationAction(action: TranslationAction) {
		if (!translationActionCtx) return;
		try {
			await action.run({ ...translationActionCtx });
		} catch (err) {
			toast.error(err instanceof Error ? err.message : String(err));
		}
	}

	// True when we're viewing a fallback AND the active lang can be created as
	// a new translation. In this state the Save button creates the translation
	// (even with no edits — copies fallback content as the seed).
	let canCreateTranslation = $derived(fallbackState === 'creatable');
	// The server answered in another language without listing the active one as
	// missing (see pageFallbackState). There is no translation to create and a
	// save would land in whichever file the server picks, so Save stays off and
	// the notice says why instead of pointing at a button that isn't there
	// (getgrav/grav#4338).
	let fallbackUnresolved = $derived(fallbackState === 'unresolved');

	// A module whose template doesn't exist on the site: the page it belongs to
	// shows core's "template not found" error (getgrav/grav-plugin-api#55). Also
	// covers a template a developer removed or never made outside the admin.
	const missingTemplate = $derived(missingModuleTemplate(pageData, template));

	// Languages offered in the "Save as …" dropdown. Combines the page's
	// untranslated_languages (server view) with an "adopt" entry for the site
	// default language when the page is backed by a bare `default.md` and the
	// default lang doesn't yet have an explicit `default.<lang>.md` — without
	// this, Grav reports the default lang as "translated" (because default.md
	// falls back for it) and the dropdown would never let the user convert
	// legacy single-language pages into proper language-suffixed files.
	const saveAsLanguages = $derived.by(() => {
		if (!pageData || !contentLang.enabled) return [] as string[];
		const untranslated = pageData.untranslated_languages ?? [];
		const explicitFiles = pageData.explicit_language_files ?? [];
		const out = [...untranslated];
		const def = contentLang.defaultLang;
		if (pageData.has_default_file && def && !explicitFiles.includes(def) && !out.includes(def)) {
			out.unshift(def);
		}
		return out;
	});

	async function loadPage(lang?: string) {
		const gen = ++loadGeneration;
		loading = true;
		if (pageMediaRoute !== route) {
			pageMediaItems = [];
			pageMediaRoute = route;
		}
		error = '';
		accessDenied = false;
		try {
			// Home-page alias: `/` is the public route but the API requires the
			// structural route (raw_route, typically `/home`). Resolve it via the
			// children-of-root listing and redirect so subsequent loads use the
			// canonical URL.
			if (route === '/' || route === '') {
				const roots = await getChildren('/', 'order', 'asc', undefined, undefined, { summary: true });
				const home = roots.find((p) => p.route === '/' && p.raw_route);
				if (home?.raw_route) {
					const target = home.raw_route.startsWith('/') ? home.raw_route.slice(1) : home.raw_route;
					goto(pageEditUrl(target), { replaceState: true });
					return;
				}
			}
			const activeLang = lang ?? (contentLang.enabled ? contentLang.activeLang : undefined);
			// Record what we are loading so the effect can tell a genuine
			// route/language change from an incidental re-run (admin2#156).
			loadedIdentity = `${route}::${activeLang ?? ''}`;
			const { page: data, etag: loadedEtag } = await getPageWithEtag(route, { render: false, translations: true, lang: activeLang });

			// Stale load — a newer loadPage() was triggered while this one was in flight
			if (gen !== loadGeneration) return;

			pageData = data;
			pageEtag = loadedEtag;
			title = data.title;
			content = data.content ?? '';
			template = data.template;
			const initialParent = pageParentRoute(data);
			const initialOrdering = hasNumericPrefix(data.order);
			headerData = {
				header: { ...data.header ?? {}, title: data.title },
				content: data.content ?? '',
				folder: pageFolderName(data),
				name: data.template,
				// `route` is the Grav blueprint field name for the parent picker
				// (type: parents). It's the parent's route, not the page's route.
				route: initialParent,
				ordering: initialOrdering,
				order: data.order,
			};
			headerYaml = JSON.stringify(data.header ?? {}, null, 2);
			expertFrontmatter = yaml.dump({ ...(data.header ?? {}), title: data.title }, { lineWidth: -1, noRefs: true }).trimEnd();
			expertFrontmatterOriginal = expertFrontmatter;

			// Immutable snapshots of the loaded values. handleBlueprintChange
			// compares incoming field values against these to filter out
			// mount-time onchange echoes from custom field wrappers.
			originalHeader = JSON.parse(JSON.stringify(data.header ?? {})) as Record<string, unknown>;
			originalTitle = data.title;
			originalContent = data.content ?? '';
			originalTemplate = data.template;
			originalFolder = pageFolderName(data);
			originalParent = initialParent;
			originalOrdering = initialOrdering;
			originalOrder = data.order;
			headerChanges = {};
			hasLocalEdits = false;

			// Initialize expert advanced state: the folder name, not the slug
			expertFolder = pageFolderName(data);
			expertParent = pageParentRoute(data);
			expertTab = 'content';

			// Load blueprint for the page template (falls back to default on API side)
			try {
				blueprint = await getPageBlueprint(data.template);
			} catch {
				blueprint = null;
			}

			// Final stale check after blueprint load
			if (gen !== loadGeneration) return;
		} catch (err: unknown) {
			if (gen !== loadGeneration) return;
			const status = err && typeof err === 'object' && 'status' in err
				? (err as { status: number }).status : 0;
			if (status === 403) {
				// security.twig_content.* gate: the API returns title=TWIG_CONTENT_*.
				// Show the detail as a toast in addition to the AccessDenied screen so
				// the editor knows why this page is blocked, not just that it is.
				const apiErr = err as { error?: { title?: string; detail?: string } };
				const title = apiErr?.error?.title;
				if (typeof title === 'string' && title.startsWith('TWIG_CONTENT_')) {
					toast.error(apiErr.error?.detail ?? title);
				}
				accessDenied = true;
			} else if (status === 404) {
				error = i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_NOT_FOUND', { route });
			} else {
				error = i18n.t('ADMIN_NEXT.PAGES.EDIT.FAILED_TO_LOAD_PAGE');
			}
		} finally {
			if (gen === loadGeneration) {
				loading = false;
			}
		}
	}

	async function handleBlueprintChange(path: string, value: unknown) {
		// While we're applying a remote sync snapshot, treat any blueprint
		// onchange as an echo of the new prop value we just set — not a
		// real user edit. Short-circuit so it doesn't fight the snapshot:
		//   - pushLocal would race the concurrent Y.Map update
		//   - headerChanges / headerData mutations below would clobber the
		//     snapshot-derived headerData we're trying to install
		if (applyingRemote) return;
		// Nothing on a read-only page is an edit. Fields are disabled, but a
		// widget re-emitting its value on mount must not mark the page dirty.
		if (readOnly) return;

		// Any non-remote field commit is a local edit — flip the dirty flag
		// so the leave guard fires. Mount-time echoes (a field re-emitting the
		// value it was just given) used to slip through here and mark a
		// pristine page dirty; suppress the flip when the value still equals
		// what loaded. For paths whose original we can't cheaply resolve
		// (route, ordering, template…), keep the eager flip so any genuine
		// interaction still lights the indicator.
		const echoOriginal =
			path === 'content' ? originalContent
			: path === 'header.title' ? originalTitle
			: path.startsWith('header.') ? getOriginalHeaderValue(path.slice(7))
			: undefined;
		const isMountEcho = echoOriginal !== undefined && valuesEqual(value, echoOriginal);
		if (!isMountEcho) hasLocalEdits = true;

		// Collab: every blueprint field change is pushed into the Y.Map so
		// peers receive it. The FormBinding no-ops when the value hasn't
		// actually changed (internal equality / text-diff check).
		if (syncReady && syncBinding) {
			syncBinding.pushLocal(path, value);
		}

		// Sync special fields back to their state variables. We only assign
		// when the incoming value actually differs from the original so that
		// mount-time onchange echoes don't trip `hasChanges`.
		if (path === 'content') {
			if (!valuesEqual(value, originalContent) || content !== originalContent) {
				content = value as string;
			}
		} else if (path === 'header.title') {
			if (!valuesEqual(value, originalTitle) || title !== originalTitle) {
				title = value as string;
			}
		} else if (path === 'name') {
			// Template changed — reload the blueprint for the new template
			const newTemplate = value as string;
			if (newTemplate !== template) {
				template = newTemplate;
				try {
					blueprint = await getPageBlueprint(newTemplate);
				} catch {
					blueprint = null;
				}
			}
		}

		// Track header field changes for save. Compare against the original
		// snapshot rather than current state so reverting a field back to its
		// original value clears the entry, and mount-time echoes (which
		// already equal the original) never get recorded.
		if (path.startsWith('header.')) {
			const headerPath = path.slice(7); // Remove 'header.' prefix
			const originalValue = getOriginalHeaderValue(headerPath);
			if (value === undefined || valuesEqual(value, originalValue)) {
				if (headerPath in headerChanges) {
					const next = { ...headerChanges };
					delete next[headerPath];
					headerChanges = next;
				}
			} else {
				headerChanges = { ...headerChanges, [headerPath]: value };
			}
		}

		// Apply the value change to headerData immutably (lists stay lists, so
		// `header.paneles.0.kicker` edits entry 0 rather than turning the list
		// into a `{ "0": … }` map).
		const newData = setByPath(headerData, path, value);
		headerData = newData;

		// Re-check this field now it's been touched: flag it if a required field was
		// cleared, clear the flag once it's filled again (admin2#34).
		const err = blueprint ? validateFieldAt(blueprint.fields, path, newData) : null;
		if (err) {
			validationErrors = { ...validationErrors, [path]: err };
		} else if (validationErrors[path]) {
			const { [path]: _cleared, ...rest } = validationErrors;
			validationErrors = rest;
		}
	}

	/**
	 * Triggered when a peer's save lands (received via the sync:page-saved
	 * broadcast channel). Re-fetches the page so our baseline catches up
	 * to disk, and only then re-evaluates dirty: if our current Yjs view
	 * matches the now-saved server state we drop hasLocalEdits, otherwise
	 * we leave it set so the user knows they still have post-peer-save work.
	 */
	async function onPeerPageSaved(event: { savedBy: { username: string; fullname: string } | null }): Promise<void> {
		if (!pageData) return;
		try {
			const activeLang = contentLang.enabled ? contentLang.activeLang : undefined;
			const { page: refreshed, etag: refreshedEtag } = await getPageWithEtag(route, { render: false, translations: true, lang: activeLang });
			refreshed.translated_languages = refreshed.translated_languages ?? pageData.translated_languages;
			refreshed.untranslated_languages = refreshed.untranslated_languages ?? pageData.untranslated_languages;

			pageData = refreshed;
			pageEtag = refreshedEtag;
			originalHeader = JSON.parse(JSON.stringify(refreshed.header ?? {})) as Record<string, unknown>;
			originalTitle = refreshed.title;
			originalContent = refreshed.content ?? '';
			originalTemplate = refreshed.template;
			originalFolder = pageFolderName(refreshed);
			originalParent = pageParentRoute(refreshed);
			originalOrdering = refreshed.order !== null && refreshed.order !== '';
			originalOrder = refreshed.order;

			// If the user's current view already matches the saved state
			// (the typical case — peer saved exactly what we both have in
			// Yjs), drop the dirty flag. If the user has typed something
			// since the peer's PATCH was sent, leave it set — those edits
			// genuinely aren't on disk yet.
			const currentMatches =
				content === (refreshed.content ?? '') &&
				title === refreshed.title &&
				template === refreshed.template;
			if (currentMatches) {
				headerChanges = {};
				hasLocalEdits = false;
				// Local undo entries are now part of disk state via Yjs —
				// flag them saved so the leave guard's undoStack check
				// stops tripping. (reset() would drop undo history.)
				autoSave.markAllSaved();
			}

			if (prefs.editorMode === 'expert' && currentMatches) {
				expertFrontmatterOriginal = expertFrontmatter;
			}

			const savedByName = event.savedBy?.fullname || event.savedBy?.username || '';
			if (savedByName) {
				toast.info(i18n.t('ADMIN_NEXT.PAGES.EDIT.SAVED_BY_PEER', { user: savedByName }));
			} else {
				toast.info(i18n.t('ADMIN_NEXT.PAGES.EDIT.SAVED_BY_PEER_ANON'));
			}
		} catch {
			// Re-fetch failed (transient network blip, page just deleted, etc).
			// Leave baselines alone — the next save broadcast will retry.
		}
	}

	async function handleSave() {
		if (!pageData || readOnly) return;

		// Block the save if any required blueprint field is empty (admin2#30).
		// Only in Normal mode — Expert mode edits raw YAML directly, where the
		// blueprint form (and its field paths) isn't in play.
		if (prefs.editorMode !== 'expert' && blueprint) {
			validationErrors = checkRequiredOrToast(blueprint.fields, headerData);
			if (Object.keys(validationErrors).length > 0) {
				scrollToFirstError();
				return;
			}
		}

		saving = true;
		error = '';

		// The editors now show a new `content` from here, so text typed while the
		// save is in flight would be replaced by the saved copy. Keep it instead;
		// it stays unsaved and the next save sends it (admin2#198).
		const sentContent = content;
		const savedContent = (saved: string | null | undefined) =>
			content !== sentContent ? content : (saved ?? content);

		try {
			const body: Record<string, unknown> = {};

			if (prefs.editorMode === 'expert') {
				// Expert mode: parse YAML frontmatter and send full header
				try {
					const parsed = yaml.load(expertFrontmatter) as Record<string, unknown>;
					if (parsed && typeof parsed === 'object') {
						body.title = (parsed.title as string) ?? title;
						body.header = parsed;
						// Expert YAML is the COMPLETE header — tell the API to
						// replace it wholesale rather than merge, so keys the user
						// deleted (including nested ones) don't survive the save
						// via the merge that Normal mode relies on (admin2#102).
						body.header_mode = 'replace';
					}
				} catch {
					toast.error(i18n.t('ADMIN_NEXT.PAGES.EDIT.INVALID_YAML_FRONTMATTER_FIX_SYNTAX'));
					saving = false;
					return;
				}
				if (content !== (pageData.content ?? '')) body.content = content;
				if (template !== pageData.template) body.template = template;
			} else {
				// Normal mode: diff-based save
				if (title !== pageData.title) body.title = title;
				if (content !== (pageData.content ?? '')) body.content = content;
				if (template !== pageData.template) body.template = template;
			}

			// Include header changes from blueprint form fields (normal mode only)
			if (prefs.editorMode !== 'expert' && Object.keys(headerChanges).length > 0) {
				// Build the partial header from dot-notation keys. An edit inside a
				// list sends the whole list, because the API replaces lists rather
				// than merging into them (admin2#174).
				body.header = buildHeaderPatch(
					headerChanges,
					(headerData.header as Record<string, unknown> | undefined) ?? {},
					originalHeader,
				);
			}

			// Check if a move is also needed (expert mode: slug or parent changed)
			const expertNeedsMove = prefs.editorMode === 'expert' && pageData && (
				expertFolder !== pageFolderName(pageData) ||
				expertParent !== pageParentRoute(pageData)
			);

			// Normal mode: detect Settings panel changes (folder / parent /
			// ordering / order). These don't go in the PATCH body — they
			// require a separate movePage call after content/header is saved.
			const normalFolder = (headerData.folder as string | undefined) ?? originalFolder;
			const normalParent = (headerData.route as string | undefined) ?? originalParent;
			const normalOrdering = !!(headerData.ordering ?? originalOrdering);
			// Compare order as a normalized integer (or null) so the API's
			// `false`/`"01."` shapes never read as a spurious change.
			const normalOrder = normalizeOrder(headerData.order === undefined ? originalOrder : headerData.order);
			const originalOrderNum = normalizeOrder(originalOrder);
			const normalNeedsMove = prefs.editorMode === 'normal' && pageData && (
				normalFolder !== originalFolder ||
				normalParent !== originalParent ||
				normalOrdering !== originalOrdering ||
				normalOrder !== originalOrderNum
			);

			if (Object.keys(body).length === 0 && !expertNeedsMove && !normalNeedsMove) {
				toast.info(i18n.t('ADMIN_NEXT.NO_CHANGES'));
				return;
			}

			// Phase 1: Save content/header/template changes
			if (Object.keys(body).length > 0) {
				const activeLang = contentLang.enabled ? contentLang.activeLang : undefined;
				// In a live collab room the save carries the merged Yjs state, which
				// peers' edits are already part of, so the ETag check is skipped.
				// Nothing on the server writes a file change into the room; a
				// change made to the file outside the admin is brought in when the
				// room connects (reconcileWithDisk), or warned about there when the
				// room also has unsaved edits.
				const { page: updated, etag: savedEtag } = await updatePage(route, body, syncReady ? undefined : pageEtag, activeLang);
				// Preserve translation data since PATCH response doesn't include it
				updated.translated_languages = updated.translated_languages ?? pageData!.translated_languages;
				updated.untranslated_languages = updated.untranslated_languages ?? pageData!.untranslated_languages;
				pageData = updated;
				pageEtag = savedEtag;
				// Mark the room as saved at this file, so the next open can tell
				// its unsaved edits from a change made to the file elsewhere.
				syncRecordSave?.(diskStateOf(updated));
				title = updated.title;
				content = savedContent(updated.content);
				template = updated.template;
				const refreshedParent = pageParentRoute(updated);
				const refreshedOrdering = updated.order !== null && updated.order !== '';
				headerData = {
					header: { ...updated.header ?? {}, title: updated.title },
					content, // the blueprint form's content field reads this one
					folder: pageFolderName(updated),
					name: updated.template,
					route: refreshedParent,
					ordering: refreshedOrdering,
					order: updated.order,
				};
				headerChanges = {};
				hasLocalEdits = content !== sentContent;

				// Reset baselines so subsequent edits diff against the just-saved state
				originalHeader = JSON.parse(JSON.stringify(updated.header ?? {})) as Record<string, unknown>;
				originalTitle = updated.title;
				originalContent = updated.content ?? '';
				originalTemplate = updated.template;
				originalFolder = pageFolderName(updated);
				originalParent = refreshedParent;
				originalOrdering = refreshedOrdering;
				originalOrder = updated.order;

				// Reload blueprint if template changed
				if (body.template) {
					try {
						blueprint = await getPageBlueprint(updated.template);
					} catch {
						blueprint = null;
					}
				}

				// Reset expert mode baseline after save
				if (prefs.editorMode === 'expert') {
					expertFrontmatterOriginal = expertFrontmatter;
				}

				// Before a move, while the files are still where the fields say.
				if (!prefs.autoSaveEnabled) await formCommit.emit();
			}

			// Phase 2: Move page if slug or parent changed (expert mode)
			if (expertNeedsMove && pageData) {
				// `slug` is the folder name. Always send it: an API that is not
				// given one renames the folder after the page's slug, which a
				// `slug:` header makes different from the folder (admin-next#40).
				const moveBody: { parent: string; slug?: string; order?: number | null } = {
					parent: expertParent,
					slug: expertFolder,
				};

				const { page: moved, etag: movedEtag } = await movePageWithEtag(route, moveBody);

				// Sync all state so hasChanges becomes false
				pageData = moved;
				pageEtag = movedEtag;
				title = moved.title ?? title;
				content = savedContent(moved.content);
				template = moved.template ?? template;
				expertFolder = pageFolderName(moved);
				expertParent = pageParentRoute(moved);
				expertFrontmatterOriginal = expertFrontmatter;
				headerChanges = {};
				hasLocalEdits = content !== sentContent;

				if (moved.route !== route) {
					toast.success(i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_SAVED_AND_MOVED'));
					guard.bypass();
					const newEditRoute = moved.route.startsWith('/') ? moved.route.slice(1) : moved.route;
					// Skip the re-fetch the $effect would otherwise trigger:
					// pageData was just refreshed from the move response, and
					// the API may be momentarily stale on the new path.
					suppressLoadForRoute = moved.route;
					goto(pageEditUrl(newEditRoute), { replaceState: true });
					saving = false;
					return;
				}
				await loadPage();
			}

			// Phase 2 (normal mode): Move page if folder / parent / ordering
			// / order changed. Mirrors the expert-mode branch but reads from
			// the blueprint Settings panel state in headerData.
			if (normalNeedsMove && pageData) {
				// Always send the folder name; see the expert-mode branch above.
				const moveBody: { parent: string; slug?: string; order?: number | null } = {
					parent: normalParent,
					slug: normalFolder,
				};
				if (normalOrdering !== originalOrdering || normalOrder !== originalOrderNum) {
					if (!normalOrdering) {
						// Toggling ordering off: drop the numeric prefix from the folder.
						moveBody.order = null;
					} else {
						// Toggling ordering on: prefer an explicit order the user
						// set; otherwise place the page last by taking one past the
						// highest sibling prefix, so it gains an `NN.` prefix that
						// sorts to the end of the folder.
						moveBody.order = normalOrder ?? await nextSiblingOrder(normalParent);
					}
				}

				const { page: moved, etag: movedEtag } = await movePageWithEtag(route, moveBody);

				const movedParent = pageParentRoute(moved);
				const movedOrdering = hasNumericPrefix(moved.order);
				pageData = moved;
				pageEtag = movedEtag;
				title = moved.title ?? title;
				content = savedContent(moved.content);
				template = moved.template ?? template;
				headerData = {
					header: { ...moved.header ?? {}, title: moved.title },
					content, // the blueprint form's content field reads this one
					folder: pageFolderName(moved),
					name: moved.template,
					route: movedParent,
					ordering: movedOrdering,
					order: moved.order,
				};
				headerChanges = {};
				hasLocalEdits = content !== sentContent;
				originalFolder = pageFolderName(moved);
				originalParent = movedParent;
				originalOrdering = movedOrdering;
				originalOrder = moved.order;

				if (moved.route !== route) {
					toast.success(i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_SAVED_AND_MOVED'));
					guard.bypass();
					const newEditRoute = moved.route.startsWith('/') ? moved.route.slice(1) : moved.route;
					// Skip the re-fetch the $effect would otherwise trigger:
					// pageData was just refreshed from the move response, and
					// the API may be momentarily stale on the new path.
					suppressLoadForRoute = moved.route;
					goto(pageEditUrl(newEditRoute), { replaceState: true });
					saving = false;
					return;
				}
				await loadPage();
			}

			toast.success(i18n.t('ADMIN_NEXT.PAGES.SAVED'));
		} catch (err: unknown) {
			// 409: the page was changed (by the API, an agent, another admin) after
			// this form loaded it, and saving would overwrite that. Nothing was
			// written; the form keeps the user's edits until they reload.
			if (err instanceof ApiRequestError && err.status === 409) {
				toast.error(i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_WAS_MODIFIED_ELSEWHERE_PLEASE'));
				return;
			}
			// 422: the API names each offending field (e.g. `header.process` when a
			// gated `twig` value is rejected). Map them onto the form for inline
			// display and call them out in the toast, so the cause is identifiable
			// instead of a generic "validation failed" (getgrav/grav#4178). Mirrors
			// the config-save handling added for getgrav/grav#4176.
			if (err instanceof ApiRequestError && err.status === 422) {
				const fieldErrors = err.error.errors;
				if (Array.isArray(fieldErrors) && fieldErrors.length > 0) {
					validationErrors = fieldErrors.reduce<Record<string, string>>((acc, fe) => {
						acc[fe.field] = fe.message;
						return acc;
					}, { ...validationErrors });
					scrollToFirstError();
					toast.error(
						i18n.t('ADMIN_NEXT.PAGES.VALIDATION_FAILED_FOR_FIELDS', {
							fields: fieldErrors.map((fe) => fe.field).join(', ')
						})
					);
					return;
				}
			}
			if (err && typeof err === 'object' && 'message' in err) {
				toast.error((err as { message: string }).message);
			} else {
				toast.error(i18n.t('ADMIN_NEXT.PAGES.SAVE_FAILED'));
			}
		} finally {
			saving = false;
		}
	}

	async function handleSaveAsTranslation(targetLang: string) {
		if (!pageData) return;
		saving = true;
		saveAsOpen = false;
		try {
			// Special case: page has a bare `default.md` (implicit default-lang
			// content) and the user is claiming it as the site's default language.
			// Rename the file in place (default.md → default.<defaultLang>.md)
			// instead of creating a copy that would leave the untyped base file
			// behind as a fallback. Key signal: no explicit default.<lang>.md
			// file exists yet — regardless of whether Grav reports the lang as
			// "translated" (it will, because default.md covers it).
			const explicitFiles = pageData.explicit_language_files ?? [];
			const isAdoptCase = !!pageData.has_default_file
				&& targetLang === contentLang.defaultLang
				&& !explicitFiles.includes(targetLang);
			if (isAdoptCase) {
				await adoptPageLanguage(route, targetLang);
				toast.success(i18n.t('ADMIN_NEXT.TOASTS.SAVED_AS_LANGUAGE', { language: contentLang.getLanguageName(targetLang) }));
				autoSave.reset();
				headerChanges = {};
				hasLocalEdits = false;
				await loadPage(targetLang);
				contentLang.setLanguage(targetLang);
				return;
			}

			let header: Record<string, unknown> = { ...pageData.header ?? {}, title };
			for (const [dotPath, val] of Object.entries(headerChanges)) {
				header = setByPath(header, dotPath, val);
			}

			// The language of the file the editor loaded, which is not the active
			// content language when the page is shown as a fallback: the server
			// has to read that file to keep the page's template.
			const sourceLangForCreate = contentLang.enabled ? effectiveLang : contentLang.defaultLang;
			await createTranslation(route, {
				source_lang: contentLang.enabled ? effectiveLang : undefined,
				lang: targetLang,
				title,
				content,
				header,
			});
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.TRANSLATION_CREATED', { language: contentLang.getLanguageName(targetLang) }));
			autoSave.reset();
			headerChanges = {};
			hasLocalEdits = false;
			await loadPage(targetLang);
			contentLang.setLanguage(targetLang);
			// Tell plugin scripts a new language file was just made from this one
			// (ai-translate offers to translate it). The editor now shows it.
			window.dispatchEvent(new CustomEvent('grav:page:translation-created', {
				detail: { route, source_lang: sourceLangForCreate, target_lang: targetLang },
			}));
		} catch (err: unknown) {
			if (err && typeof err === 'object' && 'message' in err) {
				toast.error((err as { message: string }).message);
			} else {
				toast.error(i18n.t('ADMIN_NEXT.PAGES.EDIT.FAILED_TO_CREATE_TRANSLATION'));
			}
		} finally {
			saving = false;
		}
	}

	// Sync confirmation state
	let confirmSyncOpen = $state(false);
	let pendingSyncSource = $state('');

	function handleSyncFrom(sourceLang: string) {
		if (!pageData) return;
		pendingSyncSource = sourceLang;
		confirmSyncOpen = true;
	}

	async function confirmSync() {
		confirmSyncOpen = false;
		const sourceLang = pendingSyncSource;
		const targetLang = contentLang.activeLang;
		const sourceName = contentLang.getLanguageName(sourceLang);
		const targetName = contentLang.getLanguageName(targetLang);
		saving = true;
		try {
			await syncTranslation(route, sourceLang, targetLang);
			toast.success(i18n.t('ADMIN_NEXT.TOASTS.TRANSLATION_RESET', { target: targetName, source: sourceName }));
			autoSave.reset();
			headerChanges = {};
			hasLocalEdits = false;
			await loadPage(targetLang);
		} catch (err: unknown) {
			if (err && typeof err === 'object' && 'message' in err) {
				toast.error((err as { message: string }).message);
			} else {
				toast.error(i18n.t('ADMIN_NEXT.PAGES.EDIT.FAILED_TO_SYNC_TRANSLATION'));
			}
		} finally {
			saving = false;
		}
	}

	// Language switch with unsaved changes confirmation
	let confirmLangSwitchOpen = $state(false);
	let pendingLangSwitch = $state('');

	function handleLanguageSwitch(lang: string) {
		if (hasChanges) {
			pendingLangSwitch = lang;
			confirmLangSwitchOpen = true;
			return;
		}
		doLanguageSwitch(lang);
	}

	function doLanguageSwitch(lang: string) {
		contentLang.setLanguage(lang);
		autoSave.reset();
		headerChanges = {};
		hasLocalEdits = false;
		loadPage(lang);
	}

	let confirmDeleteOpen = $state(false);

	function handleDelete() {
		if (!pageData) return;
		confirmDeleteOpen = true;
	}

	// Which language goes, whether the others stay, and whether the page can
	// be restored afterwards (a plugin keeps deleted pages in a trash).
	const deleteText = $derived(pageDeleteText({
		title: pageData?.title ?? '',
		route,
		lang: contentLang.enabled ? effectiveLang : null,
		languages: contentLang.enabled && pageData?.translated_languages ? Object.keys(pageData.translated_languages) : null,
		recoverable: !!pageData?.delete_recoverable,
		languageName: (code) => contentLang.getLanguageName(code),
	}));

	async function confirmDeletePage() {
		confirmDeleteOpen = false;
		const deletedLang = contentLang.enabled ? effectiveLang : null;
		const translationOnly = !!deletedLang && Object.keys(pageData?.translated_languages ?? {}).length > 1;
		try {
			const result = await deletePage(route, { children: true, lang: effectiveLang });
			const undo = deleteUndo(result);
			toast.success(
				translationOnly
					? i18n.t('ADMIN_NEXT.PAGES.TRANSLATION_DELETED', { language: displayLanguageName(deletedLang!, contentLang.getLanguageName) })
					: i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_DELETED'),
				undo ? {
					duration: 10000,
					action: {
						label: undo.label || i18n.t('ADMIN_NEXT.UNDO'),
						onClick: async () => {
							try {
								const restored = await runDeleteUndo(undo);
								toast.success(translationOnly
									? i18n.t('ADMIN_NEXT.PAGES.TRANSLATION_RESTORED', { language: displayLanguageName(deletedLang!, contentLang.getLanguageName) })
									: i18n.t('ADMIN_NEXT.PAGES.DELETE_UNDONE'));
								// Back to the page that was deleted, in the language that was deleted
								goto(pageEditUrl(restored?.route || route, deletedLang ?? undefined));
							} catch (err) {
								toast.error(i18n.t('ADMIN_NEXT.PAGES.DELETE_UNDO_FAILED', {
									detail: err instanceof Error ? err.message : String(err),
								}));
							}
						},
					},
				} : undefined,
			);
			goto(`${base}/pages`);
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.PAGES.DELETE_FAILED'));
		}
	}

	let copying = $state(false);

	async function handleCopy() {
		if (!pageData || !canUpdatePage || copying) return;
		copying = true;
		try {
			const newPage = await duplicatePage(pageData, effectiveLang);
			toast.success(i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_COPIED'));
			goto(pageEditUrl(newPage.route));
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.COPY_FAILED', { detail: msg }));
		} finally {
			copying = false;
		}
	}

	/**
	 * Route Save to the correct action:
	 *  - In fallback mode (viewing English while active lang is French with no
	 *    French file yet): create the translation instead of clobbering source.
	 *  - Otherwise: normal save path (auto-save force or manual handleSave).
	 */
	function triggerSave() {
		if (fallbackUnresolved || readOnly) return;
		if (canCreateTranslation) {
			handleSaveAsTranslation(contentLang.activeLang);
			return;
		}
		if (prefs.autoSaveEnabled) autoSave.forceSave();
		else handleSave();
	}

	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 's') {
			e.preventDefault();
			triggerSave();
		}
		if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey && prefs.autoSaveEnabled && !readOnly) {
			const tag = (document.activeElement?.tagName ?? '').toLowerCase();
			const isEditable = tag === 'input' || tag === 'textarea' || (document.activeElement as HTMLElement)?.isContentEditable;
			if (!isEditable) {
				e.preventDefault();
				autoSave.undo();
			}
		}
	}

	// A `?lang=` in the URL names the language this link was shared in, so it
	// wins over the language remembered in localStorage. Both effects below
	// read only their own side (URL here, language there) so they cannot
	// feed each other; they must also run before the load effect.
	$effect(() => {
		if (!contentLang.loaded) return;
		const code = page.url.searchParams.get('lang');
		untrack(() => {
			if (!contentLang.enabled || !code || !contentLang.languages.some((l) => l.code === code)) return;
			if (code !== contentLang.activeLang) contentLang.setLanguage(code);
		});
	});

	// Keep the address bar pointing at the language on screen, so copying it
	// gives a link that opens this page in this language. `route` is read so a
	// move to another page without `?lang=` gets it added back.
	$effect(() => {
		if (!contentLang.loaded) return;
		// page.url already points at the next page while we are being torn
		// down; don't graft `?lang=` onto the page being navigated to.
		if (page.route.id !== '/pages/edit/[...route]') return;
		const active = contentLang.enabled ? contentLang.activeLang : '';
		void route;
		untrack(() => {
			const current = page.url.searchParams.get('lang') ?? '';
			if (current === active) return;
			const url = new URL(page.url);
			if (active) url.searchParams.set('lang', active);
			else url.searchParams.delete('lang');
			// Missing or unsupported `?lang=` is corrected in place; a real
			// language change adds a history entry so Back returns to the
			// previous language. The URL change is ours, not a navigation away,
			// so it must not trip the unsaved-changes prompt.
			const supported = contentLang.languages.some((l) => l.code === current);
			guard.bypass();
			goto(url, { replaceState: !supported, noScroll: true, keepFocus: true });
		});
	});

	$effect(() => {
		// Defer the first load until the content-language store has resolved.
		// loadPage() reads contentLang.activeLang synchronously; firing before
		// the store loads sends a lang-less request, then the store resolving
		// triggers a second, full reload with ?lang=... (page + blueprint fetched
		// twice). Reading `loaded` here makes the effect re-run once it flips
		// true. The store always sets `loaded` (even on failure), so this never
		// deadlocks.
		if (!contentLang.loaded) return;

		// Nothing about the page we should be showing has changed, so this is an
		// incidental re-run (see `loadedIdentity`). Leave the editor, its buffer
		// and its undo stack exactly as the user left them (admin2#156).
		if (pageIdentity() === loadedIdentity) return;

		autoSave.reset();
		// One-shot suppression after a self-initiated move-with-rename: the
		// $effect refires because `route` changed (loadPage reads it
		// synchronously), but we already populated pageData from the move
		// response and the API may briefly fail on the new path.
		if (suppressLoadForRoute !== null && suppressLoadForRoute === route) {
			suppressLoadForRoute = null;
			// We already hold authoritative data for this route from the move
			// response, so mark it loaded or a later re-run would "correct" it.
			loadedIdentity = pageIdentity();
			return;
		}
		suppressLoadForRoute = null;
		loadPage();
	});

	// Refetch when this page is updated elsewhere (with dirty guard). The
	// dirtyGuard skips our own saves — the server's X-Invalidates fires the
	// event back at us before handleSave has cleared hasChanges, which would
	// otherwise toast on every save. A media change made here (an upload,
	// paste or delete, alt/title metadata) answers with the same event; it
	// changes nothing this form holds, so its echo is skipped too rather than
	// reloading the editor back to the top (admin2#220).
	onMount(() => {
		const unsub = invalidations.subscribe('pages:update', (e) => {
			if (e.id !== route) return;
			if (!hasChanges) loadPage();
			else toast.info(i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_CHANGED_ELSEWHERE_SAVE_TO'));
		}, {
			dirtyGuard: () => saving || autoSave.saving || isPageMediaWriting(),
		});
		return () => { unsub(); };
	});
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.APP.PAGE_TITLE', { name: title || i18n.t('ADMIN_NEXT.PAGES.EDIT.EDIT_PAGE') })}</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div style="--sticky-header-height: {headerHeight}px">
	<StickyHeader bind:height={headerHeight}>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 {scrolled ? 'sm:min-h-6' : 'sm:min-h-8'}">
					<div class="flex min-w-0 items-center gap-3">
						<button class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground" onclick={() => goto(`${base}/pages`)}>
							<DirectionalIcon name="arrow-back" size={16} />
						</button>
						<div class="min-w-0">
							{#if loading}
								<div class="h-6 w-48 animate-pulse rounded bg-muted"></div>
							{:else}
								<div class="flex items-center gap-2">
									<h1 class="truncate font-semibold text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-lg'}">{title || 'Untitled'}</h1>
									{#if contentLang.enabled && effectiveLang}
										<Badge variant={isFallback ? 'secondary' : 'default'} class="uppercase text-[0.625rem]">{effectiveLang}</Badge>
									{/if}
								</div>
								{#if !scrolled}
									<p class="truncate text-xs text-muted-foreground">{route}</p>
								{/if}
							{/if}
						</div>
					</div>

					<div class="flex shrink-0 flex-wrap items-center gap-2">
			<UnsavedIndicator
				hasChanges={hasLocalEdits}
				saving={autoSave.saving}
				lastSavedAt={autoSave.lastSavedAt}
				autoSaveEnabled={prefs.autoSaveEnabled}
			/>
			{#if prefs.autoSaveEnabled && prefs.autoSaveToolbarUndo && autoSave.canUndo}
				<Button variant="outline" size="sm" class="px-2 lg:px-3" title={i18n.t('ADMIN_NEXT.UNDO')} onclick={() => autoSave.undo()}>
					<Undo2 size={14} />
					<span class="hidden lg:inline">{i18n.t('ADMIN_NEXT.UNDO')}</span>
				</Button>
			{/if}
			<!-- Context panel triggers (e.g., revisions) -->
			<ContextPanelTriggers context="pages" route={route} lang={contentLang.activeLang} />
			<!-- Page navigator toggle -->
			<button
				class="inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors
					{showNavigator
						? 'border-primary bg-primary/10 text-primary-text'
						: 'border-border text-muted-foreground hover:bg-accent hover:text-foreground'}"
				onclick={() => showNavigator = !showNavigator}
				title={i18n.t('ADMIN_NEXT.PAGES.EDIT.TOGGLE_PAGE_NAVIGATOR')}
			>
				<Move size={14} />
			</button>
			<!-- Right rail (Page Info / Translations) toggle -->
			<button
				class="hidden h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground lg:inline-flex"
				onclick={() => prefs.pageSidebarCollapsed = !prefs.pageSidebarCollapsed}
				title={prefs.pageSidebarCollapsed ? i18n.t('ADMIN_NEXT.PAGES.EDIT.SHOW_SIDE_PANEL') : i18n.t('ADMIN_NEXT.PAGES.EDIT.HIDE_SIDE_PANEL')}
				aria-label={prefs.pageSidebarCollapsed ? i18n.t('ADMIN_NEXT.PAGES.EDIT.SHOW_SIDE_PANEL') : i18n.t('ADMIN_NEXT.PAGES.EDIT.HIDE_SIDE_PANEL')}
			>
				{#if prefs.pageSidebarCollapsed}
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M4 12l10 0" />
						<path d="M4 12l4 4" />
						<path d="M4 12l4 -4" />
						<path d="M20 4l0 16" />
					</svg>
				{:else}
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M20 12l-10 0" />
						<path d="M20 12l-4 4" />
						<path d="M20 12l-4 -4" />
						<path d="M4 4l0 16" />
					</svg>
				{/if}
			</button>
			<!-- Preview, Copy, Delete — always icon-only -->
			<Button variant="outline" size="icon" class="h-8 w-8" title={i18n.t('ADMIN_NEXT.PAGES.EDIT.PREVIEW_PAGE')} onclick={openFrontendPreview} disabled={loading || previewLoading || !pageData}>
				<Eye size={14} />
			</Button>
			{#if canUpdatePage}
				<Button variant="outline" size="icon" class="h-8 w-8" title={i18n.t('ADMIN_NEXT.PAGES.EDIT.COPY_PAGE')} onclick={handleCopy} disabled={loading || copying || !pageData}>
					{#if copying}
						<Loader2 size={14} class="animate-spin" />
					{:else}
						<CopyIcon size={14} />
					{/if}
				</Button>
			{/if}
			{#if canDeletePage}
				<Button variant="destructive" size="icon" class="h-8 w-8" title={i18n.t('ADMIN_NEXT.PAGES.EDIT.DELETE_PAGE')} onclick={handleDelete} disabled={loading}>
					<Trash2 size={14} />
				</Button>
			{/if}
			{#if contentLang.enabled}
				<LanguageSwitcher compact translatedLangs={pageData?.translated_languages ? Object.keys(pageData.translated_languages) : undefined} onchange={handleLanguageSwitch} />
			{/if}
			<!-- Save button with Save As dropdown -->
			{#if canUpdatePage}
			<div class="relative flex">
				<Button size="sm" class="px-2 lg:px-3 {((hasChanges && !fallbackUnresolved) || canCreateTranslation) ? '' : 'opacity-50 pointer-events-none'} {saveAsLanguages.length > 0 ? 'rounded-e-none' : ''}" title={saving ? i18n.t('ADMIN_NEXT.SAVING') : canCreateTranslation ? i18n.t('ADMIN_NEXT.PAGES.EDIT.SAVE_AS_LANGUAGE', { language: contentLang.getLanguageName(contentLang.activeLang) }) : i18n.t('ADMIN_NEXT.SAVE')} onclick={triggerSave} disabled={saving || loading || fallbackUnresolved}>
					{#if saving}
						<Loader2 size={14} class="animate-spin" />
						<span class="hidden lg:inline">{i18n.t('ADMIN_NEXT.SAVING')}</span>
					{:else if canCreateTranslation}
						<Languages size={14} />
						<span class="hidden lg:inline">{i18n.t('ADMIN_NEXT.PAGES.EDIT.SAVE_AS_LANGUAGE', { language: contentLang.getLanguageName(contentLang.activeLang) })}</span>
					{:else}
						<Save size={14} />
						<span class="hidden lg:inline">{i18n.t('ADMIN_NEXT.SAVE')}</span>
					{/if}
				</Button>
				{#if saveAsLanguages.length > 0}
					<button
						class="inline-flex h-8 items-center rounded-e-md border-s border-primary-foreground/20 bg-primary px-1.5 text-primary-foreground transition-colors hover:bg-primary/90"
						onclick={() => saveAsOpen = !saveAsOpen}
						disabled={saving || loading}
					>
						<ChevronDown size={12} />
					</button>
					{#if saveAsOpen}
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div class="fixed inset-0 z-40" onclick={() => saveAsOpen = false}></div>
						<div class="absolute end-0 top-full z-50 mt-1 min-w-[180px] rounded-md border border-border bg-popover py-1 shadow-md">
							{#each saveAsLanguages as lang}
								<button
									class="flex w-full items-center gap-2 px-3 py-1.5 text-start text-[0.8125rem] text-popover-foreground transition-colors hover:bg-accent/50"
									onclick={() => handleSaveAsTranslation(lang)}
								>
									<Languages size={14} class="text-muted-foreground" />
									{i18n.t('ADMIN_NEXT.PAGES.EDIT.SAVE_AS_LANGUAGE', { language: contentLang.getLanguageName(lang) })}
								</button>
							{/each}
						</div>
					{/if}
				{/if}
			</div>
			{/if}
		</div>
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	<div class="relative z-0 space-y-4 px-6 pb-6">
		{#if accessDenied}
		<AccessDenied message={i18n.t('ADMIN_NEXT.PAGES.EDIT.NO_PERMISSION_TO_VIEW')} />
	{:else if error}
		<div class="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800/50 dark:bg-red-950/30 dark:text-red-300">
			<AlertCircle size={16} />
			{error}
		</div>
	{/if}

	{#if readOnly && !loading && !accessDenied}
		<!-- Same banner the Configuration screens show for read-only access. -->
		<div data-page-readonly-notice>
			<AccessDenied compact message={i18n.t('ADMIN_NEXT.PAGES.EDIT.READ_ONLY_NOTICE')} />
		</div>
	{/if}

	{#if isFallback && !loading}
		<div class="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-300">
			<Languages size={16} class="shrink-0" />
			{#if canCreateTranslation}
				<span>{@html i18n.tHtml('ADMIN_NEXT.PAGES.EDIT.FALLBACK_NOTICE', { active: contentLang.getLanguageName(contentLang.activeLang), effective: contentLang.getLanguageName(effectiveLang) })}</span>
				{#if !readOnly}
					<button class="shrink-0 ms-auto text-xs font-medium underline" onclick={() => handleSaveAsTranslation(contentLang.activeLang)}>
						{i18n.t('ADMIN_NEXT.PAGES.EDIT.SAVE_AS_LANGUAGE', { language: contentLang.getLanguageName(contentLang.activeLang) })}
					</button>
				{/if}
			{:else}
				<span>{@html i18n.tHtml('ADMIN_NEXT.PAGES.EDIT.FALLBACK_NOTICE_UNRESOLVED', { active: contentLang.getLanguageName(contentLang.activeLang), effective: contentLang.getLanguageName(effectiveLang) })}</span>
			{/if}
		</div>
	{/if}

	{#if loading}
		<div class="py-20 text-center text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.EDIT.LOADING_PAGE')}</div>
	{:else if pageData}
		<TwigContentBanner {route} />
		{#if missingTemplate}
			<div class="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-300">
				<TriangleAlert size={16} class="shrink-0" />
				<span>{@html i18n.tHtml('ADMIN_NEXT.PAGES.EDIT.TEMPLATE_MISSING_NOTICE', { template: missingTemplate })}</span>
			</div>
		{/if}
		{#if publishDatesOverridden}
			<div data-publish-dates-notice class="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-300">
				<Clock size={16} class="shrink-0" />
				<span>{@html i18n.tHtml('ADMIN_NEXT.PAGES.EDIT.PUBLISH_DATES_OVERRIDDEN_NOTICE', { state: liveHeader.published && liveHeader.published !== '0' ? 'live' : 'hidden' })}</span>
				{#if !readOnly}
					<!-- Same as unticking the Published field's override box: the key is dropped on save. -->
					<button type="button" class="shrink-0 ms-auto text-xs font-medium underline" onclick={() => handleBlueprintChange('header.published', null)}>
						{i18n.t('ADMIN_NEXT.PAGES.EDIT.PUBLISH_BY_DATE')}
					</button>
				{/if}
			</div>
		{/if}
		{#if pageData.unpublished_by}
			<!-- A parent page with `cascade_unpublish` is unpublished, so this page
			     isn't live whatever its own Published setting says (Grav 2.2.29+). -->
			<div data-page-hidden-notice class="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-300">
				<EyeOff size={16} class="shrink-0" />
				<span>{@html i18n.tHtml('ADMIN_NEXT.PAGES.EDIT.HIDDEN_BY_PARENT_NOTICE', { parent: pageData.unpublished_by })}</span>
				<a href={pageEditUrl(pageData.unpublished_by)} class="shrink-0 ms-auto text-xs font-medium underline">
					{i18n.t('ADMIN_NEXT.PAGES.EDIT.OPEN_PARENT_PAGE')}
				</a>
			</div>
		{/if}
		<div class="grid grid-cols-1 gap-4 {prefs.pageSidebarCollapsed ? 'lg:grid-cols-1' : 'lg:grid-cols-[minmax(0,1fr)_280px]'}">
			<!-- Main content area -->
			<div class="space-y-4">
				<!-- A modular page lists its modules above its own form (nothing for any other page). -->
				<ModuleList page={pageData} />
				{#if prefs.editorMode === 'expert'}
					<!-- Expert mode tabs -->
					<Tabs
						items={[{ id: 'content', label: i18n.t('ADMIN_NEXT.CONTENT') }, { id: 'advanced', label: i18n.t('ADMIN_NEXT.ADVANCED') }]}
						active={expertTab}
						onchange={(id) => { expertTab = id as 'content' | 'advanced'; }}
					/>

					{#if expertTab === 'content'}
						<!-- Content tab: frontmatter + markdown + media -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div class="overflow-hidden rounded-lg border border-border bg-card"
							onfocusout={() => { if (prefs.autoSaveEnabled && expertFrontmatter !== expertFrontmatterOriginal) autoSave.oncommit('expertFrontmatter', expertFrontmatter, expertFrontmatterOriginal); }}
						>
							<div class="flex items-center gap-2 border-b border-border px-4 py-2">
								<Code size={13} class="text-muted-foreground" />
								<span class="text-xs font-medium text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.FRONTMATTER')}</span>
							</div>
							<CodeEditor
								value={expertFrontmatter}
								onchange={(v) => { expertFrontmatter = v; hasLocalEdits = true; }}
								readonly={readOnly}
								language="yaml"
								minHeight="150px"
								maxHeight="500px"
								class="rounded-none border-0 shadow-none"
							/>
						</div>
						{#if editorLock}
							<!-- Locked: render a small notice and force the editor
								 read-only. Y.Text still binds so the user watches
								 the lock owner's edits flow in live. Frontmatter
								 above stays editable since that's a separate
								 surface from the content body lock. -->
							<EditorLockNotice ownerType={editorLock.ownerType} ownerName={editorLock.ownerName} expert />
						{/if}
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<!-- Drop overflow-hidden when the editor's sticky toolbar is active
						     (auto-grow height): an overflow-clipping ancestor would otherwise
						     become the sticky scroll container, so the toolbar would never
						     pin to the main scroll area (admin2#37). -->
						<div class="rounded-lg border border-border bg-card {(prefs.editorStickyToolbar && prefs.editorFixedHeight <= 0) ? '' : 'overflow-hidden'}"
							onfocusout={() => { if (!editorLock && prefs.autoSaveEnabled && content !== (pageData?.content ?? '')) autoSave.oncommit('content', content, pageData?.content ?? ''); }}
						>
							{#if collabPending}
								<div class="flex h-64 items-center justify-center text-sm text-muted-foreground">
									<span class="animate-pulse">{i18n.t('ADMIN_NEXT.PAGES.EDIT.CONNECTING_TO_COLLAB')}</span>
								</div>
							{:else}
								<!-- Remount when the lock changes: the editor reads `readonly` only when it is created. -->
								{#key !!editorLock || readOnly}
								<MarkdownEditor
									value={content}
									onchange={(v) => { content = v; if (!applyingRemote && !valuesEqual(v, originalContent)) hasLocalEdits = true; }}
									placeholder={i18n.t('ADMIN_NEXT.PAGES.EDIT.WRITE_YOUR_MARKDOWN_CONTENT_HERE')}
									minHeight="400px"
									class="border-0 shadow-none"
									readonly={!!editorLock || readOnly}
									yText={editorCollab?.yText ?? null}
									yAwareness={editorCollab?.awareness ?? null}
									primary
								/>
								{/key}
							{/if}
						</div>
						<div class="rounded-lg border border-border bg-card p-4">
							<PageMedia {route} onMediaChange={updatePageMedia} externalItems={pageMediaItems} pageReadonly={mediaReadOnly} contentReadonly={readOnly} />
						</div>
					{:else if expertTab === 'advanced'}
						<!-- Advanced tab: filesystem-level properties.
							 Layout mirrors Normal mode's blueprint sections
							 (see SectionField.svelte) so the label/help column
							 lines up across both modes. -->
						<fieldset disabled={readOnly} data-readonly-field={readOnly || undefined} class="m-0 min-w-0 rounded-xl border border-border bg-muted/30 p-0">
							<div class="space-y-5 px-6 py-5">
								<div class="grid gap-1.5 lg:grid-cols-[minmax(0,1fr)_2fr] lg:items-start lg:gap-x-6">
									<div class="lg:pt-2.5">
										<span class="text-sm font-semibold text-foreground">
											{i18n.t('ADMIN_NEXT.PAGES.EDIT.FOLDER_NAME')} <span class="text-red-500">*</span>
										</span>
										<p class="mt-0.5 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.EDIT.THE_FOLDER_NAME_ON_DISK_URL_SLUG')}</p>
									</div>
									<div>
										<input
											type="text"
											class="flex h-10 w-full rounded-lg border border-input bg-muted/50 px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
											value={expertFolder}
											oninput={(e) => { expertFolder = sanitizeSlugInput((e.target as HTMLInputElement).value); hasLocalEdits = true; }}
											onfocusout={() => {
												const savedFolder = pageData ? pageFolderName(pageData) : '';
												if (prefs.autoSaveEnabled && expertFolder && expertFolder !== savedFolder) {
													autoSave.oncommit('expertFolder', expertFolder, savedFolder);
												}
											}}
										/>
									</div>
								</div>

								<div class="grid gap-1.5 lg:grid-cols-[minmax(0,1fr)_2fr] lg:items-start lg:gap-x-6">
									<div class="lg:pt-2.5">
										<span class="text-sm font-semibold text-foreground">{i18n.t('PLUGIN_ADMIN.PARENT')}</span>
									</div>
									<div>
										<PagesField
											field={{ name: 'route', type: 'pages', show_root: true, show_slug: true }}
											value={expertParent}
											onchange={(v) => {
												expertParent = v as string;
												hasLocalEdits = true;
												if (prefs.autoSaveEnabled && pageData) {
													const orig = pageParentRoute(pageData);
													if (v !== orig) autoSave.oncommit('expertParent', v, orig);
												}
											}}
										/>
									</div>
								</div>

								<div class="grid gap-1.5 lg:grid-cols-[minmax(0,1fr)_2fr] lg:items-start lg:gap-x-6">
									<div class="lg:pt-2.5">
										<span class="text-sm font-semibold text-foreground">
											{i18n.t('PLUGIN_ADMIN.PAGE_FILE')} <span class="text-red-500">*</span>
										</span>
										<p class="mt-0.5 text-xs text-muted-foreground">{@html i18n.tHtml('PLUGIN_ADMIN.PAGE_FILE_HELP')}</p>
									</div>
									<div>
										<SelectField
											field={{ name: 'name', type: 'select',
												data_options: '\\Grav\\Common\\Page\\Pages::pageTypes',
												validate: { required: true } }}
											value={template}
											onchange={(v) => {
												const old = template;
												template = v as string;
												// Keep headerData.name in lockstep with `template`.
												// The room effect re-keys on `template` and re-seeds
												// from headerData; if these drift, the seed says one
												// template while the room id says another and the
												// reconnect/snapshot loop kicks in.
												headerData = { ...headerData, name: v as string };
												getPageBlueprint(v as string).then(bp => { blueprint = bp; }).catch(() => { blueprint = null; });
												if (prefs.autoSaveEnabled && v !== pageData?.template) {
													autoSave.oncommit('template', v, old);
												}
											}}
										/>
									</div>
								</div>
							</div>
						</fieldset>
					{/if}
				{:else if blueprint}
					<!-- Normal mode: Blueprint-driven form. Key on blueprint
					     name only — when collab transitions from solo to
					     ready, the content-field renderers (MarkdownField /
					     CustomFieldWrapper) defer their initial mount via
					     the `collabPending` context so they pick up
					     yText / yFragment from the start instead of
					     remounting the whole form. -->
					{#key blueprint.name}
						<BlueprintForm
							fields={blueprint.fields}
							data={headerData}
							onchange={handleBlueprintChange}
							oncommit={autoSave.oncommit}
							errors={validationErrors}
							readonly={readOnly}
						/>
					{/key}
				{:else}
					<!-- Fallback when no blueprint is available -->
					<div class="rounded-lg border border-border bg-card p-4">
						<label class="label">
							<span class="text-sm font-medium text-foreground">{i18n.t('ADMIN_NEXT.TITLE')}</span>
							<input
								type="text"
								class="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
								bind:value={title}
								disabled={readOnly}
							/>
						</label>
					</div>
					{#if editorLock}
						<EditorLockNotice ownerType={editorLock.ownerType} ownerName={editorLock.ownerName} />
					{/if}
					{#if collabPending}
						<div class="flex h-64 items-center justify-center rounded-lg border border-border bg-card text-sm text-muted-foreground">
							<span class="animate-pulse">{i18n.t('ADMIN_NEXT.PAGES.EDIT.CONNECTING_TO_COLLAB')}</span>
						</div>
					{:else}
						{#key !!editorLock || readOnly}
						<MarkdownEditor
							value={content}
							onchange={(v) => { content = v; if (!applyingRemote && !valuesEqual(v, originalContent)) hasLocalEdits = true; }}
							placeholder={i18n.t('ADMIN_NEXT.PAGES.EDIT.WRITE_YOUR_MARKDOWN_CONTENT_HERE')}
							minHeight="400px"
							readonly={!!editorLock || readOnly}
							yText={editorCollab?.yText ?? null}
							yAwareness={editorCollab?.awareness ?? null}
							primary
						/>
						{/key}
					{/if}
				{/if}
			</div>

			<!-- Sidebar -->
			{#if !prefs.pageSidebarCollapsed}
			<div class="lg:sticky lg:self-start" style="top: calc(var(--sticky-header-height, 0px) + 1rem)">
				<div class="space-y-4">
				<!-- Page Status & Info -->
				<div class="rounded-lg border border-border bg-card p-4">
					<!-- Collapsible, remembered per device: a long card (translations on a
					     many-language site) otherwise pushes the rest of the sidebar out of reach. -->
					<h3 class="text-sm font-semibold text-foreground">
						<button
							type="button"
							class="flex w-full items-center justify-between gap-2 text-start"
							aria-expanded={!prefs.isEditorCardCollapsed('page-info')}
							onclick={() => prefs.toggleEditorCard('page-info')}
						>
							<span>{i18n.t('ADMIN_NEXT.PAGES.PAGE_INFO')}</span>
							<ChevronDown size={14} class="shrink-0 text-muted-foreground transition-transform {prefs.isEditorCardCollapsed('page-info') ? 'rtl:rotate-90 -rotate-90' : ''}" />
						</button>
					</h3>
					{#if !prefs.isEditorCardCollapsed('page-info')}
					{@const hiddenStatus = pageData.published && pageData.unpublished_by ? pageStatus(pageData) : null}
					<dl class="mt-3 space-y-2.5 text-[0.8125rem]">
						<!-- Status indicators. A page a parent hides (cascade_unpublish)
						     reads "Hidden" rather than a green "Yes" it can't live up to. -->
						<div class="flex justify-between">
							<dt class="flex items-center gap-1.5 text-muted-foreground">
								{#if pageData.published && !hiddenStatus}
									<span class="h-2 w-2 rounded-full bg-emerald-500"></span>
								{:else}
									<span class="h-2 w-2 rounded-full bg-muted-foreground/40"></span>
								{/if}
								{i18n.t('ADMIN_NEXT.PAGES.PUBLISHED')}
							</dt>
							{#if hiddenStatus}
								<dd class="inline-flex items-center gap-1 font-medium text-muted-foreground" title={hiddenStatus.title}>
									<EyeOff size={12} aria-hidden="true" />
									{hiddenStatus.label}
								</dd>
							{:else}
								<dd class="font-medium {pageData.published ? 'text-emerald-500' : 'text-muted-foreground'}">
									{pageData.published ? i18n.t('ADMIN_NEXT.YES') : i18n.t('ADMIN_NEXT.NO')}
								</dd>
							{/if}
						</div>
						<div class="flex justify-between">
							<dt class="flex items-center gap-1.5 text-muted-foreground">
								{#if pageData.visible}
									<span class="h-2 w-2 rounded-full bg-primary"></span>
								{:else}
									<span class="h-2 w-2 rounded-full bg-muted-foreground/40"></span>
								{/if}
								{i18n.t('ADMIN_NEXT.PAGES.INFO_VISIBLE')}
							</dt>
							<dd class="font-medium {pageData.visible ? 'text-primary-text' : 'text-muted-foreground'}">
								{pageData.visible ? i18n.t('ADMIN_NEXT.YES') : i18n.t('ADMIN_NEXT.NO')}
							</dd>
						</div>
						{#if pageData.routable !== undefined}
							<div class="flex justify-between">
								<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.INFO_ROUTABLE')}</dt>
								<dd class="font-medium {pageData.routable ? 'text-foreground' : 'text-muted-foreground'}">
									{pageData.routable ? i18n.t('ADMIN_NEXT.YES') : i18n.t('ADMIN_NEXT.NO')}
								</dd>
							</div>
						{/if}

						<div class="my-1 border-t border-border"></div>

						<!-- Page details -->
						<div class="flex justify-between">
							<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.INFO_ROUTE')}</dt>
							<dd class="max-w-[140px] truncate font-medium text-foreground" title={pageData.route}>{pageData.route}</dd>
						</div>
						<div class="flex justify-between">
							<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.INFO_SLUG')}</dt>
							<dd class="font-medium text-foreground">{pageData.slug}</dd>
						</div>
						{#if pageData.folder}
							<div class="flex justify-between">
								<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.INFO_FOLDER')}</dt>
								<dd class="max-w-[140px] truncate font-mono text-[0.75rem] font-medium text-foreground" title={pageData.folder}>{pageData.folder}</dd>
							</div>
						{/if}
						<div class="flex justify-between">
							<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.HEADER_TEMPLATE')}</dt>
							<dd class="font-medium text-foreground">{pageData.template}</dd>
						</div>
						{#if contentLang.enabled}
							<div class="flex justify-between">
								<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.INFO_LANGUAGE')}</dt>
								<dd class="font-medium text-foreground">{effectiveLang?.toUpperCase()}{#if isFallback} <span class="text-amber-500 text-[0.6875rem]">{i18n.t('ADMIN_NEXT.PAGES.EDIT.FALLBACK')}</span>{/if}</dd>
							</div>
						{/if}
						{#if pageData.order}
							<div class="flex justify-between">
								<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.INFO_ORDER')}</dt>
								<dd class="font-medium text-foreground">{pageData.order}</dd>
							</div>
						{/if}

						<div class="my-1 border-t border-border"></div>

						<!-- Dates -->
						{#if pageData.date}
							<div class="flex justify-between">
								<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.INFO_DATE')}</dt>
								<dd class="font-medium text-foreground">{new Date(pageData.date).toLocaleDateString()}</dd>
							</div>
						{/if}
						<div class="flex justify-between">
							<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.HEADER_MODIFIED')}</dt>
							<dd class="font-medium text-foreground">{new Date(pageData.modified).toLocaleString()}</dd>
						</div>
						{#if pageData.header?.publish_date}
							{@const publishDate = new Date(pageData.header.publish_date as string)}
							<div class="flex justify-between">
								<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.EDIT.PUBLISH_ON')}</dt>
								<!-- Fall back to the raw stored value if it isn't parseable (e.g. legacy day-first d-m-Y — see admin2#134) rather than rendering "Invalid Date". -->
								<dd class="font-medium text-emerald-500">{isNaN(publishDate.getTime()) ? pageData.header.publish_date : publishDate.toLocaleString()}</dd>
							</div>
						{/if}
						{#if pageData.header?.unpublish_date}
							{@const unpublishDate = new Date(pageData.header.unpublish_date as string)}
							<div class="flex justify-between">
								<dt class="text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.EDIT.UNPUBLISH_ON')}</dt>
								<!-- Fall back to the raw stored value if it isn't parseable (e.g. legacy day-first d-m-Y — see admin2#134) rather than rendering "Invalid Date". -->
								<dd class="font-medium text-amber-500">{isNaN(unpublishDate.getTime()) ? pageData.header.unpublish_date : unpublishDate.toLocaleString()}</dd>
							</div>
						{/if}
					</dl>
					{/if}
				</div>

				<!-- Translations (shown when multilang enabled) -->
				{#if contentLang.enabled && (pageData.translated_languages || pageData.untranslated_languages)}
					<div class="rounded-lg border border-border bg-card p-4">
						<!-- Collapsible, remembered per device: a long card (translations on a
						     many-language site) otherwise pushes the rest of the sidebar out of reach. -->
						<h3 class="text-sm font-semibold text-foreground">
							<button
								type="button"
								class="flex w-full items-center justify-between gap-2 text-start"
								aria-expanded={!prefs.isEditorCardCollapsed('translations')}
								onclick={() => prefs.toggleEditorCard('translations')}
							>
								<span>{i18n.t('ADMIN_NEXT.LANG.TRANSLATIONS')}</span>
								<ChevronDown size={14} class="shrink-0 text-muted-foreground transition-transform {prefs.isEditorCardCollapsed('translations') ? 'rtl:rotate-90 -rotate-90' : ''}" />
							</button>
						</h3>
						{#if !prefs.isEditorCardCollapsed('translations')}
						<div class="mt-3 space-y-1.5">
							{#if pageData.translated_languages}
								{#each Object.keys(pageData.translated_languages) as lang}
									<button
										class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[0.8125rem] transition-colors
											{lang === contentLang.activeLang ? 'bg-accent font-medium text-accent-foreground' : 'text-foreground hover:bg-accent/50'}"
										onclick={() => handleLanguageSwitch(lang)}
									>
										<span class="inline-flex h-5 shrink-0 items-center justify-center whitespace-nowrap rounded px-[2px] text-[0.625rem] font-bold uppercase
											{lang === contentLang.activeLang ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}"
										>{lang}</span>
										{contentLang.getLanguageName(lang)}
										{#if lang === contentLang.activeLang}
											<span class="ms-auto text-[0.625rem] text-muted-foreground">current</span>
										{/if}
									</button>
								{/each}
							{/if}
							{#if !readOnly && pageData.untranslated_languages && pageData.untranslated_languages.length > 0}
								<div class="my-1 border-t border-border"></div>
								<p class="px-2 text-[0.6875rem] text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.EDIT.NOT_TRANSLATED')}</p>
								{#each pageData.untranslated_languages as lang}
									<button
										class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[0.8125rem] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
										onclick={() => handleSaveAsTranslation(lang)}
									>
										<span class="inline-flex h-5 shrink-0 items-center justify-center whitespace-nowrap rounded bg-muted/50 px-[2px] text-[0.625rem] font-bold uppercase text-muted-foreground/50"
										>{lang}</span>
										<span class="italic">{i18n.t('ADMIN_NEXT.PAGES.EDIT.CREATE_LANGUAGE', { language: contentLang.getLanguageName(lang) })}</span>
									</button>
								{/each}
							{/if}
							{#if !readOnly && !contentLang.isDefault && pageData.translated_languages && Object.keys(pageData.translated_languages).length > 1}
								<div class="my-1 border-t border-border"></div>
								<p class="px-2 text-[0.6875rem] text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.EDIT.RESET_CONTENT_FROM')}</p>
								{#each Object.keys(pageData.translated_languages).filter(l => l !== contentLang.activeLang) as lang}
									<button
										class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[0.8125rem] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
										onclick={() => handleSyncFrom(lang)}
									>
										<span class="inline-flex h-5 shrink-0 items-center justify-center whitespace-nowrap rounded bg-amber-500/15 px-[2px] text-[0.625rem] font-bold uppercase text-amber-600 dark:text-amber-400"
										>{lang}</span>
										{i18n.t('ADMIN_NEXT.PAGES.EDIT.RESET_FROM', { language: contentLang.getLanguageName(lang) })}
									</button>
								{/each}
							{/if}
							{#if visibleTranslationActions.length > 0}
								<!-- Plugin actions (window.__GRAV_TRANSLATION_ACTIONS) -->
								<div class="my-1 border-t border-border"></div>
								{#each visibleTranslationActions as action (action.id)}
									<button
										class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[0.8125rem] text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
										title={action.title ?? action.label}
										data-translation-action={action.id}
										onclick={() => runTranslationAction(action)}
									>
										<span class="inline-flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true"><i class="{faIconClass(action.icon || 'fa-language')} text-[0.75rem]"></i></span>
										{action.label}
									</button>
								{/each}
							{/if}
						</div>
						{/if}
					</div>
				{/if}

				<!-- Page Media (shown when no blueprint provides a pagemedia field, not in expert mode) -->
				{#if !blueprint && prefs.editorMode !== 'expert'}
					<div class="rounded-lg border border-border bg-card p-4">
						<PageMedia {route} onMediaChange={updatePageMedia} externalItems={pageMediaItems} pageReadonly={mediaReadOnly} contentReadonly={readOnly} />
					</div>
				{/if}
				</div>
			</div>
			{/if}
		</div>
	{/if}
	</div>
</div>

<ConfirmModal
	open={confirmDeleteOpen}
	title={deleteText.title}
	message={deleteText.message}
	confirmLabel={i18n.t('ADMIN_NEXT.DELETE')}
	variant="destructive"
	onconfirm={confirmDeletePage}
	oncancel={() => { confirmDeleteOpen = false; }}
/>

<UnsavedChangesModal {guard} />

<ConfirmModal
	open={confirmSyncOpen}
	title={i18n.t('ADMIN_NEXT.PAGES.EDIT.RESET_TRANSLATION')}
	message={i18n.t('ADMIN_NEXT.PAGES.EDIT.RESET_TRANSLATION_CONFIRM', {
		target: contentLang.getLanguageName(contentLang.activeLang),
		source: contentLang.getLanguageName(pendingSyncSource),
	})}
	confirmLabel={i18n.t('ADMIN_NEXT.PAGES.EDIT.RESET')}
	variant="destructive"
	onconfirm={confirmSync}
	oncancel={() => { confirmSyncOpen = false; }}
/>

<ConfirmModal
	open={confirmLangSwitchOpen}
	title={i18n.t('ADMIN_NEXT.UNSAVED_CHANGES')}
	message={i18n.t('ADMIN_NEXT.UNSAVED_CHANGES_DIALOG.SWITCH_LANGUAGE_MESSAGE')}
	confirmLabel={i18n.t('ADMIN_NEXT.UNSAVED_CHANGES_DIALOG.SWITCH_LANGUAGE')}
	onconfirm={() => { confirmLangSwitchOpen = false; doLanguageSwitch(pendingLangSwitch); }}
	oncancel={() => { confirmLangSwitchOpen = false; }}
/>

<!-- Frontend Preview Modal -->
{#if showFrontendPreview && frontendPreviewUrl}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/80 p-4 backdrop-blur-sm sm:p-6"
		onclick={(e) => { if (e.target === e.currentTarget) showFrontendPreview = false; }}
	>
		<div class="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
			<!-- Header -->
			<div class="flex shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
				<div class="flex min-w-0 flex-1 items-center gap-3">
					<h2 class="shrink-0 text-sm font-semibold text-foreground">{i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_PREVIEW')}</h2>
					<span class="min-w-0 truncate text-xs text-muted-foreground">{frontendPreviewDisplayUrl}</span>
					{#if previewIsHostPage}
						<!-- A module has no page of its own, so the preview loads the page
						     it lives in. Say so, since the URL above is not the page being
						     edited (admin2#170). -->
						<span class="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground">
							{i18n.t('ADMIN_NEXT.PAGES.EDIT.PREVIEW_SHOWING_HOST_PAGE')}
						</span>
					{/if}
				</div>
				<div class="flex shrink-0 items-center gap-2">
					<a
						href={frontendPreviewUrl}
						target="_blank"
						rel="noopener"
						class="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-[0.75rem] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<ExternalLink size={13} />
						{i18n.t('ADMIN_NEXT.PAGES.EDIT.OPEN_IN_NEW_TAB')}
					</a>
					<button
						class="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
						onclick={() => showFrontendPreview = false}
					>
						<X size={16} />
					</button>
				</div>
			</div>

			<!-- The page runs its scripts but stays apart from the admin: without
			     allow-same-origin it can't reach this window, its storage or the
			     API. The API plugin gives the page its fonts and storage back. -->
			<div class="flex-1 bg-white">
				<iframe
					src={frontendPreviewUrl}
					title={i18n.t('ADMIN_NEXT.PAGES.EDIT.PAGE_PREVIEW')}
					class="h-full w-full border-0"
					sandbox="allow-scripts allow-forms"
				></iframe>
			</div>
		</div>
	</div>
{/if}

{#if showNavigator && pageData}
	<PageNavigator route={route} hasChildren={pageData.has_children} />
{/if}
