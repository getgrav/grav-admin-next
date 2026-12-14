import { prefs } from '$lib/stores/preferences.svelte';
import { i18n } from '$lib/stores/i18n.svelte';
import { toast } from 'svelte-sonner';

export interface UndoEntry {
	id: number;
	path: string;
	oldValue: unknown;
	newValue: unknown;
	timestamp: number;
	label: string;
	savedToServer: boolean;
}

export interface AutoSaveManagerOptions {
	/** Function to perform the actual save to the server */
	save: () => Promise<void>;
	/** Function to get the current value at a given data path */
	getValue: (path: string) => unknown;
	/** Function to apply a value change (e.g. handleBlueprintChange) */
	applyChange: (path: string, value: unknown) => void;
	/** Human-readable form name for toast messages */
	formName?: string;
	/**
	 * Optional gate — when it returns false, changes are still tracked in the
	 * undo stack (so the dirty indicator shows), but no server save fires.
	 * Used e.g. to block saves while viewing a translation-fallback page to
	 * avoid clobbering the source-language file.
	 */
	canSave?: () => boolean;
}

export interface AutoSaveManager {
	readonly undoStack: UndoEntry[];
	readonly canUndo: boolean;
	readonly saving: boolean;
	readonly lastSavedAt: number | null;
	oncommit: (path: string, value: unknown, oldValue?: unknown) => void;
	undo: () => void;
	forceSave: () => Promise<void>;
	reset: () => void;
	/**
	 * Flag every undo entry as `savedToServer: true` without firing a save.
	 * Used when a peer's save lands via the sync `page-saved` broadcast —
	 * the local entries are now part of disk state via Yjs, so they don't
	 * count toward the unsaved-leave guard anymore. Distinct from reset(),
	 * which wipes the stack entirely and loses undo history.
	 */
	markAllSaved: () => void;
}

export function createAutoSaveManager(options: AutoSaveManagerOptions): AutoSaveManager {
	const { save, getValue, applyChange, canSave } = options;
	const formName = options.formName ?? i18n.t('ADMIN_NEXT.TOASTS.FORM_LABEL.FORM');

	let undoStack = $state<UndoEntry[]>([]);
	let saving = $state(false);
	let lastSavedAt = $state<number | null>(null);
	let nextId = 0;
	let debounceTimer: ReturnType<typeof setTimeout> | null = null;
	let batchTimer: ReturnType<typeof setTimeout> | null = null;
	let pendingBatchEntries: UndoEntry[] = [];

	const canUndo = $derived(undoStack.length > 0);

	/** The save that is running, if any. */
	let inFlight: Promise<void> | null = null;

	/** One save at a time: asked while one runs, it answers with that save. */
	function executeSave(): Promise<void> {
		inFlight ??= runSave().finally(() => { inFlight = null; });
		return inFlight;
	}

	async function runSave() {
		saving = true;
		// Edits committed from here on aren't in what this save sends.
		const upTo = nextId;
		try {
			await save();
			lastSavedAt = Date.now();
			undoStack = undoStack.map(e =>
				e.savedToServer || e.id >= upTo ? e : { ...e, savedToServer: true }
			);
		} catch {
			toast.error(i18n.t('ADMIN_NEXT.TOASTS.SAVE_FORM_FAILED', { form: formName }));
		} finally {
			saving = false;
		}
	}

	function scheduleSave() {
		if (canSave && !canSave()) return;
		if (debounceTimer) clearTimeout(debounceTimer);
		debounceTimer = setTimeout(() => {
			debounceTimer = null;
			executeSave();
		}, 500);
	}

	function oncommit(path: string, value: unknown, oldValue?: unknown) {
		if (!prefs.autoSaveEnabled) return;

		// Use provided oldValue (blur-commit), or fall back to getValue
		// (works for immediate-commit where oncommit fires before onchange)
		const old = oldValue !== undefined ? oldValue : getValue(path);
		// Skip if value hasn't actually changed
		if (JSON.stringify(old) === JSON.stringify(value)) return;

		const entry: UndoEntry = {
			id: nextId++,
			path,
			oldValue: JSON.parse(JSON.stringify(old ?? null)),
			newValue: JSON.parse(JSON.stringify(value ?? null)),
			timestamp: Date.now(),
			label: `Changed ${humanizePath(path)}`,
			savedToServer: false,
		};

		const batchWindow = prefs.autoSaveBatchWindowMs;
		if (batchWindow > 0) {
			pendingBatchEntries.push(entry);
			if (batchTimer) clearTimeout(batchTimer);
			batchTimer = setTimeout(() => {
				undoStack = [...undoStack, ...pendingBatchEntries].slice(-50);
				pendingBatchEntries = [];
				batchTimer = null;
				scheduleSave();
			}, batchWindow);
		} else {
			undoStack = [...undoStack, entry].slice(-50);
			scheduleSave();
		}
	}

	function undo() {
		if (undoStack.length === 0) return;

		const lastEntry = undoStack[undoStack.length - 1];
		undoStack = undoStack.slice(0, -1);

		// Apply the old value back
		applyChange(lastEntry.path, lastEntry.oldValue);

		// If the undone entry was already saved to server, trigger a re-save
		if (lastEntry.savedToServer) {
			scheduleSave();
		}

		toast.info(`Undone: ${lastEntry.label}`, {
			duration: 2000,
		});
	}

	async function forceSave() {
		if (canSave && !canSave()) return;
		if (debounceTimer) {
			clearTimeout(debounceTimer);
			debounceTimer = null;
		}
		// Flush any pending batch entries
		if (pendingBatchEntries.length > 0) {
			undoStack = [...undoStack, ...pendingBatchEntries].slice(-50);
			pendingBatchEntries = [];
			if (batchTimer) { clearTimeout(batchTimer); batchTimer = null; }
		}
		// A save already running: wait for it, then save only what it didn't hold.
		if (inFlight) {
			await inFlight;
			if (!undoStack.some(e => !e.savedToServer)) return;
		}
		await executeSave();
	}

	function reset() {
		undoStack = [];
		if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
		if (batchTimer) { clearTimeout(batchTimer); batchTimer = null; }
		pendingBatchEntries = [];
		lastSavedAt = null;
	}

	function markAllSaved() {
		undoStack = undoStack.map(e => e.savedToServer ? e : { ...e, savedToServer: true });
		lastSavedAt = Date.now();
	}

	return {
		get undoStack() { return undoStack; },
		get canUndo() { return canUndo; },
		get saving() { return saving; },
		get lastSavedAt() { return lastSavedAt; },
		oncommit,
		undo,
		forceSave,
		reset,
		markAllSaved,
	};
}

/** Turn a dot-path like "header.taxonomy.tag" into "taxonomy > tag" */
function humanizePath(path: string): string {
	const parts = path.split('.');
	// Strip common prefixes
	if (parts[0] === 'header' && parts.length > 1) parts.shift();
	return parts.join(' > ');
}
