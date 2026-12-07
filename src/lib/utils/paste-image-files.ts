/**
 * Which image files a paste or drop into a page editor should upload
 * (getgrav/grav-premium-issues#642).
 *
 * Excel, Word, PowerPoint, LibreOffice and Numbers put a picture of what was
 * copied on the clipboard next to its text (and usually its HTML and RTF).
 * Remote desktop and VM clipboards often pass on only the text and the picture.
 * The picture is uploaded only when there is nothing else worth pasting: a
 * screenshot, a file copied in Finder or a file manager, or a browser's Copy
 * Image. Those carry text too, but only the image's address or file name, so
 * text made of nothing but URLs and image file names doesn't count.
 *
 * Editor Pro carries the same function in admin/assets/editor-pro.js; keep the
 * two in step.
 */

/** The parts of a DataTransfer this reads. */
export interface PasteTransfer {
	readonly files?: ArrayLike<File> | null;
	getData?(format: string): string;
}

/** Whether a file is one the editors should hand over (an image of any kind). */
export function isImageFile(file: File): boolean {
	return file.type.startsWith('image/') || (file.type === '' && /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(file.name));
}

/**
 * The image files to upload for a paste or drop, or none when the clipboard
 * has HTML or text to paste instead.
 */
export function pasteImageFiles(transfer: PasteTransfer | null | undefined): File[] {
	const files = Array.from(transfer?.files ?? []).filter(isImageFile);
	if (files.length === 0) return files;
	if (htmlHasContent(readData(transfer, 'text/html'))) return [];
	if (textHasContent(readData(transfer, 'text/plain'), files)) return [];
	return files;
}

function readData(transfer: PasteTransfer | null | undefined, format: string): string {
	try {
		return transfer?.getData?.(format) ?? '';
	} catch {
		return '';
	}
}

// Whitespace, plus the stand-in character Notes and TextEdit put in plain text
// for an attachment.
const BLANK = /[\s ​￼]+/g;

/** True when pasted HTML holds text or a table, not just images. */
export function htmlHasContent(html: string): boolean {
	if (!html || !html.trim()) return false;
	const body = html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(head|style|script|template|title|xml)\b[\s\S]*?<\/\1\s*>/gi, '');
	if (/<table\b/i.test(body)) return true;
	const text = body
		.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, '')
		.replace(/&(nbsp|#160|#xa0|#8203|#x200b|#65532|#xfffc);/gi, ' ');
	return text.replace(BLANK, '') !== '';
}

const URL_LINE = /^(https?|file|data|blob|ftp):\S*$/i;
const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif|svg|heic|heif|tiff?|bmp)$/i;

/**
 * True when pasted plain text is something to paste, not just the address or
 * file name of the image next to it. A line with a tab is a spreadsheet row.
 */
export function textHasContent(text: string, files: File[] = []): boolean {
	if (!text) return false;
	const lines = text
		.split(/[\r\n]+/)
		.map((line) => line.replace(BLANK, ' ').trim())
		.filter(Boolean);
	if (lines.length === 0) return false;
	if (text.includes('\t')) return true;
	const names = new Set(files.map((f) => (f.name || '').toLowerCase()).filter(Boolean));
	const isLabel = (line: string) => {
		if (URL_LINE.test(line)) return true;
		const base = baseName(line).toLowerCase();
		return names.has(base) || (!/\s/.test(line) && IMAGE_NAME.test(base));
	};
	return !lines.every(isLabel);
}

/** The last path segment of a name, path or file URL. */
function baseName(line: string): string {
	let base = line.replace(/^file:\/\//i, '').split(/[\\/]/).pop() ?? '';
	try {
		base = decodeURIComponent(base);
	} catch {
		// keep it as written
	}
	return base;
}
