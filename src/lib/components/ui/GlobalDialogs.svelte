<script lang="ts">
	import ConfirmModal from './ConfirmModal.svelte';
	import { dialogs } from '$lib/stores/dialogs.svelte';
</script>

<ConfirmModal
	open={!!dialogs.current}
	title={dialogs.current?.title}
	message={dialogs.current?.message ?? ''}
	items={dialogs.current?.items}
	confirmLabel={dialogs.current?.confirmLabel}
	cancelLabel={dialogs.current?.cancelLabel}
	variant={dialogs.current?.variant}
	secondaryLabel={dialogs.current?.secondary ? dialogs.current.secondaryLabel : undefined}
	onsecondary={() => dialogs.pickSecondary()}
	onconfirm={() => dialogs.accept()}
	oncancel={() => dialogs.dismiss()}
/>
