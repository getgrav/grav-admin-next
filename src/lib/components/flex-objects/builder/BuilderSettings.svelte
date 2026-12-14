<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { tick } from 'svelte';
	import type { BuilderModel } from '$lib/api/endpoints/flexBuilder';
	import { TYPE_PATTERN, hasTranslatable, insertAt, labelToken, typeFromTitle } from '$lib/utils/flex-builder';
	import InlineIconPicker from '$lib/components/ui/InlineIconPicker.svelte';
	import CopyButton from '$lib/components/ui/CopyButton.svelte';
	import SegmentedToggle from '$lib/components/ui/SegmentedToggle.svelte';
	import FlexPopover from '../FlexPopover.svelte';
	import BuilderSwitch from './BuilderSwitch.svelte';
	import { storageLabel } from './field-types';
	import { Braces, ChevronDown, Terminal } from 'lucide-svelte';

	/** The Collection settings card: title, type (new only), icon, description, item label, export, trash, storage. */
	interface Props {
		model: BuilderModel;
		isNew: boolean;
		/** Storages a new collection may use. */
		storages: string[];
		/** For an existing collection: the command that moves it to the other storage. */
		storageCommand?: string;
		/** The type field is shown with a problem once the server or the user found one. */
		typeProblem?: string;
		/**
		 * The site's languages for "Source language", when the server lets fields
		 * be translatable (Flex Objects 2 Phase 5B); null hides it.
		 */
		languages?: { code: string; name: string }[] | null;
	}

	let { model = $bindable(), isNew, storages, storageCommand = '', typeProblem = '', languages = null }: Props = $props();

	/** "Source language" shows once a field is translatable. */
	const showSource = $derived(!!languages && hasTranslatable(model));
	const sourceOptions = $derived.by(() => {
		const list = [...(languages ?? [])];
		const current = model.translate?.source;
		if (current && !list.some((l) => l.code === current)) list.push({ code: current, name: current });
		return list;
	});

	/** A new collection's type follows its title until the type is typed by hand. */
	let typeFollowsTitle = $state(true);
	let typeTouched = $state(false);
	let labelEl = $state<HTMLInputElement | null>(null);
	let insertOpen = $state(false);

	const KEPT = $derived(i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.KEPT'));
	const typeInvalid = $derived(isNew && typeTouched && model.type !== '' && !TYPE_PATTERN.test(model.type));
	const tokenFields = $derived(model.fields.filter((f) => f.name));

	function setTitle(value: string) {
		model.title = value;
		if (isNew && typeFollowsTitle) model.type = typeFromTitle(value);
	}

	function setType(value: string) {
		model.type = value.toLowerCase();
		typeFollowsTitle = value === '';
		typeTouched = true;
	}

	async function insertToken(name: string) {
		insertOpen = false;
		const current = model.label ?? '';
		const { value, caret } = insertAt(current, labelToken(name), labelEl?.selectionStart ?? null, labelEl?.selectionEnd ?? null);
		model.label = value;
		await tick();
		labelEl?.focus();
		labelEl?.setSelectionRange(caret, caret);
	}

	function setTrashDays(raw: string) {
		if (!model.trash) return;
		const days = Number.parseInt(raw, 10);
		model.trash.days = Number.isFinite(days) && days >= 0 ? Math.min(days, 3650) : 0;
	}

	const fieldBase = 'flex rounded-lg border border-input bg-muted/50 px-3 py-1.5 text-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';
	const inputClass = `${fieldBase} h-9 w-full`;
	const labelClass = 'mb-1.5 block text-xs font-semibold text-foreground';
</script>

<section class="rounded-xl border border-border bg-card">
	<header class="border-b border-border px-4 py-3">
		<h2 class="text-sm font-semibold text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SETTINGS')}</h2>
	</header>
	<div class="space-y-4 p-4">
		<!-- Title + icon -->
		<div>
			<label class={labelClass} for="bset-title">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TITLE')}</label>
			<div class="flex items-center gap-2">
				{#if model.icon !== null}
					<InlineIconPicker value={model.icon} onchange={(v) => (model.icon = v)} />
				{/if}
				{#if model.title === null}
					<p class="text-xs italic text-muted-foreground">{KEPT}</p>
				{:else}
					<input
						id="bset-title"
						class={inputClass}
						value={model.title}
						maxlength={200}
						placeholder={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TITLE_PLACEHOLDER')}
						data-autofocus={isNew ? '' : undefined}
						oninput={(e) => setTitle((e.target as HTMLInputElement).value)}
					/>
				{/if}
			</div>
			{#if model.icon === null}
				<p class="mt-1 text-xs italic text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.ICON_KEPT')}</p>
			{/if}
		</div>

		<!-- Type -->
		<div>
			<label class={labelClass} for="bset-type">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPE')}</label>
			{#if isNew}
				<input
					id="bset-type"
					class="{inputClass} font-mono {typeInvalid || typeProblem ? 'border-destructive ring-1 ring-destructive' : ''}"
					value={model.type}
					maxlength={48}
					spellcheck="false"
					autocomplete="off"
					placeholder={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPE_PLACEHOLDER')}
					oninput={(e) => setType((e.target as HTMLInputElement).value)}
					onblur={() => (typeTouched = true)}
				/>
				{#if typeInvalid}
					<p class="mt-1 text-xs font-medium text-destructive">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPE_INVALID')}</p>
				{:else if typeProblem}
					<p class="mt-1 text-xs font-medium text-destructive">{typeProblem}</p>
				{/if}
				<p class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TYPE_HELP')}</p>
			{:else}
				<p class="rounded-lg border border-dashed border-border px-3 py-2 font-mono text-sm text-muted-foreground">{model.type}</p>
			{/if}
		</div>

		<!-- Description -->
		<div>
			<label class={labelClass} for="bset-description">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.DESCRIPTION')}</label>
			{#if model.description === null}
				<p class="text-xs italic text-muted-foreground">{KEPT}</p>
			{:else}
				<textarea
					id="bset-description"
					class="{inputClass} h-auto min-h-[4.5rem] resize-y py-2"
					rows="2"
					maxlength={1000}
					value={model.description}
					oninput={(e) => (model.description = (e.target as HTMLTextAreaElement).value)}
				></textarea>
			{/if}
		</div>

		<!-- Item label -->
		<div>
			<div class="mb-1.5 flex items-center justify-between gap-2">
				<label class="text-xs font-semibold text-foreground" for="bset-label">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.LABEL')}</label>
				{#if model.label !== null && tokenFields.length > 0}
					<FlexPopover
						bind:open={insertOpen}
						label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.INSERT_FIELD')}
						panelClass="max-h-64 w-56 overflow-y-auto py-1"
						triggerClass="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-primary-text transition-colors hover:bg-primary/10"
					>
						{#snippet trigger()}
							<Braces size={12} />
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.INSERT_FIELD')}
							<ChevronDown size={11} class="opacity-60" />
						{/snippet}
						{#each tokenFields as field (field.name)}
							<button
								type="button"
								class="flex w-full items-baseline justify-between gap-2 px-3 py-1.5 text-start text-sm transition-colors hover:bg-accent/50"
								onmousedown={(e) => e.preventDefault()}
								onclick={() => insertToken(field.name)}
							>
								<span class="truncate">{field.label || field.name}</span>
								<span class="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">{field.name}</span>
							</button>
						{/each}
					</FlexPopover>
				{/if}
			</div>
			{#if model.label === null}
				<p class="text-xs italic text-muted-foreground">{KEPT}</p>
			{:else}
				<input
					id="bset-label"
					bind:this={labelEl}
					class="{inputClass} font-mono text-[0.8125rem]"
					value={model.label}
					maxlength={500}
					spellcheck="false"
					placeholder={tokenFields[0] ? labelToken(tokenFields[0].name) : '{{ object.title }}'}
					oninput={(e) => (model.label = (e.target as HTMLInputElement).value)}
				/>
				<p class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.LABEL_HELP')}</p>
			{/if}
		</div>

		<div class="divide-y divide-border border-t border-border">
			<!-- Export -->
			<BuilderSwitch
				checked={!!model.export}
				label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EXPORT')}
				help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.EXPORT_HELP')}
				kept={model.export === null ? KEPT : ''}
				onchange={(v) => (model.export = v)}
			/>

			<!-- Trash -->
			<BuilderSwitch
				checked={!!model.trash?.enabled}
				label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TRASH')}
				help={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TRASH_HELP')}
				kept={model.trash === null ? KEPT : ''}
				onchange={(v) => {
					if (model.trash) model.trash.enabled = v;
				}}
			>
				{#if model.trash?.enabled}
					<div class="mt-2 flex items-center gap-2">
						<input
							id="bset-trash-days"
							type="number"
							min="0"
							max="3650"
							class="{fieldBase} h-8 w-20 tabular-nums"
							value={model.trash.days}
							aria-describedby="bset-trash-days-help"
							oninput={(e) => setTrashDays((e.target as HTMLInputElement).value)}
						/>
						<label for="bset-trash-days" class="text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TRASH_DAYS', { days: model.trash.days })}</label>
					</div>
					<p id="bset-trash-days-help" class="mt-1 text-[0.6875rem] text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.TRASH_DAYS_HELP')}</p>
				{/if}
			</BuilderSwitch>

			<!-- Source language (translatable fields) -->
			{#if showSource}
				<div class="py-2">
					<label class="block text-sm font-medium text-foreground" for="bset-source-lang">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SOURCE_LANGUAGE')}</label>
					<div class="relative mt-1.5">
						<select
							id="bset-source-lang"
							class="{fieldBase} h-9 w-full appearance-none pe-8"
							value={model.translate?.source ?? ''}
							aria-describedby="bset-source-lang-help"
							onchange={(e) => (model.translate = { ...(model.translate ?? {}), source: (e.target as HTMLSelectElement).value || null })}
						>
							{#if !model.translate?.source}
								<option value="">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SOURCE_LANGUAGE_DEFAULT')}</option>
							{/if}
							{#each sourceOptions as lang (lang.code)}
								<option value={lang.code}>{lang.name} ({lang.code})</option>
							{/each}
						</select>
						<ChevronDown size={14} class="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
					</div>
					<p id="bset-source-lang-help" class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.SOURCE_LANGUAGE_HELP')}</p>
				</div>
			{/if}

			<!-- Storage -->
			<div class="py-2">
				<span class="block text-sm font-medium text-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE')}</span>
				{#if isNew}
					{#if storages.length > 1}
						<div class="mt-1.5">
							<SegmentedToggle
								size="sm"
								label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE')}
								value={model.storage ?? 'files'}
								options={storages.map((s) => ({ value: s, label: storageLabel(s) }))}
								onchange={(v) => (model.storage = v)}
							/>
						</div>
						<p class="mt-1 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE_NEW_HELP')}</p>
					{:else}
						<p class="mt-0.5 text-xs text-muted-foreground">
							{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE_ONLY', { storage: storageLabel(storages[0] ?? 'files') })}
						</p>
					{/if}
				{:else if model.storage === null}
					<p class="mt-0.5 text-xs italic text-muted-foreground">{KEPT}</p>
				{:else}
					<p class="mt-0.5 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE_CURRENT', { storage: storageLabel(model.storage) })}</p>
					{#if storageCommand}
						<p class="mt-2 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.STORAGE_MOVE')}</p>
						<div class="mt-1.5 flex items-center gap-2">
							<code class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto whitespace-nowrap rounded-md bg-muted/60 px-2 py-1.5 font-mono text-[0.6875rem] text-foreground">
								<Terminal size={11} class="shrink-0 text-muted-foreground" />{storageCommand}
							</code>
							<CopyButton text={storageCommand} label={i18n.t('ADMIN_NEXT.FLEX_OBJECTS.BUILDER.COPY')} />
						</div>
					{/if}
				{/if}
			</div>
		</div>
	</div>
</section>
