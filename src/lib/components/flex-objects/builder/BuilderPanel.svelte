<script lang="ts">
	import type { Snippet } from 'svelte';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { portal } from '$lib/utils/portal';
	import { X } from 'lucide-svelte';

	/**
	 * The builder's dialog shell: a centred dialog, or a sheet along the end
	 * edge. Escape and a click on the backdrop close it, Tab stays inside, and
	 * focus goes back where it was on close.
	 */
	interface Props {
		open: boolean;
		title: string;
		subtitle?: string;
		variant?: 'dialog' | 'sheet';
		/** Dialog width. */
		size?: 'md' | 'lg' | 'xl';
		onclose: () => void;
		/** Escape and the backdrop do nothing while this is set (a save in flight). */
		busy?: boolean;
		icon?: Snippet;
		children: Snippet;
		footer?: Snippet;
	}

	let { open, title, subtitle = '', variant = 'dialog', size = 'lg', onclose, busy = false, icon, children, footer }: Props = $props();

	let panelEl = $state<HTMLDivElement | null>(null);
	const titleId = $props.id();

	const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

	$effect(() => {
		if (!open || !panelEl) return;
		const previous = document.activeElement as HTMLElement | null;
		const first = panelEl.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ?? panelEl.querySelector<HTMLElement>(FOCUSABLE);
		first?.focus();
		return () => {
			if (previous && previous.isConnected) previous.focus();
		};
	});

	function onkeydown(e: KeyboardEvent) {
		if (!open || !panelEl) return;
		if (e.key === 'Escape') {
			// A dropdown inside handles its own Escape first.
			if (e.defaultPrevented) return;
			e.preventDefault();
			if (!busy) onclose();
			return;
		}
		if (e.key === 'Tab') {
			const items = Array.from(panelEl.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
			if (items.length === 0) return;
			const first = items[0];
			const last = items[items.length - 1];
			const active = document.activeElement as HTMLElement | null;
			if (!active || !panelEl.contains(active)) {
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
	}

	const widths = { md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };
</script>

<svelte:window onkeydown={open ? onkeydown : undefined} />

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		use:portal
		class="fixed inset-0 z-50 flex bg-neutral-900/60 backdrop-blur-[2px] {variant === 'sheet' ? 'justify-end' : 'items-center justify-center p-4'}"
		onclick={(e) => {
			if (e.target === e.currentTarget && !busy) onclose();
		}}
	>
		<div
			bind:this={panelEl}
			role="dialog"
			aria-modal="true"
			aria-labelledby={titleId}
			class="flex flex-col border-border bg-card text-card-foreground shadow-2xl
				{variant === 'sheet'
					? 'h-full w-full max-w-md border-s sm:max-w-lg'
					: `max-h-[min(90vh,56rem)] w-full rounded-xl border ${widths[size]}`}"
		>
			<div class="flex shrink-0 items-start gap-3 border-b border-border px-5 py-4">
				{#if icon}{@render icon()}{/if}
				<div class="min-w-0 flex-1">
					<h2 id={titleId} class="truncate text-base font-semibold text-foreground">{title}</h2>
					{#if subtitle}
						<p class="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
					{/if}
				</div>
				<button
					type="button"
					class="-me-1.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
					aria-label={i18n.t('ADMIN_NEXT.CLOSE')}
					title={i18n.t('ADMIN_NEXT.CLOSE')}
					disabled={busy}
					onclick={onclose}
				>
					<X size={16} />
				</button>
			</div>
			<div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
				{@render children()}
			</div>
			{#if footer}
				<div class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-muted/20 px-5 py-3">
					{@render footer()}
				</div>
			{/if}
		</div>
	</div>
{/if}
