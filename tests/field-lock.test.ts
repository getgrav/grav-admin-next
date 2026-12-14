import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isFieldLocked, LAYOUT_FIELD_TYPES } from '../src/lib/components/blueprint/readonly.ts';

// A Flex translation locks the fields shared across languages; they must read
// as locked at a glance, not only be disabled.

const shared = (name: string) => name !== 'title';

test('isFieldLocked asks the predicate about data fields only', () => {
	assert.equal(isFieldLocked(shared, { name: 'price', type: 'number' }), true);
	assert.equal(isFieldLocked(shared, { name: 'title', type: 'text' }), false);
	assert.equal(isFieldLocked(null, { name: 'price', type: 'number' }), false);
	assert.equal(isFieldLocked(shared, { name: '', type: 'text' }), false);
	for (const type of LAYOUT_FIELD_TYPES) {
		assert.equal(isFieldLocked(shared, { name: 'tabs', type }), false, `${type} passes the question on`);
	}
});

const root = new URL('../src/lib/components/blueprint/', import.meta.url);
const renderer = readFileSync(new URL('FieldRenderer.svelte', root), 'utf8');
const section = readFileSync(new URL('fields/SectionField.svelte', root), 'utf8');
const label = readFileSync(new URL('FieldLabel.svelte', root), 'utf8');
const css = readFileSync(new URL('../../../routes/layout.css', root), 'utf8');

test('a locked field marks its control and its label, wherever the label is drawn', () => {
	assert.match(renderer, /data-field-locked=\{lockedHere \|\| undefined\}/);
	assert.match(renderer, /<FieldLabel [^>]*locked=\{lockedHere\}/);
	assert.match(section, /<FieldLabel [^>]*locked=\{isFieldLocked\(lockCtx\(\), childField\)\}/);
	assert.match(label, /\{#if locked\}[\s\S]*<Lock /);
});

test('the dimming applies to locked fields only, never the whole-form read-only mode', () => {
	assert.match(css, /\[data-field-locked\] \{\s*opacity: 0\.7;/);
	assert.doesNotMatch(css, /fieldset\[data-readonly-field\]:disabled \{[^}]*opacity/);
});

test('a locked toggleable field in a section has its toggle disabled too', () => {
	const toggle = readFileSync(new URL('ToggleableCheckbox.svelte', root), 'utf8');
	assert.match(toggle, /disabled=\{readonlyCtx\(\) \|\| disabled\}/);
	assert.match(section, /<ToggleableCheckbox [^\n]*disabled=\{isFieldLocked\(lockCtx\(\), childField\)\}/);
});

// Review round 2, item 13: the field renderer draws the toggle itself for a
// field nested in columns or a list item; a locked one must be disabled there too.
test('a locked toggleable field drawn by the field renderer has its toggle disabled', () => {
	const toggles = renderer.match(/<ToggleableCheckbox [^\n]*\/>/g) ?? [];
	assert.ok(toggles.length > 0);
	for (const tag of toggles) assert.match(tag, /disabled=\{lockedHere\}/);
});
