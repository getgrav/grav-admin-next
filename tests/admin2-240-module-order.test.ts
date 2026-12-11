import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSlugInput } from '../src/lib/utils/slug.ts';
import { buildMoveOps } from '../src/lib/utils/reorganize-ops.ts';

// getgrav/grav-plugin-admin2#240: `01._example` typed into the folder field
// came out as `01_example`, which is not a module.
test('a numeric order prefix keeps its dot, so a module stays a module', () => {
	assert.equal(sanitizeSlugInput('01._example'), '01._example');
	assert.equal(sanitizeSlugInput('005.My Page'), '005.my-page');
});

test('the prefix dot survives typing it one key at a time', () => {
	let value = '';
	for (const ch of '01._example') value = sanitizeSlugInput(value + ch);
	assert.equal(value, '01._example');
});

test('no other dot gets through, and a name still cannot start with one', () => {
	assert.equal(sanitizeSlugInput('.hidden'), 'hidden');
	assert.equal(sanitizeSlugInput('01..hidden'), '01.hidden');
	assert.equal(sanitizeSlugInput('my.page'), 'mypage');
	assert.equal(sanitizeSlugInput('v1.2'), 'v12');
	assert.equal(sanitizeSlugInput('_hero'), '_hero');
});

// getgrav/grav-plugin-admin2#240: dragging a module in the modular page's
// module list did nothing while the modules were unnumbered.
const modules = [
	{ route: '/m/_alpha', order: null },
	{ route: '/m/_beta', order: null },
	{ route: '/m/_example', order: null },
];
const isModule = (p: { route: string }) => p.route.slice(p.route.lastIndexOf('/') + 1).startsWith('_');

test('dragging an unnumbered module to the top numbers the modules in the dropped order', () => {
	const ops = buildMoveOps({ page: modules[2], fromParent: '/m', toParent: '/m', siblings: modules, insertAt: 0, alwaysNumber: isModule });
	assert.deepEqual(ops, [
		{ route: '/m/_example', position: 1 },
		{ route: '/m/_alpha', position: 2 },
		{ route: '/m/_beta', position: 3 },
	]);
});

test('dropping a module where it already is sends nothing', () => {
	assert.deepEqual(buildMoveOps({ page: modules[1], fromParent: '/m', toParent: '/m', siblings: modules, insertAt: 1, alwaysNumber: isModule }), []);
	assert.deepEqual(buildMoveOps({ page: modules[1], fromParent: '/m', toParent: '/m', siblings: modules, insertAt: 2, alwaysNumber: isModule }), []);
});

test('a non-module child of the modular page is never given a number', () => {
	const kids = [...modules, { route: '/m/gallery', order: null }];
	const ops = buildMoveOps({ page: kids[2], fromParent: '/m', toParent: '/m', siblings: kids, insertAt: 0, alwaysNumber: isModule });
	assert.ok(!ops.some((o) => o.route === '/m/gallery'), JSON.stringify(ops));
	assert.equal(ops[0].route, '/m/_example');
});
