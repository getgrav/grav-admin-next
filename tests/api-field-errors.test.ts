import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apiFieldErrors } from '../src/lib/utils/api-field-errors.ts';

// A save the API refuses (admin2#245): the Flex edit page shows the API's
// message, as the create page does, and marks the fields it names.

test('a 422 names its fields with their messages', () => {
	const err = { error: { status: 422, detail: 'Failed to update object', errors: [{ field: 'year', message: "The year can't be later than 2100." }, { field: 'header.title', message: ' Required ' }] } };
	assert.deepEqual(apiFieldErrors(err), { year: "The year can't be later than 2100.", 'header.title': 'Required' });
});

test('the first message for a field wins, and a field without one shows its name', () => {
	const err = { error: { errors: [{ field: 'year', message: 'first' }, { field: 'year', message: 'second' }, { field: 'isbn' }] } };
	assert.deepEqual(apiFieldErrors(err), { year: 'first', isbn: 'isbn' });
});

test('anything without a field list gives no field errors', () => {
	for (const err of [null, undefined, 'x', new Error('boom'), { error: {} }, { error: { errors: 'year' } }, { error: { errors: [{ message: 'no field' }, null] } }]) {
		assert.deepEqual(apiFieldErrors(err), {});
	}
});

const edit = readFileSync(new URL('../src/routes/flex-objects/[type]/[key]/+page.svelte', import.meta.url), 'utf8');
const detail = readFileSync(new URL('../src/lib/components/flex-objects/FlexDetailTable.svelte', import.meta.url), 'utf8');

test('the edit page shows the API message when a save or a delete is refused', () => {
	assert.match(edit, /apiFieldErrors\(err\)/);
	assert.match(edit, /err\.message : i18n\.t\('ADMIN_NEXT\.FLEX_OBJECTS\.FAILED_TO_SAVE'\)/);
	assert.match(edit, /err\.message : i18n\.t\('ADMIN_NEXT\.FLEX_OBJECTS\.FAILED_TO_DELETE_OBJECT'\)/);
	assert.match(detail, /err\.message : i18n\.t\('ADMIN_NEXT\.FLEX_OBJECTS\.FAILED_TO_DELETE_OBJECT'\)/);
});
