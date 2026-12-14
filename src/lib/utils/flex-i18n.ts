/**
 * Translatable Flex collections (Flex Objects 2 Phase 5B), the pure part.
 *
 * Fields marked `translate: true` hold one value per language; every other
 * field is shared across languages. The API reads and writes one language at
 * a time with `?lang=`, and reports what it knows under each object's
 * `__meta`: `language`, `source_language`, `translatable` (field paths) and
 * `translations` (a status per non-source language). An older server, or a
 * collection that doesn't opt in, sends none of it, and every helper here
 * answers "not translatable" so the UI stays as it was.
 */

export type FlexTranslationStatus = 'complete' | 'partial' | 'missing';

const STATUSES: readonly FlexTranslationStatus[] = ['complete', 'partial', 'missing'];

/** What an object says about its languages, read from `__meta`. */
export interface FlexTranslationInfo {
	/** The language the object is shown in. */
	language: string;
	/** The language the base data is written in. */
	source: string;
	/** Field paths that hold one value per language. */
	translatable: string[];
	/** Status per supported non-source language. */
	translations: Record<string, FlexTranslationStatus>;
}

/** A language code the API accepts in `lang=` / `untranslated=`: `fr`, `pt-BR`, `zh_Hans`. */
export const LANG_CODE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A status map with only known statuses and valid language codes; `null` when there is none. */
export function normalizeStatusMap(raw: unknown): Record<string, FlexTranslationStatus> | null {
	if (!isRecord(raw)) return null;
	const out: Record<string, FlexTranslationStatus> = {};
	for (const [lang, status] of Object.entries(raw)) {
		if (LANG_CODE.test(lang) && STATUSES.includes(status as FlexTranslationStatus)) {
			out[lang] = status as FlexTranslationStatus;
		}
	}
	return out;
}

/**
 * The translation details of an object, or `null` when it isn't translatable
 * (no `translatable` list, an empty one, or no source language).
 */
export function readTranslation(meta: unknown): FlexTranslationInfo | null {
	if (!isRecord(meta)) return null;
	const translatable = Array.isArray(meta.translatable)
		? meta.translatable.filter((p): p is string => typeof p === 'string' && p !== '')
		: [];
	const source = typeof meta.source_language === 'string' ? meta.source_language : '';
	if (translatable.length === 0 || !LANG_CODE.test(source)) return null;
	const language = typeof meta.language === 'string' && LANG_CODE.test(meta.language) ? meta.language : source;
	const translations = normalizeStatusMap(meta.translations) ?? {};
	delete translations[source];
	return { language, source, translatable, translations };
}

/** Whether the object is shown in a language other than its source. */
export function isTranslationView(info: FlexTranslationInfo | null): boolean {
	return !!info && info.language !== info.source;
}

/** Languages the object has content in, for the language switcher: the source plus every started translation. */
export function translatedLangs(info: FlexTranslationInfo): string[] {
	return [info.source, ...Object.keys(info.translations).filter((lang) => info.translations[lang] !== 'missing')];
}

/** Every language the object is kept in, source first: what deleting the item takes with it. */
export function objectLanguages(info: FlexTranslationInfo): string[] {
	return [info.source, ...Object.keys(info.translations).filter((lang) => lang !== info.source)];
}

/** Whether a field path holds a translatable value: listed itself, or inside a listed field. */
export function isTranslatablePath(path: string, translatable: readonly string[]): boolean {
	return translatable.some((t) => path === t || path.startsWith(`${t}.`));
}

/**
 * Whether a form field is shared across languages, so a translation shows it
 * read-only. Fields named with a leading `_` are UI choices (After Save), not
 * data. A field that contains translatable fields is not locked as a whole.
 */
export function isSharedField(name: string, translatable: readonly string[]): boolean {
	if (name === '' || name.startsWith('_')) return false;
	if (isTranslatablePath(name, translatable)) return false;
	if (translatable.some((t) => t.startsWith(`${name}.`))) return false;
	return true;
}

/** A value at a dotted path; a key that itself contains the dots wins. */
export function valueAt(data: unknown, path: string): unknown {
	if (!isRecord(data)) return undefined;
	if (path in data) return data[path];
	let node: unknown = data;
	for (const part of path.split('.')) {
		if (!isRecord(node)) return undefined;
		node = node[part];
	}
	return node;
}

function setAt(target: Record<string, unknown>, path: string, value: unknown): void {
	const parts = path.split('.');
	let node = target;
	for (const part of parts.slice(0, -1)) {
		if (!isRecord(node[part])) node[part] = {};
		node = node[part] as Record<string, unknown>;
	}
	node[parts[parts.length - 1]] = value;
}

function canonical(value: unknown): string {
	if (value === undefined) return 'null';
	if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
	if (isRecord(value)) {
		return `{${Object.keys(value)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
			.join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

/** Empty for a translation: nothing there, or only spaces. Such a value means "not translated". */
function isEmptyValue(value: unknown): boolean {
	if (typeof value === 'string') return value.trim() === '';
	return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}

/**
 * The PATCH body for a translation: only the translatable fields the user
 * changed, nested by path. A translation view starts from values that may be
 * the source language's (fallback), so sending the whole form would copy
 * them into the translation; a field cleared by the user goes as `''`, which
 * the server reads as "not translated".
 */
export function translationPatch(
	data: Record<string, unknown>,
	original: Record<string, unknown>,
	translatable: readonly string[],
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const path of translatable) {
		const now = valueAt(data, path);
		if (canonical(now) === canonical(valueAt(original, path))) continue;
		setAt(out, path, isEmptyValue(now) ? '' : now);
	}
	return out;
}

/**
 * The required-field errors that still block saving a translation. A shared
 * field is locked and never sent, so it isn't the translation's to fill; an
 * empty translatable field means "not translated" and falls back to the
 * source value. What stays is a translatable value that is filled in but
 * incomplete, such as a list row missing a required column.
 */
export function translationErrors(
	errors: Record<string, string>,
	data: Record<string, unknown>,
	translatable: readonly string[],
): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [path, message] of Object.entries(errors)) {
		if (isSharedField(path, translatable) || isEmptyValue(valueAt(data, path))) continue;
		out[path] = message;
	}
	return out;
}

/** The source-language value shown under a translatable field. */
export interface SourceHint {
	text: string;
	/** Long or multi-line text, shown collapsed. */
	long: boolean;
}

const LONG_HINT = 160;

function hintText(value: unknown): string {
	if (isEmptyValue(value)) return '';
	if (typeof value === 'string') return value;
	if (typeof value === 'number' || typeof value === 'boolean') return String(value);
	if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number')) {
		return value.join(', ');
	}
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return '';
	}
}

/** The source-language value of each translatable field that has one, by path. */
export function sourceHints(source: Record<string, unknown> | null, translatable: readonly string[]): Record<string, SourceHint> {
	const out: Record<string, SourceHint> = {};
	if (!source) return out;
	for (const path of translatable) {
		const text = hintText(valueAt(source, path)).trim();
		if (text === '') continue;
		out[path] = { text, long: text.length > LONG_HINT || text.includes('\n') };
	}
	return out;
}

// ── Lists ────────────────────────────────────────────────────────────────

/** One language badge in the list's Languages column. */
export interface StatusBadge {
	lang: string;
	status: FlexTranslationStatus;
}

/** Badges for a row's status map, in the site's language order (unknown languages last, by name). */
export function statusBadges(raw: unknown, order: readonly string[] = []): StatusBadge[] {
	const map = normalizeStatusMap(raw);
	if (!map) return [];
	const rank = (lang: string) => {
		const i = order.indexOf(lang);
		return i === -1 ? order.length : i;
	};
	return Object.keys(map)
		.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
		.map((lang) => ({ lang, status: map[lang] }));
}

/** How each status looks: tinted like the shared Badge variants (success, warning, muted). */
export const STATUS_STYLE: Record<FlexTranslationStatus, string> = {
	complete: 'bg-emerald-600/10 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
	partial: 'bg-amber-500/10 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
	missing: 'bg-muted text-muted-foreground/70',
};

/** What a page of list rows says about the collection's languages; `null` when no row carries a status map. */
export interface ListTranslation {
	/** Non-source languages, from the rows' status maps. */
	languages: string[];
	/** The source language, when the rows name it. */
	source: string | null;
	/** Translatable field paths, when the rows list them. */
	translatable: string[] | null;
}

export function listTranslation(rows: readonly Record<string, unknown>[]): ListTranslation | null {
	const languages = new Set<string>();
	let found = false;
	let source: string | null = null;
	let translatable: string[] | null = null;
	for (const row of rows) {
		const meta = row.__meta;
		if (!isRecord(meta)) continue;
		const map = normalizeStatusMap(meta.translations);
		if (!map) continue;
		// A row listing no translatable field: none the caller may read, so nothing to translate.
		if (Array.isArray(meta.translatable) && !meta.translatable.some((p) => typeof p === 'string' && p !== '')) continue;
		found = true;
		for (const lang of Object.keys(map)) languages.add(lang);
		if (!source && typeof meta.source_language === 'string' && LANG_CODE.test(meta.source_language)) source = meta.source_language;
		if (!translatable && Array.isArray(meta.translatable)) {
			translatable = meta.translatable.filter((p): p is string => typeof p === 'string' && p !== '');
		}
	}
	if (!found) return null;
	if (source) languages.delete(source);
	return { languages: [...languages], source, translatable };
}

/**
 * What the directory metadata says about the collection's languages
 * (`translate: { source, fields }`), so the list shows its language tools
 * before any row tells it, on an empty collection or an empty result too.
 * `null` from an older server or a collection that isn't translatable.
 */
export function directoryTranslation(translate: unknown, siteLangs: readonly string[]): ListTranslation | null {
	if (!isRecord(translate)) return null;
	const fields = Array.isArray(translate.fields)
		? translate.fields.filter((p): p is string => typeof p === 'string' && p !== '')
		: [];
	const source = typeof translate.source === 'string' && LANG_CODE.test(translate.source) ? translate.source : '';
	if (fields.length === 0 || source === '') return null;
	return { languages: siteLangs.filter((lang) => lang !== source && LANG_CODE.test(lang)), source, translatable: fields };
}

/**
 * The list's language tools for this caller. A `translate` block in the
 * directory metadata decides: with no field the caller may read, there is
 * nothing to translate and the rows' status maps don't count. Without the
 * block (an older server, or the metadata not loaded yet) the rows decide.
 */
export function collectionTranslation(
	translate: unknown,
	siteLangs: readonly string[],
	rows: ListTranslation | null,
): ListTranslation | null {
	if (!isRecord(translate)) return rows;
	const known = directoryTranslation(translate, siteLangs);
	return known ? mergeListTranslation(known, rows) : null;
}

/** Keep what an earlier page taught about the collection when a later page has no rows to tell. */
export function mergeListTranslation(known: ListTranslation | null, next: ListTranslation | null): ListTranslation | null {
	if (!next) return known;
	if (!known) return next;
	const languages = [...new Set([...known.languages, ...next.languages])];
	const source = next.source ?? known.source;
	return {
		languages: source ? languages.filter((l) => l !== source) : languages,
		source,
		translatable: next.translatable ?? known.translatable,
	};
}

/**
 * The `ignored` list of a translation PATCH: shared fields the body carried
 * and the server didn't write. Read from the envelope's `meta`, or from the
 * object's `__meta` when the server puts it there.
 */
export function ignoredFields(...sources: unknown[]): string[] {
	for (const source of sources) {
		const ignored = source && typeof source === 'object' ? (source as { ignored?: unknown }).ignored : undefined;
		if (Array.isArray(ignored)) return ignored.filter((f): f is string => typeof f === 'string');
	}
	return [];
}

/** `lang=` for a request, only on a site with more than one language. */
export function langParam(lang: string | null | undefined): Record<string, string> {
	return lang && LANG_CODE.test(lang) ? { lang } : {};
}

/** `untranslated=` from the address bar, or `''`. */
export function readUntranslated(params: URLSearchParams): string {
	const value = params.get('untranslated') ?? '';
	return LANG_CODE.test(value) ? value : '';
}

/** The list's language params: `untranslated=` (kept in the address bar) and, for requests, `lang=`. */
export function listLangParams(options: { lang?: string | null; untranslated?: string | null }): Record<string, string> {
	const params: Record<string, string> = { ...langParam(options.lang) };
	if (options.untranslated && LANG_CODE.test(options.untranslated)) params.untranslated = options.untranslated;
	return params;
}

// ── Create screen ────────────────────────────────────────────────────────

/** A blueprint field as far as this module needs it. */
interface FieldLike {
	name?: string;
	translate?: unknown;
	fields?: FieldLike[];
}

/** Paths of blueprint fields marked `translate: true`. */
export function blueprintTranslatable(fields: readonly FieldLike[] | null | undefined): string[] {
	const out: string[] = [];
	const walk = (list: readonly FieldLike[]) => {
		for (const field of list) {
			if (field.translate === true && typeof field.name === 'string' && field.name !== '') out.push(field.name);
			else if (Array.isArray(field.fields)) walk(field.fields);
		}
	};
	walk(fields ?? []);
	return out;
}

/**
 * The translatable fields of a collection for the create screen: the
 * metadata's `translate.fields` when the server sends the block (an empty
 * list means none the caller may read), else the blueprint's hints.
 */
export function translatableFields(translate: unknown, fields: readonly FieldLike[] | null | undefined): string[] {
	if (isRecord(translate)) {
		return Array.isArray(translate.fields) ? translate.fields.filter((p): p is string => typeof p === 'string' && p !== '') : [];
	}
	return blueprintTranslatable(fields);
}

/**
 * Whether the create screen explains that a new item is written in the
 * source language: the collection is translatable and the content language
 * is another one. With the source unknown, the site's default stands in
 * (the language the server fills in when a blueprint names none).
 */
export function createLanguageNote(options: {
	translatable: readonly string[];
	activeLang: string;
	source: string | null;
	defaultLang: string;
	multilingual: boolean;
}): { source: string } | null {
	if (!options.multilingual || options.translatable.length === 0 || !options.activeLang) return null;
	const source = options.source || options.defaultLang;
	if (!source || source === options.activeLang) return null;
	return { source };
}
