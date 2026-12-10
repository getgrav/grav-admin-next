<script lang="ts">
	import { base } from '$app/paths';
	import { goto } from '$app/navigation';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { auth } from '$lib/stores/auth.svelte';
	import { getDirectoryMetadataCached, type FlexDetailConfig } from '$lib/api/endpoints/flexObjects';
	import { DEDICATED_TYPES, inversePanelTitles, prefillHref, sharedInverseSources, type FlexInverseRelation } from '$lib/utils/flex-relations';
	import { linkClick } from '$lib/utils/navLink';
	import FlexDetailTable from './FlexDetailTable.svelte';
	import { ChevronDown, Plus } from 'lucide-svelte';

	/**
	 * The objects of other directories that point at this one, one collapsible
	 * panel per inverse relation from the metadata (Flex Objects 2.0
	 * relations): "Books" under an author, "Members" under a group. Each panel
	 * is the nested list table the server configured, filtered to this object,
	 * with an Add button that opens the other directory's create screen with
	 * the relation already filled in.
	 */
	interface Props {
		inverse: FlexInverseRelation[];
		/** The key of the object being edited. */
		objectKey: string;
	}

	let { inverse, objectKey }: Props = $props();

	let collapsed = $state<Record<string, boolean>>({});
	let totals = $state<Record<string, number>>({});

	/**
	 * Field labels of source directories with several relations to this one,
	 * as `{source}.{field}`, from their metadata (the blueprint labels). Until
	 * they load, or when the server sends `field_label`, the titles use that
	 * or the humanized field name.
	 */
	let fieldLabels = $state<Record<string, string>>({});

	$effect(() => {
		const shared = sharedInverseSources(inverse).filter((from) => inverse.some((r) => r.from === from && !r.field_label));
		if (shared.length === 0) return;
		let live = true;
		void Promise.all(
			shared.map(async (from) => {
				const meta = await getDirectoryMetadataCached(from);
				return (meta?.fields ?? []).map((f) => [`${from}.${f.name}`, f.label] as const);
			}),
		).then((lists) => {
			if (!live) return;
			const next: Record<string, string> = {};
			for (const [id, label] of lists.flat()) if (label) next[id] = label;
			fieldLabels = next;
		});
		return () => {
			live = false;
		};
	});

	const titles = $derived(
		inversePanelTitles(inverse, (rel) => rel.field_label || fieldLabels[`${rel.from}.${rel.field}`] || '', i18n.t),
	);

	/** The server's panel config, or a plain one listing labels when it sends none. */
	function panelFor(rel: FlexInverseRelation): FlexDetailConfig {
		if (rel.panel) return rel.panel as unknown as FlexDetailConfig;
		return {
			enabled: true,
			title: titles[rel.name] ?? rel.from_title,
			limit: 10,
			can_edit: true,
			relation: { type: rel.from, local_key: 'key', foreign_key: rel.field },
			fields: { __label: { field: { type: 'text', label: rel.from_title } } },
		};
	}

	const canAdd = (rel: FlexInverseRelation) => rel.can.create && !auth.demoMode && !DEDICATED_TYPES.has(rel.from);
</script>

{#if inverse.length > 0}
	<div class="space-y-3" data-related-panels>
		{#each inverse as rel (rel.name)}
			{@const open = !collapsed[rel.name]}
			{@const addHref = `${base}${prefillHref(rel.from, rel.field, objectKey)}`}
			<section class="overflow-hidden rounded-lg border border-border bg-card">
				<div class="flex items-center gap-2 pe-3">
					<button
						type="button"
						class="flex min-w-0 flex-1 items-center gap-2 px-4 py-2.5 text-start"
						aria-expanded={open}
						onclick={() => (collapsed = { ...collapsed, [rel.name]: open })}
					>
						<ChevronDown size={15} class="shrink-0 text-muted-foreground transition-transform {open ? '' : '-rotate-90 rtl:rotate-90'}" />
						<span class="truncate text-sm font-semibold text-foreground">{titles[rel.name] ?? rel.from_title}</span>
						{#if totals[rel.name] !== undefined}
							<span class="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-[0.6875rem] font-medium text-muted-foreground">
								{totals[rel.name]}
							</span>
						{/if}
					</button>
					{#if canAdd(rel)}
						<a
							href={addHref}
							onclick={linkClick(() => goto(addHref))}
							class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
							title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.RELATIONS.ADD_TO', { title: titles[rel.name] ?? rel.from_title })}
						>
							<Plus size={13} />
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.ADD')}
						</a>
					{/if}
				</div>
				{#if open}
					<FlexDetailTable
						detail={panelFor(rel)}
						localValue={objectKey}
						showHeader={false}
						checkReferences
						ontotal={(n) => (totals = { ...totals, [rel.name]: n })}
					/>
				{/if}
			</section>
		{/each}
	</div>
{/if}
