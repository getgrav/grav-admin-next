import { EditorState, type Extension } from '@codemirror/state';
import { i18n } from '$lib/stores/i18n.svelte';

/**
 * CodeMirror's own interface text in the admin language: the fold gutter's
 * "Fold line" / "Unfold line", the search and go-to-line panels, and what it
 * announces to screen readers. CodeMirror looks each one up by its English
 * text through `state.phrase()`, so the keys below are that English text
 * exactly. `$` stands for the number or line CodeMirror fills in, and has to
 * stay in the translation.
 *
 * The phrases are read when the editor is built; the editors rebuild on a
 * language switch, so they follow it.
 */
export function editorPhrases(): Extension {
	return EditorState.phrases.of({
		// @codemirror/language: fold gutter, fold placeholder, announcements
		'Fold line': i18n.t('ADMIN_NEXT.CODE_EDITOR.FOLD_LINE'),
		'Unfold line': i18n.t('ADMIN_NEXT.CODE_EDITOR.UNFOLD_LINE'),
		'folded code': i18n.t('ADMIN_NEXT.CODE_EDITOR.FOLDED_CODE'),
		unfold: i18n.t('ADMIN_NEXT.CODE_EDITOR.UNFOLD'),
		'Folded lines': i18n.t('ADMIN_NEXT.CODE_EDITOR.FOLDED_LINES'),
		'Unfolded lines': i18n.t('ADMIN_NEXT.CODE_EDITOR.UNFOLDED_LINES'),
		to: i18n.t('ADMIN_NEXT.CODE_EDITOR.TO'),
		// @codemirror/search: search panel (Mod+F) and go to line (Mod+Alt+G)
		Find: i18n.t('ADMIN_NEXT.CODE_EDITOR.FIND'),
		Replace: i18n.t('ADMIN_NEXT.CODE_EDITOR.REPLACE'),
		next: i18n.t('ADMIN_NEXT.CODE_EDITOR.NEXT'),
		previous: i18n.t('ADMIN_NEXT.CODE_EDITOR.PREVIOUS'),
		all: i18n.t('ADMIN_NEXT.CODE_EDITOR.ALL'),
		'match case': i18n.t('ADMIN_NEXT.CODE_EDITOR.MATCH_CASE'),
		regexp: i18n.t('ADMIN_NEXT.CODE_EDITOR.REGEXP'),
		'by word': i18n.t('ADMIN_NEXT.CODE_EDITOR.BY_WORD'),
		replace: i18n.t('ADMIN_NEXT.CODE_EDITOR.REPLACE_ONE'),
		'replace all': i18n.t('ADMIN_NEXT.CODE_EDITOR.REPLACE_ALL'),
		close: i18n.t('ADMIN_NEXT.CODE_EDITOR.CLOSE'),
		'current match': i18n.t('ADMIN_NEXT.CODE_EDITOR.CURRENT_MATCH'),
		'on line': i18n.t('ADMIN_NEXT.CODE_EDITOR.ON_LINE'),
		'replaced $ matches': i18n.t('ADMIN_NEXT.CODE_EDITOR.REPLACED_MATCHES'),
		'replaced match on line $': i18n.t('ADMIN_NEXT.CODE_EDITOR.REPLACED_MATCH_ON_LINE'),
		'Go to line': i18n.t('ADMIN_NEXT.CODE_EDITOR.GO_TO_LINE'),
		go: i18n.t('ADMIN_NEXT.CODE_EDITOR.GO'),
		// @codemirror/view and @codemirror/commands
		'Control character': i18n.t('ADMIN_NEXT.CODE_EDITOR.CONTROL_CHARACTER'),
		'Selection deleted': i18n.t('ADMIN_NEXT.CODE_EDITOR.SELECTION_DELETED')
	});
}
