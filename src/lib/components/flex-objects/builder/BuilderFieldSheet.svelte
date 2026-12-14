<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { tick, untrack } from 'svelte';
	import jsyaml from 'js-yaml';
	import type { BuilderField, BuilderPaletteType } from '$lib/api/endpoints/flexBuilder';
	import {
		changeFieldType,
		clone,
		fieldProblems,
		moveItem,
		nameFromLabel,
		optionValueFromLabel,
		type FieldProblem,
	} from '$lib/utils/flex-builder';
	import { Button } from '$lib/components/ui/button';
	import SegmentedToggle from '$lib/components/ui/SegmentedToggle.svelte';
	import BuilderPanel from './BuilderPanel.svelte';
	import BuilderSwitch from './BuilderSwitch.svelte';
	import { typeIcon, typeLabel } from './field-types';
	import { ArrowDown, ArrowUp, ChevronsUpDown, Lock, Plus, TriangleAlert, X } from 'lucide-svelte';

	/**
	 * The side sheet that configures one field. It edits a copy: Add field or
	 * Done hands the copy back, Cancel and Escape drop it.
	 */
	interface Props {
		field: BuilderField;
		/** Being added (not in the list yet). */
		isNew: boolean;
		/** The name is in the stored file, so it can't change. */
		savedName: boolean;
		/** The type the stored file has, when the field is in it. */
		savedType: string | null;
		/** Field types the collection may use. */
		types: BuilderPaletteType[];
		/** Collections a relation may point at, including this one when it has a type. */
		directories: { type: string; title: string }[];
		otherNames: string[];
		savedNames: string[];
		onapply: (field: BuilderField) => void;
		onclose: () => void;
	}

	let { field, isNew, savedName, savedType, types, directories, otherNames, savedNames, onapply, onclose }: Props = $props();

	let draft = $state<BuilderField>(untrack(() => clone(field)));
	/** A new field's name follows its label until the name is typed by hand. */
	let nameFollowsLabel = $state(untrack(() => isNew && !field.name));
	let attempted = $state(false);
	let touched = $state<Record<string, boolean>>({});
	let optionsEl = $state<HTMLDivElement | null>(null);

	const paletteType = $derived(types.find((t) => t.type === draft.type) ?? null);
	const fieldProps = $derived(paletteType?.props ?? []);
	const has = (prop: string) => fieldProps.includes(prop);
	const locked = $derived(draft.locked || !paletteType);
	const problems = $derived(locked ? [] : fieldProblems(draft, fieldProps, { otherNames, savedNames }));
	const KEPT = $derived(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.KEPT'));
	const targetTitle = $derived(directories.find((d) => d.type === draft.relation?.to)?.title ?? draft.relation?.to ?? '');

	function problemsOn(on: FieldProblem['on'], row?: number): FieldProblem[] {
		if (!attempted && !touched[on]) return [];
		return problems.filter((p) => p.on === on && (row === undefined || p.row === row || p.row === undefined));
	}

	function problemText(p: FieldProblem): string {
		switch (p.key) {
			case 'NAME_EMPTY': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.NAME_EMPTY');
			case 'NAME_INVALID': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.NAME_INVALID');
			case 'NAME_RESERVED': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.NAME_RESERVED', p.params);
			case 'NAME_TAKEN': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.NAME_TAKEN', p.params);
			case 'OPTIONS_EMPTY': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.OPTIONS_EMPTY');
			case 'OPTION_NO_VALUE': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.OPTION_NO_VALUE');
			case 'OPTION_TWICE': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.OPTION_TWICE', p.params);
			case 'DEFAULT_NOT_OPTION': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.DEFAULT_NOT_OPTION');
			case 'RELATION_NO_TARGET': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.RELATION_NO_TARGET');
			case 'RELATION_REQUIRED_NULLIFY': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.RELATION_REQUIRED_NULLIFY');
			case 'RELATION_INVERSE_INVALID': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.RELATION_INVERSE_INVALID');
			case 'TRANSLATE_INDEX': return i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.PROBLEM.TRANSLATE_INDEX');
			default: return p.key;
		}
	}

	function setLabel(value: string) {
		draft.label = value;
		if (nameFollowsLabel && !savedName) draft.name = nameFromLabel(value);
	}

	function setName(value: string) {
		draft.name = value;
		nameFollowsLabel = value === '';
		touched.name = true;
	}

	function setType(type: string) {
		const next = types.find((t) => t.type === type);
		if (next) draft = changeFieldType(draft, next);
	}

	// ── Options ────────────────────────────────────────────────────────
	function setOptionLabel(index: number, label: string) {
		if (!draft.options) return;
		const option = draft.options[index];
		// The value follows the label while it is empty or still the label's own slug.
		if (option.value === '' || option.value === optionValueFromLabel(option.label)) {
			option.value = optionValueFromLabel(label);
		}
		option.label = label;
	}

	async function addOption() {
		draft.options = [...(draft.options ?? []), { value: '', label: '' }];
		touched.options = false;
		await tick();
		const inputs = optionsEl?.querySelectorAll<HTMLInputElement>('[data-option-label]');
		inputs?.[inputs.length - 1]?.focus();
	}

	function removeOption(index: number) {
		if (!draft.options) return;
		const removed = draft.options[index];
		draft.options = draft.options.filter((_, i) => i !== index);
		if (removed && String(draft.default ?? '') === removed.value) draft.default = null;
		touched.options = true;
	}

	async function moveOption(from: number, to: number, focusSelector?: string) {
		if (!draft.options) return;
		draft.options = moveItem(draft.options, from, to);
		if (focusSelector) {
			await tick();
			optionsEl?.querySelectorAll<HTMLElement>(focusSelector)?.[to]?.focus();
		}
	}

	function optionKeydown(e: KeyboardEvent, index: number, selector: string) {
		if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
		e.preventDefault();
		const to = index + (e.key === 'ArrowUp' ? -1 : 1);
		if (draft.options && to >= 0 && to < draft.options.length) void moveOption(index, to, selector);
	}

	// ── Default value ─────────────────────────────────────────────────
	const defaultString = $derived(draft.default === null || draft.default === undefined ? '' : String(draft.default));

	function setDefault(value: string) {
		if (value === '') draft.default = null;
		else if (draft.type === 'number') draft.default = Number.isFinite(Number(value)) ? Number(value) : value;
		else draft.default = value;
	}

	const toggleDefault = $derived(draft.default === null || draft.default === '' ? 'none' : draft.default === 0 || draft.default === false || draft.default === '0' ? 'off' : 'on');

	// ── Relation ──────────────────────────────────────────────────────
	const onDeleteChoices = $derived([
		{ value: 'restrict', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ON_DELETE.RESTRICT'), help: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ON_DELETE.RESTRICT_HELP', { title: targetTitle }) },
		{ value: 'nullify', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ON_DELETE.NULLIFY'), help: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ON_DELETE.NULLIFY_HELP', { title: targetTitle }) },
		{ value: 'cascade', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ON_DELETE.CASCADE'), help: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ON_DELETE.CASCADE_HELP', { title: targetTitle }) },
	]);

	const keptYaml = $derived.by(() => {
		const extra = draft.extra ?? {};
		if (Object.keys(extra).length === 0) return '';
		try {
			return jsyaml.dump(locked ? { [draft.name]: extra } : extra, { indent: 2, lineWidth: 100 });
		} catch {
			return JSON.stringify(extra, null, 2);
		}
	});

	async function apply() {
		attempted = true;
		if (problems.length > 0) {
			await tick();
			document.querySelector<HTMLElement>('[data-sheet-problem]')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
			return;
		}
		onapply({ ...draft, name: draft.name.trim() });
	}

	const title = $derived(
		locked
			? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.LOCKED_TITLE', { name: draft.name })
			: isNew
				? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.ADD_TITLE', { type: typeLabel(draft.type) })
				: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.EDIT_TITLE', { name: draft.name }),
	);

	const inputClass = 'flex h-9 w-full rounded-lg border bg-muted/50 px-3 py-1.5 text-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60';
	const selectClass = 'flex h-9 w-full appearance-none rounded-lg border border-input bg-muted/50 ps-3 pe-8 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60';
	const labelClass = 'mb-1.5 block text-xs font-semibold text-foreground';
	const sectionClass = 'space-y-3 border-t border-border pt-4';
</script>

{#snippet problemList(items: FieldProblem[])}
	{#each items as p, i (i)}
		<p class="mt-1 text-xs font-medium text-destructive" data-sheet-problem>{problemText(p)}</p>
	{/each}
{/snippet}

<BuilderPanel open={true} variant="sheet" {title} subtitle={locked ? '' : typeLabel(draft.type)} {onclose}>
	{#snippet icon()}
		{@const Icon = typeIcon(locked ? '' : draft.type)}
		<span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md {locked ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary-text'}">
			<Icon size={15} />
		</span>
	{/snippet}

	{#if locked}
		<div class="space-y-4">
			<div class="flex gap-2.5 rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
				<Lock size={15} class="mt-0.5 shrink-0" />
				<p>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.LOCKED_EXPLAIN', { type: draft.type || '?' })}</p>
			</div>
			{#if keptYaml}
				<pre class="overflow-x-auto rounded-lg border border-border bg-muted/30 p-3 font-mono text-[0.6875rem] leading-relaxed text-foreground">{keptYaml}</pre>
			{/if}
		</div>
	{:else}
		<div class="space-y-4">
			<!-- Type -->
			<div>
				<label class={labelClass} for="bfs-type">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.TYPE')}</label>
				<div class="relative">
					<select id="bfs-type" class={selectClass} value={draft.type} onchange={(e) => setType((e.target as HTMLSelectElement).value)}>
						{#each types as entry (entry.type)}
							<option value={entry.type}>{typeLabel(entry.type)}</option>
						{/each}
					</select>
					<ChevronsUpDown size={14} class="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
				</div>
				{#if savedType && savedType !== draft.type}
					<p class="mt-1 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300">
						<TriangleAlert size={12} class="mt-0.5 shrink-0" />
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.TYPE_CHANGED')}
					</p>
				{/if}
			</div>

			<!-- Label -->
			<div>
				<label class={labelClass} for="bfs-label">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.LABEL')}</label>
				{#if draft.label === null}
					<p class="text-xs italic text-muted-foreground">{KEPT}</p>
				{:else}
					<input id="bfs-label" data-autofocus class="{inputClass} border-input" value={draft.label} oninput={(e) => setLabel((e.target as HTMLInputElement).value)} />
				{/if}
			</div>

			<!-- Name -->
			<div>
				<label class={labelClass} for="bfs-name">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.NAME')}</label>
				<div class="relative">
					<input
						id="bfs-name"
						class="{inputClass} font-mono {problemsOn('name').length ? 'border-destructive ring-1 ring-destructive' : 'border-input'} {savedName ? 'pe-8' : ''}"
						value={draft.name}
						disabled={savedName}
						spellcheck="false"
						autocomplete="off"
						maxlength={64}
						oninput={(e) => setName((e.target as HTMLInputElement).value)}
						onblur={() => (touched.name = true)}
					/>
					{#if savedName}
						<Lock size={13} class="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
					{/if}
				</div>
				{@render problemList(problemsOn('name'))}
				<p class="mt-1 text-xs text-muted-foreground">
					{savedName ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.NAME_FIXED') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.NAME_HELP')}
				</p>
			</div>

			<!-- Required, default, placeholder, help -->
			{#if has('required')}
				<BuilderSwitch
					checked={!!draft.required}
					label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.REQUIRED')}
					help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.REQUIRED_HELP')}
					kept={draft.required === null ? KEPT : ''}
					onchange={(v) => (draft.required = v)}
				/>
			{/if}

			{#if has('default')}
				<div>
					<label class={labelClass} for="bfs-default">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT')}</label>
					{#if draft.type === 'toggle'}
						<SegmentedToggle
							size="sm"
							label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT')}
							value={toggleDefault}
							options={[
								{ value: 'none', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT_NONE') },
								{ value: 'on', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT_ON') },
								{ value: 'off', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT_OFF') },
							]}
							onchange={(v) => (draft.default = v === 'none' ? null : v === 'on' ? 1 : 0)}
						/>
					{:else if (draft.type === 'select' || draft.type === 'radio') && Array.isArray(draft.options)}
						<div class="relative">
							<select id="bfs-default" class={selectClass} value={defaultString} onchange={(e) => setDefault((e.target as HTMLSelectElement).value)}>
								<option value="">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT_NONE')}</option>
								{#each draft.options.filter((o) => o.value !== '') as option, i (i)}
									<option value={option.value}>{option.label || option.value}</option>
								{/each}
							</select>
							<ChevronsUpDown size={14} class="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
						</div>
					{:else if draft.type === 'color'}
						<div class="flex items-center gap-2">
							<input type="color" class="h-9 w-12 shrink-0 cursor-pointer rounded-lg border border-input bg-muted/50 p-1" value={defaultString || '#000000'} oninput={(e) => setDefault((e.target as HTMLInputElement).value)} aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT')} />
							<input id="bfs-default" class="{inputClass} border-input font-mono" value={defaultString} placeholder={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT_NONE')} oninput={(e) => setDefault((e.target as HTMLInputElement).value)} />
						</div>
					{:else}
						<input
							id="bfs-default"
							class="{inputClass} border-input"
							type={draft.type === 'number' ? 'number' : draft.type === 'date' ? 'date' : draft.type === 'datetime' ? 'datetime-local' : 'text'}
							value={defaultString}
							placeholder={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.DEFAULT_NONE')}
							oninput={(e) => setDefault((e.target as HTMLInputElement).value)}
						/>
					{/if}
					{@render problemList(problemsOn('default'))}
				</div>
			{/if}

			{#if has('placeholder')}
				<div>
					<label class={labelClass} for="bfs-placeholder">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.PLACEHOLDER')}</label>
					{#if draft.placeholder === null}
						<p class="text-xs italic text-muted-foreground">{KEPT}</p>
					{:else}
						<input id="bfs-placeholder" class="{inputClass} border-input" value={draft.placeholder} oninput={(e) => (draft.placeholder = (e.target as HTMLInputElement).value)} />
					{/if}
				</div>
			{/if}

			{#if has('help')}
				<div>
					<label class={labelClass} for="bfs-help">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.HELP')}</label>
					{#if draft.help === null}
						<p class="text-xs italic text-muted-foreground">{KEPT}</p>
					{:else}
						<input id="bfs-help" class="{inputClass} border-input" value={draft.help} oninput={(e) => (draft.help = (e.target as HTMLInputElement).value)} />
						<p class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.HELP_HELP')}</p>
					{/if}
				</div>
			{/if}

			<!-- Options -->
			{#if has('options')}
				<div class={sectionClass}>
					<div class="flex items-center justify-between gap-2">
						<h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OPTIONS')}</h3>
						{#if Array.isArray(draft.options)}
							<Button variant="outline" size="sm" class="h-7" onclick={addOption}>
								<Plus size={13} />
								{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.ADD_OPTION')}
							</Button>
						{/if}
					</div>
					{#if draft.options === null}
						<p class="text-xs italic text-muted-foreground">{KEPT}</p>
					{:else}
						<div bind:this={optionsEl} class="space-y-1.5">
							{#if draft.options.length > 0}
								<div class="grid grid-cols-[1fr_1fr_auto] gap-1.5 px-0.5 text-[0.6875rem] font-medium text-muted-foreground">
									<span>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OPTION_LABEL')}</span>
									<span>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OPTION_VALUE')}</span>
									<span class="w-[5.25rem]"></span>
								</div>
							{/if}
							{#each draft.options as option, i (i)}
								{@const rowProblems = problemsOn('options', i).filter((p) => p.row === i)}
								<div>
									<div class="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5">
										<input
											data-option-label
											class="{inputClass} h-8 border-input"
											value={option.label}
											aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OPTION_LABEL')}
											oninput={(e) => setOptionLabel(i, (e.target as HTMLInputElement).value)}
											onkeydown={(e) => optionKeydown(e, i, '[data-option-label]')}
										/>
										<input
											data-option-value
											class="{inputClass} h-8 font-mono {rowProblems.length ? 'border-destructive ring-1 ring-destructive' : 'border-input'}"
											value={option.value}
											spellcheck="false"
											aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OPTION_VALUE')}
											oninput={(e) => (option.value = (e.target as HTMLInputElement).value)}
											onblur={() => (touched.options = true)}
											onkeydown={(e) => optionKeydown(e, i, '[data-option-value]')}
										/>
										<div class="flex items-center">
											<button type="button" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30" disabled={i === 0} aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.MOVE_UP')} title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.MOVE_UP')} onclick={() => moveOption(i, i - 1)}>
												<ArrowUp size={13} />
											</button>
											<button type="button" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30" disabled={i === draft.options.length - 1} aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.MOVE_DOWN')} title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.MOVE_DOWN')} onclick={() => moveOption(i, i + 1)}>
												<ArrowDown size={13} />
											</button>
											<button type="button" class="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.REMOVE_OPTION', { label: option.label || option.value || String(i + 1) })} title={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.REMOVE_OPTION', { label: option.label || option.value || String(i + 1) })} onclick={() => removeOption(i)}>
												<X size={13} />
											</button>
										</div>
									</div>
									{@render problemList(rowProblems)}
								</div>
							{/each}
							{@render problemList(problemsOn('options').filter((p) => p.row === undefined))}
							{#if draft.options.length > 1}
								<p class="text-[0.6875rem] text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OPTIONS_HELP')}</p>
							{/if}
						</div>
					{/if}
				</div>
			{/if}

			<!-- Relation -->
			{#if has('relation') && draft.relation}
				<div class={sectionClass}>
					<h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.RELATION')}</h3>
					<div>
						<label class={labelClass} for="bfs-to">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.RELATION_TO')}</label>
						<div class="relative">
							<select
								id="bfs-to"
								class="{selectClass} {problemsOn('relation').some((p) => p.key === 'RELATION_NO_TARGET') ? 'border-destructive ring-1 ring-destructive' : ''}"
								value={draft.relation.to}
								onchange={(e) => {
									if (draft.relation) draft.relation.to = (e.target as HTMLSelectElement).value;
									touched.relation = true;
								}}
							>
								<option value="" disabled>{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.RELATION_PICK')}</option>
								{#each directories as dir (dir.type)}
									<option value={dir.type}>{dir.title}</option>
								{/each}
								{#if draft.relation.to && !directories.some((d) => d.type === draft.relation?.to)}
									<option value={draft.relation.to}>{draft.relation.to}</option>
								{/if}
							</select>
							<ChevronsUpDown size={14} class="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
						</div>
					</div>

					<BuilderSwitch
						checked={draft.relation.multiple}
						label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.MULTIPLE')}
						help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.MULTIPLE_HELP')}
						onchange={(v) => {
							if (draft.relation) draft.relation.multiple = v;
						}}
					/>

					<fieldset>
						<legend class={labelClass}>
							{targetTitle
								? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.ON_DELETE_FOR', { title: targetTitle })
								: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.ON_DELETE')}
						</legend>
						<div class="space-y-1.5">
							{#each onDeleteChoices as choice (choice.value)}
								<label
									class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 transition-colors
										{draft.relation.on_delete === choice.value ? 'border-primary/60 bg-primary/5' : 'border-border hover:bg-muted/40'}"
								>
									<input
										type="radio"
										name="bfs-on-delete"
										class="mt-0.5 accent-primary"
										value={choice.value}
										checked={draft.relation.on_delete === choice.value}
										onchange={() => {
											if (draft.relation) draft.relation.on_delete = choice.value;
											touched.relation = true;
										}}
									/>
									<span class="min-w-0">
										<span class="block text-sm font-medium text-foreground">{choice.label}</span>
										<span class="block text-xs leading-snug text-muted-foreground">{choice.help}</span>
									</span>
								</label>
							{/each}
						</div>
					</fieldset>
					{@render problemList(problemsOn('relation').filter((p) => p.key !== 'RELATION_NO_TARGET' || attempted || touched.relation))}

					<details class="group rounded-lg border border-border">
						<summary class="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.ADVANCED')}
						</summary>
						<div class="space-y-2 border-t border-border px-3 py-3">
							<BuilderSwitch
								checked={draft.relation.inverse === false}
								label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.INVERSE_HIDE')}
								help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.INVERSE_HIDE_HELP', { title: targetTitle || '?' })}
								onchange={(v) => {
									if (draft.relation) draft.relation.inverse = v ? false : null;
								}}
							/>
							{#if draft.relation.inverse !== false}
								<div>
									<label class={labelClass} for="bfs-inverse">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.INVERSE')}</label>
									<input
										id="bfs-inverse"
										class="{inputClass} border-input font-mono"
										value={draft.relation.inverse ?? ''}
										spellcheck="false"
										placeholder={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.INVERSE_DEFAULT')}
										oninput={(e) => {
											const value = (e.target as HTMLInputElement).value.trim();
											if (draft.relation) draft.relation.inverse = value === '' ? null : value;
											touched.relation = true;
										}}
									/>
									<p class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.INVERSE_HELP')}</p>
								</div>
							{/if}
						</div>
					</details>
				</div>
			{/if}

			<!-- Hints -->
			{#if has('list') || has('search') || has('filter') || has('index') || has('translate')}
				<div class={sectionClass}>
					<h3 class="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.HINTS')}</h3>
					{#if has('list')}
						<div class="py-1">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<span class="text-sm font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.LIST')}</span>
								{#if draft.list === null}
									<span class="text-xs italic text-muted-foreground">{KEPT}</span>
								{:else}
									<SegmentedToggle
										size="sm"
										label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.LIST')}
										value={draft.list === false ? 'off' : draft.list}
										options={[
											{ value: 'off', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.LIST_OFF') },
											{ value: 'column', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.LIST_COLUMN') },
											{ value: 'link', label: i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.LIST_LINK') },
										]}
										onchange={(v) => (draft.list = v === 'off' ? false : (v as 'column' | 'link'))}
									/>
								{/if}
							</div>
							<p class="mt-1 text-xs leading-snug text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.LIST_HELP')}</p>
						</div>
					{/if}
					{#if has('search')}
						<BuilderSwitch
							checked={!!draft.search}
							label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.SEARCH')}
							help={draft.type === 'relation' ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.SEARCH_RELATION_HELP') : i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.SEARCH_HELP')}
							kept={draft.search === null ? KEPT : ''}
							onchange={(v) => (draft.search = v)}
						/>
					{/if}
					{#if has('filter')}
						<BuilderSwitch
							checked={draft.filter !== false}
							label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.FILTER')}
							help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.FILTER_HELP')}
							kept={draft.filter === null ? KEPT : ''}
							onchange={(v) => (draft.filter = v)}
						/>
					{/if}
					{#if has('index')}
						<BuilderSwitch
							checked={!!draft.index}
							label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.INDEX')}
							help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.INDEX_HELP')}
							kept={draft.index === null ? KEPT : ''}
							onchange={(v) => (draft.index = v)}
						/>
					{/if}
					{#if has('translate')}
						<BuilderSwitch
							checked={draft.translate === true}
							label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.TRANSLATE')}
							help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.HINT.TRANSLATE_HELP')}
							kept={draft.translate === null ? KEPT : ''}
							onchange={(v) => {
								draft.translate = v;
								touched.translate = true;
							}}
						/>
						{@render problemList(problemsOn('translate'))}
					{/if}
				</div>
			{/if}

			{#if keptYaml}
				<details class="rounded-lg border border-border">
					<summary class="cursor-pointer select-none px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground">
						{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OTHER_SETTINGS')}
					</summary>
					<div class="border-t border-border px-3 py-2">
						<p class="mb-2 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.OTHER_SETTINGS_HELP')}</p>
						<pre class="overflow-x-auto rounded-md bg-muted/40 p-2 font-mono text-[0.6875rem] leading-relaxed text-foreground">{keptYaml}</pre>
					</div>
				</details>
			{/if}
		</div>
	{/if}

	{#snippet footer()}
		{#if locked}
			<Button variant="outline" size="sm" onclick={onclose}>{i18n.t('ADMIN_NEXT.CLOSE')}</Button>
		{:else}
			{#if attempted && problems.length > 0}
				<span class="me-auto text-xs font-medium text-destructive">
					{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SHEET.FIX_FIRST', { count: problems.length })}
				</span>
			{/if}
			<Button variant="outline" size="sm" onclick={onclose}>{i18n.t('ADMIN_NEXT.CANCEL')}</Button>
			<Button size="sm" onclick={apply}>
				{isNew ? i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ADD_FIELD') : i18n.t('ADMIN_NEXT.DONE')}
			</Button>
		{/if}
	{/snippet}
</BuilderPanel>
