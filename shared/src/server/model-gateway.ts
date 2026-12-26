import type { z } from "zod";

export interface ModelImage {
  bytes: Uint8Array;
  mime: "image/jpeg" | "image/png" | "image/webp";
}

// Null when the model is not configured, the spending cap is reached, or the answer does not fit the schema.
export async function visionJson<T>(
  task: "read_plan" | "check_wishes" | "read_screenshot" | "read_flyer",
  images: readonly ModelImage[],
  prompt: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  void [task, images, prompt, schema];
  return null;
}
