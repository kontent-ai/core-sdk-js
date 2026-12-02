import type { Header } from "../models/core.models.js";
import { AdapterAbortError, AdapterParseError } from "../models/error.models.js";
import type { JsonValue } from "../models/json.models.js";
import { isFetchAbortError } from "../utils/error.utils.js";
import { isApplicationJsonResponseType, toFetchHeaders, toSdkHeaders } from "../utils/header.utils.js";
import { tryCatchAsync } from "../utils/try-catch.utils.js";
import type { AdapterDownloadOptions, AdapterPayload, AdapterRequestOptions, AdapterResponse, HttpAdapter } from "./http.models.js";

export function getDefaultHttpAdapter(): Required<HttpAdapter> {
	return {
		executeRequest,
		downloadFile,
	};
}

async function downloadFile(options: AdapterDownloadOptions): Promise<AdapterResponse<Blob>> {
	const response = await getResponse({
		...options,
		method: "GET",
		body: null,
	});

	const file = await parseResponse({ parseFunc: async () => await response.blob(), abortSignal: options.abortSignal });

	return createAdapterResponse({ url: options.url, response, payload: file, responseHeaders: toSdkHeaders(response.headers) });
}

async function executeRequest(options: AdapterRequestOptions): Promise<AdapterResponse<JsonValue>> {
	const response = await getResponse(options);
	const sdkHeaders = toSdkHeaders(response.headers);

	if (!isApplicationJsonResponseType(sdkHeaders)) {
		await cancelResponseBody(response);
		return createAdapterResponse({ url: options.url, response, payload: null, responseHeaders: sdkHeaders });
	}

	const payload = await parseResponse<JsonValue>({
		parseFunc: async () => parseJsonText(await response.text()),
		abortSignal: options.abortSignal,
	});

	return createAdapterResponse({ url: options.url, response, payload, responseHeaders: sdkHeaders });
}

async function getResponse(options: AdapterRequestOptions): Promise<Response> {
	const { error, data, success } = await tryCatchAsync(
		async () =>
			await fetch(options.url, {
				method: options.method,
				headers: toFetchHeaders(options.requestHeaders ?? []),
				body: options.body ?? null,
				signal: options.abortSignal ?? null,
			}),
	);

	if (success) {
		return data;
	}

	// fetch rejects with the signal's reason, which is not always an 'AbortError' (e.g. 'TimeoutError' for AbortSignal.timeout()
	// or a custom reason passed to abort()), so an aborted signal is the reliable indicator
	if (options.abortSignal?.aborted || isFetchAbortError(error)) {
		// this is to notify the HttpService that the request was aborted
		// HttpService will then convert the error to a KontentSdkError with the reason "aborted"
		throw new AdapterAbortError({ message: "Request was aborted.", error });
	}

	// re-throw original error
	throw error;
}

/**
 * Releases the connection of a response whose body is not read.
 * Unconsumed bodies hold the socket until garbage collection (e.g. undici in Node.js).
 */
async function cancelResponseBody(response: Response): Promise<void> {
	await tryCatchAsync(async () => await response.body?.cancel());
}

async function parseResponse<TPayload extends AdapterPayload>({
	parseFunc,
	abortSignal,
}: {
	readonly parseFunc: () => Promise<TPayload>;
	readonly abortSignal: AbortSignal | undefined;
}): Promise<TPayload> {
	if (abortSignal?.aborted) {
		throw new AdapterAbortError({ message: "Request was aborted before parsing the response.", error: abortSignal.reason });
	}

	const { success, data, error } = await tryCatchAsync(parseFunc);

	if (success) {
		return data;
	}

	// fetch errors the response body stream once its signal is aborted, so a failed parse of an aborted request is an abort
	if (abortSignal?.aborted) {
		throw new AdapterAbortError({ message: "Request was aborted while parsing the response.", error });
	}

	// this is to notify the HttpService that the response is not valid JSON or BLOB
	// HttpService will then convert the error to a KontentSdkError with the reason "invalidResponseBody"
	throw new AdapterParseError({ message: "Failed to parse the response.", error });
}

/**
 * An empty body is valid for a JSON response (e.g. `204 No Content` sent with a JSON content type), so it is read as `null`.
 */
function parseJsonText(text: string): JsonValue {
	return text.trim() === "" ? null : (JSON.parse(text) as JsonValue);
}

function createAdapterResponse<TPayload extends AdapterPayload>({
	url,
	response,
	payload,
	responseHeaders,
}: {
	readonly url: URL;
	readonly response: Response;
	readonly payload: TPayload;
	readonly responseHeaders: readonly Header[];
}): AdapterResponse<TPayload> {
	return {
		responseHeaders,
		status: response.status,
		statusText: response.statusText,
		url: url,
		payload,
	};
}
