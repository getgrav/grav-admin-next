import { api } from '../client';
import { onceCache, type EditorHighlight } from '$lib/components/editors/highlights';

export type { EditorHighlight } from '$lib/components/editors/highlights';

/**
 * Plugin-contributed text highlights for the default markdown editor
 * (admin2#243). Plugins register these server-side through the
 * `onApiMarkdownEditorDecorations` event (see the API plugin's
 * EditorButtonsController::decorations()).
 */
export interface EditorDecorations {
	highlights: EditorHighlight[];
}

const cache = onceCache<EditorDecorations>(
	() => api.get<EditorDecorations>('/editor/decorations'),
	// Non-critical: a failed fetch just means no plugin highlights this session.
	{ highlights: [] },
);

/**
 * Fetch the plugin-contributed markdown editor highlights.
 *
 * Cached for the session, like the toolbar buttons: every markdown editor on a
 * screen shares one request, and the set only changes when plugins are enabled
 * or disabled (a full reload). Call `clearEditorDecorationsCache()` to force a
 * refresh.
 */
export function getEditorDecorations(): Promise<EditorDecorations> {
	return cache.get();
}

export function clearEditorDecorationsCache(): void {
	cache.clear();
}
