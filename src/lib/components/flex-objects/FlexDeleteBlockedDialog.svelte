<script lang="ts">
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { flexDeleteDialog } from '$lib/stores/flexDelete.svelte';
	import { objectHref } from '$lib/utils/flex-relations';
	import { linkClick } from '$lib/utils/navLink';
	import { portal } from '$lib/utils/portal';
	import { Button } from '$lib/components/ui/button';
	import { Ban } from 'lucide-svelte';

	/**
	 * "Can't delete": what still points at an object a delete was refused for,
	 * each blocking relation with its count and up to 10 linked labels. It has
	 * no destructive button; the way forward is to change those items first.
	 */
	const dialog = $derived(flexDeleteDialog.current);
	let dialogEl = $state<HTMLDivElement | null>(null);

	$effect(() => {
		if (!dialog || !dialogEl) return;
		const previous = document.activeElement as HTMLElement | null;
		dialogEl.querySelector<HTMLElement>('[data-blocked-close]')?.focus();
		return () => {
			if (previous && previous.isConnected) previous.focus();
		};
	});

	function close() {
		flexDeleteDialog.close();
	}

	function open(type: string, key: string) {
		close();
		goto(`${base}${objectHref(type, key)}`);
	}
</script>

<svelte:window onkeydown={dialog ? (e) => { if (e.key === 'Escape') close(); } : undefined} />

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
			role="alertdialog"
			aria-modal="true"
			aria-label={dialog.title}
			class="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-border bg-card p-6 shadow-2xl"
		>
			<div class="flex min-h-0 gap-4">
				<div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warning/15">
					<Ban size={20} class="text-warning" />
				</div>
				<div class="min-w-0 flex-1 overflow-y-auto">
					<h3 class="text-base font-semibold text-foreground">{dialog.title}</h3>
					<p class="mt-1.5 text-sm text-muted-foreground">{dialog.message}</p>

					{#each dialog.groups as group, g (g)}
						<div class="mt-3 space-y-2">
							{#if group.heading}
								<p class="text-sm font-semibold text-foreground">{group.heading}</p>
							{/if}
							{#each group.blockers as blocker (blocker.relation + blocker.type + blocker.field)}
								<div class="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
									<p class="font-medium text-foreground">
										{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.BLOCKER', { title: blocker.title, count: blocker.count })}
									</p>
									{#if blocker.items.length > 0}
										<ul class="mt-1 space-y-0.5">
											{#each blocker.items as item (item.key)}
												<li class="truncate">
													<a
														class="text-primary-text hover:underline"
														href="{base}{objectHref(blocker.type, item.key)}"
														onclick={linkClick(() => open(blocker.type, item.key))}
													>{item.label}</a>
												</li>
											{/each}
										</ul>
										{#if blocker.count > blocker.items.length}
											<p class="mt-0.5 text-xs text-muted-foreground">
												{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.MORE', { count: blocker.count - blocker.items.length })}
											</p>
										{/if}
									{/if}
								</div>
							{/each}
						</div>
					{/each}

					{#if dialog.lines.length > 0}
						<ul class="mt-3 space-y-0.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground">
							{#each dialog.lines as line, i (i)}
								<li>{line}</li>
							{/each}
						</ul>
					{/if}
				</div>
			</div>
			<div class="mt-5 flex justify-end">
				<Button variant="outline" size="sm" onclick={close} data-blocked-close>
					{i18n.t('ADMIN_NEXT.CLOSE')}
				</Button>
			</div>
		</div>
	</div>
{/if}
