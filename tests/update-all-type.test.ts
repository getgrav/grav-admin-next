import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// getgrav/grav-plugin-admin2#236: the Plugins and Themes pages each list only
// their own kind in the Update All dialog, but both called POST /gpm/update-all
// with no body, which updates plugins AND themes. Each page now names its type;
// the dashboard's Update All lists both and still updates both.
//
// Run: node --test tests/update-all-type.test.ts

const root = new URL('../src/', import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), 'utf8');

test('updateAllPackages() sends the type only when one is given', () => {
	const endpoint = read('lib/api/endpoints/gpm.ts');
	assert.match(endpoint, /export async function updateAllPackages\(type\?: 'plugin' \| 'theme'\)/);
	assert.match(endpoint, /'\/gpm\/update-all', type \? \{ type \} : \{\}/);
});

test('the Plugins page updates only plugins', () => {
	const page = read('routes/plugins/+page.svelte');
	assert.match(page, /updateAllPackages\('plugin'\)/);
	assert.doesNotMatch(page, /updateAllPackages\(\)/);
});

test('the Themes page updates only themes', () => {
	const page = read('routes/themes/+page.svelte');
	assert.match(page, /updateAllPackages\('theme'\)/);
	assert.doesNotMatch(page, /updateAllPackages\(\)/);
});

test("the dashboard's Update All still updates plugins and themes", () => {
	const page = read('routes/+page.svelte');
	assert.match(page, /updates\?\.plugins\?\.filter/);
	assert.match(page, /updates\?\.themes\?\.filter/);
	assert.match(page, /updateAllPackages\(\)/);
});
