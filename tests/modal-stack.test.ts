import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTopModal, trapTab } from '../src/lib/utils/modal-stack.ts';

function root(...open: object[]) {
	return { querySelectorAll: () => open } as unknown as ParentNode;
}

test('isTopModal: only the last open dialog is on top', () => {
	const sheet = {};
	const confirm = {};
	assert.equal(isTopModal(sheet as Element, root(sheet)), true);
	assert.equal(isTopModal(sheet as Element, root(sheet, confirm)), false);
	assert.equal(isTopModal(confirm as Element, root(sheet, confirm)), true);
	assert.equal(isTopModal(null, root(sheet)), false);
	// Not open at all (already removed from the page).
	assert.equal(isTopModal(sheet as Element, root()), false);
});

function item(name: string, visible = true) {
	return { name, offsetParent: visible ? {} : null, focused: false, focus() { this.focused = true; } };
}

function key(shiftKey = false, k = 'Tab') {
	return { key: k, shiftKey, prevented: false, preventDefault() { this.prevented = true; } };
}

test('trapTab: wraps at both ends and pulls focus back in', () => {
	const a = item('a');
	const hidden = item('hidden', false);
	const b = item('b');
	const inside = new Set<object>([a, hidden, b]);
	const container = { querySelectorAll: () => [a, hidden, b], contains: (el: object) => inside.has(el) } as unknown as HTMLElement;

	// Tab on the last visible item goes to the first.
	let e = key();
	trapTab(e, container, b as unknown as Element);
	assert.equal(e.prevented, true);
	assert.equal(a.focused, true);

	// Shift+Tab on the first goes to the last.
	a.focused = false;
	e = key(true);
	trapTab(e, container, a as unknown as Element);
	assert.equal(e.prevented, true);
	assert.equal(b.focused, true);

	// Focus outside the dialog comes back to its first item.
	a.focused = false;
	e = key();
	trapTab(e, container, {} as Element);
	assert.equal(e.prevented, true);
	assert.equal(a.focused, true);

	// Anything else is left to the browser.
	e = key(false, 'Enter');
	trapTab(e, container, b as unknown as Element);
	assert.equal(e.prevented, false);
});
