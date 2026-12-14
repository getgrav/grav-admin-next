<script lang="ts">
	import type { BlueprintField } from '$lib/api/endpoints/blueprints';
	import { i18n } from '$lib/stores/i18n.svelte';
	import { X } from 'lucide-svelte';
	import FieldHelp from '../FieldHelp.svelte';
	import { formReadonly } from '../readonly';

	interface Props {
		field: BlueprintField;
		value: unknown;
		onchange: (value: unknown) => void;
		error?: string;
	}

	let { field, value, onchange, error }: Props = $props();
	// In a read-only form (or a locked field) the chips lose their remove
	// buttons: disabled, they would still look like they could be clicked.
	const readonlyCtx = formReadonly();
	const translateLabel = i18n.tMaybe;

	function parseTags(val: unknown): string[] {
		if (Array.isArray(val)) return val.map(String).filter(Boolean);
		if (typeof val === 'string' && val) return val.split(',').map((s) => s.trim()).filter(Boolean);
		return [];
	}

	const tags = $derived(parseTags(value));
	let inputValue = $state('');
	let inputEl = $state<HTMLInputElement | null>(null);
	let showSuggestions = $state(false);
	let highlightedIndex = $state(-1);
	let selectedTagIndex = $state(-1);

	// Predefined suggestions reach the field two ways. `options` is the API's
	// normalised [{value,label}] list, which is what a `select`-style blueprint
	// produces. The documented `selectize` field instead carries its own list
	// under `selectize.options`, in selectize.js's own shape — an array of
	// objects keyed by `valueField` / `labelField` (defaulting to `value` and
	// `text`). Classic admin handed that whole object to selectize.js, so
	// blueprints written against the docs only ever fill the nested list;
	// reading `options` alone left every one of those fields with no
	// suggestions at all (trilbymedia/grav-plugin-flex-objects#243). Nested
	// entries are appended after the normalised ones, so a field that already
	// suggests something keeps suggesting it in the same order.
	const resolvedOptions = $derived.by((): Array<{ value: string; label: string }> => {
		const resolved = [...(field.options ?? [])];

		const config = field.selectize;
		if (config && typeof config === 'object') {
			const rawOptions = config.options;
			if (Array.isArray(rawOptions)) {
				const valueField = typeof config.valueField === 'string' ? config.valueField : 'value';
				const labelField = typeof config.labelField === 'string' ? config.labelField : 'text';
				const seen = new Set(resolved.map((opt) => opt.value));

				for (const raw of rawOptions) {
					if (raw === null || raw === undefined) continue;

					let value: string;
					let label: string;
					if (typeof raw === 'object') {
						const entry = raw as Record<string, unknown>;
						const rawValue = entry[valueField];
						if (rawValue === null || rawValue === undefined || rawValue === '') continue;
						value = String(rawValue);
						const rawLabel = entry[labelField];
						label =
							rawLabel === null || rawLabel === undefined || rawLabel === ''
								? value
								: String(rawLabel);
					} else {
						// A bare scalar list (`options: [DE, EN]`) is its own label.
						value = String(raw);
						if (!value) continue;
						label = value;
					}

					if (seen.has(value)) continue;
					seen.add(value);
					resolved.push({ value, label });
				}
			}
		}

		return resolved;
	});

	const predefinedOptions = $derived(resolvedOptions.map((opt) => opt.value));

	// `selectize: create: false`, as in classic selectize.js: only the listed
	// options can be added. Typed text becomes the option whose value or label
	// it names, ignoring case, and anything else is dropped rather than saved.
	const strict = $derived(
		!!field.selectize && typeof field.selectize === 'object' &&
		(field.selectize as Record<string, unknown>).create === false &&
		resolvedOptions.length > 0
	);
	function optionFor(text: string): string | null {
		const needle = text.trim().toLowerCase();
		if (!needle) return null;
		const hit = resolvedOptions.find((opt) => opt.value.toLowerCase() === needle) ??
			resolvedOptions.find((opt) => translateLabel(opt.label || opt.value).toLowerCase() === needle);
		return hit ? hit.value : null;
	}

	// Stored tags are option *values* (e.g. group keys like `procras`), but we
	// display the option *label* (`Procrastinators`) when one exists — matching
	// classic selectize, which renders the readable name while submitting the
	// key. Falls back to the raw value for free-form / unknown tags, and for an
	// option whose label is empty: a user group saved without a display name
	// comes back labelled "", which drew a blank chip and a blank suggestion
	// (getgrav/grav-plugin-admin2#172).
	const optionLabels = $derived(
		new Map(resolvedOptions.map((opt) => [opt.value, opt.label]))
	);
	const labelFor = (val: string): string => translateLabel(optionLabels.get(val) || val);

	// Show filtered suggestions when typing, or ALL unselected options on focus
	const suggestions = $derived.by(() => {
		if (!showSuggestions) return [];
		const available = predefinedOptions.filter((opt) => !tags.includes(opt));
		if (inputValue.length > 0) {
			const needle = inputValue.toLowerCase();
			// Match on the visible label as well as the value, since users type
			// the readable name rather than the underlying key. Options that
			// start with what was typed come first, so Tab takes the obvious one.
			const starts = (opt: string) =>
				opt.toLowerCase().startsWith(needle) || labelFor(opt).toLowerCase().startsWith(needle);
			const matches = available.filter((opt) =>
				opt.toLowerCase().includes(needle) || labelFor(opt).toLowerCase().includes(needle)
			);
			return [...matches.filter(starts), ...matches.filter((opt) => !starts(opt))];
		}
		return available;
	});

	function emitChange(newTags: string[]) {
		// Always emit an array, including for `validate: type: commalist`.
		// Grav's `filterCommaList` passes arrays through unchanged, so an array
		// is the canonical stored form for these fields (`level_classes:` etc.).
		// Emitting the array directly — rather than a comma-joined string the
		// server has to split back — means the value round-trips correctly even
		// on save paths that don't run blueprint filtering, and without needing
		// any blueprint changes. Fixes getgrav/grav-plugin-admin2#96.
		onchange(newTags);
	}

	function addTags(newTags: string[]) {
		const next = [...tags];
		for (const tag of newTags) {
			const trimmed = strict ? (optionFor(tag) ?? '') : tag.trim();
			if (trimmed && !next.includes(trimmed)) next.push(trimmed);
		}
		if (next.length > tags.length) emitChange(next);
		// Clear the box even when the tag was already there, and clear the
		// element itself: a value the browser put back without an input event
		// (an input method committing its text after Enter) left the typed word
		// on screen while the state was empty, so Backspace took the last tag
		// instead (getgrav/grav-plugin-admin2#180).
		inputValue = '';
		if (inputEl) inputEl.value = '';
		highlightedIndex = -1;
		selectedTagIndex = -1;
		// Keep suggestions open if there are predefined options
		showSuggestions = predefinedOptions.length > 0;
	}

	const addTag = (tag: string) => addTags([tag]);

	function removeTag(index: number) {
		emitChange(tags.filter((_, i) => i !== index));
		selectedTagIndex = -1;
		inputEl?.focus();
	}

	function handleKeydown(e: KeyboardEvent) {
		// A key that confirms an input method's word (accented letters, dead
		// keys, Android keyboards) belongs to the input method, not to us.
		if (e.isComposing || e.keyCode === 229) return;

		// If a tag is selected via arrow keys
		if (selectedTagIndex >= 0) {
			if (e.key === 'Backspace' || e.key === 'Delete') {
				e.preventDefault();
				const idx = selectedTagIndex;
				const newIdx = idx > 0 ? idx - 1 : tags.length > 1 ? 0 : -1;
				removeTag(idx);
				selectedTagIndex = newIdx;
				return;
			}
			if (e.key === 'ArrowLeft') {
				e.preventDefault();
				selectedTagIndex = Math.max(0, selectedTagIndex - 1);
				return;
			}
			if (e.key === 'ArrowRight') {
				e.preventDefault();
				if (selectedTagIndex < tags.length - 1) {
					selectedTagIndex++;
				} else {
					selectedTagIndex = -1;
					inputEl?.focus();
				}
				return;
			}
			if (e.key === 'Escape') {
				selectedTagIndex = -1;
				inputEl?.focus();
				return;
			}
			// Any other key — deselect tag and let input handle it
			selectedTagIndex = -1;
			return;
		}

		// Read the box itself, not the state: if they ever disagree, what the
		// user can see is what Backspace should act on.
		const typed = inputEl?.value ?? inputValue;

		if (e.key === 'Enter' || e.key === 'Tab' || e.key === ',') {
			if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
				e.preventDefault();
				addTag(suggestions[highlightedIndex]);
			} else if ((e.key === 'Tab' || strict) && typed.trim() && suggestions.length > 0) {
				// Tab completes to the best match, as classic admin did; Enter
				// and comma keep exactly what was typed, unless only listed
				// options are allowed, when they take the best match too.
				e.preventDefault();
				addTag(optionFor(typed) ?? suggestions[0]);
			} else if (typed.trim()) {
				e.preventDefault();
				addTag(typed);
			}
		} else if (e.key === 'Backspace') {
			if (!typed && tags.length > 0) {
				e.preventDefault();
				selectedTagIndex = tags.length - 1;
			}
		} else if (e.key === 'ArrowLeft') {
			if (!typed && tags.length > 0) {
				e.preventDefault();
				selectedTagIndex = tags.length - 1;
			}
		} else if (e.key === 'Escape') {
			showSuggestions = false;
			highlightedIndex = -1;
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (suggestions.length > 0) {
				highlightedIndex = Math.min(highlightedIndex + 1, suggestions.length - 1);
				showSuggestions = true;
			}
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			highlightedIndex = Math.max(highlightedIndex - 1, -1);
		}
	}

	function handleInput(e: Event) {
		const value = (e.target as HTMLInputElement).value;
		// A comma that reached the box (a pasted list, or a keyboard whose
		// keydown carries no key) still ends a tag; the part after the last
		// comma stays in the box.
		if (value.includes(',')) {
			const parts = value.split(',');
			const rest = (parts.pop() ?? '').trimStart();
			addTags(parts);
			inputValue = rest;
			if (inputEl) inputEl.value = rest;
			showSuggestions = true;
			return;
		}
		inputValue = value;
		showSuggestions = true;
		highlightedIndex = -1;
		selectedTagIndex = -1;
	}

	function handleFocus() {
		showSuggestions = true;
		selectedTagIndex = -1;
	}

	function handleBlur() {
		setTimeout(() => {
			const typed = inputEl?.value ?? inputValue;
			if (typed.trim()) {
				addTag(typed);
			}
			showSuggestions = false;
			highlightedIndex = -1;
			selectedTagIndex = -1;
		}, 150);
	}

	function selectSuggestion(suggestion: string) {
		addTag(suggestion);
		inputEl?.focus();
	}

	function focusInput() {
		selectedTagIndex = -1;
		inputEl?.focus();
	}
</script>

<div class="space-y-2">
	{#if field.label || field.help}
		<div>
			{#if field.label}
				<label class="text-sm font-semibold text-foreground">
					{translateLabel(field.label)}
				</label>
			{/if}
			<FieldHelp help={field.help} label={field.label} />
		</div>
	{/if}

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<div class="relative">
		<div
			class="flex min-h-[40px] flex-wrap items-center gap-1.5 rounded-lg border bg-muted/50 px-2.5 py-1.5 shadow-sm transition-colors focus-within:ring-1 focus-within:ring-ring {error ? 'border-destructive ring-1 ring-destructive' : 'border-input'}"
			onclick={focusInput}
		>
			{#each tags as tag, i (tag + i)}
				<span
					class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium transition-colors
						{selectedTagIndex === i
							? 'bg-primary text-primary-foreground ring-1 ring-primary'
							: 'bg-primary/15 text-primary-text'}"
				>
					{labelFor(tag)}
					{#if !readonlyCtx()}
						<button
							type="button"
							class="inline-flex items-center rounded-sm transition-colors
								{selectedTagIndex === i ? 'text-primary-foreground/70 hover:text-primary-foreground' : 'text-primary-text/60 hover:text-primary-text'}"
							onclick={(e) => { e.stopPropagation(); removeTag(i); }}
							tabindex={-1}
						>
							<X size={12} />
						</button>
					{/if}
				</span>
			{/each}
			<input
				bind:this={inputEl}
				type="text"
				class="min-w-[80px] flex-1 border-0 bg-transparent py-0.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
				value={inputValue}
				placeholder={tags.length === 0
					? translateLabel(field.placeholder) || i18n.t('ADMIN_NEXT.FIELDS.SELECTIZE_PLACEHOLDER')
					: ''}
				oninput={handleInput}
				onkeydown={handleKeydown}
				onfocus={handleFocus}
				onblur={handleBlur}
				disabled={field.disabled}
			/>
		</div>

		{#if showSuggestions && suggestions.length > 0}
			<div class="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
				<div class="max-h-48 overflow-y-auto p-1">
					{#each suggestions as suggestion, i (suggestion)}
						<button
							type="button"
							class="flex w-full rounded-md px-3 py-1.5 text-start text-sm transition-colors
								{i === highlightedIndex
									? 'bg-accent text-accent-foreground'
									: 'text-foreground hover:bg-accent'}"
							onmousedown={(e) => { e.preventDefault(); selectSuggestion(suggestion); }}
						>
							{labelFor(suggestion)}
						</button>
					{/each}
				</div>
			</div>
		{/if}
	</div>
	{#if error}
		<p class="text-xs font-medium text-destructive" data-field-error>{error}</p>
	{/if}
</div>
