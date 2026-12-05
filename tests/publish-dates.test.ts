process.env.TZ = 'UTC';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishedOverridesDates } from '../src/lib/utils/publish-dates.ts';

// Core applies publish_date / unpublish_date only when `published` is absent,
// so the editor warns when an explicit value makes the dates do nothing that
// matters (getgrav/grav-plugin-admin2#233).

const now = Date.UTC(2026, 11, 5, 12, 0);
const past = '2026-12-04 08:00';
const future = '2026-12-06 08:00';
const check = (header: Record<string, unknown>) => publishedOverridesDates(header, now);

test('a draft with a future publish date is flagged', () => {
	assert.equal(check({ published: false, publish_date: future }), true);
});

test('a published page with a future publish date is flagged', () => {
	assert.equal(check({ published: true, publish_date: future }), true);
});

test('a draft whose publish date has passed is flagged', () => {
	assert.equal(check({ published: false, publish_date: past }), true);
});

test('a published page with a past unpublish date is flagged', () => {
	assert.equal(check({ published: true, unpublish_date: past }), true);
});

test('a published page with a future unpublish date is flagged', () => {
	assert.equal(check({ published: true, unpublish_date: future }), true);
});

test('a published page whose publish date has passed is not flagged', () => {
	assert.equal(check({ published: true, publish_date: past }), false);
});

test('a draft whose unpublish date has passed is not flagged', () => {
	assert.equal(check({ published: false, unpublish_date: past }), false);
});

test('no published key, or no dates, is never flagged', () => {
	assert.equal(check({ publish_date: future }), false);
	assert.equal(check({ published: null, publish_date: future }), false);
	assert.equal(check({ published: false }), false);
	assert.equal(check({ published: true, publish_date: '' }), false);
});

test('an epoch publish date is read too', () => {
	assert.equal(check({ published: false, publish_date: Math.floor(now / 1000) + 3600 }), true);
});
