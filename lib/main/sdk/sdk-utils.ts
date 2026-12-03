import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { SafeHttpResult } from "../http/http.models.js";
import { type ErrorDetailsFor, KontentSdkError } from "../models/error.models.js";
import type { JsonValue } from "../models/json.models.js";
import { resolveSchema, type SchemaInput } from "../utils/schema.utils.js";
import { type Failure, type Success, type TryCatchResult, tryCatch, tryCatchAsync, unwrapOrThrow } from "../utils/try-catch.utils.js";
import type { PagedFetchQuery, Query } from "./sdk-models.js";

export type PayloadToValidate<TPayload extends JsonValue> = {
	readonly url: URL;
	readonly payload: TPayload;
};

/**
 * Turns an iterator of safe results into an iterator of responses that throws on the first failure.
 */
export async function* unwrapResults<TResponse, TError extends KontentSdkError>(
	results: AsyncIterable<SafeHttpResult<TResponse, TError>>,
): AsyncGenerator<TResponse, undefined> {
	for await (const result of results) {
		yield unwrapOrThrow(result).response;
	}
}

/**
 * Turns a safe query method into one that throws the error of a failed result.
 */
export function toThrowing<TResponse, TError extends KontentSdkError>(
	safeFunc: () => Promise<SafeHttpResult<TResponse, TError>>,
): () => Promise<TResponse> {
	return async () => unwrapOrThrow(await safeFunc()).response;
}

/**
 * Runs a mapper provided by the SDK that builds the query. An exception is returned as a mapped `mapperError`,
 * so it never escapes the safe query methods.
 */
export function runMapper<TData, TError extends KontentSdkError>({
	map,
	url,
	mapError,
}: {
	readonly map: () => TData;
	readonly url: string;
	readonly mapError: (error: KontentSdkError) => TError;
}): TryCatchResult<TData, TError> {
	const { success, data, error } = tryCatch(map);

	if (success) {
		return { success: true, data };
	}

	return { success: false, error: mapError(createMapperError(error, url)) };
}

/**
 * Checks if a query is a paging query.
 */
export function isPagingQuery<TPayload extends JsonValue, TError extends KontentSdkError, TMeta>(
	query: Query<TError> | PagedFetchQuery<TPayload, TError, TMeta>,
): query is PagedFetchQuery<TPayload, TError, TMeta> {
	return (
		"fetchPage" in query &&
		"fetchPageSafe" in query &&
		"fetchAllPages" in query &&
		"fetchAllPagesSafe" in query &&
		"pages" in query &&
		"pagesSafe" in query
	);
}

/**
 * Validates payloads against the schema when one is provided.
 *
 * On success returns the items in input order, each with its payload replaced by the schema output (e.g. with defaults applied)
 * when a schema is provided, or unchanged otherwise. On failure returns the error for the first payload (in input order) that does not match
 * the schema, or an `invalidSchema` error when the schema could not be resolved (e.g. a lazy schema factory rejected).
 */
export async function validatePayloads<TPayload extends JsonValue, TItem extends PayloadToValidate<TPayload>>({
	schema,
	payloads,
}: {
	readonly schema: SchemaInput<TPayload>;
	readonly payloads: readonly TItem[];
}): Promise<TryCatchResult<readonly TItem[], KontentSdkError>> {
	const { success, data: resolvedSchema, error } = await tryCatchAsync(async () => await resolveSchema(schema));

	if (!success) {
		return { success: false, error: createInvalidSchemaError(error, payloads) };
	}

	if (!resolvedSchema) {
		return { success: true, data: payloads };
	}

	const results = await Promise.all(payloads.map(async (item) => await validatePayload({ item, schema: resolvedSchema })));
	const firstFailure = results.find(isFailure);

	if (firstFailure) {
		return firstFailure;
	}

	return { success: true, data: results.filter(isSuccess).map(({ data }) => data) };
}

function isSuccess<TData, TError>(result: TryCatchResult<TData, TError>): result is Success<{ readonly data: TData }> {
	return result.success;
}

function isFailure<TData, TError>(result: TryCatchResult<TData, TError>): result is Failure<{ readonly data?: never }, TError> {
	return !result.success;
}

async function validatePayload<TPayload extends JsonValue, TItem extends PayloadToValidate<TPayload>>({
	item,
	schema,
}: {
	readonly item: TItem;
	readonly schema: StandardSchemaV1<unknown, TPayload>;
}): Promise<TryCatchResult<TItem, KontentSdkError>> {
	const { url, payload } = item;
	const result = await schema["~standard"].validate(payload);

	if (!result.issues) {
		return { success: true, data: { ...item, payload: result.value } };
	}

	return {
		success: false,
		error: new KontentSdkError({
			baseErrorData: {
				message: `Failed to parse response payload for '${url.toString()}'`,
				url: url.toString(),
				retryStrategyOptions: undefined,
				retryAttempt: undefined,
			},
			details: {
				reason: "schemaMismatch",
				issues: result.issues,
				payload,
				url,
			},
		}),
	};
}

function createInvalidSchemaError(error: unknown, payloads: readonly PayloadToValidate<JsonValue>[]): KontentSdkError {
	const url = payloads[0]?.url.toString() ?? "";

	return new KontentSdkError({
		baseErrorData: {
			message: `Failed to resolve the schema used to validate the response payload for '${url}'`,
			url,
			retryStrategyOptions: undefined,
			retryAttempt: undefined,
		},
		details: {
			reason: "invalidSchema",
			originalError: error,
		},
	});
}

function createMapperError(error: unknown, url: string): KontentSdkError<ErrorDetailsFor<"mapperError">> {
	return new KontentSdkError({
		baseErrorData: {
			message: `Failed to map the response for '${url}'`,
			url,
			retryStrategyOptions: undefined,
			retryAttempt: undefined,
		},
		details: {
			reason: "mapperError",
			originalError: error,
		},
	});
}
