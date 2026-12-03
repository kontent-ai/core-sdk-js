import { describe, expect, it } from "vitest";
import type { AdapterResponse } from "../../../../lib/main/http/http.models.js";
import { getDefaultHttpService } from "../../../../lib/main/http/http.service.js";
import type { Header, KnownHeaderName } from "../../../../lib/main/models/core.models.js";
import { type ErrorReason, kontentAiErrorBrands } from "../../../../lib/main/models/error.models.js";
import type { JsonValue } from "../../../../lib/main/models/json.models.js";
import { getFakeBlob } from "../../../../lib/testkit/testkit.utils.js";

describe("Custom adapter", () => {
	const headerA: Header = {
		name: "A",
		value: "a",
	};

	const responseData: Pick<AdapterResponse<JsonValue>, "status" | "statusText" | "responseHeaders"> = {
		status: 200,
		statusText: "Ok",
		responseHeaders: [headerA],
	};

	const jsonResponse: JsonValue = {
		message: "ok",
	};

	const blobResponse = getFakeBlob();

	const httpService = getDefaultHttpService({
		adapter: {
			executeRequest: async (options) => {
				const response: AdapterResponse<JsonValue> = {
					responseHeaders: responseData.responseHeaders,
					status: responseData.status,
					url: options.url,
					statusText: responseData.statusText,
					payload: jsonResponse,
				};

				return await Promise.resolve(response);
			},
			downloadFile: async (options) => {
				const response: AdapterResponse<Blob> = {
					responseHeaders: responseData.responseHeaders,
					status: responseData.status,
					url: options.url,
					statusText: responseData.statusText,
					payload: blobResponse,
				};

				return await Promise.resolve(response);
			},
		},
	});

	describe("Json request", async () => {
		const { success, response } = await httpService.request({
			url: "https://domain.com",
			method: "GET",
		});

		it("Success should be true", () => {
			expect(success).toBe(true);
		});

		it("Base response values should be equal to test values", () => {
			expect(response?.adapterResponse.status).toBe(responseData.status);
			expect(response?.adapterResponse.statusText).toBe(responseData.statusText);
		});

		it(`Response should contain header '${headerA.name}'`, () => {
			expect(response?.adapterResponse.responseHeaders.find((m) => m.name === headerA.name)?.value).toStrictEqual(headerA.value);
		});

		it("Json response should be equal to provided json", () => {
			expect(JSON.stringify(response?.payload)).toStrictEqual(JSON.stringify(jsonResponse));
		});
	});

	describe("Download file request", async () => {
		const { success, response } = await httpService.downloadFile({
			url: "https://domain.com",
		});

		it("Success should be true", () => {
			expect(success).toBe(true);
		});

		it("Base response values should be equal to test values", () => {
			expect(response?.adapterResponse.status).toBe(responseData.status);
			expect(response?.adapterResponse.statusText).toBe(responseData.statusText);
		});

		it(`Response should contain header '${headerA.name}'`, () => {
			expect(response?.adapterResponse.responseHeaders.find((m) => m.name === headerA.name)?.value).toStrictEqual(headerA.value);
		});

		it("Blob response should be equal to provided blob", () => {
			expect(response?.payload).toStrictEqual(blobResponse);
		});
	});

	describe("Upload file request", async () => {
		const inputBlob = new Blob(["x"], { type: "text/plain" });

		const { success, response } = await httpService.uploadFile({
			url: "https://domain.com",
			method: "POST",
			body: inputBlob,
		});

		it("Success should be true", () => {
			expect(success).toBe(true);
		});

		it("Base response values should be equal to test values", () => {
			expect(response?.adapterResponse.status).toBe(responseData.status);
			expect(response?.adapterResponse.statusText).toBe(responseData.statusText);
		});

		it(`Response should contain header '${headerA.name}'`, () => {
			expect(response?.adapterResponse.responseHeaders.find((m) => m.name === headerA.name)?.value).toStrictEqual(headerA.value);
		});

		it("Request header should contain content-type header", () => {
			expect(response?.requestHeaders.find((m) => m.name === ("Content-Type" satisfies KnownHeaderName))?.value).toStrictEqual(
				inputBlob.type,
			);
		});
		it("Request header should contain content-length header", () => {
			expect(response?.requestHeaders.find((m) => m.name === ("Content-Length" satisfies KnownHeaderName))?.value).toStrictEqual(
				inputBlob.size.toString(),
			);
		});

		it("Json response should be equal to provided json", () => {
			expect(JSON.stringify(response?.payload)).toStrictEqual(JSON.stringify(jsonResponse));
		});
	});
});

describe("Custom adapter - explicit Content-Length header", async () => {
	const inputBlob = new Blob(["xyz"], { type: "text/plain" });
	const explicitContentLength = inputBlob.size.toString();

	const httpService = getDefaultHttpService({
		adapter: {
			executeRequest: async ({ url }) =>
				await Promise.resolve({ url, status: 200, statusText: "", responseHeaders: [], payload: null }),
		},
	});

	const { response } = await httpService.uploadFile({
		url: "https://domain.com",
		method: "POST",
		body: inputBlob,
		requestHeaders: [{ name: "content-length", value: explicitContentLength }],
	});

	it("Should not add a second content-length header", () => {
		const contentLengthHeaders = response?.requestHeaders.filter(
			(m) => m.name.toLowerCase() === ("Content-Length" satisfies KnownHeaderName).toLowerCase(),
		);
		expect(contentLengthHeaders?.map((m) => m.value)).toStrictEqual([explicitContentLength]);
	});
});

describe("Custom adapter - errors from another core SDK copy", () => {
	it("Should map a branded abort error that fails 'instanceof' to the 'aborted' reason", async () => {
		const foreignAbortError = Object.assign(new Error("Aborted by adapter"), { [kontentAiErrorBrands.adapterAbortError]: true });

		const httpService = getDefaultHttpService({
			adapter: {
				executeRequest: async () => await Promise.reject(foreignAbortError),
			},
		});

		const { success, error } = await httpService.request({ url: "https://domain.com", method: "GET" });

		expect(success).toBe(false);
		expect(error?.details.reason).toStrictEqual("aborted" satisfies ErrorReason);
	});
});
