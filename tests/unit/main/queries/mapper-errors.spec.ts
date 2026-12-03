import { describe, expect, it } from "vitest";
import type { ErrorReason, KontentSdkError } from "../../../../lib/main/models/error.models.js";
import type { JsonValue } from "../../../../lib/main/models/json.models.js";
import { createFetchQuery } from "../../../../lib/main/sdk/queries/fetch-sdk-query.js";
import { createMutationQuery } from "../../../../lib/main/sdk/queries/mutation-sdk-query.js";
import { createPagedFetchQuery, type PagedFetchQueryRequest } from "../../../../lib/main/sdk/queries/paged-fetch-sdk-query.js";
import { getTestHttpServiceWithJsonResponse, getTestSdkInfo } from "../../../../lib/testkit/testkit.utils.js";

const mapperError = new Error("Mapper failed");
const expectedReason: ErrorReason = "mapperError";

const throwMapperError = (): never => {
	throw mapperError;
};

const baseRequest = {
	config: {
		httpService: getTestHttpServiceWithJsonResponse({ jsonResponse: null, statusCode: 200 }),
	},
	sdkInfo: getTestSdkInfo(),
	schema: undefined,
	url: "https://domain.com",
	mapError: (error: KontentSdkError) => error,
	mapMetadata: () => ({}),
	mapExtraResponseProps: () => ({}),
};

const pagedRequest: PagedFetchQueryRequest<JsonValue, KontentSdkError, object, object, object> = {
	...baseRequest,
	getNextPageData: () => ({}),
	mapPagingExtraResponseProps: () => ({}),
};

const expectMapperError = (error: KontentSdkError | undefined) => {
	expect(error?.details.reason).toStrictEqual(expectedReason);
	expect(error?.cause).toBe(mapperError);
};

describe("Mapper errors - mapMetadata", async () => {
	const { success, error } = await createFetchQuery({ ...baseRequest, mapMetadata: throwMapperError }).fetchSafe();

	it("fetchSafe should return a mapperError instead of throwing", () => {
		expect(success).toBe(false);
		expectMapperError(error);
	});
});

describe("Mapper errors - mapExtraResponseProps", async () => {
	const { success, error } = await createMutationQuery({
		...baseRequest,
		method: "POST",
		body: null,
		mapExtraResponseProps: throwMapperError,
	}).executeSafe();

	it("executeSafe should return a mapperError instead of throwing", () => {
		expect(success).toBe(false);
		expectMapperError(error);
	});
});

describe("Mapper errors - getNextPageData", async () => {
	const query = createPagedFetchQuery({ ...pagedRequest, getNextPageData: throwMapperError });
	const allPagesResult = await query.fetchAllPagesSafe();
	const iteratedResults = await Array.fromAsync(query.pagesSafe());

	it("fetchAllPagesSafe should return a mapperError instead of throwing", () => {
		expect(allPagesResult.success).toBe(false);
		expectMapperError(allPagesResult.error);
	});

	it("pagesSafe should yield the fetched page, then the mapperError, then stop", () => {
		expect(iteratedResults.map((m) => m.success)).toStrictEqual([true, false]);
		expectMapperError(iteratedResults[1]?.error);
	});

	it("fetchAllPages should throw the mapperError", async () => {
		await expect(query.fetchAllPages()).rejects.toMatchObject({ details: { reason: expectedReason } });
	});
});

describe("Mapper errors - mapPagingExtraResponseProps", async () => {
	const query = createPagedFetchQuery({ ...pagedRequest, mapPagingExtraResponseProps: (): object => throwMapperError() });
	const result = await query.fetchAllPagesSafe();

	it("fetchAllPagesSafe should return a mapperError instead of throwing", () => {
		expect(result.success).toBe(false);
		expectMapperError(result.error);
	});

	it("fetchAllPages should throw the mapperError", async () => {
		await expect(query.fetchAllPages()).rejects.toMatchObject({ details: { reason: expectedReason } });
	});
});
