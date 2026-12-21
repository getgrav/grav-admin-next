import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { placePanel } from '../src/lib/utils/popover-place.ts';

// The Flex list's Export menu went behind the sticky table header, and the
// bulk Set menu was clipped to nothing by the bulk bar's `overflow-hidden`
// (flex-objects#251). FlexPopover's panel now lives in the top layer, where
// neither can reach it. The placement and the wiring are both checked here.

const view = { viewWidth: 1200, viewHeight: 800 };
const anchor = { top: 100, bottom: 132, left: 900, right: 1000 };

test('an end-aligned panel drops down under the button, lined up with its right edge', () => {
	assert.deepEqual(placePanel({ anchor, width: 224, height: 120, align: 'end', ...view }), { left: 776, top: 136 });
});

test('a start-aligned panel lines up with the button left edge, and RTL swaps the edges', () => {
	assert.equal(placePanel({ anchor, width: 224, height: 120, align: 'start', ...view }).left, 900);
	assert.equal(placePanel({ anchor, width: 224, height: 120, align: 'end', rtl: true, ...view }).left, 900);
	assert.equal(placePanel({ anchor, width: 224, height: 120, align: 'start', rtl: true, ...view }).left, 776);
});

test('the panel stays on screen and flips above the button when there is no room below', () => {
	assert.equal(placePanel({ anchor: { top: 0, bottom: 32, left: 0, right: 80 }, width: 224, height: 50, align: 'end', ...view }).left, 8);
	const low = { top: 740, bottom: 772, left: 100, right: 200 };
	assert.equal(placePanel({ anchor: low, width: 224, height: 200, align: 'start', ...view }).top, 740 - 4 - 200);
});

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the FlexPopover panel is a top-layer popover, not an absolute panel a sticky header or overflow can hide', () => {
	const popover = source('../src/lib/components/flex-objects/FlexPopover.svelte');
	assert.match(popover, /popover="auto"/);
	assert.match(popover, /popovertarget=\{panelId\}/);
	assert.doesNotMatch(popover, /absolute top-full/);
});
