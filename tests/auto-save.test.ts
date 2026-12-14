import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';

// Flex Objects 2 Phase 5 review round 2, finding 6: switching language with
// auto-save on calls forceSave() so pending edits are saved first. While a
// debounced save was already running, forceSave() returned at once, so the
// editor asked about unsaved changes with the save still going behind the
// question. forceSave() now waits for the running save, then saves only what
// that save didn't include.
//
// The manager uses runes, so it is compiled with Svelte's own compiler and run
// on the client runtime, with its stores and toasts stubbed.

const require = createRequire(import.meta.url);
const svelteDir = require.resolve('svelte/package.json').replace(/package\.json$/, '');
const dataUrl = (code: string) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');

const prefsUrl = dataUrl('export const prefs = { autoSaveEnabled: true, autoSaveBatchWindowMs: 0 };');
const specifiers: Record<string, string> = {
	svelte: pathToFileURL(svelteDir + 'src/index-client.js').href,
	'svelte/internal/client': pathToFileURL(svelteDir + 'src/internal/client/index.js').href,
	'svelte/internal/flags/legacy': pathToFileURL(svelteDir + 'src/internal/flags/legacy.js').href,
	'$lib/stores/preferences.svelte': prefsUrl,
	'$lib/stores/i18n.svelte': dataUrl('export const i18n = { t: (key) => key };'),
	'svelte-sonner': dataUrl('export const toast = { error() {}, info() {}, success() {} };'),
};

const file = new URL('../src/lib/utils/auto-save.svelte.ts', import.meta.url);
let { code } = compileModule(stripTypeScriptTypes(readFileSync(file, 'utf8')), { filename: file.pathname, generate: 'client' }).js;
for (const [from, to] of Object.entries(specifiers)) code = code.replaceAll(`'${from}'`, `'${to}'`);
type Module = typeof import('../src/lib/utils/auto-save.svelte.ts');
const { createAutoSaveManager } = (await import(dataUrl(code))) as Module;

/** A save the test finishes by hand. */
function controlledSave() {
	const calls: Array<() => void> = [];
	return {
		calls,
		save: () => new Promise<void>((resolve) => calls.push(resolve)),
	};
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function manager(save: () => Promise<void>) {
	const data: Record<string, unknown> = {};
	return createAutoSaveManager({
		save,
		getValue: (path) => data[path],
		applyChange: (path, value) => { data[path] = value; },
	});
}

test('forceSave waits for a save already running instead of returning at once', async () => {
	const ctl = controlledSave();
	const auto = manager(ctl.save);
	auto.oncommit('title', 'one', 'zero');
	const first = auto.forceSave();
	assert.equal(ctl.calls.length, 1);
	assert.equal(auto.saving, true);

	let settled = false;
	const second = auto.forceSave().then(() => { settled = true; });
	await tick();
	assert.equal(settled, false, 'forceSave resolved while the save was still running');
	assert.equal(ctl.calls.length, 1, 'no second save for edits the running one already holds');

	ctl.calls[0]();
	await Promise.all([first, second]);
	assert.equal(settled, true);
	assert.equal(auto.saving, false);
	assert.equal(ctl.calls.length, 1);
	assert.ok(auto.undoStack.every((e) => e.savedToServer));
});

test('an edit made while a save runs is saved by the forceSave that waited for it', async () => {
	const ctl = controlledSave();
	const auto = manager(ctl.save);
	auto.oncommit('title', 'one', 'zero');
	const first = auto.forceSave();
	auto.oncommit('notes', 'later', '');

	const second = auto.forceSave();
	ctl.calls[0]();
	await first;
	// The running save didn't include the later edit: it stays unsaved.
	assert.equal(auto.undoStack.find((e) => e.path === 'notes')?.savedToServer, false);
	await tick();
	assert.equal(ctl.calls.length, 2, 'the waiting forceSave saves the edit the first save missed');
	ctl.calls[1]();
	await second;
	assert.ok(auto.undoStack.every((e) => e.savedToServer));
});

// The second half of finding 6: an auto-save (and the save a language switch
// makes) ran the editor's After Save choice, so with "Return to list" picked,
// switching language saved and left the edit screen. Only a Save the user
// clicks follows that choice.
test('the Flex editor follows After Save only for a save the user asks for', () => {
	const page = readFileSync(new URL('../src/routes/flex-objects/[type]/[key]/+page.svelte', import.meta.url), 'utf8');
	assert.match(page, /createAutoSaveManager\(\{\s*save: \(\) => handleSave\(\{ follow: false \}\)/);
	assert.match(page, /if \(follow && afterSave === 'create-new'\)/);
	assert.match(page, /else if \(follow && afterSave === 'list'\)/);
});
