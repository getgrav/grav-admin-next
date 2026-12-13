import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPluginApi, type PluginApi, type PluginApiClient } from '../src/lib/utils/plugin-api.ts';

// getgrav/grav-plugin-admin2#197: plugin code gets Admin2's API client as
// window.__GRAV_API, so a plugin endpoint's X-Invalidates reaches the screen.

function fakeClient() {
	const calls: unknown[][] = [];
	const record = (method: string) => async (...args: unknown[]) => {
		calls.push([method, ...args]);
		return { ok: method };
	};
	const client = {
		get: record('get'),
		post: record('post'),
		patch: record('patch'),
		put: record('put'),
		delete: record('delete'),
		uploadFile: record('uploadFile'),
		requestRaw: record('requestRaw'),
		retryPending: record('retryPending'),
		clearShortCache: record('clearShortCache'),
	};
	return { client: client as unknown as PluginApiClient, calls };
}

test('every method goes through the client with its arguments untouched', async () => {
	const { client, calls } = fakeClient();
	const bridge = createPluginApi(client);

	assert.deepEqual(await bridge.get('/stock/42', { lang: 'en' }), { ok: 'get' });
	await bridge.post('/stock/42/add', { qty: 3 });
	await bridge.patch('/stock/42', { qty: 5 });
	await bridge.put('/stock/42', { qty: 6 });
	await bridge.delete('/stock/42');

	assert.deepEqual(calls, [
		['get', '/stock/42', { lang: 'en' }],
		['post', '/stock/42/add', { qty: 3 }],
		['patch', '/stock/42', { qty: 5 }],
		['put', '/stock/42', { qty: 6 }],
		['delete', '/stock/42', undefined],
	]);
});

test('only the six request methods are handed to plugins', () => {
	const { client } = fakeClient();
	assert.deepEqual(Object.keys(createPluginApi(client)).sort(), ['delete', 'get', 'patch', 'post', 'put', 'upload']);
});

// admin2#242: plugin pages upload files through the client, not a hand-rolled fetch().
test('upload goes through uploadFile with only the public options', async () => {
	const { client, calls } = fakeClient();
	const bridge = createPluginApi(client);
	const file = new File(['zip'], 'site.zip');
	await bridge.upload('/my-plugin/validate', file, {
		fields: { mode: 'dry-run' },
		method: 'PUT',
		retry: false,
	} as never);
	assert.deepEqual(calls, [['uploadFile', '/my-plugin/validate', file, { fieldName: undefined, fields: { mode: 'dry-run' } }]]);
});

test('post with a FormData body is sent as multipart, not JSON', async () => {
	const { client, calls } = fakeClient();
	const form = new FormData();
	form.append('file', new File(['zip'], 'site.zip'));
	await createPluginApi(client).post('/my-plugin/validate', form);
	assert.deepEqual(calls, [['uploadFile', '/my-plugin/validate', form]]);
});

test('a failed call rejects with the client error, status included', async () => {
	const err = Object.assign(new Error('Stock record not found'), { status: 404 });
	const client = { get: async () => { throw err; } } as unknown as PluginApiClient;
	await assert.rejects(createPluginApi(client).get('/stock/missing'), (e: unknown) => e === err);
});
