/**
 * Where a dropdown panel in the top layer goes, next to the button that
 * opened it. It drops down under the button, lined up with the button's start
 * or end edge, flips above when there's no room below, and stays on screen.
 */
export interface PlaceInput {
	/** The button's rect in viewport pixels. */
	anchor: { top: number; bottom: number; left: number; right: number };
	/** The panel's size. */
	width: number;
	height: number;
	/** The viewport's size. */
	viewWidth: number;
	viewHeight: number;
	align: 'start' | 'end';
	rtl?: boolean;
	gap?: number;
	pad?: number;
}

export function placePanel({
	anchor,
	width,
	height,
	viewWidth,
	viewHeight,
	align,
	rtl = false,
	gap = 4,
	pad = 8,
}: PlaceInput): { left: number; top: number } {
	// `end` is the right edge in a left-to-right page, the left edge in RTL.
	const alignRight = (align === 'end') !== rtl;
	const left = Math.max(pad, Math.min(alignRight ? anchor.right - width : anchor.left, viewWidth - width - pad));
	let top = anchor.bottom + gap;
	if (top + height > viewHeight - pad && anchor.top - gap - height >= pad) top = anchor.top - gap - height;
	return { left, top: Math.max(pad, top) };
}
