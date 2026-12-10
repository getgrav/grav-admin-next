<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import type { BuilderPreview, BuilderProblem, BuilderWarning } from '$lib/api/endpoints/flexBuilder';
	import { collapsedLineDiff } from '$lib/utils/word-diff';
	import { Button } from '$lib/components/ui/button';
	import LineDiff from '$lib/components/ui/LineDiff.svelte';
	import BuilderPanel from './BuilderPanel.svelte';
	import { CircleAlert, ClipboardCopy, FileDiff, Info, Loader2, RotateCcw, TriangleAlert } from 'lucide-svelte';

	/**
	 * Review changes: the YAML line diff, the doctor's errors (they block Save)
	 * and warnings, then Save. Also where a save that lost a race (409) offers
	 * Reload or Copy my YAML.
	 */
	interface Props {
		open: boolean;
		isNew: boolean;
		/** The collection's title, for the heading. */
		title: string;
		/** The collection's type, for warnings that name its files or commands. */
		type: string;
		/** The blueprint file, as the user knows it (user/blueprints/flex-objects/x.yaml). */
		path: string;
		loading: boolean;
		preview: BuilderPreview | null;
		/** Doctor findings from a refused save, shown instead of the preview's. */
		refused?: BuilderProblem[] | null;
		/** Why the preview or the save failed, when it isn't a list of findings. */
		error?: string;
		saving: boolean;
		/** The file changed since it was opened (409 `flex_builder_changed`). */
		conflict: boolean;
		enableNow: boolean;
		onenablechange: (value: boolean) => void;
		onsave: () => void;
		onretry: () => void;
		onreload: () => void;
		onclose: () => void;
	}

	let { open, isNew, title, type, path, loading, preview, refused = null, error = '', saving, conflict, enableNow, onenablechange, onsave, onretry, onreload, onclose }: Props = $props();

	let copied = $state(false);
	let confirmReload = $state(false);

	$effect(() => {
		if (!open) {
			confirmReload = false;
			copied = false;
		}
	});

	const doctor = $derived(refused ?? preview?.doctor ?? []);
	const errors = $derived(doctor.filter((d) => d.level === 'error'));
	const doctorWarnings = $derived(doctor.filter((d) => d.level === 'warning'));
	const notes = $derived(doctor.filter((d) => d.level !== 'error' && d.level !== 'warning'));
	const warnings = $derived(preview?.warnings ?? []);
	const unchanged = $derived(!!preview && !isNew && preview.yaml_old === preview.yaml_new);
	const counts = $derived.by(() => {
		if (!preview) return { added: 0, removed: 0 };
		let added = 0;
		let removed = 0;
		for (const row of collapsedLineDiff(preview.yaml_old, preview.yaml_new, 0)) {
			if (row.type === 'add') added++;
			else if (row.type === 'del') removed++;
			else if (row.type === 'replace') {
				added++;
				removed++;
			}
		}
		return { added, removed };
	});

	function warningText(w: BuilderWarning): string {
		const field = w.field ?? '';
		switch (w.code) {
			case 'field_removed': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.WARN.FIELD_REMOVED', { field });
			case 'type_changed': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.WARN.TYPE_CHANGED', { field });
			case 'comments': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.WARN.COMMENTS');
			case 'label_field': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.WARN.LABEL_FIELD', { field });
			case 'query_values': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.WARN.QUERY_VALUES', { type });
			case 'config_override': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.NOTE_CONFIG_OVERRIDE', { type });
			default: return w.message;
		}
	}

	async function copyYaml() {
		if (!preview) return;
		try {
			await navigator.clipboard.writeText(preview.yaml_new);
			copied = true;
		} catch {
			copied = false;
		}
	}

	const heading = $derived(
		isNew
			? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.NEW_TITLE', { title: title || '?' })
			: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.TITLE', { title: title || '?' }),
	);
</script>

{#snippet problemItem(item: BuilderProblem)}
	<li class="py-1.5">
		<p class="text-sm text-foreground">
			{#if item.field}<code class="me-1.5 rounded bg-muted px-1 py-px font-mono text-[0.6875rem]">{item.field}</code>{/if}{item.message}
		</p>
		{#if item.hint}
			<p class="mt-0.5 text-xs text-muted-foreground">{item.hint}</p>
		{/if}
	</li>
{/snippet}

<BuilderPanel {open} {onclose} size="xl" title={heading} subtitle={path} busy={saving}>
	{#snippet icon()}
		<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary-text"><FileDiff size={15} /></span>
	{/snippet}

	{#if loading}
		<div class="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
			<Loader2 size={16} class="animate-spin" />
			{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.CHECKING')}
		</div>
	{:else}
		<div class="space-y-4">
			{#if conflict}
				<div class="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4" role="alert">
					<div class="flex gap-3">
						<TriangleAlert size={18} class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" />
						<div class="min-w-0 flex-1">
							<h3 class="text-sm font-semibold text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CONFLICT.TITLE')}</h3>
							<p class="mt-1 text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CONFLICT.MESSAGE', { path })}</p>
							<div class="mt-3 flex flex-wrap items-center gap-2">
								<Button variant="outline" size="sm" onclick={copyYaml} disabled={!preview}>
									<ClipboardCopy size={14} />
									{copied ? i18n.t('ADMIN_NEXT.COPY_BUTTON.COPIED') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CONFLICT.COPY_YAML')}
								</Button>
								{#if confirmReload}
									<span class="text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CONFLICT.RELOAD_CONFIRM')}</span>
									<Button variant="destructive" size="sm" onclick={onreload}>
										<RotateCcw size={14} />
										{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CONFLICT.RELOAD_YES')}
									</Button>
									<Button variant="ghost" size="sm" onclick={() => (confirmReload = false)}>{i18n.t('ADMIN_NEXT.CANCEL')}</Button>
								{:else}
									<Button variant="outline" size="sm" onclick={() => (confirmReload = true)}>
										<RotateCcw size={14} />
										{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CONFLICT.RELOAD')}
									</Button>
								{/if}
							</div>
						</div>
					</div>
				</div>
			{/if}

			{#if error}
				<div class="flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4" role="alert">
					<CircleAlert size={18} class="mt-0.5 shrink-0 text-destructive" />
					<div class="min-w-0 flex-1">
						<p class="text-sm text-foreground">{error}</p>
						{#if !preview}
							<Button variant="outline" size="sm" class="mt-3" onclick={onretry}>{i18n.t('ADMIN_NEXT.RETRY')}</Button>
						{/if}
					</div>
				</div>
			{/if}

			{#if errors.length > 0}
				<section class="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3" role="alert">
					<h3 class="flex items-center gap-2 text-sm font-semibold text-destructive">
						<CircleAlert size={15} />
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.ERRORS', { count: errors.length })}
					</h3>
					<ul class="mt-1 divide-y divide-destructive/15">
						{#each errors as item, i (i)}{@render problemItem(item)}{/each}
					</ul>
				</section>
			{/if}

			{#if warnings.length > 0 || doctorWarnings.length > 0}
				<section class="rounded-lg border border-amber-500/40 bg-amber-500/5 px-4 py-3">
					<h3 class="flex items-center gap-2 text-sm font-semibold text-amber-700 dark:text-amber-300">
						<TriangleAlert size={15} />
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.WARNINGS', { count: warnings.length + doctorWarnings.length })}
					</h3>
					<ul class="mt-1 divide-y divide-amber-500/15">
						{#each warnings as w, i (i)}
							<li class="py-1.5 text-sm text-foreground">{warningText(w)}</li>
						{/each}
						{#each doctorWarnings as item, i (i)}{@render problemItem(item)}{/each}
					</ul>
				</section>
			{/if}

			{#if notes.length > 0}
				<details class="rounded-lg border border-border px-4 py-2">
					<summary class="flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground">
						<Info size={13} />
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.NOTES', { count: notes.length })}
					</summary>
					<ul class="mt-1 divide-y divide-border">
						{#each notes as item, i (i)}{@render problemItem(item)}{/each}
					</ul>
				</details>
			{/if}

			{#if preview}
				<section class="overflow-hidden rounded-lg border border-border">
					<div class="flex items-center justify-between gap-3 border-b border-border bg-muted/40 px-3 py-2">
						<span class="truncate font-mono text-[0.6875rem] font-medium text-muted-foreground">{path}</span>
						{#if !unchanged}
							<span class="shrink-0 font-mono text-[0.6875rem] tabular-nums">
								<span class="text-emerald-600 dark:text-emerald-400">+{counts.added}</span>
								{#if !isNew}<span class="ms-1.5 text-red-600 dark:text-red-400">−{counts.removed}</span>{/if}
							</span>
						{/if}
					</div>
					{#if unchanged}
						<p class="px-3 py-4 text-center text-sm text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.UNCHANGED')}</p>
					{:else}
						<LineDiff old={preview.yaml_old} new={preview.yaml_new} context={isNew ? 1000 : 3} class="max-h-[50vh] overflow-y-auto" />
					{/if}
				</section>
			{/if}

			{#if isNew && preview}
				<label class="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3">
					<input type="checkbox" class="mt-0.5 h-4 w-4 accent-primary" checked={enableNow} onchange={(e) => onenablechange((e.target as HTMLInputElement).checked)} />
					<span>
						<span class="block text-sm font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.ENABLE_NOW')}</span>
						<span class="block text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.ENABLE_NOW_HELP')}</span>
					</span>
				</label>
			{/if}
		</div>
	{/if}

	{#snippet footer()}
		{#if !loading && errors.length > 0}
			<span class="me-auto text-xs text-destructive">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.BLOCKED')}</span>
		{/if}
		<Button variant="outline" size="sm" onclick={onclose} disabled={saving}>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.BACK')}</Button>
		<Button size="sm" onclick={onsave} disabled={loading || saving || !preview || errors.length > 0 || conflict || unchanged} data-autofocus>
			{#if saving}<Loader2 size={14} class="animate-spin" />{/if}
			{#if isNew}
				{saving ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.CREATING') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REVIEW.CREATE')}
			{:else}
				{saving ? i18n.t('ADMIN_NEXT.SAVING') : i18n.t('ADMIN_NEXT.SAVE')}
			{/if}
		</Button>
	{/snippet}
</BuilderPanel>
