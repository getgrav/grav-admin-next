import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	compileHighlight,
	compileHighlights,
	highlightClassName,
	highlightFlags,
	NonEmptyRegExp,
	onceCache,
	MAX_PATTERN_LENGTH,
} from '../src/lib/components/editors/highlights.ts';

// getgrav/grav-plugin-admin2#243: plugins tint their own syntax (a theme's
// shortcode tags) in the markdown editor. Patterns come from plugins, so a bad
// one must be skipped, never break the editor.

function quietly<T>(fn: () => T): { result: T; warnings: number } {
	const original = console.warn;
	let warnings = 0;
	console.warn = () => { warnings++; };
	try {
		return { result: fn(), warnings };
	} finally {
		console.warn = original;
	}
}

function matches(re: RegExp, text: string): string[] {
	re.lastIndex = 0;
	const out: string[] = [];
	let m: RegExpExecArray | null;
	let guard = 0;
	while ((m = re.exec(text))) {
		out.push(m[0]);
		if (++guard > 100) throw new Error('exec never stopped');
	}
	return out;
}

test('a shortcode pattern compiles global, with its classes', () => {
	const c = compileHighlight({ id: 'figure', pattern: '\\[/?figure[^\\]]*\\]', token: 'tag', class: 'figure-tag' });
	assert.ok(c);
	assert.equal(c.regexp.flags, 'g');
	assert.equal(c.className, 'cm-plugin-highlight cm-plugin-token-tag cm-plugin-figure-tag');
	assert.deepEqual(matches(c.regexp, 'Before [figure src="a.jpg"]Caption[/figure] after'), ['[figure src="a.jpg"]', '[/figure]']);
});

test('allowed flags are kept, g is always added, anything else skips the entry', () => {
	assert.equal(highlightFlags(undefined), 'g');
	assert.equal(highlightFlags(''), 'g');
	assert.equal(highlightFlags('gimi'), 'gim');
	assert.equal(highlightFlags('su'), 'gsu');
	assert.equal(highlightFlags('y'), null);
	assert.equal(highlightFlags(3), null);

	const { result, warnings } = quietly(() => compileHighlight({ id: 'sticky', pattern: 'x', flags: 'y' }));
	assert.equal(result, null);
	assert.equal(warnings, 1);
	assert.equal(compileHighlight({ id: 'ci', pattern: 'todo', flags: 'i' })?.regexp.flags, 'gi');
});

test('an invalid pattern is skipped with a warning instead of throwing', () => {
	const { result, warnings } = quietly(() => compileHighlight({ id: 'broken', pattern: '[unclosed' }));
	assert.equal(result, null);
	assert.equal(warnings, 1);
});

test('entries without a usable id or pattern are skipped', () => {
	assert.equal(compileHighlight(null), null);
	assert.equal(compileHighlight('x'), null);
	assert.equal(compileHighlight({ pattern: 'x' }), null);
	assert.equal(compileHighlight({ id: 'has space', pattern: 'x' }), null);
	assert.equal(compileHighlight({ id: 'empty', pattern: '  ' }), null);
	assert.equal(compileHighlight({ id: 'long', pattern: 'a'.repeat(MAX_PATTERN_LENGTH + 1) }), null);
});

test('empty matches are stepped over, so exec always ends', () => {
	// `x*` and `\b` match the empty string; a plain global RegExp would hand
	// CodeMirror's MatchDecorator the same empty match forever.
	assert.deepEqual(matches(new NonEmptyRegExp('x*', 'g'), 'axxbx'), ['xx', 'x']);
	assert.deepEqual(matches(new NonEmptyRegExp('\\b', 'g'), 'a b'), []);
	assert.deepEqual(matches(new NonEmptyRegExp('(?=a)', 'gu'), '😀a😀a'), []);
	assert.deepEqual(matches(new NonEmptyRegExp('a*', 'gu'), '😀aa'), ['aa']);
});

test('class names only use known tokens and safe classes', () => {
	assert.equal(highlightClassName({ token: 'keyword' }), 'cm-plugin-highlight cm-plugin-token-keyword');
	assert.equal(highlightClassName({ token: 'rainbow' as never }), 'cm-plugin-highlight');
	assert.equal(highlightClassName({ class: 'my-tag' }), 'cm-plugin-highlight cm-plugin-my-tag');
	assert.equal(highlightClassName({ class: 'x" onclick="y' }), 'cm-plugin-highlight');
});

test('a payload compiles to the usable highlights, first of each id wins', () => {
	const { result } = quietly(() => compileHighlights({
		highlights: [
			{ id: 'a', pattern: 'one', token: 'tag' },
			{ id: 'bad', pattern: '(' },
			{ id: 'a', pattern: 'two' },
			{ id: 'b', pattern: 'three', class: 'note' },
		],
	}));
	assert.deepEqual(result.map((h) => [h.id, h.regexp.source]), [['a', 'one'], ['b', 'three']]);
	assert.deepEqual(compileHighlights(null), []);
	assert.deepEqual(compileHighlights({ highlights: 'nope' }), []);
});

test('the decorations cache loads once and shares the answer', async () => {
	let loads = 0;
	const cache = onceCache(() => Promise.resolve({ n: ++loads }), { n: 0 });
	const [a, b] = await Promise.all([cache.get(), cache.get()]);
	assert.equal(a.n, 1);
	assert.equal(b, a);
	assert.equal((await cache.get()).n, 1);
	cache.clear();
	assert.equal((await cache.get()).n, 2);
});

test('a failed load gives the fallback and is tried again next time', async () => {
	let fail = true;
	let loads = 0;
	const cache = onceCache(() => {
		loads++;
		return fail ? Promise.reject(new Error('offline')) : Promise.resolve({ highlights: ['ok'] });
	}, { highlights: [] as string[] });
	assert.deepEqual(await cache.get(), { highlights: [] });
	fail = false;
	assert.deepEqual(await cache.get(), { highlights: ['ok'] });
	assert.equal(loads, 2);
});

test('a failed load after clear() leaves the newer cached load alone', async () => {
	let calls = 0;
	let rejectFirst: (e: Error) => void = () => {};
	const cache = onceCache<string>(() => {
		calls++;
		return calls === 1 ? new Promise<string>((_, rej) => { rejectFirst = rej; }) : Promise.resolve('second');
	}, 'fallback');
	const first = cache.get();
	cache.clear();
	assert.equal(await cache.get(), 'second');
	rejectFirst(new Error('boom'));
	assert.equal(await first, 'fallback');
	assert.equal(await cache.get(), 'second');
	assert.equal(calls, 2);
});

test('a lone high surrogate steps one code unit, so the next match is kept', () => {
	const re = new NonEmptyRegExp('foo|', 'gu');
	const m = re.exec('\uD800foo');
	assert.ok(m);
	assert.equal(m[0], 'foo');
});
