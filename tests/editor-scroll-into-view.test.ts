import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Searching (Ctrl+F) or moving the cursor in the markdown editor scrolls the
// match into view below the sticky toolbar (getgrav/grav-plugin-admin#2525).
// The scrolling itself happens in the browser, so this checks the two things
// it depends on: a CodeMirror view that skips non-scrolling ancestors when it
// looks for the page's scroller (fixed in 6.43.15), and the toolbar reported
// as covering the top of that scroller.

const atLeast = (version: string, min: number[]): boolean => {
	const parts = version.split('.').map(Number);
	for (let i = 0; i < min.length; i++) {
		if (parts[i] !== min[i]) return parts[i] > min[i];
	}
	return true;
};

test('every installed @codemirror/view is 6.43.15 or newer', () => {
	const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
	const versions = Object.entries(lock.packages as Record<string, { version?: string }>)
		.filter(([path]) => path.endsWith('node_modules/@codemirror/view'))
		.map(([, pkg]) => pkg.version ?? '');
	assert.ok(versions.length > 0);
	for (const v of versions) assert.ok(atLeast(v, [6, 43, 15]), `@codemirror/view ${v} is too old`);
});

test('the markdown editor reports its sticky toolbar as covering the scroller', () => {
	const src = readFileSync(new URL('../src/lib/components/editors/MarkdownEditor.svelte', import.meta.url), 'utf8');
	assert.match(src, /EditorView\.coveredMargins\.of\(/);
	assert.match(src, /bind:this=\{toolbarEl\}/);
});
