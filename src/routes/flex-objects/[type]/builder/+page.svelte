<script lang="ts">
	import { page } from '$app/state';
	import BuilderEditor from '$lib/components/flex-objects/builder/BuilderEditor.svelte';

	const type = $derived(page.params.type ?? '');
</script>

{#key type}
	<BuilderEditor {type} />
{/key}
