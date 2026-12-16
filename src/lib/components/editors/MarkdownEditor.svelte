<script module lang="ts">
	// Which markdown editor should consume a globally-broadcast insert
	// (`grav:editor:insert-content`, dispatched by e.g. the Page Media panel's
	// insert button). Without routing, EVERY mounted editor reacts to that window
	// event, so on a page with more than one markdown field (the main content plus
	// a `description` field, say) the same image is inserted into all of them.
	//
	// The target is resolved dynamically in this priority order:
	//   1. the last-focused editor (what the user was just typing in),
	//   2. the editor marked `primary` (the page's main content editor),
	//   3. the first still-mounted editor as a last resort.
	// Each candidate is checked against `liveEditorIds`, so an id left over from
	// an unmounted editor is simply skipped — no manual handoff needed.
	let activeEditorId = 0;
	let primaryEditorId = 0;
	let editorIdCounter = 0;
	const liveEditorIds = new Set<number>();

	function resolveInsertTargetId(): number {
		if (activeEditorId && liveEditorIds.has(activeEditorId)) return activeEditorId;
		if (primaryEditorId && liveEditorIds.has(primaryEditorId)) return primaryEditorId;
		return liveEditorIds.values().next().value ?? 0;
	}
</script>

<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { faIconClass } from '$lib/utils/fa-icon';
	import { onMount, getContext, untrack } from 'svelte';
	import { externalValue, syncExternalValue } from './external-value.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { prefs } from '$lib/stores/preferences.svelte';
	import { mdDestination } from '$lib/api/endpoints/media';
	import { uploadPastedImages } from '$lib/utils/paste-upload';
	import { pasteImageFiles } from '$lib/utils/paste-image-files';
	import { focusOnDeadZoneClick } from './dead-zone';
	import {
		EditorView, keymap, placeholder as cmPlaceholder, drawSelection,
		Decoration, MatchDecorator, ViewPlugin,
		type DecorationSet, type KeyBinding, type ViewUpdate
	} from '@codemirror/view';
	import { Compartment, EditorState, type Extension } from '@codemirror/state';
	import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
	import { languages } from '@codemirror/language-data';
	import {
		defaultKeymap, history, historyKeymap,
		indentWithTab, undo, redo
	} from '@codemirror/commands';
	import * as Y from 'yjs';
	import {
		syntaxHighlighting, defaultHighlightStyle, HighlightStyle,
		indentOnInput, bracketMatching, syntaxTree
	} from '@codemirror/language';
	import { tags } from '@lezer/highlight';
	import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
	import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
	import { oneDark } from '@codemirror/theme-one-dark';
	import { cn } from '$lib/utils';
	import { Separator } from '$lib/components/ui/separator';
	import {
		Bold, Italic, Strikethrough, Code, Heading1, Heading2, Heading3,
		List, ListOrdered, Quote, Minus, Link, Image, Undo2, Redo2, WrapText,
		Eye, PenLine
	} from 'lucide-svelte';
	import { renderMarkdown, sanitizeHtml } from '$lib/utils/markdown';
	import { modals } from '$lib/stores/modals.svelte';
	import { getEditorButtons, type EditorToolbarButton } from '$lib/api/endpoints/editorButtons';
	import { getEditorDecorations } from '$lib/api/endpoints/editorDecorations';
	import { compileHighlights, type CompiledHighlight } from './highlights';
	import {
		insertTarget,
		selectionAfterInsert,
		type EditorContext,
		type PluginInsertResult,
	} from '$lib/utils/editor-plugin-insert';
	import { ensureKeymapLoaded, keymapExtension } from './keymap';
	import { editorPhrases } from './phrases';
	import ImageInsertModal from './ImageInsertModal.svelte';
	import type { PageMediaContext } from '$lib/components/media/types';

	import type { Awareness } from 'y-protocols/awareness';
	import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';

	interface Props {
		value?: string;
		onchange?: (value: string) => void;
		placeholder?: string;
		minHeight?: string;
		maxHeight?: string;
		class?: string;
		disabled?: boolean;
		readonly?: boolean;
		/**
		 * Optional collaborative editing context. When `yText` is set,
		 * the editor binds CodeMirror to that Y.Text via y-codemirror.next's
		 * yCollab plugin — value/onchange become advisory (the Y.Text is
		 * the source of truth) and the external-value reconcile $effect
		 * is suppressed because yCollab handles inbound remote ops.
		 */
		yText?: Y.Text | null;
		yAwareness?: Awareness | null;
		/**
		 * Show plugin-contributed toolbar buttons (e.g. the YouTube insert
		 * button). Defaults on. Set false for compact/auxiliary markdown fields
		 * where plugin buttons would be noise.
		 */
		pluginButtons?: boolean;
		/**
		 * Marks this as the page's main content editor. When nothing is focused,
		 * a globally-broadcast insert (Page Media, AI chat, …) is routed here
		 * rather than to whichever markdown field happened to mount first. Only
		 * the main content editor should set this; auxiliary fields leave it off.
		 */
		primary?: boolean;
	}

	let {
		value = '',
		onchange,
		placeholder = '',
		minHeight = '300px',
		maxHeight = '',
		class: className,
		disabled = false,
		readonly: isReadonly = false,
		yText = null,
		yAwareness = null,
		pluginButtons = true,
		primary = false,
	}: Props = $props();

	let showPreview = $state(false);

	// Editor geometry (admin2#37). An explicit `maxHeight` prop always wins;
	// otherwise the user's `editorFixedHeight` preference applies (0 = auto-grow).
	// A fixed height caps the editor and lets CodeMirror's scroller handle
	// overflow internally, which keeps the toolbar in view on its own. Sticky
	// only matters in auto-grow mode, where the toolbar would otherwise scroll
	// off with the page.
	const effectiveMaxHeight = $derived(
		maxHeight || (prefs.editorFixedHeight > 0 ? `${prefs.editorFixedHeight}px` : ''),
	);
	const stickyToolbar = $derived(prefs.editorStickyToolbar && !effectiveMaxHeight);

	// Resolve image paths for preview: page-relative, media://, image://
	const getRoute = getContext<(() => string) | undefined>('pageRoute');

	// Live page media (set by the page editor). Absent in contexts without page
	// media (flex objects, config) — the image picker then shows only URL entry.
	const mediaCtx = getContext<PageMediaContext | undefined>('pageMediaItems');

	function resolveImagePaths(md: string): string {
		const serverUrl = auth.serverUrl || '';
		const pageRoute = getRoute?.() || '';
		// Build the page media base path (e.g. /user/pages/01.home/)
		const cleanRoute = pageRoute.startsWith('/') ? pageRoute.slice(1) : pageRoute;

		return md.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt, rawSrc) => {
			// Unwrap a CommonMark `<My image.jpg>` destination before resolving;
			// re-wrap on the way out so `marked` accepts the space in the preview.
			const src = rawSrc.startsWith('<') && rawSrc.endsWith('>') ? rawSrc.slice(1, -1) : rawSrc;
			let resolved = src;

			if (src.startsWith('media://')) {
				// media:// → /user/media/
				resolved = `${serverUrl}/user/media/${src.slice(8)}`;
			} else if (src.startsWith('image://')) {
				// image:// → /user/images/
				resolved = `${serverUrl}/user/images/${src.slice(8)}`;
			} else if (src.startsWith('user://')) {
				// user:// → /user/
				resolved = `${serverUrl}/user/${src.slice(7)}`;
			} else if (src.startsWith('theme://')) {
				// theme:// → skip, can't resolve easily
				resolved = src;
			} else if (!src.startsWith('http') && !src.startsWith('/') && !src.startsWith('data:')) {
				// Relative path → page media, resolve via the frontend page route
				if (pageRoute) {
					resolved = `${serverUrl}${pageRoute}/${src}`;
				}
			}

			return `![${alt}](${mdDestination(resolved)})`;
		});
	}

	const previewHtml = $derived(showPreview ? renderMarkdown(resolveImagePaths(value || '')) : '');

	let editorContainer: HTMLDivElement;
	let toolbarEl: HTMLDivElement | undefined;
	let view: EditorView | undefined;
	let isDark = $state(false);

	// Unique id so the shared active-editor tracking (see module script) can route
	// a globally-broadcast insert to just this editor when it is the focused one.
	const editorId = ++editorIdCounter;
	// Y.UndoManager attached to the shared Y.Text when collab is active.
	// Held here so toolbar undo/redo can drive it directly. Recreated each
	// time the editor view is rebuilt (e.g. dark-mode toggle).
	let yUndoManager: Y.UndoManager | null = null;

	// Detect dark mode
	function checkDarkMode() {
		isDark = document.documentElement.classList.contains('dark');
	}

	// shadcn-themed CodeMirror theme
	// The typeface, size and line length come from monoFontTheme / proseFontTheme
	// below, picked by the `editorFont` preference (admin2#243).
	const shadcnLightTheme = EditorView.theme({
		'&': {
			color: 'hsl(240 10% 3.9%)',
		},
		'.cm-content': {
			caretColor: 'hsl(221 83% 53%)',
			padding: '12px 0',
			lineHeight: '1.6',
			color: 'hsl(240 10% 3.9%)',
		},
		'.cm-cursor': {
			borderLeftColor: 'hsl(221 83% 53%)',
			borderLeftWidth: '2px',
		},
		'&.cm-focused .cm-cursor': {
			borderLeftColor: 'hsl(221 83% 53%)',
		},
		'.cm-scroller': {
			overflow: 'auto',
		},
		'.cm-gutters': {
			backgroundColor: 'transparent',
			borderRight: 'none',
			color: 'hsl(240 3.8% 46.1%)',
			paddingRight: '8px',
		},
		'.cm-activeLineGutter': {
			backgroundColor: 'transparent',
			color: 'hsl(240 10% 3.9%)',
		},
		'.cm-activeLine': {
			backgroundColor: 'hsl(240 4.8% 95.9% / 0.5)',
		},
		'.cm-selectionBackground': {
			backgroundColor: 'hsl(221 83% 53% / 0.15) !important',
		},
		'&.cm-focused .cm-selectionBackground': {
			backgroundColor: 'hsl(221 83% 53% / 0.2) !important',
		},
		'.cm-line': {
			padding: '0 16px',
		},
		'.cm-foldPlaceholder': {
			backgroundColor: 'hsl(240 4.8% 95.9%)',
			border: '1px solid hsl(240 5.9% 90%)',
			color: 'hsl(240 3.8% 46.1%)',
			borderRadius: '4px',
			padding: '0 6px',
		},
		'.cm-tooltip': {
			backgroundColor: 'hsl(0 0% 100%)',
			border: '1px solid hsl(240 5.9% 90%)',
			borderRadius: '6px',
			boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
		},
	});

	const shadcnDarkTheme = EditorView.theme({
		'.cm-content': {
			caretColor: 'hsl(217 91% 60%)',
			padding: '12px 0',
			lineHeight: '1.6',
		},
		'.cm-cursor': {
			borderLeftColor: 'hsl(217 91% 60%)',
			borderLeftWidth: '2px',
		},
		'&.cm-focused .cm-cursor': {
			borderLeftColor: 'hsl(217 91% 60%)',
		},
		'.cm-scroller': {
			overflow: 'auto',
		},
		'.cm-gutters': {
			backgroundColor: 'transparent',
			borderRight: 'none',
			color: 'var(--muted-foreground)',
			paddingRight: '8px',
		},
		'.cm-activeLineGutter': {
			backgroundColor: 'transparent',
			color: 'var(--foreground)',
		},
		'.cm-activeLine': {
			backgroundColor: 'color-mix(in srgb, var(--muted) 50%, transparent)',
		},
		'.cm-selectionBackground': {
			backgroundColor: 'hsl(217 91% 60% / 0.2) !important',
		},
		'&.cm-focused .cm-selectionBackground': {
			backgroundColor: 'hsl(217 91% 60% / 0.25) !important',
		},
		'.cm-line': {
			padding: '0 16px',
		},
		'.cm-foldPlaceholder': {
			backgroundColor: 'var(--muted)',
			border: '1px solid var(--muted)',
			color: 'var(--muted-foreground)',
			borderRadius: '4px',
			padding: '0 6px',
		},
		'.cm-tooltip': {
			backgroundColor: 'var(--popover)',
			border: '1px solid var(--border)',
			borderRadius: '6px',
			boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.3)',
		},
	});

	// Markdown syntax highlighting that matches shadcn aesthetic
	const markdownHighlighting = syntaxHighlighting(defaultHighlightStyle, { fallback: true });

	const MONO_FONT = 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

	// Editor typeface (admin2#243), from the `editorFont` preference. Monospace
	// is the default. Prose is for sites whose editors write body text rather
	// than code: the admin's own sans font at a reading size, roomier lines and
	// a line length of about 72 characters, centred in the editor. The scoped
	// `.markdown-editor-prose` rule below sets the font on `.cm-scroller`, which
	// CodeMirror's base theme otherwise pins to monospace.
	const monoFontTheme = EditorView.theme({
		'&': { fontSize: '14px', fontFamily: MONO_FONT },
	});
	const proseFontTheme = EditorView.theme({
		'&': { fontSize: '1rem', fontFamily: 'var(--font-sans, ui-sans-serif, system-ui, sans-serif)' },
		'.cm-content': { lineHeight: '1.75', maxWidth: '72ch', marginInline: 'auto', padding: '16px 0' },
	});
	// Prose, full width: the same type, using the whole width of the editor.
	const proseWideFontTheme = EditorView.theme({
		'&': { fontSize: '1rem', fontFamily: 'var(--font-sans, ui-sans-serif, system-ui, sans-serif)' },
		'.cm-content': { lineHeight: '1.75', padding: '16px 0' },
	});
	// Inline code and fenced code stay monospace in prose mode. Any highlighter
	// that isn't a fallback switches the fallback one off, so in light mode
	// (where defaultHighlightStyle is the fallback) it is added again as a
	// regular highlighter; in dark mode oneDark brings its own.
	const proseCodeHighlighting = syntaxHighlighting(
		HighlightStyle.define([{ tag: tags.monospace, fontFamily: MONO_FONT, fontSize: '0.9em' }]),
	);
	const defaultHighlighting = syntaxHighlighting(defaultHighlightStyle);

	// Plugin text highlights (admin2#243): one MatchDecorator view plugin per
	// highlight from `GET /editor/decorations`, held in a compartment. The
	// fetch is async and getExtensions() is not, so the editor starts with
	// whatever is already loaded and the compartment is reconfigured when the
	// list arrives. `highlightExtensions` keeps the built plugins so a full
	// rebuild (theme, keymap, font or language change) carries them over.
	const highlightCompartment = new Compartment();
	let highlightExtensions: Extension[] = [];

	function highlightPlugin(h: CompiledHighlight): Extension {
		const decorator = new MatchDecorator({
			regexp: h.regexp,
			decoration: Decoration.mark({ class: h.className }),
		});
		return ViewPlugin.fromClass(
			class {
				decorations: DecorationSet;
				constructor(v: EditorView) {
					this.decorations = decorator.createDeco(v);
				}
				update(update: ViewUpdate) {
					this.decorations = decorator.updateDeco(update, this.decorations);
				}
			},
			{ decorations: (p) => p.decorations },
		);
	}

	function applyHighlights(list: CompiledHighlight[]) {
		highlightExtensions = list.map(highlightPlugin);
		view?.dispatch({ effects: highlightCompartment.reconfigure(highlightExtensions) });
	}

	function getExtensions(dark: boolean): Extension[] {
		// Reset; populated below if collab is active.
		yUndoManager = null;

		// In collab mode the Y.UndoManager (scoped to local origin) replaces
		// CodeMirror's built-in history. Without this swap, Cmd-Z would walk
		// CM's transaction stack and undo remote peers' edits.
		const historyExt: Extension[] = yText ? [] : [history()];
		const undoKeymap = yText ? yUndoManagerKeymap : historyKeymap;

		const extensions: Extension[] = [
			// Optional vim keybindings (admin2#95) — MUST be first so it
			// intercepts keys ahead of the default keymap. Empty unless the
			// user's `editorKeymap` preference is 'vim' and its chunk has loaded.
			keymapExtension(prefs.editorKeymap),
			// CodeMirror's own text (search panel, announcements) in the admin language
			editorPhrases(),
			// Base
			...historyExt,
			drawSelection(),
			indentOnInput(),
			bracketMatching(),
			closeBrackets(),
			highlightSelectionMatches(),

			// Markdown language with fenced code block support
			markdown({ base: markdownLanguage, codeLanguages: languages }),

			// Syntax highlighting
			markdownHighlighting,

			// Theme — oneDark for dark, default highlight for light
			dark ? shadcnDarkTheme : shadcnLightTheme,
			dark ? oneDark : [],

			// Typeface (admin2#243)
			prefs.editorFont === 'mono'
				? monoFontTheme
				: [
						prefs.editorFont === 'prose-wide' ? proseWideFontTheme : proseFontTheme,
						proseCodeHighlighting,
						dark ? [] : defaultHighlighting,
					],

			// Plugin text highlights (admin2#243)
			highlightCompartment.of(highlightExtensions),

			// Toolbar shortcuts (admin2#163). Placed BEFORE the base keymap so
			// `Mod-i` reaches Italic instead of defaultKeymap's `selectParentSyntax`
			// — the same array-order precedence the vim keymap above relies on.
			// The bindings are derived from the `shortcut` strings the tooltips
			// already display, so a tooltip can never advertise a key that isn't
			// actually bound.
			keymap.of(toolbarKeymap()),

			// Keymaps
			keymap.of([
				...closeBracketsKeymap,
				...defaultKeymap,
				...searchKeymap,
				...undoKeymap,
				indentWithTab,
			]),

			// Update handler
			EditorView.updateListener.of((update: ViewUpdate) => {
				// A value the parent just gave us is not an edit to report back.
				if (update.docChanged && !update.transactions.some((tr) => tr.annotation(externalValue))) {
					onchange?.(update.state.doc.toString());
				}
				// Keep the spot each pending image upload will land at in step with
				// edits made while it uploads (typing, a collaborator's change).
				if (update.docChanged) {
					for (const slot of pendingImageSlots) slot.pos = update.changes.mapPos(slot.pos);
				}
				// Remember the last-focused editor so a globally-broadcast insert
				// (Page Media, etc.) lands only here and not in every markdown field.
				if (update.focusChanged && update.view.hasFocus) {
					activeEditorId = editorId;
				}
			}),

			// The sticky toolbar (auto-grow mode) covers the top of the page's
			// scroll area once it pins. Report its bottom edge so scrolling a
			// search match or the cursor into view lands below it rather than
			// behind it (getgrav/grav-plugin-admin#2525).
			EditorView.coveredMargins.of(() =>
				stickyToolbar && toolbarEl ? { top: toolbarEl.getBoundingClientRect().bottom, elt: toolbarEl } : null,
			),

			// Line wrapping
			EditorView.lineWrapping,

			// Spell checking (admin2#169). CodeMirror 6 stamps
			// spellcheck="false" onto the contentDOM of every editor it creates
			// (@codemirror/view, `updateAttrs`) — the right default for a code
			// editor and the wrong one here, because this is the prose surface
			// people write their page content in. Only `spellcheck` is flipped:
			// `autocorrect` and `writingsuggestions` stay off, since both
			// rewrite text behind CodeMirror's back and would fight the
			// markdown syntax people are typing on purpose. The code and YAML
			// editors (CodeEditor, TextareaField, MultilevelField) keep
			// CodeMirror's default.
			EditorView.contentAttributes.of({ spellcheck: 'true' }),

			// Editable state
			EditorView.editable.of(!disabled && !isReadonly),
			EditorState.readOnly.of(isReadonly),
		];

		if (placeholder) {
			extensions.push(cmPlaceholder(placeholder));
		}

		// Drop handler: media panel drag-out (text/plain with markdown) or file drops
		extensions.push(
			EditorView.domEventHandlers({
				dragover(event: DragEvent) {
					// Accept drops from media panel and files
					if (event.dataTransfer?.types.includes('application/x-grav-media') ||
						event.dataTransfer?.types.includes('Files')) {
						event.preventDefault();
						event.dataTransfer.dropEffect = 'copy';
						return true;
					}
					return false;
				},
				dragenter(event: DragEvent) {
					if (event.dataTransfer?.types.includes('application/x-grav-media') ||
						event.dataTransfer?.types.includes('Files')) {
						event.preventDefault();
						return true;
					}
					return false;
				},
				drop(event: DragEvent) {
					// Check for media panel drag-out (carries markdown text)
					const mdText = event.dataTransfer?.getData('application/x-grav-media')
						? event.dataTransfer?.getData('text/plain')
						: null;

					if (mdText) {
						event.preventDefault();
						const pos = view?.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view?.state.doc.length ?? 0;
						view?.dispatch({
							changes: { from: pos, insert: mdText },
						});
						return true;
					}

					// Image files: upload them to the page media, then insert a
					// reference to each (grav-premium-issues#628). Not when there is
					// text to paste with them, like cells from Excel (#642).
					const imageFiles = pasteImageFiles(event.dataTransfer);
					if (imageFiles.length === 0) return false;

					event.preventDefault();
					if (disabled || isReadonly) return true;

					const pos = view?.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view?.state.doc.length ?? 0;
					void insertUploadedImages(imageFiles, pos);
					return true;
				},
				paste(event: ClipboardEvent) {
					// Excel, Word and LibreOffice put a picture next to the text
					// they copy; the text wins (grav-premium-issues#642).
					const imageFiles = pasteImageFiles(event.clipboardData);
					if (imageFiles.length === 0) return false;

					event.preventDefault();
					if (disabled || isReadonly) return true;

					void insertUploadedImages(imageFiles, view?.state.selection.main.head ?? 0);
					return true;
				},
			})
		);

		// Collaborative editing (Phase 6). When the page editor passes a
		// shared Y.Text, attach y-codemirror.next's yCollab plugin which
		// applies remote ops as ChangeSets on this CM view and writes
		// local edits back to the Y.Text. Awareness powers live cursors.
		// The explicit Y.UndoManager scopes undo to local edits (yCollab's
		// view plugin registers its sync origin as a tracked origin), so
		// Cmd-Z and the toolbar button never roll back peer keystrokes.
		if (yText) {
			yUndoManager = new Y.UndoManager(yText);
			extensions.push(yCollab(yText, yAwareness ?? null, { undoManager: yUndoManager }));
		}

		return extensions;
	}

	// Pending pasted/dropped image uploads: where each one's markdown goes once
	// it is in the page media. The update listener maps `pos` through every
	// edit made meanwhile, so the image lands where it was pasted.
	let pendingImageSlots: Array<{ pos: number }> = [];

	async function insertUploadedImages(files: File[], pos: number) {
		const slot = { pos };
		pendingImageSlots.push(slot);
		try {
			const images = await uploadPastedImages(files);
			if (images.length === 0 || !view) return;
			const text = images.map((img) => img.markdown).join('\n');
			const at = Math.min(slot.pos, view.state.doc.length);
			const sel = view.state.selection.main;
			// Leave the cursor after the image when it is still where the paste was.
			const cursorHere = sel.empty && sel.head === at;
			view.dispatch({
				changes: { from: at, insert: text },
				...(cursorHere ? { selection: { anchor: at + text.length } } : {}),
			});
		} finally {
			pendingImageSlots = pendingImageSlots.filter((s) => s !== slot);
		}
	}

	// Clicks that land in the editor box but outside CodeMirror's contentDOM
	// still focus the editor and place the cursor, so no part of the box is
	// dead (admin2#61). The rules live in ./dead-zone.ts, shared with CodeEditor.
	function focusFromDeadZone(e: MouseEvent) {
		if (disabled) return;
		focusOnDeadZoneClick(e, view, editorContainer);
	}

	function createEditor() {
		if (!editorContainer) return;

		view = new EditorView({
			state: EditorState.create({
				doc: value ?? '',
				extensions: getExtensions(isDark),
			}),
			parent: editorContainer,
		});

		// Expose the EditorView on its root DOM element so external scripts
		// (e.g. ai-translate's admin-next widget) can read/write the content
		// without going through Svelte. Writing via view.dispatch() fires the
		// updateListener which propagates back to onchange.
		(view.dom as unknown as { __cmView?: EditorView }).__cmView = view;
	}

	// Which Lezer inline node each wrap marker produces. The editor is configured
	// with `markdownLanguage` (CommonMark + GFM), so Strikethrough is parsed too.
	// Used to spot an existing mark around the selection so a second click removes
	// it instead of nesting another pair (admin2#161).
	const inlineNodes: Record<string, { node: string; mark: string }> = {
		'**': { node: 'StrongEmphasis', mark: 'EmphasisMark' },
		'_': { node: 'Emphasis', mark: 'EmphasisMark' },
		'~~': { node: 'Strikethrough', mark: 'StrikethroughMark' },
		'`': { node: 'InlineCode', mark: 'CodeMark' },
	};

	// Nearest ancestor of the given node type that fully contains [from, to).
	function enclosingInlineNode(name: string, from: number, to: number) {
		if (!view) return null;
		let node = syntaxTree(view.state).resolveInner(from, 1);
		for (;;) {
			if (node.name === name && node.from <= from && node.to >= to) return node;
			const parent = node.parent;
			if (!parent) return null;
			node = parent;
		}
	}

	// Toolbar actions — toggle the inline markdown syntax around the selection.
	function wrapSelection(before: string, after?: string) {
		if (!view) return;
		const { state } = view;
		const { from, to } = state.selection.main;
		const selected = state.sliceDoc(from, to);
		const suffix = after ?? before;

		// 1. The markers are inside the selection ("**hello**" selected) — strip them.
		if (
			selected.length >= before.length + suffix.length &&
			selected.startsWith(before) && selected.endsWith(suffix)
		) {
			const inner = selected.slice(before.length, selected.length - suffix.length);
			view.dispatch({
				changes: { from, to, insert: inner },
				selection: { anchor: from, head: from + inner.length },
			});
			view.focus();
			return;
		}

		// 2. The selection sits inside an existing mark — drop that mark's delimiters.
		//    The syntax tree is consulted rather than just the characters either side
		//    so nesting unwraps the right layer: on `***hi***` Italic removes one `*`
		//    per side and leaves the bold alone, and `*hi*` is recognised by the
		//    Italic button even though the button itself writes `_`.
		const target = inlineNodes[before];
		if (target) {
			const node = enclosingInlineNode(target.node, from, to);
			const marks = node?.getChildren(target.mark) ?? [];
			if (marks.length === 2) {
				const markLength = marks[0].to - marks[0].from;
				view.dispatch({
					changes: [
						{ from: marks[0].from, to: marks[0].to, insert: '' },
						{ from: marks[1].from, to: marks[1].to, insert: '' },
					],
					selection: { anchor: marks[0].from, head: marks[1].from - markLength },
				});
				view.focus();
				return;
			}
		}

		// 3. Fall back to the characters either side of the selection. Covers a spot
		//    the incremental parser hasn't reached yet, and markers that were typed
		//    by hand and not re-parsed.
		if (
			from >= before.length &&
			state.sliceDoc(from - before.length, from) === before &&
			state.sliceDoc(to, to + suffix.length) === suffix
		) {
			view.dispatch({
				changes: [
					{ from: from - before.length, to: from, insert: '' },
					{ from: to, to: to + suffix.length, insert: '' },
				],
				selection: {
					anchor: from - before.length,
					head: from - before.length + selected.length,
				},
			});
			view.focus();
			return;
		}

		// 4. Nothing to remove — wrap.
		view.dispatch({
			changes: { from, to, insert: `${before}${selected}${suffix}` },
			selection: { anchor: from + before.length, head: from + before.length + selected.length },
		});
		view.focus();
	}

	// Line-prefix actions (lists, blockquote). Applies to EVERY line the selection
	// touches, so marking up a block of existing text takes one click (admin2#162).
	// Headings deliberately stay single-line — they have their own insertHeading()
	// below and are untouched by this.
	//
	// `prefix` is a function for ordered lists so the numbering runs 1. 2. 3.
	// rather than repeating `1.`; `pattern` matches whatever already counts as
	// this prefix, so `* item` and `3. item` are recognised as well as what we
	// write ourselves.
	function insertAtLineStart(prefix: string | ((index: number) => string), pattern?: RegExp) {
		if (!view) return;
		const { doc } = view.state;
		const { from, to } = view.state.selection.main;
		const firstLine = doc.lineAt(from);
		let lastLine = doc.lineAt(to);

		// A selection dragged to the start of the following line (what triple-click
		// and shift-down give you) shouldn't mark up that empty trailing line.
		if (lastLine.number > firstLine.number && to === lastLine.from) {
			lastLine = doc.line(lastLine.number - 1);
		}

		const lines = Array.from(
			{ length: lastLine.number - firstLine.number + 1 },
			(_, i) => doc.line(firstLine.number + i),
		);

		const existingLength = (text: string) => {
			if (pattern) return text.match(pattern)?.[0].length ?? 0;
			return text.startsWith(prefix as string) ? (prefix as string).length : 0;
		};

		// Toggle off only when EVERY line already carries the prefix, so a partly
		// marked-up selection completes rather than clears.
		const allPrefixed = lines.every((line) => existingLength(line.text) > 0);

		view.dispatch({
			changes: lines.map((line, index) => ({
				from: line.from,
				to: line.from + existingLength(line.text),
				insert: allPrefixed ? '' : typeof prefix === 'function' ? prefix(index) : prefix,
			})),
		});
		view.focus();
	}

	function insertHeading(level: number) {
		if (!view) return;
		const { from } = view.state.selection.main;
		const line = view.state.doc.lineAt(from);
		const lineText = line.text;

		// Remove existing heading prefix
		const headingMatch = lineText.match(/^(#{1,6})\s/);
		const prefix = '#'.repeat(level) + ' ';

		if (headingMatch) {
			const oldPrefix = headingMatch[0];
			if (oldPrefix === prefix) {
				// Same level — remove heading
				view.dispatch({
					changes: { from: line.from, to: line.from + oldPrefix.length, insert: '' },
				});
			} else {
				// Different level — replace
				view.dispatch({
					changes: { from: line.from, to: line.from + oldPrefix.length, insert: prefix },
				});
			}
		} else {
			view.dispatch({
				changes: { from: line.from, insert: prefix },
			});
		}
		view.focus();
	}

	function insertLink() {
		if (!view) return;
		const { from, to } = view.state.selection.main;
		const selected = view.state.sliceDoc(from, to);

		if (selected) {
			// Wrap selection as link text
			const insert = `[${selected}](url)`;
			view.dispatch({
				changes: { from, to, insert },
				selection: { anchor: from + selected.length + 3, head: from + selected.length + 6 },
			});
		} else {
			// The placeholder text is selected so typing replaces it.
			const text = i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.LINK_TEXT');
			view.dispatch({
				changes: { from, insert: `[${text}](url)` },
				selection: { anchor: from + 1, head: from + 1 + text.length },
			});
		}
		view.focus();
	}

	// Image toolbar button: open a picker (page media thumbnails + manual URL)
	// rather than dropping a `![alt text](image-url)` placeholder. The cursor
	// range is captured now because opening the modal takes focus off CodeMirror.
	let showImageModal = $state(false);
	let imageInsertRange = { from: 0, to: 0 };
	let imageAltSeed = $state('');

	function insertImage() {
		if (!view) return;
		const { from, to } = view.state.selection.main;
		imageInsertRange = { from, to };
		imageAltSeed = view.state.sliceDoc(from, to);
		showImageModal = true;
	}

	function handleImageInsert(markdown: string) {
		showImageModal = false;
		if (!view) return;
		const { from, to } = imageInsertRange;
		view.dispatch({
			changes: { from, to, insert: markdown },
			selection: { anchor: from + markdown.length },
		});
		view.focus();
	}

	function insertHorizontalRule() {
		if (!view) return;
		const { from } = view.state.selection.main;
		const line = view.state.doc.lineAt(from);
		const insert = line.text.length > 0 ? '\n\n---\n\n' : '---\n\n';
		view.dispatch({
			changes: { from: line.to, insert },
		});
		view.focus();
	}

	function doUndo() {
		if (!view) return;
		if (yUndoManager) yUndoManager.undo();
		else undo(view);
		view.focus();
	}
	function doRedo() {
		if (!view) return;
		if (yUndoManager) yUndoManager.redo();
		else redo(view);
		view.focus();
	}

	// Plugin-contributed toolbar buttons (e.g. YouTube). Fetched once and
	// shared across editor instances via the endpoint's session cache.
	let pluginToolbarButtons = $state<EditorToolbarButton[]>([]);

	// Insert text into THIS editor at its current selection. Used for plugin
	// button output so it lands in the editor whose toolbar was clicked —
	// unlike the global `grav:editor:insert-content` event, which every mounted
	// markdown editor would react to.
	function insertAtCursor(text: string) {
		if (!view || !text) return;
		const { from, to } = view.state.selection.main;
		view.dispatch({
			changes: { from, to, insert: text },
			selection: { anchor: from + text.length },
		});
		view.focus();
	}

	async function handlePluginButton(button: EditorToolbarButton) {
		if (!view) return;
		if (button.modal) {
			// The modal builds the markdown and resolves { insertContent } so we
			// can drop it into this specific editor. It's told what was selected
			// at click time (`editorContext`), since opening it takes focus off
			// CodeMirror, and its result replaces that same range.
			const { from, to } = view.state.selection.main;
			const captured = { from, to, text: view.state.sliceDoc(from, to) };
			const editorContext: EditorContext = {
				selectedText: captured.text,
				from,
				to,
				contentLanguage: window.__GRAV_CONTENT_LANG || '',
			};
			const result = (await modals.open({
				kind: 'component',
				plugin: button.plugin,
				component: button.modal.component,
				title: button.modal.title ?? button.label,
				props: { ...button.modal.props, editorContext },
				size: button.modal.size,
				useStandardHeader: button.modal.useStandardHeader,
			})) as PluginInsertResult | null;
			if (!view) return;
			if (result && typeof result.insertContent === 'string' && result.insertContent !== '') {
				const text = result.insertContent;
				const target = insertTarget(
					captured,
					view.state.selection.main,
					view.state.doc.length,
					(a, b) => view!.state.sliceDoc(a, b)
				);
				view.dispatch({
					changes: { from: target.from, to: target.to, insert: text },
					selection: selectionAfterInsert(result, target.from, text.length),
				});
			}
			view.focus();
			return;
		}
		if (button.insert) {
			insertAtCursor(button.insert.content);
		}
	}

	// Show a new `value` from the parent (a refetched record, a revert) — but
	// only when yCollab isn't in charge. With yCollab active, the Y.Text owns
	// the document state and a replacement driven by the `value` prop would
	// conflict with the CRDT operations the plugin is applying.
	syncExternalValue(() => value, () => view, () => !!yText);

	// React to dark mode, keymap or font preference, or language changes —
	// untrack to avoid re-creating on value/prop changes. Preload the keymap
	// module (a no-op unless 'vim') before rebuilding so vim() is present in
	// the extensions.
	$effect(() => {
		isDark; // track dark mode
		void i18n.lang; // track admin language (CodeMirror's phrases)
		void prefs.editorFont; // track the editor font preference (admin2#243)
		const keymap = prefs.editorKeymap; // track keymap preference
		editorContainer; // track mount
		untrack(() => {
			if (!view || !editorContainer) return;
			void ensureKeymapLoaded(keymap).then(() => {
				if (!view || !editorContainer) return;
				const currentDoc = view.state.doc.toString();
				view.destroy();
				view = new EditorView({
					state: EditorState.create({
						doc: currentDoc,
						extensions: getExtensions(isDark),
					}),
					parent: editorContainer,
				});
				(view.dom as unknown as { __cmView?: EditorView }).__cmView = view;
			});
		});
	});

	onMount(() => {
		checkDarkMode();

		// Register for active-editor routing (see module script). A `primary`
		// editor claims the default insert target so a media insert with nothing
		// focused lands in the main content editor regardless of mount order.
		liveEditorIds.add(editorId);
		if (primary) primaryEditorId = editorId;

		// Watch for class changes on <html> to detect theme toggle
		const observer = new MutationObserver(() => checkDarkMode());
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

		// Preload the keymap module (no-op unless 'vim') so the first paint
		// already carries vim bindings instead of flashing default ones.
		void ensureKeymapLoaded(prefs.editorKeymap).then(() => createEditor());

		// Load plugin text highlights (cached across instances). Every markdown
		// editor gets them, auxiliary fields included: they only change how the
		// text looks.
		let destroyed = false;
		getEditorDecorations()
			.then((d) => {
				if (destroyed) return;
				const list = compileHighlights(d);
				if (list.length > 0) applyHighlights(list);
			})
			.catch(() => { /* non-critical */ });

		// Load plugin-contributed toolbar buttons (cached across instances).
		if (pluginButtons) {
			getEditorButtons()
				.then((btns) => { pluginToolbarButtons = btns; })
				.catch(() => { /* non-critical */ });
		}

		// Listen for content changes from floating widgets (e.g., AI chat)
		function handleEditorInsert(e: CustomEvent) {
			if (!view || !e.detail?.content) return;
			// This event is broadcast to every mounted editor; only the resolved
			// target (focused → primary → first-live) should consume it, otherwise
			// the same content is inserted into every markdown field on the page
			// (e.g. content + description).
			if (resolveInsertTargetId() !== editorId) return;
			const { content: text, mode } = e.detail;
			if (mode === 'replace') {
				view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
			} else if (mode === 'append') {
				const len = view.state.doc.length;
				view.dispatch({ changes: { from: len, insert: '\n\n' + text } });
			} else if (mode === 'insert-at-cursor') {
				const cursor = view.state.selection.main.head;
				view.dispatch({ changes: { from: cursor, insert: text } });
			}
		}
		window.addEventListener('grav:editor:insert-content', handleEditorInsert as EventListener);

		return () => {
			destroyed = true;
			observer.disconnect();
			view?.destroy();
			window.removeEventListener('grav:editor:insert-content', handleEditorInsert as EventListener);
			liveEditorIds.delete(editorId);
			// No manual handoff needed: resolveInsertTargetId() checks liveEditorIds
			// membership, so a stale focused/primary id just falls through to the
			// next candidate. Clear our slots so they can't linger.
			if (activeEditorId === editorId) activeEditorId = 0;
			if (primaryEditorId === editorId) primaryEditorId = 0;
		};
	});

	type ToolbarAction = {
		icon: typeof Bold;
		/** Translated tooltip, read at render time so a language switch updates it. */
		label: () => string;
		action: () => void;
		shortcut?: string;
		/** The Preview toggle: stays enabled when the editor is read-only. */
		preview?: boolean;
	};

	const toolbarGroups: (ToolbarAction[] | 'separator')[] = [
		[
			{ icon: Undo2, label: () => i18n.t('ADMIN_NEXT.UNDO'), action: doUndo, shortcut: 'Mod+Z' },
			{ icon: Redo2, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.REDO'), action: doRedo, shortcut: 'Mod+Shift+Z' },
		],
		'separator',
		[
			{ icon: Heading1, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.HEADING_1'), action: () => insertHeading(1) },
			{ icon: Heading2, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.HEADING_2'), action: () => insertHeading(2) },
			{ icon: Heading3, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.HEADING_3'), action: () => insertHeading(3) },
		],
		'separator',
		[
			{ icon: Bold, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.BOLD'), action: () => wrapSelection('**'), shortcut: 'Mod+B' },
			{ icon: Italic, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.ITALIC'), action: () => wrapSelection('_'), shortcut: 'Mod+I' },
			{ icon: Strikethrough, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.STRIKETHROUGH'), action: () => wrapSelection('~~') },
			{ icon: Code, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.INLINE_CODE'), action: () => wrapSelection('`') },
		],
		'separator',
		[
			{ icon: List, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.BULLET_LIST'), action: () => insertAtLineStart('- ', /^[-*+]\s/) },
			{ icon: ListOrdered, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.ORDERED_LIST'), action: () => insertAtLineStart((n) => `${n + 1}. `, /^\d+\.\s/) },
			{ icon: Quote, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.BLOCKQUOTE'), action: () => insertAtLineStart('> ') },
		],
		'separator',
		[
			{ icon: Link, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.LINK'), action: insertLink },
			{ icon: Image, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.IMAGE'), action: insertImage },
			{ icon: Minus, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.HORIZONTAL_RULE'), action: insertHorizontalRule },
		],
		'separator',
		[
			{ icon: Eye, label: () => i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.TOOLBAR.TOGGLE_PREVIEW'), action: () => showPreview = !showPreview, preview: true },
		],
	];

	// A toolbar `shortcut` label in CodeMirror key syntax: 'Mod+Shift+Z' becomes
	// 'Mod-Shift-z'. Single-character keys are lower-cased to match how CodeMirror
	// (and defaultKeymap) name them.
	function toCodeMirrorKey(shortcut: string): string {
		const parts = shortcut.split('+');
		const key = parts.pop() ?? '';
		return [...parts, key.length === 1 ? key.toLowerCase() : key].join('-');
	}

	// Keybindings for every toolbar button that advertises a shortcut (admin2#163).
	// Derived from the toolbar definition itself so the tooltip and the binding
	// cannot drift apart — adding `shortcut:` to a button is all it takes.
	function toolbarKeymap(): KeyBinding[] {
		return toolbarGroups
			.flatMap((group) => (group === 'separator' ? [] : group))
			.filter((item) => !!item.shortcut)
			.map((item) => ({
				key: toCodeMirrorKey(item.shortcut as string),
				preventDefault: true,
				run: () => {
					if (disabled || isReadonly) return false;
					item.action();
					return true;
				},
			}));
	}
</script>

<div class={cn('rounded-md border border-input', stickyToolbar ? '' : 'overflow-hidden', className)}>
	<!-- Toolbar — sticky in auto-grow mode so it stays in view while the page
	     scrolls (admin2#37). `--sticky-header-height` is set by the page-edit
	     route; we offset by it so the toolbar pins just under the app header.
	     The wrapper drops `overflow-hidden` while sticky because an
	     overflow:hidden ancestor would otherwise become the sticky scroll
	     container and pin the toolbar to nothing. -->
	<div
		bind:this={toolbarEl}
		class={cn(
			'flex flex-wrap items-center gap-0.5 border-b border-border px-1.5 py-1',
			stickyToolbar ? 'sticky z-10 rounded-t-md bg-muted' : 'bg-muted/50',
		)}
		style:top={stickyToolbar ? 'var(--sticky-header-height, 0px)' : undefined}
	>
		{#each toolbarGroups as group}
			{#if group === 'separator'}
				<Separator orientation="vertical" class="mx-1 !h-5" />
			{:else}
				{#each group as item}
					<button
						type="button"
						class="inline-flex h-7 w-7 items-center justify-center rounded-sm transition-colors disabled:pointer-events-none disabled:opacity-50
							{item.preview && showPreview
								? 'bg-primary/10 text-primary-text'
								: 'text-muted-foreground hover:bg-accent hover:text-foreground'}"
						title="{item.label()}{item.shortcut ? ` (${item.shortcut})` : ''}"
						onclick={item.action}
						disabled={item.preview ? false : disabled || isReadonly}
					>
						{#if item.preview}
							{#if showPreview}
								<PenLine size={15} strokeWidth={2} />
							{:else}
								<item.icon size={15} strokeWidth={2} />
							{/if}
						{:else}
							<item.icon size={15} strokeWidth={2} />
						{/if}
					</button>
				{/each}
			{/if}
		{/each}

		<!-- Plugin-contributed buttons (e.g. YouTube). Rendered after the
		     built-in groups; each opens a plugin modal or inserts directly. -->
		{#if pluginToolbarButtons.length > 0}
			<Separator orientation="vertical" class="mx-1 !h-5" />
			{#each pluginToolbarButtons as button (button.id)}
				<button
					type="button"
					class="inline-flex h-7 w-7 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50 [&_svg]:h-[15px] [&_svg]:w-[15px]"
					title={button.label}
					aria-label={button.label}
					onclick={() => handlePluginButton(button)}
					disabled={disabled || isReadonly}
				>
					{#if button.icon && button.icon.trim().startsWith('<svg')}
						{@html sanitizeHtml(button.icon)}
					{:else if button.icon}
						<i class="{faIconClass(button.icon)} text-sm"></i>
					{:else}
						<i class="fa-solid fa-circle-dot text-sm"></i>
					{/if}
				</button>
			{/each}
		{/if}
	</div>

	<!-- Editor / Preview -->
	<!-- Both panes stay mounted; visibility toggles via CSS so CodeMirror's
	     view is never orphaned when Preview is toggled off. -->
	<div
		class={cn('prose prose-sm dark:prose-invert max-w-none overflow-y-auto px-4 py-3', stickyToolbar && 'rounded-b-md')}
		style:min-height={minHeight}
		style:max-height={effectiveMaxHeight || 'none'}
		style:display={showPreview ? '' : 'none'}
	>
		{#if showPreview}
			{#if previewHtml}
				<!-- eslint-disable-next-line grav/no-unsanitized-html -- previewHtml is renderMarkdown() output, sanitized at line 169 -->
				{@html previewHtml}
			{:else}
				<p class="text-muted-foreground italic">{i18n.t('ADMIN_NEXT.MARKDOWN_EDITOR.NOTHING_TO_PREVIEW')}</p>
			{/if}
		{/if}
	</div>
	<!-- Drag-and-drop (media-panel drag-out + file drops) is handled by the
	     CodeMirror domEventHandlers extension above. CM mounts inside this
	     container, so drops bubble here too — duplicating them with a second
	     container-level handler inserted the markdown twice (getgrav/grav#4123). -->
	<div
		bind:this={editorContainer}
		class={cn('markdown-editor-cm', prefs.editorFont !== 'mono' && 'markdown-editor-prose', stickyToolbar && 'rounded-b-md')}
		dir="ltr"
		role="presentation"
		onmousedown={focusFromDeadZone}
		style:min-height={effectiveMaxHeight || minHeight}
		style:--cm-max-h={effectiveMaxHeight || 'none'}
		style:display={showPreview ? 'none' : ''}
	></div>
</div>

<ImageInsertModal
	open={showImageModal}
	items={mediaCtx?.items ?? []}
	altSeed={imageAltSeed}
	oninsert={handleImageInsert}
	onclose={() => { showImageModal = false; view?.focus(); }}
/>

<style>
	/* Ensure the CodeMirror editor fills its container (admin2#61). The wrapper
	   is a single-row grid so the .cm-editor's height is *definite* even though
	   the wrapper only has a `min-height`; CM6's own `.cm-scroller { height:
	   100% }` and `.cm-content { min-height: 100% }` then resolve and the whole
	   box is clickable. A flex column with flex-grow is NOT enough: a flexed
	   size inside a min-height-only container is indefinite per spec, so the
	   percentage heights collapse and the empty area below the last line is
	   dead to clicks (CM only listens on contentDOM). */
	.markdown-editor-cm {
		display: grid;
		grid-template-rows: minmax(0, 1fr);
	}
	.markdown-editor-cm :global(.cm-editor) {
		min-height: 0;
		/* When a fixed height is set (admin2#37), cap the editor here — the
		   CodeMirror-recommended spot — so `.cm-scroller` scrolls internally
		   instead of the whole page growing. `none` = auto-grow. */
		max-height: var(--cm-max-h, none);
		background: transparent;
	}
	.markdown-editor-cm :global(.cm-editor.cm-focused) {
		outline: none;
	}
	.markdown-editor-cm :global(.cm-scroller) {
		font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace;
	}
	/* Prose mode (admin2#243): the admin's own sans font. Size, line height and
	   line length come from proseFontTheme. */
	.markdown-editor-cm.markdown-editor-prose :global(.cm-scroller) {
		font-family: var(--font-sans, ui-sans-serif, system-ui, sans-serif);
	}

	/* Plugin text highlights (admin2#243). Each match carries
	   `cm-plugin-highlight`, `cm-plugin-token-<token>` for a built-in look and
	   `cm-plugin-<class>` for the plugin's own CSS. The colour is set on the
	   match's children too, so it wins over the markdown highlighting inside
	   it (brackets parsed as a link, for example). Theme variables keep each
	   look right in light and dark mode. */
	.markdown-editor-cm :global(.cm-plugin-token-tag),
	.markdown-editor-cm :global(.cm-plugin-token-tag *) {
		color: var(--primary-text);
	}
	.markdown-editor-cm :global(.cm-plugin-token-tag),
	.markdown-editor-cm :global(.cm-plugin-token-tag *) {
		text-decoration: none;
	}
	.markdown-editor-cm :global(.cm-plugin-token-tag) {
		background-color: color-mix(in srgb, var(--primary) 10%, transparent);
		border-radius: 3px;
	}
	.markdown-editor-cm :global(.cm-plugin-token-keyword),
	.markdown-editor-cm :global(.cm-plugin-token-keyword *) {
		color: var(--primary-text);
		font-weight: 600;
	}
	.markdown-editor-cm :global(.cm-plugin-token-meta),
	.markdown-editor-cm :global(.cm-plugin-token-meta *) {
		color: var(--muted-foreground);
	}
	.markdown-editor-cm :global(.cm-plugin-token-string),
	.markdown-editor-cm :global(.cm-plugin-token-string *) {
		color: var(--success);
	}
	.markdown-editor-cm :global(.cm-plugin-token-comment),
	.markdown-editor-cm :global(.cm-plugin-token-comment *) {
		color: var(--muted-foreground);
		font-style: italic;
	}
	.markdown-editor-cm :global(.cm-plugin-token-number),
	.markdown-editor-cm :global(.cm-plugin-token-number *) {
		color: var(--warning);
	}

	/* Remote-peer cursors and selections (y-codemirror.next).
	   y-codemirror.next applies per-peer colors as inline styles using
	   `awareness.user.color` (set by editorBinding); we only override
	   layout + visibility here. The label shows the user's name from
	   `awareness.user.name`, mirroring editor-pro's labeled-cursor look
	   so a mixed CM + editor-pro session feels consistent. */
	.markdown-editor-cm :global(.cm-ySelectionCaret) {
		position: relative;
		margin-left: -1px;
		margin-right: -1px;
		border-left-width: 1px;
		border-left-style: solid;
		box-sizing: border-box;
	}
	.markdown-editor-cm :global(.cm-ySelectionCaretDot) {
		display: none;
	}
	.markdown-editor-cm :global(.cm-ySelectionInfo) {
		position: absolute;
		top: -1.7em;
		left: -1px;
		font-size: 0.6875rem;
		font-weight: 500;
		font-family: ui-sans-serif, system-ui, sans-serif;
		line-height: 1.2;
		color: #fff;
		padding: 2px 6px;
		border-radius: 4px;
		white-space: nowrap;
		pointer-events: none;
		user-select: none;
		opacity: 1;
		transition: opacity 200ms ease;
	}

  .markdown-editor-cm :global(.cm-yLineSelection) {
		margin: 0;
	}

  .markdown-editor-cm :global(.cm-widgetBuffer) {
      display: none;
  }

	/* Markdown-specific syntax coloring */
	.markdown-editor-cm :global(.cm-header-1) { font-size: 1.4em; font-weight: 700; }
	.markdown-editor-cm :global(.cm-header-2) { font-size: 1.2em; font-weight: 600; }
	.markdown-editor-cm :global(.cm-header-3) { font-size: 1.1em; font-weight: 600; }
	.markdown-editor-cm :global(.cm-strong) { font-weight: 700; }
	.markdown-editor-cm :global(.cm-em) { font-style: italic; }
	.markdown-editor-cm :global(.cm-strikethrough) { text-decoration: line-through; }
	.markdown-editor-cm :global(.cm-url) { color: hsl(221 83% 53%); text-decoration: underline; }
	:global(.dark) .markdown-editor-cm :global(.cm-url) { color: hsl(217 91% 60%); }

	/* Prose styling for markdown preview */
	.prose { line-height: 1.7; color: var(--color-foreground); }
	.prose :global(h1) { font-size: 1.5rem; font-weight: 700; margin: 1.5rem 0 0.5rem; border-bottom: 1px solid var(--color-border); padding-bottom: 0.5rem; }
	.prose :global(h2) { font-size: 1.2rem; font-weight: 600; margin: 1.25rem 0 0.25rem; }
	.prose :global(h3) { font-size: 1.05rem; font-weight: 600; margin: 1rem 0 0.25rem; }
	.prose :global(h4) { font-size: 0.95rem; font-weight: 600; margin: 0.75rem 0 0.25rem; }
	.prose :global(p) { margin: 0.5rem 0; }
	.prose :global(ul) { margin: 0.25rem 0 0.5rem; padding-left: 1.25rem; list-style-type: disc; }
	.prose :global(ol) { margin: 0.25rem 0 0.5rem; padding-left: 1.25rem; list-style-type: decimal; }
	.prose :global(li) { margin: 0.1rem 0; }
	.prose :global(code) { font-size: 0.85em; background: var(--color-muted); padding: 0.15em 0.35em; border-radius: 4px; }
	.prose :global(pre) { background: var(--color-muted); padding: 0.75rem 1rem; border-radius: 8px; overflow-x: auto; margin: 0.5rem 0; }
	.prose :global(pre code) { background: none; padding: 0; }
	.prose :global(a) { color: var(--color-primary-text); text-decoration: none; }
	.prose :global(a:hover) { text-decoration: underline; }
	.prose :global(blockquote) { border-left: 3px solid var(--color-border); padding-left: 1rem; color: var(--color-muted-foreground); margin: 0.5rem 0; }
	.prose :global(hr) { border: none; border-top: 1px solid var(--color-border); margin: 1rem 0; }
	.prose :global(img) { max-width: 100%; border-radius: 6px; margin: 0.5rem 0; }
	.prose :global(table) { width: 100%; border-collapse: collapse; margin: 0.5rem 0; }
	.prose :global(th), .prose :global(td) { border: 1px solid var(--color-border); padding: 0.4rem 0.75rem; text-align: left; }
	.prose :global(th) { font-weight: 600; background: var(--color-muted); }
</style>
