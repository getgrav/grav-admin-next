import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDraftId } from '../src/lib/utils/draft-id.ts';

// The server only accepts a UUID v4 as a draft id (Flex Objects 2.0).
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('draft ids are UUID v4 and unique', () => {
	const a = newDraftId();
	const b = newDraftId();
	assert.match(a, UUID_V4);
	assert.notEqual(a, b);
});

test('without randomUUID (plain http) the fallback still makes a UUID v4', () => {
	const original = crypto.randomUUID;
	Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
	try {
		for (let i = 0; i < 50; i++) assert.match(newDraftId(), UUID_V4);
	} finally {
		Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
	}
});
