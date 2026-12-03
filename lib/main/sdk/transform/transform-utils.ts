import type { SafeHttpResult } from "../../http/http.models.js";
import { KontentSdkError } from "../../models/error.models.js";
import type { JsonValue } from "../../models/json.models.js";
import { type TryCatchResult, tryCatch } from "../../utils/try-catch.utils.js";
import type { QueryResponse } from "../sdk-models.js";
import { toThrowing, validatePayloads } from "../sdk-utils.js";
import type { PagedTransformOptions, TransformBaseOptions, TransformOptions } from "./transform.models.js";

/**
 * Builds the safe and throwing variants of a transformed single-response query method (e.g. `fetchSafe` / `fetch`).
 */
export function createTransformedMethods<
	TPayload extends JsonValue,
	TTransformedPayload extends TPayload,
	TError extends KontentSdkError,
	TMeta,
	TExtra,
>(
	options: TransformOptions<TPayload, TTransformedPayload, TError, TMeta, TExtra>,
	safeFunc: () => Promise<SafeHttpResult<QueryResponse<TPayload, TMeta, TExtra>, TError>>,
): {
	readonly safe: () => Promise<SafeHttpResult<QueryResponse<TTransformedPayload, TMeta, TExtra>, TError>>;
	readonly unsafe: () => Promise<QueryResponse<TTransformedPayload, TMeta, TExtra>>;
} {
	const safe = async () => await transformSafeResult(options, await safeFunc());
	return { safe, unsafe: toThrowing(safe) };
}

/**
 * Transforms the result of a single query call (e.g. `fetchSafe`) and validates the transformed payload against `transformSchema`.
 * A failed result is returned as is.
 */
export async function transformSafeResult<
	TPayload extends JsonValue,
	TTransformedPayload extends TPayload,
	TError extends KontentSdkError,
	TMeta,
	TExtra,
>(
	options: TransformOptions<TPayload, TTransformedPayload, TError, TMeta, TExtra>,
	safeResult: SafeHttpResult<QueryResponse<TPayload, TMeta, TExtra>, TError>,
): Promise<SafeHttpResult<QueryResponse<TTransformedPayload, TMeta, TExtra>, TError>> {
	if (!safeResult.success) {
		return safeResult;
	}

	const { success, data, error } = tryCatch(() => options.transform(safeResult.response));

	if (!success) {
		return { success: false, error: options.mapError(createTransformError(error, safeResult.response.meta.url)) };
	}

	const {
		success: validationSuccess,
		data: validatedResponses,
		error: validationError,
	} = await validateTransformedResponses(options, [data]);

	if (!validationSuccess) {
		return { success: false, error: validationError };
	}

	const [validatedResponse = data] = validatedResponses;

	return { success: true, response: validatedResponse };
}

/**
 * Transforms an array of responses in a single `transform` call and validates the transformed payloads against `transformSchema`.
 */
export async function transformResponses<
	TPayload extends JsonValue,
	TTransformedPayload extends TPayload,
	TError extends KontentSdkError,
	TMeta,
	TExtra,
>(
	options: PagedTransformOptions<TPayload, TTransformedPayload, TError, TMeta, TExtra>,
	responses: readonly QueryResponse<TPayload, TMeta, TExtra>[],
): Promise<TryCatchResult<readonly QueryResponse<TTransformedPayload, TMeta, TExtra>[], TError>> {
	const firstResponse = responses[0];

	if (!firstResponse) {
		return { success: true, data: [] };
	}

	const { success, data, error } = tryCatch(() => options.transform(responses));

	if (!success) {
		return { success: false, error: options.mapError(createTransformError(error, firstResponse.meta.url)) };
	}

	return await validateTransformedResponses(options, data);
}

/**
 * Validates the transformed payloads against `transformSchema` and replaces each payload with the schema output.
 * Returns the mapped error of the first mismatch.
 */
async function validateTransformedResponses<TTransformedPayload extends JsonValue, TError extends KontentSdkError, TMeta, TExtra>(
	{ transformSchema, mapError }: TransformBaseOptions<TTransformedPayload, TError>,
	responses: readonly QueryResponse<TTransformedPayload, TMeta, TExtra>[],
): Promise<TryCatchResult<readonly QueryResponse<TTransformedPayload, TMeta, TExtra>[], TError>> {
	const { success, data, error } = await validatePayloads({
		schema: transformSchema,
		payloads: responses.map((response) => ({ url: response.meta.url, payload: response.payload, response })),
	});

	if (!success) {
		return { success: false, error: mapError(error) };
	}

	return { success: true, data: data.map(({ response, payload }) => ({ ...response, payload })) };
}

function createTransformError(error: unknown, url: URL): KontentSdkError {
	return new KontentSdkError({
		baseErrorData: {
			message: `Failed to transform payload for url ${url.toString()}`,
			url: url.toString(),
			retryAttempt: undefined,
			retryStrategyOptions: undefined,
		},
		details: {
			originalError: error,
			reason: "transformError",
		},
	});
}
