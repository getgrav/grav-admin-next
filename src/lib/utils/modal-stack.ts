/**
 * Keyboard rules for dialogs that can open on top of each other (a trash
 * sheet, then a confirmation over it). Each dialog listens on `window`, so
 * only the topmost one may act on Tab and Escape: the ones underneath leave
 * the key alone.
 *
 * Dialogs portal to the end of `<body>` as they open, so the newest open
 * dialog is the last `[aria-modal="true"]` element in the document.
 */

export const FOCUSABLE =
	'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Whether `el` (a dialog's `aria-modal` element) is the topmost open dialog. */
export function isTopModal(el: Element | null | undefined, root: Pick<ParentNode, 'querySelectorAll'> = document): boolean {
	if (!el) return false;
	const open = root.querySelectorAll('[aria-modal="true"]');
	return open.length > 0 && open[open.length - 1] === el;
}

/**
 * Keep Tab inside `container`: from the last item back to the first (and the
 * reverse with Shift), and into the dialog when focus is somewhere else.
 */
export function trapTab(
	e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'preventDefault'>,
	container: Pick<HTMLElement, 'querySelectorAll' | 'contains'>,
	active: Element | null = document.activeElement,
): void {
	if (e.key !== 'Tab') return;
	const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
	if (items.length === 0) {
		e.preventDefault();
		return;
	}
	const first = items[0];
	const last = items[items.length - 1];
	if (!active || !container.contains(active)) {
		e.preventDefault();
		first.focus();
	} else if (e.shiftKey && active === first) {
		e.preventDefault();
		last.focus();
	} else if (!e.shiftKey && active === last) {
		e.preventDefault();
		first.focus();
	}
}
