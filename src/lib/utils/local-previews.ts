import { SvelteMap } from 'svelte/reactivity';

/**
 * Browser-side previews for files that were just uploaded but have no URL the
 * web server can serve yet, such as files in a create-screen draft (they sit
 * under `tmp/`). Keyed by filename; each preview is an object URL made from
 * the File the user picked, so it must be revoked when it's no longer shown.
 */
export class LocalPreviews {
	#urls = new SvelteMap<string, string>();
	#create: (blob: Blob) => string;
	#revoke: (url: string) => void;

	constructor(
		create: (blob: Blob) => string = (b) => URL.createObjectURL(b),
		revoke: (url: string) => void = (u) => URL.revokeObjectURL(u),
	) {
		this.#create = create;
		this.#revoke = revoke;
	}

	/** The preview URL for a filename, if one was added. */
	get(name: string): string | undefined {
		return this.#urls.get(name);
	}

	/** Preview a file under a name, replacing (and revoking) an earlier one. */
	add(name: string, blob: Blob): void {
		this.revoke(name);
		this.#urls.set(name, this.#create(blob));
	}

	/** Drop one preview and free its object URL. */
	revoke(name: string): void {
		const url = this.#urls.get(name);
		if (url === undefined) return;
		this.#revoke(url);
		this.#urls.delete(name);
	}

	/** Drop every preview, for a page that is going away or starting over. */
	revokeAll(): void {
		for (const url of this.#urls.values()) this.#revoke(url);
		this.#urls.clear();
	}
}
