import { bedrock } from "@ai-sdk/amazon-bedrock";
import { FatalError } from "workflow";

export const getPrimaryModel = () => {
  const id = process.env.BEDROCK_PRIMARY_MODEL_ID;
  if (!id) {
    throw new FatalError("BEDROCK_PRIMARY_MODEL_ID is not set");
  }
  return bedrock(id);
};

export const getEvaluatorModel = () => {
  const id = process.env.BEDROCK_EVALUATOR_MODEL_ID;
  if (!id) {
    throw new FatalError("BEDROCK_EVALUATOR_MODEL_ID is not set");
  }
  return bedrock(id);
};

const FATAL_ERROR_NAMES = new Set([
  "ServiceQuotaExceededException",
  "AccessDeniedException",
  "ValidationException",
  "ResourceNotFoundException",
  "UnrecognizedClientException",
]);

export const callBedrock = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    const name = (err as { name?: string } | null)?.name ?? "";
    if (FATAL_ERROR_NAMES.has(name)) {
      throw new FatalError(
        `Bedrock fatal error (${name}): ${(err as Error).message}`,
      );
    }
    throw err;
  }
};
