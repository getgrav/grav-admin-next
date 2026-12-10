<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { AlertTriangle, CircleAlert } from 'lucide-svelte';
	import type { FlexDoctorItem } from '$lib/api/endpoints/flexObjects';
	import { doctorLevels } from '$lib/utils/flex-list';

	/**
	 * Problems the Flex Objects doctor found in this directory's blueprint.
	 * The API only sends them to super admins. Notes (`info`) are listed when
	 * the box is open but don't count, and a directory with only notes shows
	 * no box at all (the caller checks).
	 */
	interface Props {
		items: FlexDoctorItem[];
	}

	let { items }: Props = $props();

	const levels = $derived(doctorLevels(items));
	const errors = $derived(levels.errors);
	const warnings = $derived(levels.warnings);
</script>

<details
	class="group mx-4 mt-3 rounded-lg border text-sm {errors > 0
		? 'border-destructive/40 bg-destructive/5'
		: 'border-amber-300/60 bg-amber-50 dark:border-amber-800/50 dark:bg-amber-950/30'}"
>
	<summary class="flex cursor-pointer list-none items-center gap-2 px-3 py-2 {errors > 0 ? 'text-destructive' : 'text-amber-700 dark:text-amber-300'}">
		{#if errors > 0}
			<CircleAlert size={15} class="shrink-0" />
		{:else}
			<AlertTriangle size={15} class="shrink-0" />
		{/if}
		<span class="font-medium">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DOCTOR.SUMMARY', { errors, warnings })}</span>
		<span class="ms-auto text-xs opacity-70 group-open:hidden">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DOCTOR.SHOW')}</span>
	</summary>
	<ul class="space-y-2 border-t border-current/10 px-3 py-2.5">
		{#each items as item, i (i)}
			<li class="flex gap-2">
				<span
					class="mt-0.5 h-fit shrink-0 rounded px-1.5 py-0.5 text-[0.625rem] font-semibold uppercase {item.level === 'error'
						? 'bg-destructive/15 text-destructive'
						: item.level === 'info'
							? 'bg-muted text-muted-foreground'
							: 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}"
				>
					{item.level === 'error'
						? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DOCTOR.ERROR')
						: item.level === 'info'
							? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DOCTOR.INFO')
							: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.DOCTOR.WARNING')}
				</span>
				<div class="min-w-0 text-foreground">
					<p>{item.message}</p>
					{#if item.hint}
						<p class="mt-0.5 text-xs text-muted-foreground">{item.hint}</p>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
</details>
