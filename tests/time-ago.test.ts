import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timeAgo } from '../src/lib/utils/time-ago.ts';

const t = (key: string, params?: { n: number }) => (params ? `${key}:${params.n}` : key);
const now = Date.parse('2026-11-30T12:00:00Z');
const ago = (ms: number) => new Date(now - ms).toISOString();

test('under a minute, and a clock slightly ahead, read as just now', () => {
	assert.equal(timeAgo(ago(0), t, now), 'ADMIN_NEXT.TIME.JUST_NOW');
	assert.equal(timeAgo(ago(59_000), t, now), 'ADMIN_NEXT.TIME.JUST_NOW');
	assert.equal(timeAgo(ago(-30_000), t, now), 'ADMIN_NEXT.TIME.JUST_NOW');
});

test('minutes, hours and days go through the translation keys with the count', () => {
	assert.equal(timeAgo(ago(5 * 60_000), t, now), 'ADMIN_NEXT.TIME.MINUTES_AGO:5');
	assert.equal(timeAgo(ago(3 * 3_600_000 + 59 * 60_000), t, now), 'ADMIN_NEXT.TIME.HOURS_AGO:3');
	assert.equal(timeAgo(ago(2 * 86_400_000), t, now), 'ADMIN_NEXT.TIME.DAYS_AGO:2');
	assert.equal(timeAgo(now - 6 * 86_400_000, t, now), 'ADMIN_NEXT.TIME.DAYS_AGO:6');
});

test('a week or more shows the date instead', () => {
	const date = new Date(now - 7 * 86_400_000);
	assert.equal(timeAgo(date, t, now), date.toLocaleDateString());
});
