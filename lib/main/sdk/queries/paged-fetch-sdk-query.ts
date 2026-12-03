import { match, P } from "ts-pattern";
import type { SafeHttpResult } from "../../http/http.models.js";
import type { KontentSdkError } from "../../models/error.models.js";
import type { JsonValue } from "../../models/json.models.js";
import { type TryCatchResult, unwrapOrThrow } from "../../utils/try-catch.utils.js";
import { resolveQuery } from "../resolve-query.js";
import type {
	FetchQueryRequest,
	GetNextPageData,
	NextPageData,
	PagedFetchQuery,
	PagingConfig,
	PagingQueryResponse,
	QueryResponse,
} from "../sdk-models.js";
import { runMapper, unwrapResults } from "../sdk-utils.js";
import { createFetchQuery } from "./fetch-sdk-query.js";

/**
 * Input of `createPagedFetchQuery`.
 */
export type PagedFetchQueryRequest<
	TPayload extends JsonValue,
	TError extends KontentSdkError,
	TMeta,
	TExtra,
	TPagingExtra,
> = FetchQueryRequest<TPayload, TError, TMeta, TExtra> & {
	readonly getNextPageData: GetNextPageData<TPayload, TMeta, TExtra>;
	/**
	 * An exception is returned as a `mapperError` by `fetchAllPagesSafe`.
	 */
	readonly mapPagingExtraResponseProps: (responses: readonly QueryResponse<TPayload, TMeta, TExtra>[]) => TPagingExtra;
};

type PagingInput<TPayload extends JsonValue, TError extends KontentSdkError, TMeta, TExtra> = PagedFetchQueryRequest<
	TPayload,
	TError,
	TMeta,
	TExtra,
	unknown
> & {
	readonly pagingConfig: PagingConfig;
};

type NextPage = NextPageData | undefined;

export function createPagedFetchQuery<TPayload extends JsonValue, TError extends KontentSdkError, TMeta, TExtra, TPagingExtra>(
	data: PagedFetchQueryRequest<TPayload, TError, TMeta, TExtra, TPagingExtra>,
): PagedFetchQuery<TPayload, TError, TMeta, TExtra, TPagingExtra> {
	const getPagingData = (config?: PagingConfig): PagingInput<TPayload, TError, TMeta, TExtra> => ({
		...data,
		pagingConfig: config ?? {},
	});

	const fetchQuery = createFetchQuery(data);

	const fetchAllPagesResult = async (
		config?: PagingConfig,
	): Promise<TryCatchResult<PagingQueryResponse<QueryResponse<TPayload, TMeta, TExtra>, TPagingExtra>, TError>> => {
		const { success, data: responses, error } = await fetchAllPageResponses(getPagingData(config));

		if (!success) {
			return { success: false, error };
		}

		return runMapper({
			url: data.url.toString(),
			mapError: data.mapError,
			map: () => ({ ...data.mapPagingExtraResponseProps(responses), responses }),
		});
	};

	const pagesSafe = (config?: PagingConfig) => createPagingQueryIterator(getPagingData(config));

	return {
		inspect: fetchQuery.inspect,
		fetchPage: fetchQuery.fetch,
		fetchPageSafe: fetchQuery.fetchSafe,
		fetchAllPages: async (config?: PagingConfig) => unwrapOrThrow(await fetchAllPagesResult(config)).data,
		fetchAllPagesSafe: async (config?: PagingConfig) => {
			const { success, data: response, error } = await fetchAllPagesResult(config);
			if (!success) {
				return { success: false as const, error };
			}
			return { ...response, success: true as const };
		},
		pagesSafe,
		pages: (config?: PagingConfig) => unwrapResults(pagesSafe(config)),
	};
}

async function* createPagingQueryIterator<TPayload extends JsonValue, TError extends KontentSdkError, TMeta, TExtra>(
	data: PagingInput<TPayload, TError, TMeta, TExtra>,
): AsyncGenerator<SafeHttpResult<QueryResponse<TPayload, TMeta, TExtra>, TError>, undefined> {
	let nextPage: NextPage = {};
	let pageIndex: number = 0;

	while (nextPage) {
		const fetchResult: SafeHttpResult<QueryResponse<TPayload, TMeta, TExtra>, TError> = await resolveQuery({
			...data,
			method: "GET",
			body: null,
			url: nextPage.nextPageUrl ?? data.url,
			continuationToken: nextPage.continuationToken,
		});

		yield fetchResult;

		// stop iterator when response failed
		if (!fetchResult.success) {
			return;
		}

		pageIndex++;

		const nextPageResult: TryCatchResult<NextPage, TError> = resolveNextPage({
			data,
			pageIndex,
			response: fetchResult.response,
		});

		// stop iterator when the next page could not be resolved
		if (!nextPageResult.success) {
			yield { success: false, error: nextPageResult.error };
			return;
		}

		nextPage = nextPageResult.data;
	}
}

function resolveNextPage<TPayload extends JsonValue, TError extends KontentSdkError, TMeta, TExtra>({
	data,
	pageIndex,
	response,
}: {
	readonly data: PagingInput<TPayload, TError, TMeta, TExtra>;
	readonly pageIndex: number;
	readonly response: QueryResponse<TPayload, TMeta, TExtra>;
}): TryCatchResult<NextPage, TError> {
	const { maxPagesCount } = data.pagingConfig;

	if (maxPagesCount && maxPagesCount > 0 && pageIndex >= maxPagesCount) {
		return { success: true, data: undefined };
	}

	return runMapper({
		url: response.meta.url.toString(),
		mapError: data.mapError,
		map: () =>
			match(data.getNextPageData(response))
				.returnType<NextPage>()
				.with({ continuationToken: P.string.minLength(1) }, ({ continuationToken }) => ({ continuationToken }))
				.with({ nextPageUrl: P.string.minLength(1) }, ({ nextPageUrl }) => ({ nextPageUrl }))
				.otherwise(() => undefined),
	});
}

async function fetchAllPageResponses<TPayload extends JsonValue, TError extends KontentSdkError, TMeta, TExtra>(
	data: PagingInput<TPayload, TError, TMeta, TExtra>,
): Promise<TryCatchResult<readonly QueryResponse<TPayload, TMeta, TExtra>[], TError>> {
	const responses: QueryResponse<TPayload, TMeta, TExtra>[] = [];

	for await (const result of createPagingQueryIterator(data)) {
		if (!result.success) {
			return { success: false, error: result.error };
		}

		responses.push(result.response);
	}

	return { success: true, data: responses };
}
