import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptCache } from '../src/lib/utils/kept-cache.ts';

test('keptCache: shares an answer until it is too old or cleared', async () => {
	let clock = 0;
	let loads = 0;
	const cache = keptCache<number>(() => clock);
	const load = () => Promise.resolve(++loads);

	assert.equal(await cache.get('books', load, 1000), 1);
	clock = 999;
	assert.equal(await cache.get('books', load, 1000), 1);
	// Another key, another load.
	assert.equal(await cache.get('authors', load, 1000), 2);
	clock = 1000;
	assert.equal(await cache.get('books', load, 1000), 3);
	// A Builder save clears it: the next read loads again.
	cache.clear();
	assert.equal(await cache.get('books', load, 1000), 4);
});

test('keptCache: a failed load is not kept', async () => {
	let fail = true;
	const cache = keptCache<string>(() => 0);
	const load = () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve('ok'));

	await assert.rejects(cache.get('x', load, 60_000));
	// Let the cache drop the failed entry.
	await new Promise((r) => setTimeout(r, 0));
	fail = false;
	assert.equal(await cache.get('x', load, 60_000), 'ok');
});
