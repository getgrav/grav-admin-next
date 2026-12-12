import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thumbSizePercent } from '../src/lib/utils/thumb-size.ts';

// Flex image previews were fixed at 40px in lists and 32px in forms; a
// blueprint's `thumb_size` sets them as a percentage of the column or field
// width (getgrav/grav-plugin-flex-objects#248).

test('reads a percentage, with or without the % sign', () => {
	assert.equal(thumbSizePercent('50%'), 50);
	assert.equal(thumbSizePercent(' 25 % '), 25);
	assert.equal(thumbSizePercent('33.5%'), 33.5);
	assert.equal(thumbSizePercent(75), 75);
	assert.equal(thumbSizePercent('100'), 100);
});

test('caps at 100%', () => {
	assert.equal(thumbSizePercent('150%'), 100);
	assert.equal(thumbSizePercent(400), 100);
});

test('unset or unreadable values keep the compact default', () => {
	for (const value of [undefined, null, '', 'lg', '120px', '-10%', 0, '0%', NaN, true, {}]) {
		assert.equal(thumbSizePercent(value), null, String(value));
	}
});
