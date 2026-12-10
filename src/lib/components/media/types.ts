import type { MediaItem } from '$lib/api/endpoints/media';
import type { LocalPreviews } from '$lib/utils/local-previews';

/**
 * Shared reactive context for page media items.
 * Set by the page editor, read by FilePickerField, written by PageMedia.
 */
export interface PageMediaContext {
	readonly items: MediaItem[];
	update(items: MediaItem[]): void;
	/**
	 * Persist a manual ordering of page media as `header.media_order`. Receives
	 * the ordered filename list. Page mode only — flex/object sources omit it.
	 */
	setOrder?(filenames: string[]): void;
	/** True when the page already has a `media_order` in effect. */
	readonly orderActive?: boolean;
	/**
	 * True when the user may view the page but not change it, so its media
	 * can be looked at and copied but not added to, removed, reordered or
	 * described (admin2#209).
	 */
	readonly readonly?: boolean;
	/**
	 * True when the media panel itself is view-only. Usually the same as
	 * `readonly`, but a user with media rights on a page without rules can
	 * change its media while the page's fields stay read-only (admin2#209).
	 * Falls back to `readonly` when a host doesn't say.
	 */
	readonly mediaReadonly?: boolean;
}

/**
 * Where blueprint media/file fields read, write, and delete attached media.
 * Set by the host edit route — the flex-object editor points it at the
 * flex-object media endpoints — and read by PageMedia, PageMediaField, and
 * FileField. When no source is provided the fields fall back to the legacy
 * page-media path derived from the `pageRoute` context.
 *
 * `apiBase` is the relative API path with no leading slash and no trailing
 * `/media` segment, e.g. `flex-objects/contacts/abc123`. `null` means the
 * source is not resolved yet (e.g. a not-yet-saved object) and requests
 * should be skipped.
 *
 * `invalidationKeys` are the channels to emit after an upload/delete so other
 * views refresh — XHR uploads bypass the API client's automatic invalidation.
 */
export interface MediaSource {
	apiBase: string | null;
	invalidationKeys: string[];
	/**
	 * Set by a create screen whose uploads go into a draft folder (Flex
	 * Objects). The server URLs of draft files aren't served by the web
	 * server, so file fields preview the picked File from the browser, and
	 * tell the host when a file is removed so it can leave the draft.
	 */
	draft?: DraftMedia;
}

export interface DraftMedia {
	previews: LocalPreviews;
	/**
	 * The names the draft's files were stored under (the server may rename an
	 * upload), so each new upload can tell which file in the draft is its own.
	 */
	taken: Set<string>;
	/** A file was removed from a field before the first save. */
	removeFile(filename: string): void;
}

/** Which picker tab a value came from — also the `sources` blueprint vocabulary. */
export type MediaSourceKind = 'page' | 'site' | 'url';

/** One pick made in the shared media picker (MediaSourceTabs). */
export interface MediaSelection {
	/**
	 * The value to store: a bare filename for page media, a `media://path/file`
	 * stream path for site media, or the URL exactly as typed.
	 */
	value: string;
	/** Absolute URL for previewing the pick. */
	display: string;
	/** Resolved alt text (sidecar alt → title → filename), or what was typed. */
	alt: string;
	/** The tab that produced it. */
	source: MediaSourceKind;
	/** The underlying page-media item, when the page tab produced it. */
	item?: MediaItem;
}
