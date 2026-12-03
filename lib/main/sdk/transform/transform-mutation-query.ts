import type { KontentSdkError } from "../../models/error.models.js";
import type { JsonValue } from "../../models/json.models.js";
import type { MutationQuery } from "../sdk-models.js";
import type { TransformOptions } from "./transform.models.js";
import { createTransformedMethods } from "./transform-utils.js";

export function transformMutationQuery<
	TPayload extends JsonValue,
	TTransformedPayload extends TPayload,
	TError extends KontentSdkError,
	TMeta,
	TExtra,
>({
	query,
	...options
}: TransformOptions<TPayload, TTransformedPayload, TError, TMeta, TExtra> & {
	readonly query: MutationQuery<TPayload, TError, TMeta, TExtra>;
}): MutationQuery<TTransformedPayload, TError, TMeta, TExtra> {
	const { safe, unsafe } = createTransformedMethods(options, query.executeSafe);

	return {
		inspect: query.inspect,
		executeSafe: safe,
		execute: unsafe,
	};
}
