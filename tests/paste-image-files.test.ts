import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pasteImageFiles } from '../src/lib/utils/paste-image-files.ts';

// getgrav/grav-premium-issues#642: Excel, Word, LibreOffice and Numbers put a
// picture of what was copied on the clipboard next to its text. The page
// editors uploaded the picture and dropped the text. The markdown editor did
// it even when the clipboard had HTML; Editor Pro 2.0.20 fixed that case but
// still uploaded when there was text and no HTML (remote desktop, VMs).

const png = (name = 'image.png') => new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });

/** A clipboard with the given files and data, as a DataTransfer reads it. */
function clip(files: File[], data: Record<string, string> = {}) {
	return { files, getData: (type: string) => data[type] ?? '' };
}

const excelHtml =
	'<html><head><meta charset="utf-8"><style>td{mso-number-format:General}</style></head><body>' +
	'<!--StartFragment--><table><tr><td>Name</td><td>Qty</td></tr><tr><td>Bolt</td><td>4</td></tr></table><!--EndFragment--></body></html>';

test('Excel cells with HTML, text and a picture paste as text, not the picture', () => {
	const files = pasteImageFiles(clip([png()], { 'text/html': excelHtml, 'text/plain': 'Name\tQty\r\nBolt\t4\r\n' }));
	assert.deepEqual(files, []);
});

test('Excel cells with text and a picture but no HTML paste as text', () => {
	assert.deepEqual(pasteImageFiles(clip([png()], { 'text/plain': 'Name\tQty\r\nBolt\t4\r\n' })), []);
});

test('one Excel cell, or a line of Word text, with a picture and no HTML pastes as text', () => {
	assert.deepEqual(pasteImageFiles(clip([png()], { 'text/plain': '42\r\n' })), []);
	assert.deepEqual(pasteImageFiles(clip([png()], { 'text/plain': 'Quarterly results' })), []);
});

test('a screenshot uploads', () => {
	const shot = png();
	assert.deepEqual(pasteImageFiles(clip([shot])), [shot]);
});

test("a browser's Copy Image uploads, though it brings the image's address and an <img>", () => {
	const img = png();
	const url = 'https://example.com/images/photo.png?w=800';
	// Chrome: an <img> tag and the picture.
	assert.deepEqual(pasteImageFiles(clip([img], { 'text/html': `<meta charset="utf-8"><img src="${url}" alt="A > B"/>` })), [img]);
	// Firefox: the address as text too.
	assert.deepEqual(pasteImageFiles(clip([img], { 'text/html': `<img src="${url}">`, 'text/plain': url })), [img]);
	// Safari: the address as text, no HTML.
	assert.deepEqual(pasteImageFiles(clip([img], { 'text/plain': url })), [img]);
});

test('a file copied in Finder or a file manager uploads, though its name or path comes as text', () => {
	const photo = png('Screenshot 2026-12-07 at 10.15.00.png');
	assert.deepEqual(pasteImageFiles(clip([photo], { 'text/plain': 'Screenshot 2026-12-07 at 10.15.00.png' })), [photo]);
	const a = png('a.png');
	const b = new File([new Uint8Array([1])], 'b photo.jpg', { type: 'image/jpeg' });
	// Finder separates several names with a carriage return.
	assert.deepEqual(pasteImageFiles(clip([a, b], { 'text/plain': 'a.png\rb photo.jpg' })), [a, b]);
	// GNOME Files puts the paths; some tools put file URLs.
	assert.deepEqual(pasteImageFiles(clip([b], { 'text/plain': '/home/me/Pictures/b photo.jpg' })), [b]);
	assert.deepEqual(pasteImageFiles(clip([b], { 'text/plain': 'file:///Users/me/b%20photo.jpg' })), [b]);
});

test('an image copied from Notes or Word, with only a placeholder or blank line as text, uploads', () => {
	const img = png();
	assert.deepEqual(pasteImageFiles(clip([img], { 'text/plain': '￼' })), [img]);
	assert.deepEqual(pasteImageFiles(clip([img], { 'text/plain': '\r\n', 'text/html': '<p><img src="x.png"></p><p>&nbsp;</p>' })), [img]);
});

test('HTML with only head content, comments and images counts as no content', () => {
	const img = png();
	const html = '<html><head><title>t</title><style>p{}</style></head><body><!-- note --><img src="a.png"><br></body></html>';
	assert.deepEqual(pasteImageFiles(clip([img], { 'text/html': html })), [img]);
});

test('no image files means nothing to upload', () => {
	const pdf = new File([new Uint8Array([1])], 'doc.pdf', { type: 'application/pdf' });
	assert.deepEqual(pasteImageFiles(clip([pdf], { 'text/plain': 'doc.pdf' })), []);
	assert.deepEqual(pasteImageFiles(clip([])), []);
	assert.deepEqual(pasteImageFiles(null), []);
});

test('a clipboard whose getData throws is read as having no text', () => {
	const img = png();
	const transfer = {
		files: [img],
		getData() {
			throw new Error('denied');
		},
	};
	assert.deepEqual(pasteImageFiles(transfer), [img]);
});
