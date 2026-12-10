import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isToggleOn } from '../src/lib/utils/flex-cell.ts';

test('a toggle stored as the string 0 reads as off', () => {
	for (const v of ['0', '', 'false', 'off', 'no', 0, false, null, undefined]) assert.equal(isToggleOn(v), false, String(v));
});

test('a toggle stored as 1 or true reads as on', () => {
	for (const v of ['1', 'true', 'on', 1, true]) assert.equal(isToggleOn(v), true, String(v));
});
