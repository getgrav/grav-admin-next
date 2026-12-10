import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignedDraftName, draftResponseNames, draftUploadName, draftUploadedNames, mediaFailedNames } from '../src/lib/utils/draft-upload.ts';

test('an unchanged name is kept', () => {
	assert.equal(assignedDraftName('photo.png', ['photo.png'], new Set()), 'photo.png');
	assert.equal(assignedDraftName('b.png', ['a.png', 'b.png'], new Set(['a.png'])), 'b.png');
});

test('a random name is the one unclaimed file', () => {
	assert.equal(assignedDraftName('photo.png', ['k3j2h1g0f9d8s7a.png'], new Set()), 'k3j2h1g0f9d8s7a.png');
	assert.equal(assignedDraftName('photo.png', ['aaaaaaaaaaaaaaa.png', 'k3j2h1g0f9d8s7a.png'], new Set(['aaaaaaaaaaaaaaa.png'])), 'k3j2h1g0f9d8s7a.png');
});

test('avoid_overwriting keeps the original as taken and finds the stamped copy', () => {
	const taken = new Set(['photo.png']);
	assert.equal(assignedDraftName('photo.png', ['photo.png', '20261209101530-photo.png'], taken), '20261209101530-photo.png');
});

test('with several unclaimed files the stamped name, then the same extension, wins', () => {
	assert.equal(
		assignedDraftName('photo.png', ['notes.txt', '20261209101530-photo.png', 'other.png'], new Set(['photo.png'])),
		'20261209101530-photo.png',
	);
	assert.equal(assignedDraftName('photo.PNG', ['notes.txt', 'abc.png'], new Set()), 'abc.png');
});

test('nothing new falls back to the original name', () => {
	assert.equal(assignedDraftName('photo.png', [], new Set()), 'photo.png');
	assert.equal(assignedDraftName('photo.png', ['photo.png'], new Set(['photo.png'])), 'photo.png');
});

test('response names come from the media items', () => {
	assert.deepEqual(draftResponseNames({ data: [{ filename: 'a.png' }, { filename: 'b.txt' }, {}, null] }), ['a.png', 'b.txt']);
	assert.deepEqual(draftResponseNames(undefined), []);
	assert.deepEqual(draftResponseNames({ data: 'x' }), []);
});

test('the names the server sends in meta.uploaded are used as they are', () => {
	const body = { data: [{ filename: 'photo.png' }, { filename: 'k3j2h1g0f9d8s7a.png' }], meta: { uploaded: ['k3j2h1g0f9d8s7a.png'] } };
	assert.deepEqual(draftUploadedNames(body), ['k3j2h1g0f9d8s7a.png']);
	assert.equal(draftUploadName('photo.png', body, new Set()), 'k3j2h1g0f9d8s7a.png');
	// The list-diff heuristic would have picked the plain name here.
	assert.equal(draftUploadName('photo.png', body, new Set(['k3j2h1g0f9d8s7a.png'])), 'k3j2h1g0f9d8s7a.png');
	assert.equal(draftUploadName('photo.png', { data: [{ filename: 'photo.png' }, { filename: 'stale.png' }], meta: { uploaded: ['20261209101530-photo.png'] } }, new Set(['photo.png'])), '20261209101530-photo.png');
});

test('with several names in meta.uploaded the first one nobody claimed wins', () => {
	const body = { meta: { uploaded: ['a.png', 'b.png'] } };
	assert.equal(draftUploadName('b.png', body, new Set(['a.png'])), 'b.png');
	assert.equal(draftUploadName('x.png', body, new Set(['a.png', 'b.png'])), 'a.png');
});

test('without meta.uploaded the draft list decides, as before', () => {
	const taken = new Set(['photo.png']);
	const body = { data: [{ filename: 'photo.png' }, { filename: '20261209101530-photo.png' }] };
	assert.equal(draftUploadName('photo.png', body, taken), '20261209101530-photo.png');
	assert.equal(draftUploadName('photo.png', { ...body, meta: {} }, taken), '20261209101530-photo.png');
	assert.equal(draftUploadName('photo.png', { ...body, meta: { uploaded: [] } }, taken), '20261209101530-photo.png');
	assert.equal(draftUploadName('photo.png', undefined, new Set()), 'photo.png');
});

test('meta.uploaded ignores anything that is not a list of names', () => {
	assert.deepEqual(draftUploadedNames({ meta: { uploaded: 'a.png' } }), []);
	assert.deepEqual(draftUploadedNames({ meta: { uploaded: ['a.png', 3, '', null] } }), ['a.png']);
	assert.deepEqual(draftUploadedNames(null), []);
});

test('the files a create could not move come from meta.media_failed', () => {
	assert.deepEqual(mediaFailedNames({ media_failed: ['a.png', 'b.pdf'] }), ['a.png', 'b.pdf']);
	assert.deepEqual(mediaFailedNames({ media_failed: ['a.png', '', 3, null] }), ['a.png']);
	assert.deepEqual(mediaFailedNames({ media_failed: [] }), []);
	assert.deepEqual(mediaFailedNames({ media_failed: 'a.png' }), []);
	assert.deepEqual(mediaFailedNames({}), []);
	assert.deepEqual(mediaFailedNames(undefined), []);
	assert.deepEqual(mediaFailedNames(null), []);
});
