import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// An account is addressed as /users/{username}, in the API and in the admin's
// own routes. A username goes into those paths encoded: unencoded, a URL parser
// drops trailing spaces and tabs and everything after `#`, and the API router
// decodes `%xx`, so `admin ` or `admin#x` would load, save or delete `admin`.

const root = new URL('../src/', import.meta.url).pathname;

function sourceFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const file = join(dir, entry.name);
		if (entry.isDirectory()) return sourceFiles(file);
		return /\.(svelte|ts)$/.test(entry.name) ? [file] : [];
	});
}

test('every /users/<username> path encodes the username', () => {
	// `/users/${x}` in a template literal or `/users/{x}` in a Svelte attribute,
	// where x is not already an encodeURIComponent(...) call or a pre-encoded key.
	const pattern = /\/users\/(\$\{|\{)(?!encodeURIComponent\()(?!k\})/g;
	const offenders: string[] = [];
	for (const file of sourceFiles(root)) {
		const lines = readFileSync(file, 'utf8').split('\n');
		lines.forEach((line, i) => {
			if (/^\s*(\*|\/\/|\/\*)/.test(line)) return; // comments document the route, they don't build it
			if (pattern.test(line)) offenders.push(`${relative(root, file)}:${i + 1}: ${line.trim()}`);
			pattern.lastIndex = 0;
		});
	}
	assert.deepEqual(offenders, []);
});

test('an encoded username comes back unchanged from the URL', () => {
	const base = 'https://example.test/api/v1';
	for (const username of ['admin ', 'ad\tmin', 'admin#x', 'admi%6E', ' admin', 'bill.bailey']) {
		const url = new URL(`${base}/users/${encodeURIComponent(username)}`);
		const segment = url.pathname.slice('/api/v1/users/'.length);
		assert.equal(decodeURIComponent(segment), username);
	}
});
