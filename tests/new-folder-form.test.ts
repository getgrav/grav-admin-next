import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// getgrav/grav-plugin-admin2#239: on Add Folder the Ordering toggle was stuck
// on None, and the success toast read `Folder "" created`.
//
// The effect that resets `visible` when `kind` changes read `visible` itself,
// so it re-ran on every click on Auto and set None again. The toast passed the
// page Title, which a folder has no field for, so it was always empty.
//
// Run: node --test tests/new-folder-form.test.ts

const source = readFileSync(new URL('../src/routes/pages/new/+page.svelte', import.meta.url), 'utf8');

/** The body of the `$effect` that resets the toggle when the kind changes. */
function kindEffect(): string {
	const start = source.indexOf("$effect(() => {\n\t\tif (kind === 'folder')");
	assert.ok(start >= 0, 'the kind effect is found');
	const end = source.indexOf('\n\t});', start);
	return source.slice(start, end);
}

test('the kind effect reads `visible` only inside untrack()', () => {
	// Drop every untrack(() => …) call, then nothing may read `visible`.
	const tracked = kindEffect()
		.replace(/^\s*\/\/.*$/gm, '')
		.replace(/untrack\(\(\) => \{[^}]*\}\);/g, '');
	assert.doesNotMatch(tracked, /\bvisible\b(?!\s*=[^=])/);
});

test('the folder success toast names the folder, not the empty title', () => {
	const call = source.match(/toast\.success\(i18n\.t\(successKey,\s*\{([^}]*)\}\)\)/);
	assert.ok(call, 'the success toast is found');
	assert.match(call[1], /kind === 'folder' \? slug/);
});
