<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { Button } from '$lib/components/ui/button';
	import { AlertTriangle, Trash2 } from 'lucide-svelte';
	import { portal } from '$lib/utils/portal';

	interface Props {
		open: boolean;
		title?: string;
		message: string;
		items?: string[];
		confirmLabel?: string;
		cancelLabel?: string;
		/** `trash`: a reversible removal, with a trash icon and the confirm button focused. */
		variant?: 'destructive' | 'default' | 'trash';
		/** A second, quieter answer at the start of the button row (e.g. "Delete permanently"). */
		secondaryLabel?: string;
		onsecondary?: () => void;
		onconfirm: () => void;
		oncancel: () => void;
	}

	let {
		open,
		title = i18n.t('ADMIN_NEXT.ARE_YOU_SURE'),
		message,
		items = [],
		confirmLabel = i18n.t('ADMIN_NEXT.CONFIRM'),
		cancelLabel = i18n.t('ADMIN_NEXT.CANCEL'),
		variant = 'default',
		secondaryLabel,
		onsecondary,
		onconfirm,
		oncancel,
	}: Props = $props();

	let dialogEl = $state<HTMLDivElement | null>(null);

	// Focus moves into the dialog when it opens, so Tab and Enter answer it
	// without the mouse. A destructive confirm lands on Cancel (Tab, Enter
	// deletes); anything else lands on the confirm button. Focus goes back
	// to where it was when the dialog closes.
	$effect(() => {
		if (!open || !dialogEl) return;
		const previous = document.activeElement as HTMLElement | null;
		const target = variant === 'destructive' ? '[data-confirm-cancel]' : '[data-confirm-ok]';
		dialogEl.querySelector<HTMLElement>(target)?.focus();
		return () => {
			if (previous && previous.isConnected) previous.focus();
		};
	});

	function handleBackdrop(e: MouseEvent) {
		if (e.target === e.currentTarget) oncancel();
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			oncancel();
			return;
		}
		// Keep Tab inside the dialog rather than wandering off into the page behind it.
		if (e.key === 'Tab' && dialogEl) {
			const buttons = Array.from(dialogEl.querySelectorAll<HTMLElement>('button:not([disabled])'));
			if (buttons.length === 0) return;
			const first = buttons[0];
			const last = buttons[buttons.length - 1];
			const active = document.activeElement as HTMLElement | null;
			if (!active || !dialogEl.contains(active)) {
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
</script>

<svelte:window onkeydown={open ? handleKeydown : undefined} />

{#if open}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		use:portal
		class="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/75 p-4 backdrop-blur-sm"
		onclick={handleBackdrop}
	>
		<div
			bind:this={dialogEl}
			role="alertdialog"
			aria-modal="true"
			aria-label={title}
			class="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-2xl"
		>
			<div class="flex gap-4">
				{#if variant === 'destructive'}
					<div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-destructive/10">
						<AlertTriangle size={20} class="text-destructive" />
					</div>
				{:else if variant === 'trash'}
					<div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted">
						<Trash2 size={18} class="text-muted-foreground" />
					</div>
				{/if}
				<div class="min-w-0 flex-1">
					<h3 class="text-base font-semibold text-foreground">{title}</h3>
					<p class="mt-1.5 text-sm text-muted-foreground">{message}</p>
					{#if items.length > 0}
						<ul class="mt-3 max-h-48 overflow-y-auto rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
							{#each items as item}
								<li class="flex items-baseline gap-2 py-0.5">
									<span class="text-muted-foreground/60">•</span>
									<span class="min-w-0 break-words">{item}</span>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			</div>
			<div class="mt-5 flex flex-wrap justify-end gap-2">
				{#if secondaryLabel && onsecondary}
					<Button
						variant="ghost"
						size="sm"
						class="me-auto text-destructive hover:bg-destructive/10 hover:text-destructive"
						onclick={onsecondary}
						data-confirm-secondary
					>
						{secondaryLabel}
					</Button>
				{/if}
				<Button variant="outline" size="sm" onclick={oncancel} data-confirm-cancel>
					{cancelLabel}
				</Button>
				<Button variant={variant === 'destructive' ? 'destructive' : 'default'} size="sm" onclick={onconfirm} data-confirm-ok>
					{confirmLabel}
				</Button>
			</div>
		</div>
	</div>
{/if}
