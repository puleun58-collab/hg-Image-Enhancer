import { describe, expect, it } from "vitest";
import type { ProcessProgressStage } from "../types";
import { createProgressMessage, stageProgress } from "./progress";

describe("processing progress", () => {
  it("keeps every stage in the normalized range", () => {
    const stages: ProcessProgressStage[] = [
      "preparing",
      "analyzing",
      "detecting-faces",
      "recommending-preset",
      "enhancing",
      "loading-model",
      "upscaling",
      "merging",
      "rendering-preview",
      "exporting",
    ];
    const values = stages.map((stage) => stageProgress(stage, 1, 1));
    expect(values.every((value) => value >= 0 && value <= 1)).toBe(true);
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });

  it("keeps request ids and exact tile counts in discriminated progress messages", () => {
    expect(createProgressMessage(42, "upscaling", 7, 20)).toMatchObject({
      type: "progress",
      requestId: 42,
      stage: "upscaling",
      completed: 7,
      total: 20,
    });
  });
});
