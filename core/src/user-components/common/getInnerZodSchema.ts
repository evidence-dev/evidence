import { z } from 'zod';
import { getZodMetadata } from './zod-metadata';

type Meta<M extends Record<string, unknown>> = {
	isOptional: boolean;
	defaultValue?: unknown;
	metadata: M;
};

type GetInnerZodSchemaReturnValue<M extends Record<string, unknown>> = {
	schema: z.ZodType;
} & Meta<M>;

const _getInnerZodSchema = <M extends Record<string, unknown>>(
	schema: z.ZodType,
	meta: Meta<M>
): GetInnerZodSchemaReturnValue<M> => {
	const metadata = getZodMetadata<M>(schema);
	const mergedMetadata = { ...meta.metadata, ...metadata } as M;
	if (schema instanceof z.ZodOptional) {
		return _getInnerZodSchema(schema.def.innerType as z.ZodType, {
			...meta,
			isOptional: true,
			metadata: mergedMetadata
		});
	}
	// `.prefault()` is a default parsed through the inner schema, so treat it like ZodDefault.
	if (schema instanceof z.ZodDefault || schema instanceof z.ZodPrefault) {
		// Accept a default given as a value or as a thunk.
		const raw: unknown = schema.def.defaultValue;
		const defaultValue = typeof raw === 'function' ? (raw as () => unknown)() : raw;
		return _getInnerZodSchema(schema.def.innerType as z.ZodType, {
			...meta,
			defaultValue,
			metadata: mergedMetadata
		});
	}
	// `.transform()` is pipe(schema, transform); `z.preprocess()` is pipe(transform, schema).
	if (schema instanceof z.ZodPipe) {
		const inner = schema.def.out instanceof z.ZodTransform ? schema.def.in : schema.def.out;
		return _getInnerZodSchema(inner as z.ZodType, {
			...meta,
			metadata: mergedMetadata
		});
	}
	return { schema, ...meta };
};

export const getInnerZodSchema = <M extends Record<string, unknown>>(
	schema: z.ZodType
): GetInnerZodSchemaReturnValue<M> => {
	return _getInnerZodSchema<M>(schema, {
		isOptional: false,
		defaultValue: undefined,
		metadata: {} as M
	});
};
