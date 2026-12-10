<script lang="ts">
	import { base } from '$app/paths';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { flexTrashDialog, openTrashHref } from '$lib/stores/flexTrash.svelte';
	import { linkClick } from '$lib/utils/navLink';
	import { portal } from '$lib/utils/portal';
	import { isTopModal, trapTab } from '$lib/utils/modal-stack';
	import { Button } from '$lib/components/ui/button';
	import { AlertTriangle, CircleCheck, Info, Link2Off } from 'lucide-svelte';

	/**
	 * What a trash restore did, or why a trash action was refused: sections of
	 * items (restored, references put back, left alone, not brought back),
	 * each live item linked, and at most one way forward beside Close.
	 */
	/** Rows shown per section; a restore can put back hundreds of references. */
	const ROW_CAP = 25;

	const dialog = $derived(flexTrashDialog.current);
	let dialogEl = $state<HTMLDivElement | null>(null);
	const titleId = $props.id();

	$effect(() => {
		if (!dialog || !dialogEl) return;
		const previous = document.activeElement as HTMLElement | null;
		dialogEl.querySelector<HTMLElement>('[data-outcome-primary]')?.focus();
		return () => {
			if (previous && previous.isConnected) previous.focus();
		};
	});

	function close() {
		flexTrashDialog.close();
	}

	function runAction() {
		const action = dialog?.action;
		close();
		action?.run();
	}

	function onkeydown(e: KeyboardEvent) {
		if (!dialogEl || !isTopModal(dialogEl)) return;
		if (e.key === 'Escape') {
			// Handled here: a trash sheet underneath must not close too.
			e.preventDefault();
			close();
			return;
		}
		trapTab(e, dialogEl);
	}

	const toneDot = { success: 'bg-success', info: 'bg-muted-foreground/50', warning: 'bg-warning' } as const;
</script>

<svelte:window onkeydown={dialog ? onkeydown : undefined} />

{#if dialog}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div
		use:portal
		class="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/75 p-4 backdrop-blur-sm"
		onclick={(e) => { if (e.target === e.currentTarget) close(); }}
	>
		<div
			bind:this={dialogEl}
			role={dialog.tone === 'success' ? 'dialog' : 'alertdialog'}
			aria-modal="true"
			aria-labelledby={titleId}
			class="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-border bg-card p-6 shadow-2xl"
		>
			<div class="flex min-h-0 gap-4">
				<div
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full
						{dialog.tone === 'success' ? 'bg-success/15' : dialog.tone === 'warning' ? 'bg-warning/15' : 'bg-destructive/10'}"
				>
					{#if dialog.tone === 'success'}
						<CircleCheck size={20} class="text-success" />
					{:else if dialog.tone === 'warning'}
						<Link2Off size={19} class="text-warning" />
					{:else}
						<AlertTriangle size={20} class="text-destructive" />
					{/if}
				</div>
				<div class="min-w-0 flex-1 overflow-y-auto">
					<h3 id={titleId} class="text-base font-semibold text-foreground">{dialog.title}</h3>
					<p class="mt-1.5 text-sm text-muted-foreground">{dialog.message}</p>

					{#each dialog.sections as section, s (s)}
						<section class="mt-4">
							<h4 class="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
								<span class="h-1.5 w-1.5 rounded-full {toneDot[section.tone]}"></span>
								{section.title}
							</h4>
							<ul class="mt-1.5 divide-y divide-border rounded-md border border-border bg-muted/30 text-sm">
								{#each section.rows.slice(0, ROW_CAP) as row, r (r)}
									<li class="flex min-w-0 flex-col px-3 py-1.5">
										{#if row.href}
											<a
												class="truncate font-medium text-primary-text hover:underline"
												href="{base}{row.href}"
												onclick={linkClick(() => openTrashHref(row.href ?? ''))}
											>{row.label}</a>
										{:else}
											<span class="truncate font-medium text-foreground">{row.label}</span>
										{/if}
										{#if row.detail}
											<span class="text-xs break-words text-muted-foreground">{row.detail}</span>
										{/if}
									</li>
								{/each}
								{#if section.rows.length > ROW_CAP}
									<li class="px-3 py-1.5 text-xs text-muted-foreground">
										{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MORE', { count: section.rows.length - ROW_CAP })}
									</li>
								{/if}
							</ul>
						</section>
					{/each}

					{#if dialog.tone === 'error' && dialog.sections.length === 0}
						<p class="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
							<Info size={13} class="mt-px shrink-0" />
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.TRASH.NOTHING_CHANGED')}
						</p>
					{/if}
				</div>
			</div>
			<div class="mt-5 flex justify-end gap-2">
				{#if dialog.action}
					<Button variant="outline" size="sm" onclick={close}>
						{i18n.t('ADMIN_NEXT.CLOSE')}
					</Button>
					<Button size="sm" onclick={runAction} data-outcome-primary>
						{dialog.action.label}
					</Button>
				{:else}
					<Button variant="outline" size="sm" onclick={close} data-outcome-primary>
						{i18n.t('ADMIN_NEXT.CLOSE')}
					</Button>
				{/if}
			</div>
		</div>
	</div>
{/if}
