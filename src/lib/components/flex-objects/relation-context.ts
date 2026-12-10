import { getContext, setContext } from 'svelte';
import type { FlexFieldInfo } from '$lib/api/endpoints/flexObjects';
import type { FlexRelatedMap, FlexRelationsInfo } from '$lib/utils/flex-relations';

/**
 * What a Flex Objects editor knows about the relations of the object it
 * shows, handed to the relation fields inside its form: the directory's
 * `relations` and `fields` metadata (target type, permissions) and the
 * object's `__related` stubs (labels). Forms outside a Flex editor (the users
 * page) set nothing, and the field works from its blueprint alone.
 */
export interface FlexRelationContext {
	relations: FlexRelationsInfo | null;
	fields: FlexFieldInfo[] | null;
	related: FlexRelatedMap | null;
}

const KEY = Symbol('flex-relations');

export function setFlexRelationContext(get: () => FlexRelationContext): void {
	setContext(KEY, get);
}

export function getFlexRelationContext(): (() => FlexRelationContext) | undefined {
	return getContext<(() => FlexRelationContext) | undefined>(KEY);
}
