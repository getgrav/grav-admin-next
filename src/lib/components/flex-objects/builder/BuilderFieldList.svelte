<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { tick } from 'svelte';
	import type { BuilderField } from '$lib/api/endpoints/flexBuilder';
	import { filterOff, hintChips, type HintChip } from '$lib/utils/flex-builder';
	import FlexPopover from '../FlexPopover.svelte';
	import { typeIcon, typeLabel } from './field-types';
	import { ArrowDown, ArrowUp, Copy, Ellipsis, Eye, GripVertical, Lock, Pencil, Trash2 } from 'lucide-svelte';

	/**
	 * The builder's field rows: drag a row by its handle, or focus the handle and
	 * press Alt with the up and down arrows (the relation picker's keys). A click
	 * on a row opens its sheet.
	 */
	interface Props {
		fields: BuilderField[];
		/** Settings the builder edits per field type; a type missing here is locked. */
		propsOf: (type: string) => string[] | null;
		/** Collection titles by type, for relation chips. */
		titles: Record<string, string>;
		/** `new` for a field the file doesn't have yet, `changed` for an edited one. */
		statusOf: (field: BuilderField) => 'new' | 'changed' | null;
		/** Field names with a problem the last review found. */
		flagged?: string[];
		onedit: (index: number) => void;
		onmove: (from: number, to: number) => void;
		onduplicate: (index: number) => void;
		onremove: (index: number) => void;
	}

	let { fields, propsOf, titles, statusOf, flagged = [], onedit, onmove, onduplicate, onremove }: Props = $props();

	let listEl = $state<HTMLOListElement | null>(null);
	/** Index of the row whose ⋯ menu is open. */
	let openMenu = $state<number | null>(null);
	let dragIndex = $state<number | null>(null);
	let dropIndex = $state<number | null>(null);

	async function focusHandle(index: number) {
		await tick();
		listEl?.querySelector<HTMLElement>(`[data-handle-index="${index}"]`)?.focus();
	}

	function move(from: number, to: number, refocus = true) {
		if (to < 0 || to >= fields.length || from === to) return;
		onmove(from, to);
		if (refocus) void focusHandle(to);
	}

	function onHandleKeydown(e: KeyboardEvent, index: number) {
		if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
		e.preventDefault();
		const delta = e.key === 'ArrowUp' ? -1 : 1;
		if (e.altKey) move(index, index + delta);
		else void focusHandle(Math.min(Math.max(index + delta, 0), fields.length - 1));
	}

	function onDragStart(e: DragEvent, index: number) {
		dragIndex = index;
		openMenu = null;
		e.dataTransfer?.setData('text/plain', fields[index]?.name ?? '');
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
	}

	function onDragOver(e: DragEvent, index: number) {
		if (dragIndex === null) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		dropIndex = index;
	}

	function onDrop(e: DragEvent, index: number) {
		e.preventDefault();
		if (dragIndex !== null && dragIndex !== index) move(dragIndex, index, false);
		dragIndex = null;
		dropIndex = null;
	}

	function chipText(chip: HintChip): string {
		switch (chip.kind) {
			case 'required': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.REQUIRED');
			case 'link': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.LINK');
			case 'column': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.COLUMN');
			case 'search': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.SEARCH');
			case 'index': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.INDEX');
			case 'multiple': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.MULTIPLE');
			case 'relation': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.RELATION', { title: chip.target ?? '' });
			case 'translate': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.TRANSLATE');
			default: return chip.kind;
		}
	}

	function chipTitle(chip: HintChip): string {
		switch (chip.kind) {
			case 'link': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.LINK_TITLE');
			case 'column': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.COLUMN_TITLE');
			case 'search': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.SEARCH_TITLE');
			case 'index': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.INDEX_TITLE');
			case 'translate': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.TRANSLATE_TITLE');
			default: return '';
		}
	}

	const chipClass: Record<HintChip['kind'], string> = {
		required: 'bg-destructive/10 text-destructive',
		relation: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
		multiple: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
		link: 'bg-primary/12 text-primary-text',
		column: 'bg-primary/8 text-primary-text',
		search: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
		filter: 'bg-muted text-muted-foreground',
		index: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
		translate: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
	};

	const menuItem = 'flex w-full items-center gap-2 px-3 py-1.5 text-start text-sm transition-colors hover:bg-accent/50 disabled:pointer-events-none disabled:opacity-40';
</script>

<ol bind:this={listEl} class="divide-y divide-border" aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.FIELDS')}>
	{#each fields as field, i (field.name + ':' + i)}
		{@const fieldProps = field.locked ? null : propsOf(field.type)}
		{@const locked = field.locked || !fieldProps}
		{@const Icon = typeIcon(locked ? '' : field.type)}
		{@const chips = hintChips(field, fieldProps, titles)}
		{@const status = statusOf(field)}
		{@const isFlagged = flagged.includes(field.name)}
		<li
			class="group relative flex items-center gap-2 py-2 pe-2 ps-1 transition-colors
				{dragIndex === i ? 'opacity-40' : ''}
				{dropIndex === i && dragIndex !== null && dragIndex !== i ? (dragIndex < i ? 'shadow-[inset_0_-2px_0_var(--primary)]' : 'shadow-[inset_0_2px_0_var(--primary)]') : ''}
				{isFlagged ? 'bg-destructive/5' : 'hover:bg-muted/30'}"
			draggable={fields.length > 1}
			ondragstart={(e) => onDragStart(e, i)}
			ondragover={(e) => onDragOver(e, i)}
			ondragleave={() => (dropIndex = null)}
			ondrop={(e) => onDrop(e, i)}
			ondragend={() => { dragIndex = null; dropIndex = null; }}
		>
			<button
				type="button"
				data-handle-index={i}
				class="inline-flex h-8 w-6 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/60 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
				aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REORDER', { name: field.name })}
				title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REORDER_HINT')}
				onkeydown={(e) => onHandleKeydown(e, i)}
			>
				<GripVertical size={15} />
			</button>

			<button
				type="button"
				class="flex min-w-0 flex-1 items-center gap-3 rounded-md py-0.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				onclick={() => onedit(i)}
			>
				<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md {locked ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary-text'}">
					<Icon size={14} />
				</span>
				<span class="min-w-0 flex-1">
					<span class="flex min-w-0 items-center gap-2">
						<span class="truncate text-sm font-medium text-foreground">{field.label || field.name}</span>
						{#if status === 'new'}
							<span class="shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-px text-[0.625rem] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STATUS_NEW')}</span>
						{:else if status === 'changed'}
							<span class="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-px text-[0.625rem] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STATUS_CHANGED')}</span>
						{/if}
					</span>
					<span class="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
						<span class="truncate font-mono">{field.name}</span>
						<span aria-hidden="true">·</span>
						{#if locked}
							<span class="inline-flex shrink-0 items-center gap-1"><Lock size={11} />{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.LOCKED_ROW', { type: field.type || '?' })}</span>
						{:else}
							<span class="shrink-0">{typeLabel(field.type)}</span>
						{/if}
					</span>
				</span>
				{#if chips.length > 0 || filterOff(field, fieldProps)}
					<span class="hidden max-w-[45%] flex-wrap justify-end gap-1 sm:flex">
						{#each chips as chip (chip.kind)}
							<span class="inline-flex max-w-full items-center truncate rounded-md px-1.5 py-0.5 text-[0.6875rem] font-medium {chipClass[chip.kind]}" title={chipTitle(chip) || undefined}>
								{chipText(chip)}
							</span>
						{/each}
						{#if filterOff(field, fieldProps)}
							<span class="inline-flex items-center rounded-md px-1.5 py-0.5 text-[0.6875rem] font-medium text-muted-foreground line-through decoration-muted-foreground/50" title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.NO_FILTER_TITLE')}>
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.CHIP.FILTER')}
							</span>
						{/if}
					</span>
				{/if}
			</button>

			<FlexPopover
				bind:open={() => openMenu === i, (v) => (openMenu = v ? i : null)}
				label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.FIELD_ACTIONS', { name: field.name })}
				panelClass="w-48 py-1"
				triggerClass="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
			>
				{#snippet trigger()}<Ellipsis size={16} />{/snippet}
				<button type="button" class={menuItem} onclick={() => { openMenu = null; onedit(i); }}>
					{#if locked}<Eye size={14} class="text-muted-foreground" />{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.VIEW')}{:else}<Pencil size={14} class="text-muted-foreground" />{i18n.t('ADMIN_NEXT.EDIT')}{/if}
				</button>
				<button type="button" class={menuItem} disabled={i === 0} onclick={() => { openMenu = null; move(i, i - 1); }}>
					<ArrowUp size={14} class="text-muted-foreground" />{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.MOVE_UP')}
				</button>
				<button type="button" class={menuItem} disabled={i === fields.length - 1} onclick={() => { openMenu = null; move(i, i + 1); }}>
					<ArrowDown size={14} class="text-muted-foreground" />{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.MOVE_DOWN')}
				</button>
				{#if !locked}
					<button type="button" class={menuItem} onclick={() => { openMenu = null; onduplicate(i); }}>
						<Copy size={14} class="text-muted-foreground" />{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.DUPLICATE')}
					</button>
				{/if}
				<div class="my-1 border-t border-border"></div>
				<button type="button" class="{menuItem} text-destructive hover:bg-destructive/10" onclick={() => { openMenu = null; onremove(i); }}>
					<Trash2 size={14} />{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.REMOVE')}
				</button>
			</FlexPopover>
		</li>
	{/each}
</ol>
