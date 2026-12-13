/**
 * Plugin text highlights for the markdown editor (admin2#243).
 *
 * Plugins add entries server-side through the API's
 * `onApiMarkdownEditorDecorations` event; the editor tints every match of each
 * pattern with a CodeMirror mark decoration. This module holds the parts that
 * don't need CodeMirror, so they can be tested on their own: checking an entry,
 * compiling its pattern, and the class names a match gets.
 */

/** Built-in looks, styled for light and dark mode by the editor. */
export const HIGHLIGHT_TOKENS = ['tag', 'keyword', 'meta', 'string', 'comment', 'number'] as const;
export type HighlightToken = (typeof HIGHLIGHT_TOKENS)[number];

/** RegExp flags a pattern may carry. `g` is always added. */
const ALLOWED_FLAGS = new Set(['i', 'm', 's', 'u']);

/** Matches the API's own limit; anything longer was never meant for us. */
export const MAX_PATTERN_LENGTH = 500;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const CLASS_PATTERN = /^[a-z0-9_-]{1,64}$/;

/** One highlight as `GET /editor/decorations` returns it. */
export interface EditorHighlight {
	id: string;
	/** JavaScript RegExp source, without delimiters. */
	pattern: string;
	/** Any of `i`, `m`, `s`, `u`. */
	flags?: string;
	token?: HighlightToken;
	/** Class suffix; the editor adds `cm-plugin-<class>`. */
	class?: string;
}

/** A highlight ready for a MatchDecorator. */
export interface CompiledHighlight {
	id: string;
	regexp: RegExp;
	className: string;
}

/**
 * A global RegExp whose `exec()` never returns an empty match. CodeMirror's
 * MatchDecorator loops on `exec()` until it returns null, and with the `g` flag
 * an empty match (`\b`, `x*`, a lookahead) leaves `lastIndex` where it was, so
 * the loop would never end. Empty matches have nothing to tint anyway, so they
 * are stepped over.
 */
export class NonEmptyRegExp extends RegExp {
	override exec(text: string): RegExpExecArray | null {
		for (;;) {
			const match = super.exec(text);
			if (!match || match[0].length > 0) return match;
			// Step past the empty match: one code point with the `u` flag,
			// otherwise one code unit.
			const code = text.charCodeAt(match.index);
			const next = text.charCodeAt(match.index + 1);
			const pair = code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff;
			const step = this.unicode && pair ? 2 : 1;
			this.lastIndex = match.index + step;
		}
	}
}

/** The flags a pattern is compiled with: the allowed ones it asked for, plus `g`. */
export function highlightFlags(flags: unknown): string | null {
	if (flags === undefined || flags === null || flags === '') return 'g';
	if (typeof flags !== 'string') return null;
	const kept = new Set<string>();
	for (const flag of flags) {
		if (flag === 'g') continue;
		if (!ALLOWED_FLAGS.has(flag)) return null;
		kept.add(flag);
	}
	return 'g' + [...kept].join('');
}

/** The classes a match gets: a shared hook, the token's look, and the plugin's own class. */
export function highlightClassName(entry: Pick<EditorHighlight, 'token' | 'class'>): string {
	const classes = ['cm-plugin-highlight'];
	if (entry.token && (HIGHLIGHT_TOKENS as readonly string[]).includes(entry.token)) {
		classes.push(`cm-plugin-token-${entry.token}`);
	}
	if (entry.class && CLASS_PATTERN.test(entry.class)) {
		classes.push(`cm-plugin-${entry.class}`);
	}
	return classes.join(' ');
}

/**
 * Check one highlight and compile its pattern. Returns null for an entry the
 * editor can't use, with a console warning for a pattern that doesn't compile,
 * so a bad pattern from one plugin never stops the editor from loading.
 */
export function compileHighlight(entry: unknown): CompiledHighlight | null {
	if (!entry || typeof entry !== 'object') return null;
	const h = entry as Record<string, unknown>;
	if (typeof h.id !== 'string' || !ID_PATTERN.test(h.id)) return null;
	if (typeof h.pattern !== 'string' || h.pattern.trim() === '' || h.pattern.length > MAX_PATTERN_LENGTH) return null;

	const flags = highlightFlags(h.flags);
	if (flags === null) {
		console.warn(`[markdown editor] highlight "${h.id}" has unsupported flags and was skipped`);
		return null;
	}

	let regexp: RegExp;
	try {
		regexp = new NonEmptyRegExp(h.pattern, flags);
	} catch (err) {
		console.warn(`[markdown editor] highlight "${h.id}" has an invalid pattern and was skipped:`, (err as Error).message);
		return null;
	}

	const token = typeof h.token === 'string' ? (h.token as HighlightToken) : undefined;
	const cls = typeof h.class === 'string' ? h.class : undefined;
	return { id: h.id, regexp, className: highlightClassName({ token, class: cls }) };
}

/** Compile every usable highlight in a `GET /editor/decorations` payload, first of each id wins. */
export function compileHighlights(payload: unknown): CompiledHighlight[] {
	const list = payload && typeof payload === 'object' ? (payload as { highlights?: unknown }).highlights : null;
	if (!Array.isArray(list)) return [];
	const seen = new Set<string>();
	const out: CompiledHighlight[] = [];
	for (const entry of list) {
		const compiled = compileHighlight(entry);
		if (!compiled || seen.has(compiled.id)) continue;
		seen.add(compiled.id);
		out.push(compiled);
	}
	return out;
}

/**
 * A load-once cache: the first call starts the load and every later call shares
 * its answer. A failed load isn't kept, so the next call tries again.
 */
export function onceCache<T>(load: () => Promise<T>, fallback: T): { get(): Promise<T>; clear(): void } {
	let cached: Promise<T> | null = null;
	return {
		get() {
			if (!cached) {
				const pending: Promise<T> = load().catch(() => {
					// Only forget this load: after a clear() a newer one may be cached.
					if (cached === pending) cached = null;
					return fallback;
				});
				cached = pending;
			}
			return cached;
		},
		clear() {
			cached = null;
		},
	};
}
