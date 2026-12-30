import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { flexViewQuery, rememberFlexFocus, rememberFlexView, takeFlexFocus } from '../src/lib/utils/flex-list-return.ts';

// Run: node --test tests/flex-list-return.test.ts

beforeEach(() => {
	const items = new Map<string, string>();
	Object.defineProperty(globalThis, 'sessionStorage', {
		configurable: true,
		value: {
			getItem: (k: string) => items.get(k) ?? null,
			setItem: (k: string, v: string) => void items.set(k, v),
		},
	});
});

test('each collection goes back to its own view', () => {
	rememberFlexView('books', 'page=2&filters%5Bgenre%5D%5Bin%5D=sf');
	rememberFlexView('authors', 'sort=name&order=desc');
	assert.equal(flexViewQuery('books'), '?page=2&filters%5Bgenre%5D%5Bin%5D=sf');
	assert.equal(flexViewQuery('authors'), '?sort=name&order=desc');
	assert.equal(flexViewQuery('contacts'), '');
});

test('a list put back to its defaults is remembered as that', () => {
	rememberFlexView('books', 'page=2');
	rememberFlexView('books', '');
	assert.equal(flexViewQuery('books'), '');
});

test('the opened object is handed out once, and only to its own list', () => {
	rememberFlexFocus('books', 'b12');
	assert.equal(takeFlexFocus('books'), 'b12');
	assert.equal(takeFlexFocus('books'), null);

	rememberFlexFocus('books', 'b12');
	assert.equal(takeFlexFocus('authors'), null);
	assert.equal(takeFlexFocus('books'), null);
});

test('blocked storage leaves the plain list', () => {
	Object.defineProperty(globalThis, 'sessionStorage', {
		configurable: true,
		get() {
			throw new Error('denied');
		},
	});
	rememberFlexView('books', 'page=2');
	rememberFlexFocus('books', 'b12');
	assert.equal(flexViewQuery('books'), '');
	assert.equal(takeFlexFocus('books'), null);
});
