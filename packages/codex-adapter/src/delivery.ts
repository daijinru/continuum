// Binding the envelope to the run also lets thread/read decode it after restart.
export function deliverySchema(runId: string) {
  return {
    type: "object",
    properties: {
      continuumRun: { type: "string", enum: [runId] },
      message: { type: "string" },
      requiredInput: { type: "string" },
    },
    required: ["continuumRun", "message", "requiredInput"],
    additionalProperties: false,
  };
}

export function readDelivery(
  text: string,
  runId: string,
): { message: string; requiredInput: string } | undefined {
  if (!text.trimStart().startsWith("{")) return;
  try {
    const value = JSON.parse(text);
    if (
      value?.continuumRun === runId &&
      typeof value.message === "string" &&
      typeof value.requiredInput === "string" &&
      Object.keys(value).length === 3
    )
      return {
        message: value.message,
        requiredInput: value.requiredInput.trim(),
      };
  } catch {
    // A worker may legitimately deliver partial JSON or another text format.
  }
}
