<script lang="ts">
	import type { Snippet } from 'svelte';
	import { on } from 'svelte/events';
	import { placePanel } from '$lib/utils/popover-place';

	/**
	 * A button with a panel that drops down under it, closed by a click
	 * outside or Escape. Same look as the Pages filter and Add menus.
	 *
	 * The panel is a native `popover="auto"` (top layer, light dismiss,
	 * Escape), placed next to the button. In the top layer no sticky table
	 * header can cover it and no `overflow` container can clip it, which an
	 * `absolute` panel couldn't promise (flex-objects#251).
	 */
	interface Props {
		open: boolean;
		/** Trigger content; the wrapper button is styled by `triggerClass`. */
		trigger: Snippet;
		children: Snippet;
		triggerClass?: string;
		/** Accessible name for the trigger. */
		label?: string;
		/** Panel width and padding classes. */
		panelClass?: string;
		align?: 'start' | 'end';
		disabled?: boolean;
	}

	let {
		open = $bindable(false),
		trigger,
		children,
		triggerClass = '',
		label,
		panelClass = 'w-64 py-1',
		align = 'end',
		disabled = false,
	}: Props = $props();

	const uid = $props.id();
	const panelId = `flex-popover-${uid}`;

	let button = $state<HTMLButtonElement>();
	let panel = $state<HTMLElement>();

	function place() {
		if (!button || !panel) return;
		const { left, top } = placePanel({
			anchor: button.getBoundingClientRect(),
			width: panel.offsetWidth,
			height: panel.offsetHeight,
			viewWidth: document.documentElement.clientWidth,
			viewHeight: document.documentElement.clientHeight,
			align,
			rtl: getComputedStyle(button).direction === 'rtl',
		});
		panel.style.left = `${left}px`;
		panel.style.top = `${top}px`;
	}

	// `beforetoggle` fires at once (`toggle` is queued), so a light dismiss
	// followed by a click that opens it again in the same gesture still opens.
	// The panel is placed on `toggle`, once it is shown and its items rendered.
	$effect(() => {
		if (!panel) return;
		const offs = [
			on(panel, 'beforetoggle', (e) => {
				open = (e as ToggleEvent).newState === 'open';
			}),
			on(panel, 'toggle', (e) => {
				if ((e as ToggleEvent).newState === 'open') place();
			}),
		];
		return () => offs.forEach((off) => off());
	});

	// `open` is bindable, so a parent can open or close the panel too. When the
	// button opened it, this runs inside the browser's own show, where
	// showPopover() throws, so only act when the state really differs.
	$effect(() => {
		if (!panel) return;
		const shown = panel.matches(':popover-open');
		try {
			if (open && !shown) panel.showPopover();
			else if (!open && shown) panel.hidePopover();
		} catch {
			// Already being shown or hidden by the browser.
		}
		if (open && shown) place();
	});

	$effect(() => {
		if (!open) return;
		const offs = [on(window, 'resize', place), on(window, 'scroll', place, { capture: true, passive: true })];
		return () => offs.forEach((off) => off());
	});
</script>

<div class="inline-flex">
	<button
		bind:this={button}
		type="button"
		class={triggerClass}
		aria-haspopup="true"
		aria-expanded={open}
		aria-label={label}
		title={label}
		popovertarget={panelId}
		{disabled}
	>
		{@render trigger()}
	</button>

	<div
		bind:this={panel}
		id={panelId}
		popover="auto"
		class="fixed inset-auto m-0 overflow-hidden rounded-md border border-border bg-popover p-0 text-popover-foreground shadow-md {panelClass}"
	>
		{#if open}
			{@render children()}
		{/if}
	</div>
</div>
