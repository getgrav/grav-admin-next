import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isUrlValue } from '../src/lib/utils/flex-cell.ts';

test('an absolute http or https value is a link', () => {
	assert.equal(isUrlValue('http://example.com'), true);
	assert.equal(isUrlValue('https://example.com/a?b=1#c'), true);
});

test('script, data and other schemes are never links', () => {
	assert.equal(isUrlValue("javascript:fetch('/api/v1/users')"), false);
	assert.equal(isUrlValue('javascript://example.com/%0Aalert(1)'), false);
	assert.equal(isUrlValue('JavaScript:alert(1)'), false);
	assert.equal(isUrlValue(' javascript:alert(1)'), false);
	assert.equal(isUrlValue('data:text/html,<script>alert(1)</script>'), false);
	assert.equal(isUrlValue('vbscript:msgbox(1)'), false);
	assert.equal(isUrlValue('ftp://example.com'), false);
});

test('relative, scheme-relative and non-string values are not links', () => {
	assert.equal(isUrlValue('/admin'), false);
	assert.equal(isUrlValue('//example.com'), false);
	assert.equal(isUrlValue('example.com'), false);
	assert.equal(isUrlValue(''), false);
	assert.equal(isUrlValue(null), false);
	assert.equal(isUrlValue(undefined), false);
	assert.equal(isUrlValue(['https://example.com']), false);
});
