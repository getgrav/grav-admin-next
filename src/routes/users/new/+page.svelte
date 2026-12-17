<script lang="ts">
	import { i18n } from '$lib/stores/i18n.svelte';
	import { goto } from '$app/navigation';
	import { base } from '$app/paths';
	import { createUser } from '$lib/api/endpoints/users';
	import PermissionsField from '$lib/components/PermissionsField.svelte';
	import { Button } from '$lib/components/ui/button';
	import StickyHeader from '$lib/components/ui/StickyHeader.svelte';
	import PasswordField from '$lib/components/ui/PasswordField.svelte';
	import { passwordPolicy } from '$lib/stores/passwordPolicy.svelte';
	import { canWrite } from '$lib/utils/permissions';
	import { evaluatePassword } from '$lib/utils/passwordStrength';
	import { toast } from 'svelte-sonner';
	import { Loader2, Save, UserPlus } from 'lucide-svelte';
	import DirectionalIcon from '$lib/components/ui/DirectionalIcon.svelte';

	let username = $state('');
	let email = $state('');
	let fullname = $state('');
	let title = $state('');
	let password = $state('');
	let accountState = $state<'enabled' | 'disabled'>('enabled');
	let access = $state<Record<string, unknown>>({});
	let saving = $state(false);

	$effect(() => {
		passwordPolicy.load().catch(() => {});
	});

	const passwordResult = $derived(evaluatePassword(password, passwordPolicy.current));
	// The password is optional: an account created without one gets a Send
	// Invite button on its page that emails the owner a link to choose it.
	const canSave = $derived(
		canWrite('users') && username.length >= 3 && email.length > 0 && (password === '' || passwordResult.allRulesMet),
	);

	async function handleCreate() {
		saving = true;
		try {
			await createUser({
				username,
				password: password || undefined,
				email,
				fullname: fullname || undefined,
				title: title || undefined,
				state: accountState,
				access: Object.keys(access).length > 0 ? access : undefined,
			});
			toast.success(i18n.t(password ? 'ADMIN_NEXT.TOASTS.USER_CREATED' : 'ADMIN_NEXT.TOASTS.USER_CREATED_INVITE', { username }));
			goto(`${base}/users/${encodeURIComponent(username)}`);
		} catch (err: unknown) {
			const message = err && typeof err === 'object' && 'message' in err
				? (err as { message: string }).message
				: 'Failed to create user';
			toast.error(message);
		} finally {
			saving = false;
		}
	}

	function handleAccessChange(newAccess: Record<string, unknown>) {
		access = newAccess;
	}

	function handleKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key === 's') {
			e.preventDefault();
			if (canSave && !saving) handleCreate();
		}
	}
</script>

<svelte:head>
	<title>{i18n.t('ADMIN_NEXT.USERS.NEW.NEW_USER_GRAV_ADMIN')}</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<div class="flex h-full flex-col">
	<!-- Header -->
	<StickyHeader>
		{#snippet children({ scrolled })}
			<div class="px-6 transition-[padding] duration-200 {scrolled ? 'py-2' : 'pt-6 pb-3'}">
				<div class="flex items-center justify-between gap-4 {scrolled ? 'min-h-6' : 'min-h-8'}">
					<div class="flex items-center gap-3">
						<button
							type="button"
							class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
							onclick={() => goto(`${base}/users`)}
						>
							<DirectionalIcon name="arrow-back" size={16} />
						</button>
						{#if !scrolled}
							<div class="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary-text">
								<UserPlus size={16} />
							</div>
						{/if}
						<h1 class="font-semibold text-foreground transition-[font-size] duration-200 {scrolled ? 'text-sm' : 'text-lg'}">{i18n.t('ADMIN_NEXT.USERS.NEW.NEW_USER')}</h1>
					</div>

					<Button
						size="sm"
						onclick={handleCreate}
						disabled={!canSave || saving}
					>
						{#if saving}
							<Loader2 size={14} class="me-1.5 animate-spin" />
						{:else}
							<Save size={14} class="me-1.5" />
						{/if}
						{i18n.t('ADMIN_NEXT.USERS.NEW.CREATE')}
					</Button>
				</div>
			</div>
		{/snippet}
	</StickyHeader>

	<!-- Content -->
	<div class="flex-1 overflow-y-auto">
		<div class="space-y-6 px-6 py-6">
			<!-- Account details -->
			<div class="rounded-xl border border-border bg-card p-5">
				<h2 class="text-sm font-semibold text-foreground">{i18n.t('ADMIN_NEXT.USERS.NEW.ACCOUNT')}</h2>
				<div class="mt-4 space-y-4">
					<div>
						<label for="username" class="block text-xs font-medium text-muted-foreground">
							{i18n.t('ADMIN_NEXT.USERNAME')} <span class="text-destructive">*</span>
						</label>
						<input
							id="username"
							type="text"
							bind:value={username}
							placeholder={i18n.t('ADMIN_NEXT.USERS.NEW.LOWERCASE_3_64_CHARS')}
							class="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
						/>
					</div>
					<div class="grid gap-4 sm:grid-cols-2">
						<div>
							<label for="fullname" class="block text-xs font-medium text-muted-foreground">{i18n.t('ADMIN_NEXT.USERS.NEW.FULL_NAME')}</label>
							<input
								id="fullname"
								type="text"
								bind:value={fullname}
								class="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
							/>
						</div>
						<div>
							<label for="title-field" class="block text-xs font-medium text-muted-foreground">Title</label>
							<input
								id="title-field"
								type="text"
								bind:value={title}
								class="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
							/>
						</div>
					</div>
					<div>
						<label for="email" class="block text-xs font-medium text-muted-foreground">
							Email <span class="text-destructive">*</span>
						</label>
						<input
							id="email"
							type="email"
							bind:value={email}
							class="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
						/>
					</div>
					<div>
						<PasswordField
							id="password"
							label={i18n.t('ADMIN_NEXT.USERS.PASSWORD.TITLE')}
							bind:value={password}
							policy={passwordPolicy.current}
							disabled={saving}
						/>
						{#if password === ''}
							<p class="mt-1.5 text-xs text-muted-foreground">{i18n.t('ADMIN_NEXT.USERS.NEW.PASSWORD_OPTIONAL_HELP')}</p>
						{/if}
					</div>
					<div>
						<label for="state" class="block text-xs font-medium text-muted-foreground">{i18n.t('ADMIN_NEXT.PAGES.HEADER_STATUS')}</label>
						<select
							id="state"
							bind:value={accountState}
							class="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
						>
							<option value="enabled">{i18n.t('ADMIN_NEXT.ENABLED')}</option>
							<option value="disabled">{i18n.t('ADMIN_NEXT.DISABLED')}</option>
						</select>
					</div>
				</div>
			</div>

			<!-- Permissions -->
			<div class="rounded-xl border border-border bg-card p-5">
				<h2 class="text-sm font-semibold text-foreground">{i18n.t('ADMIN_NEXT.USERS.NEW.PERMISSIONS')}</h2>
				<div class="mt-4">
					<PermissionsField value={access} onchange={handleAccessChange} />
				</div>
			</div>
		</div>
	</div>
</div>
