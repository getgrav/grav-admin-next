import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignedDraftName, draftResponseNames } from '../src/lib/utils/draft-upload.ts';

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
