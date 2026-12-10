import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCellDate } from '../src/lib/utils/flex-cell.ts';

test('a date-only value is the same calendar day in local time', () => {
	const d = toCellDate('2026-01-15');
	assert.ok(d);
	assert.equal(d.getFullYear(), 2026);
	assert.equal(d.getMonth(), 0);
	assert.equal(d.getDate(), 15);
});

test('unix seconds and full timestamps still parse', () => {
	assert.equal(toCellDate(1768435200)?.getTime(), 1768435200000);
	assert.equal(toCellDate('2026-01-15T10:00:00Z')?.toISOString(), '2026-01-15T10:00:00.000Z');
	assert.equal(toCellDate(''), null);
	assert.equal(toCellDate('not a date'), null);
});
