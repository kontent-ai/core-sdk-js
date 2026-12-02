[![npm version](https://badge.fury.io/js//%40kontent-ai%2Fcore-sdk.svg)](https://www.npmjs.com/package/@kontent-ai/core-sdk)
[![Build](https://github.com/kontent-ai/core-sdk-js/actions/workflows/build.yml/badge.svg)](https://github.com/kontent-ai/core-sdk-js/actions/workflows/build.yml)
[![Tests & Coverage](https://github.com/kontent-ai/core-sdk-js/actions/workflows/tests.yml/badge.svg)](https://github.com/kontent-ai/core-sdk-js/actions/workflows/tests.yml)
[![npm](https://img.shields.io/npm/dt/@kontent-ai/core-sdk.svg)](https://www.npmjs.com/package/@kontent-ai/core-sdk)
[![Known Vulnerabilities](https://snyk.io/test/github/Kontent-ai/core-sdk-js/badge.svg)](https://snyk.io/test/github/kontent-ai/core-sdk-js)
[![GitHub license](https://img.shields.io/github/license/Kontent-ai/core-sdk-js.svg)](https://github.com/kontent-ai/core-sdk-js)

# Core SDK Overview

The **Core SDK** provides foundational functionality leveraged by dependent Kontent.ai SDKs, such as [`@kontent-ai/delivery-sdk`](https://www.npmjs.com/package/@kontent-ai/delivery-sdk) and [`@kontent-ai/management-sdk`](https://www.npmjs.com/package/@kontent-ai/management-sdk).

---

## Requirements

Before using this package, make sure your environment matches the published package requirements:

- Node.js `>=24`
- ESM-compatible runtime, because the package is published as an ES module
- Peer dependencies: `@standard-schema/spec` (types only) and `ts-pattern`
- `@zod/mini` (^4), only if you use the `@kontent-ai/core-sdk/schema` entry point
- `vitest` (^5), only if you use the `@kontent-ai/core-sdk/testkit` entry point
- TypeScript with `strict` (or at least `strictNullChecks`) enabled. The `@kontent-ai/core-sdk/schema` types are inferred from Zod, which needs strict null checks.

With modern package managers such as npm, peer dependencies are typically installed automatically, so you usually only need:

```bash
npm install @kontent-ai/core-sdk
```

---

## HTTP Request Infrastructure

The SDK includes a default implementation of the `HttpService` and `HttpAdapter` components, which handle HTTP requests to the Kontent.ai APIs.

These implementations are designed to work out-of-the-box but are also fully customizable. Developers may replace them with custom versions to extend or override the default behavior, depending on specific application requirements.

The `HttpService` returns response payloads as `JsonValue` (or `Blob` for downloads), because it cannot know their shape. Typed payloads come from the query helpers (`createFetchQuery`, `createPagedFetchQuery`, `createMutationQuery`), which validate the payload against the query's schema when one is provided. A validated payload is the schema output, so defaults and transforms defined in the schema are applied.

A JSON response with an empty body (e.g. `204 No Content`) is returned with a `null` payload.

---

## Schemas

Query helpers accept any [Standard Schema](https://standardschema.dev) compliant schema (`StandardSchemaV1` from `@standard-schema/spec`), such as Zod, Valibot or ArkType. The main entry point does not depend on any schema library.

Shared Kontent.ai schemas built with Zod Mini (`jsonValueSchema`, `kontentUuidSchema`, `strictCodenameSchema`, `codenameOf`, `errorResponseDataSchema`, `validationErrorSchema`) are available from a separate entry point, which requires `@zod/mini`:

```typescript
import { codenameOf, kontentUuidSchema } from "@kontent-ai/core-sdk/schema";
```

---

## Customization Options

The `HttpService` comes with several built-in capabilities, such as:

- **Retry policies**
- **Request parsing and validation** (URL parsing, body serialization)
- **Automatic header and tracking management**
- **Kontent.ai-specific error extraction**

To customize these behaviors entirely, you can replace the `HttpService` with your own implementation.

However, if your goal is to retain the core features (e.g., retry policies, request parsing) and only swap out the underlying HTTP client, you can do so by supplying a custom `HttpAdapter` to the `getDefaultHttpService` method.

---

## Example: Custom `HttpAdapter` Implementation

Below is an example demonstrating how to provide your own HTTP client by implementing a custom `HttpAdapter`. Both `executeRequest` and `downloadFile` are optional, so you only need to implement the methods you want to override.

If you want the SDK to preserve specific `error.details.reason` values for custom adapters, throw:

- `AdapterAbortError` when the request is aborted
- `AdapterParseError` when the response cannot be parsed as JSON or `Blob`

If you throw some other error, the SDK will classify it as `adapterError`.

```typescript
import { getDefaultHttpService } from "@kontent-ai/core-sdk";

const httpService = getDefaultHttpService({
  adapter: {
    executeRequest: async ({ url, method, body, requestHeaders, abortSignal }) => {
      // use any HTTP client here
      const { payload, responseHeaders, status, statusText } = await yourHttpClient.request(...);

      return {
        payload,
        responseHeaders,
        status,
        statusText,
        url,
      };
    },
  },
});
```

This approach gives you fine-grained control over how requests are made, while still benefiting from the core service's additional functionalities.

---

## Error Handling

Each query exposes two variants: a safe variant (e.g. `fetchSafe`, `executeSafe`) that returns a discriminated `success`/`error` result and never throws, and an unsafe variant (e.g. `fetch`, `execute`) that unwraps the response directly but throws on failure. Errors are represented by `KontentSdkError`, which carries a `details` object with a `reason` discriminant that can be narrowed for type-safe handling:

```typescript
const { success, response, error } = await httpService.request({
  url: "https://manage.kontent.ai/v2/projects/...",
  method: "GET",
});

if (!success) {
  switch (error.details.reason) {
    case "unauthorized":
      // error.details includes: adapterResponse (status, statusText, responseHeaders, payload), kontentErrorResponse
      console.error(
        "Check your API key:",
        error.details.kontentErrorResponse?.message,
      );
      break;
    case "notFound":
      console.error("Resource not found:", error.url);
      break;
    case "invalidResponse":
      // Any non-2xx response that isn't 401 or 404
      console.error(
        `HTTP ${error.details.adapterResponse.status}:`,
        error.details.kontentErrorResponse?.message,
      );
      break;
    case "invalidResponseBody":
      // The response body could not be read (e.g. the response claimed to be JSON, but wasn't valid JSON)
      console.error("Failed to parse response:", error.details.originalError);
      break;
    case "adapterError":
      // Network failure, connection timeout, or other transport-level issue
      console.error("Request failed:", error.details.originalError);
      break;
    case "invalidUrl":
      // The provided URL could not be parsed before the request was sent
      console.error("Invalid URL:", error.details.originalError);
      break;
    case "invalidBody":
      // The request body could not be serialized before the request was sent
      console.error("Invalid body:", error.details.originalError);
      break;
    case "schemaMismatch":
      // The response payload does not match the expected schema (only when the query provides a schema)
      console.error(
        "Unexpected response shape for",
        error.details.url,
        error.details.issues,
      );
      break;
    case "invalidSchema":
      // The schema of the query could not be resolved (e.g. a lazy `() => import(...)` schema factory rejected)
      console.error("Schema could not be loaded:", error.details.originalError);
      break;
    case "aborted":
      // The request was cancelled through its AbortSignal (including AbortSignal.timeout()).
      // The abort reason is available as the `cause` of error.details.originalError
      console.error("Request was aborted:", error.details.originalError);
      break;
    case "transformError":
      // A transform passed to transformFetchQuery / transformMutationQuery / transformPagedFetchQuery threw
      console.error("Transform failed:", error.details.originalError);
      break;
  }
  return;
}

// response.payload is a JsonValue here, use a query helper with a schema for a typed payload
console.log(response.payload);
```

---

## Retry Strategy

The default `HttpService` includes configurable retry logic. HTTP 429 (rate limit) responses are always retried automatically with a delay based on the `Retry-After` header. All other HTTP error responses, including 5xx and 408, are intentionally not retried. If you need to retry transient 5xx responses, implement a custom `HttpService`.

Requests cancelled through an `AbortSignal` (including `AbortSignal.timeout()`) are reported with the `aborted` reason and are never retried.

For transport-level failures (network errors, connection timeouts), you can control retry behavior via `canRetryAdapterError`:

```typescript
const httpService = getDefaultHttpService({
	retryStrategy: {
		maxRetries: 3,
		canRetryAdapterError: (error) => {
			// `error` is typed as KontentSdkError<ErrorDetailsFor<"adapterError">>
			// Return true to retry, false to stop
			return true;
		},
		logRetryAttempt: "logToConsole",
	},
});
```
