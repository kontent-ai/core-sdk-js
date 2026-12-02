import type { StandardSchemaV1 } from "@standard-schema/spec";
import * as z from "@zod/mini";
import { describe, expect, it, vi } from "vitest";
import type { JsonValue } from "../../../../lib/main/main_api.js";
import type { ErrorReason } from "../../../../lib/main/models/error.models.js";
import type { PagedFetchQuery } from "../../../../lib/main/sdk/sdk-models.js";
import { isPagingQuery, type PayloadToValidate, validatePayloads } from "../../../../lib/main/sdk/sdk-utils.js";

describe("isPagingQuery", () => {
	it("Should return true for object with paging query shape", () => {
		const pagingQueryLike: PagedFetchQuery<JsonValue> = {
			inspect: () => {
				return {} as never;
			},
			fetchPageSafe: () => {
				return {} as never;
			},
			fetchPage: () => {
				return {} as never;
			},
			fetchAllPages: () => {
				return {} as never;
			},
			pages: () => {
				return {} as never;
			},
			fetchAllPagesSafe: () => {
				return {} as never;
			},
			pagesSafe: () => {
				return {} as never;
			},
		};

		expect(isPagingQuery(pagingQueryLike)).toBe(true);
	});

	it("Should return false for plain object without query methods", () => {
		// @ts-expect-error - notQuery is not a Query or PagingQuery, but we want to verify runtime behavior
		expect(isPagingQuery({ foo: "bar" })).toBe(false);
	});

	it("Should return false when one of paging methods is missing", () => {
		const missingPagesQuery: Omit<PagedFetchQuery<JsonValue>, "pages"> = {
			inspect: () => {
				return {} as never;
			},
			fetchPageSafe: () => {
				return {} as never;
			},
			fetchAllPagesSafe: () => {
				return {} as never;
			},
			fetchPage: () => {
				return {} as never;
			},
			fetchAllPages: () => {
				return {} as never;
			},
			pagesSafe: () => {
				return {} as never;
			},
		};

		const missingFetchAllPagesQuery: Omit<PagedFetchQuery<JsonValue>, "fetchAllPages"> = {
			inspect: () => {
				return {} as never;
			},
			fetchPageSafe: () => {
				return {} as never;
			},
			pagesSafe: () => {
				return {} as never;
			},
			pages: () => {
				return {} as never;
			},
			fetchAllPagesSafe: () => {
				return {} as never;
			},
			fetchPage: () => {
				return {} as never;
			},
		};

		expect(isPagingQuery(missingPagesQuery)).toBe(false);
		expect(isPagingQuery(missingFetchAllPagesQuery)).toBe(false);
	});
});

describe("validatePayloads", () => {
	// names shorter than 5 characters are type-correct but fail the schema at runtime
	const nameSchema = z.readonly(z.object({ name: z.string().check(z.minLength(5)) }));
	const validPayload = { url: new URL("https://example.com/0"), payload: { name: "valid" } };
	const invalidPayloadA = { url: new URL("https://example.com/1"), payload: { name: "a" } };
	const invalidPayloadB = { url: new URL("https://example.com/2"), payload: { name: "b" } };

	it("Should resolve a lazy schema factory once and validate against it", async () => {
		const schemaFactory = vi.fn(async () => await Promise.resolve(nameSchema));

		const result = await validatePayloads({ schema: schemaFactory, payloads: [validPayload, invalidPayloadA] });

		expect(result.error?.details.reason).toBe("schemaMismatch" satisfies ErrorReason);
		expect(schemaFactory).toHaveBeenCalledOnce();
	});

	it("Should skip validation when no schema is provided", async () => {
		const result = await validatePayloads({
			schema: undefined,
			payloads: [invalidPayloadA],
		});

		expect(result).toStrictEqual({ success: true, data: [invalidPayloadA] });
	});

	it("Should return the payloads when all payloads match the schema", async () => {
		const result = await validatePayloads({
			schema: nameSchema,
			payloads: [validPayload],
		});

		expect(result).toStrictEqual({ success: true, data: [validPayload] });
	});

	it("Should return the schema output instead of the raw payload", async () => {
		const schemaWithDefault = z.object({ name: z.string(), title: z._default(z.string(), "fallback") });

		// the raw payload lacks `title`, the schema output always has it
		const result = await validatePayloads<
			{ readonly name: string; readonly title?: string },
			PayloadToValidate<{ readonly name: string; readonly title?: string }>
		>({
			schema: schemaWithDefault,
			payloads: [{ url: validPayload.url, payload: { name: "valid" } }],
		});

		expect(result).toStrictEqual({ success: true, data: [{ url: validPayload.url, payload: { name: "valid", title: "fallback" } }] });
	});

	it("Should return an invalidSchema error when the lazy schema factory rejects", async () => {
		const loadError = new Error("Failed to load schema chunk");

		const result = await validatePayloads({
			schema: async () => await Promise.reject<typeof nameSchema>(loadError),
			payloads: [validPayload],
		});

		expect(result.error?.details.reason).toBe("invalidSchema" satisfies ErrorReason);
		expect(result.error?.url).toBe(validPayload.url.toString());
		expect(result.error?.cause).toBe(loadError);
	});

	it("Should return an invalidSchema error without url when there are no payloads", async () => {
		const result = await validatePayloads({
			schema: async () => await Promise.reject<typeof nameSchema>(new Error("Failed")),
			payloads: [],
		});

		expect(result.error?.details.reason).toBe("invalidSchema" satisfies ErrorReason);
		expect(result.error?.url).toBe("");
	});

	it("Should return the error of the first mismatching payload in input order", async () => {
		const result = await validatePayloads({
			schema: nameSchema,
			payloads: [validPayload, invalidPayloadA, invalidPayloadB],
		});

		expect(result.error?.details.reason).toBe("schemaMismatch" satisfies ErrorReason);
		expect(result.error?.url).toStrictEqual(invalidPayloadA.url.toString());
	});

	it("Should validate with any Standard Schema implementation and expose its issues", async () => {
		const issue: StandardSchemaV1.Issue = { message: "Name is too short", path: ["name"] };
		const handWrittenSchema: StandardSchemaV1<unknown, { readonly name: string }> = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: (value) =>
					typeof value === "object" && value !== null && "name" in value && value.name === "valid"
						? { value: { name: value.name } }
						: { issues: [issue] },
			},
		};

		const result = await validatePayloads({
			schema: handWrittenSchema,
			payloads: [validPayload, invalidPayloadA],
		});

		expect(result.error?.details.reason).toBe("schemaMismatch" satisfies ErrorReason);
		expect(result.error?.details.reason === "schemaMismatch" && result.error.details.issues).toStrictEqual([issue]);
	});
});
