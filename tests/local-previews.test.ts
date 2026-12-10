import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalPreviews } from '../src/lib/utils/local-previews.ts';

function make() {
	let n = 0;
	const revoked: string[] = [];
	const previews = new LocalPreviews(
		() => `blob:${++n}`,
		(url) => revoked.push(url),
	);
	return { previews, revoked };
}

test('a preview is looked up by filename', () => {
	const { previews } = make();
	assert.equal(previews.get('photo.png'), undefined);
	previews.add('photo.png', new Blob(['x']));
	assert.equal(previews.get('photo.png'), 'blob:1');
});

test('removing a preview revokes its URL once', () => {
	const { previews, revoked } = make();
	previews.add('photo.png', new Blob(['x']));
	previews.revoke('photo.png');
	previews.revoke('photo.png');
	assert.equal(previews.get('photo.png'), undefined);
	assert.deepEqual(revoked, ['blob:1']);
});

test('re-adding a name revokes the earlier URL', () => {
	const { previews, revoked } = make();
	previews.add('photo.png', new Blob(['x']));
	previews.add('photo.png', new Blob(['y']));
	assert.equal(previews.get('photo.png'), 'blob:2');
	assert.deepEqual(revoked, ['blob:1']);
});

test('revokeAll frees every preview', () => {
	const { previews, revoked } = make();
	previews.add('a.png', new Blob(['x']));
	previews.add('b.png', new Blob(['y']));
	previews.revokeAll();
	assert.deepEqual(revoked.sort(), ['blob:1', 'blob:2']);
	assert.equal(previews.get('a.png'), undefined);
});
