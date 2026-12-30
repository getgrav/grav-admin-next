import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorText } from '../src/lib/utils/api-error-body.ts';

test("the API's own title and detail are kept", () => {
	assert.deepEqual(errorText({ status: 422, title: 'Unprocessable Entity', detail: 'No.' }, 422), { title: 'Unprocessable Entity', detail: 'No.' });
	assert.deepEqual(errorText({ title: 'Forbidden' }, 403), { title: 'Forbidden', detail: '' });
});

// getgrav/grav-plugin-admin2#247: each of these came up as an empty toast.
test('JSON the API did not write still gives a message', () => {
	assert.equal(errorText({ error: { type: 'TypeError', message: 'strlen(): bad' } }, 500).detail, 'strlen(): bad');
	assert.equal(errorText({ error: { code: 500, message: 'An error occurred.' } }, 500).detail, 'An error occurred.');
	assert.equal(errorText({ message: 'Access denied' }, 403).detail, 'Access denied');
	assert.equal(errorText({ error: 'Nope' }, 403).detail, 'Nope');
});

test('a body with no text names the status', () => {
	for (const body of [null, {}, [], 'x', { title: '', detail: ' ' }, { error: {} }]) {
		assert.equal(errorText(body, 500).detail, 'Request failed with status 500');
	}
});
