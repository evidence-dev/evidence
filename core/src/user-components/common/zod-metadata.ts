/**
 * TODO replace this with Zod's builtin metadata (`.meta()` / registries).
 */

import type { z } from 'zod';

const METADATA = Symbol('metadata');

type DefWithMetadata = { [METADATA]?: Record<string, unknown> };

export const setZodMetadata = <S extends z.ZodType>(
	schema: S,
	metadata: Record<string, unknown>
): S => {
	(schema._def as unknown as DefWithMetadata)[METADATA] = metadata;
	return schema;
};

export const getZodMetadata = <M extends Record<string, unknown>>(
	schema: z.ZodType
): M | undefined => {
	return (schema._def as unknown as DefWithMetadata | undefined)?.[METADATA] as M | undefined;
};
