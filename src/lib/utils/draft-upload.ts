/**
 * Which stored name a draft upload ended up with.
 *
 * A draft upload answers with the whole draft's media list, not with the name
 * of the file just sent, and the server may have renamed it: `random_name`
 * writes a random name with the same extension, `avoid_overwriting` puts a
 * `YmdHis-` prefix in front of a name that is already taken. The form has to
 * store, preview and delete the file under the name the server used.
 *
 * The server names the files of the request in `meta.uploaded`, which is what
 * {@link draftUploadName} uses. Without it (an older server) the name is worked
 * out from the list: `names` is the draft's file list after the upload and
 * `taken` holds the names earlier uploads of this draft already settled on, so
 * the new name is the one file in the list nobody claimed yet.
 */
export function assignedDraftName(original: string, names: string[], taken: ReadonlySet<string>): string {
	const fresh = names.filter((name) => !taken.has(name));
	if (fresh.length === 0) return original;

	// A stamped copy is always the newer file, even when a stale one with the plain name is still there.
	const stamped = fresh.find((name) => name === `${name.slice(0, 14)}-${original}` && /^\d{14}-/.test(name));
	if (stamped) return stamped;
	if (fresh.includes(original)) return original;
	if (fresh.length === 1) return fresh[0];

	// More than one unclaimed file (an upload left in the draft by a failed delete,
	// or two fields uploading at once): prefer the one that looks like this file.
	const extension = extensionOf(original);
	return fresh.find((name) => extensionOf(name) === extension) ?? original;
}

function extensionOf(name: string): string {
	const dot = name.lastIndexOf('.');
	return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

/** The `filename`s in a draft upload response body (`{ data: MediaItem[] }`), if it has any. */
export function draftResponseNames(body: unknown): string[] {
	const data = (body as { data?: unknown } | null | undefined)?.data;
	if (!Array.isArray(data)) return [];
	return data
		.map((item) => (item as { filename?: unknown } | null)?.filename)
		.filter((name): name is string => typeof name === 'string' && name !== '');
}

/** The names the server stored this request's files under (`meta.uploaded`), if the response has them. */
export function draftUploadedNames(body: unknown): string[] {
	const uploaded = (body as { meta?: { uploaded?: unknown } | null } | null | undefined)?.meta?.uploaded;
	if (!Array.isArray(uploaded)) return [];
	return uploaded.filter((name): name is string => typeof name === 'string' && name !== '');
}

/** The draft files a create couldn't move to the new object (`meta.media_failed` of the create response), if it names any. */
export function mediaFailedNames(meta: unknown): string[] {
	const failed = (meta as { media_failed?: unknown } | null | undefined)?.media_failed;
	if (!Array.isArray(failed)) return [];
	return failed.filter((name): name is string => typeof name === 'string' && name !== '');
}

/**
 * The name a draft upload was stored under, from its response body: the server's
 * `meta.uploaded` when it sends one, else a guess from the draft's file list.
 */
export function draftUploadName(original: string, body: unknown, taken: ReadonlySet<string>): string {
	const uploaded = draftUploadedNames(body);
	if (uploaded.length > 0) return uploaded.find((name) => !taken.has(name)) ?? uploaded[0];
	return assignedDraftName(original, draftResponseNames(body), taken);
}
