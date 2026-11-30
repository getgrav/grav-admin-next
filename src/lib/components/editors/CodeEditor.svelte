<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { externalValue, syncExternalValue } from './external-value.svelte';
	import {
		EditorView,
		keymap,
		highlightSpecialChars,
		lineNumbers,
		highlightActiveLineGutter,
		highlightActiveLine,
		drawSelection,
	} from '@codemirror/view';
	import type { Extension } from '@codemirror/state';
	import { EditorState } from '@codemirror/state';
	import {
		defaultHighlightStyle,
		syntaxHighlighting,
		indentOnInput,
		bracketMatching,
		foldGutter,
		foldKeymap,
	} from '@codemirror/language';
	import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
	import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
	import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
	import { yaml } from '@codemirror/lang-yaml';
	import { oneDark } from '@codemirror/theme-one-dark';
	import { prefs } from '$lib/stores/preferences.svelte';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { ensureKeymapLoaded, keymapExtension } from './keymap';
	import { editorPhrases } from './phrases';
	import { focusOnDeadZoneClick } from './dead-zone';

	interface Props {
		value?: string;
		onchange?: (value: string) => void;
		language?: 'yaml' | 'text';
		placeholder?: string;
		minHeight?: string;
		maxHeight?: string;
		disabled?: boolean;
		readonly?: boolean;
		class?: string;
	}

	let {
		value = '',
		onchange,
		language = 'yaml',
		placeholder = '',
		minHeight = 'auto',
		maxHeight = '400px',
		disabled = false,
		readonly: isReadonly = false,
		class: className = '',
	}: Props = $props();

	let containerEl = $state<HTMLDivElement | null>(null);
	let view: EditorView | undefined;
	let isDark = $state(false);

	function checkDarkMode() {
		isDark = document.documentElement.classList.contains('dark');
	}

	const shadcnLightTheme = EditorView.theme({
		'&': {
			fontSize: '13px',
			fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
			color: 'hsl(240 10% 3.9%)',
		},
		'.cm-content': {
			caretColor: 'hsl(221 83% 53%)',
			padding: '8px 0',
			lineHeight: '1.5',
		},
		'.cm-cursor': { borderLeftColor: 'hsl(221 83% 53%)', borderLeftWidth: '2px' },
		'.cm-scroller': { overflow: 'auto' },
		'.cm-gutters': {
			backgroundColor: 'transparent',
			borderRight: 'none',
			color: 'hsl(240 3.8% 46.1%)',
			paddingRight: '8px',
		},
		'.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'hsl(240 10% 3.9%)' },
		'.cm-activeLine': { backgroundColor: 'hsl(240 4.8% 95.9% / 0.5)' },
		'.cm-selectionBackground': { backgroundColor: 'hsl(221 83% 53% / 0.15) !important' },
		'&.cm-focused .cm-selectionBackground': { backgroundColor: 'hsl(221 83% 53% / 0.25) !important' },
		'.cm-line': { padding: '0 12px' },
		'.cm-foldPlaceholder': {
			backgroundColor: 'hsl(240 4.8% 95.9%)',
			border: '1px solid hsl(240 5.9% 90%)',
			borderRadius: '4px',
			padding: '0 6px',
		},
	});

	const shadcnDarkTheme = EditorView.theme({
		'&': {
			fontSize: '13px',
			fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
		},
		'.cm-content': { caretColor: 'hsl(217 91% 60%)', padding: '8px 0', lineHeight: '1.5' },
		'.cm-cursor': { borderLeftColor: 'hsl(217 91% 60%)', borderLeftWidth: '2px' },
		'.cm-scroller': { overflow: 'auto' },
		'.cm-gutters': {
			backgroundColor: 'transparent',
			borderRight: 'none',
			color: 'var(--muted-foreground)',
			paddingRight: '8px',
		},
		'.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--foreground)' },
		'.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--muted) 50%, transparent)' },
		'.cm-selectionBackground': { backgroundColor: 'hsl(217 91% 60% / 0.2) !important' },
		'&.cm-focused .cm-selectionBackground': { backgroundColor: 'hsl(217 91% 60% / 0.3) !important' },
		'.cm-line': { padding: '0 12px' },
		'.cm-foldPlaceholder': {
			backgroundColor: 'var(--muted)',
			border: '1px solid var(--muted)',
			borderRadius: '4px',
			padding: '0 6px',
		},
	});

	function getExtensions(dark: boolean): Extension[] {
		const extensions: Extension[] = [
			// Optional vim keybindings (admin2#95) — MUST be first so it
			// intercepts keys ahead of the default keymap. Empty unless the
			// user's `editorKeymap` preference is 'vim' and its chunk has loaded.
			keymapExtension(prefs.editorKeymap),
			editorPhrases(),
			history(),
			drawSelection(),
			indentOnInput(),
			bracketMatching(),
			closeBrackets(),
			highlightSelectionMatches(),
			highlightSpecialChars(),
			lineNumbers(),
			highlightActiveLineGutter(),
			highlightActiveLine(),
			foldGutter(),
			syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
			keymap.of([
				...closeBracketsKeymap,
				...defaultKeymap,
				...searchKeymap,
				...historyKeymap,
				...foldKeymap,
				indentWithTab,
			]),
			EditorView.lineWrapping,
			EditorView.editable.of(!disabled && !isReadonly),
			EditorState.readOnly.of(!!isReadonly),
			EditorView.updateListener.of((update) => {
				if (update.docChanged && !update.transactions.some((tr) => tr.annotation(externalValue))) {
					onchange?.(update.state.doc.toString());
				}
			}),
		];

		if (placeholder) {
			extensions.push(EditorView.contentAttributes.of({ 'aria-placeholder': placeholder }));
		}

		// Language
		if (language === 'yaml') {
			extensions.push(yaml());
		}

		// Theme — oneDark for dark, default highlight for light
		if (dark) {
			extensions.push(shadcnDarkTheme, oneDark);
		} else {
			extensions.push(shadcnLightTheme);
		}

		return extensions;
	}

	function createEditor() {
		if (!containerEl) return;
		view?.destroy();
		view = new EditorView({
			state: EditorState.create({
				doc: value ?? '',
				extensions: getExtensions(isDark),
			}),
			parent: containerEl,
		});
	}

	// Show a new `value` from the parent (a refetched record, a revert).
	syncExternalValue(() => value, () => view);

	// Recreate on dark mode, keymap-preference or language change — untrack to
	// avoid re-creating on value changes. Preload the keymap module (a no-op
	// unless 'vim') before rebuilding so vim() is present in the extensions array.
	$effect(() => {
		isDark; // track dark mode
		void i18n.lang; // track admin language (CodeMirror's phrases)
		const keymap = prefs.editorKeymap; // track keymap preference
		if (containerEl) untrack(() => void ensureKeymapLoaded(keymap).then(() => createEditor()));
	});

	onMount(() => {
		checkDarkMode();
		const observer = new MutationObserver(() => checkDarkMode());
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
		void ensureKeymapLoaded(prefs.editorKeymap).then(() => createEditor());
		return () => {
			observer.disconnect();
			view?.destroy();
		};
	});
</script>

<!-- dir="ltr" pinned: code never reverses, even in RTL admin language.
     The mousedown handler makes the empty space below the last line focus the
     editor instead of being dead to clicks (admin2#61). -->
<div
	bind:this={containerEl}
	role="presentation"
	onmousedown={(e) => { if (!disabled) focusOnDeadZoneClick(e, view, containerEl); }}
	class="overflow-hidden rounded-lg border border-input bg-muted/50 shadow-sm focus-within:ring-1 focus-within:ring-ring {className}"
	style="{minHeight && minHeight !== 'auto' ? `min-height: ${minHeight};` : ''} max-height: {maxHeight}; overflow-y: auto;"
	dir="ltr"
></div>
