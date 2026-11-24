import { expect, it } from "vitest";
import { selectionFeedback } from "../frontend/lib/selection-feedback.js";

it("keeps a newer accepted server choice after a lost or late acknowledgment", () => {
  const initial = { seq: 1, text: "Spring" };
  const saved = { seq: 3, text: "Winter" };
  const failure = { seq: 3, error: "CONNECTION" };
  expect(selectionFeedback(saved, initial, failure)).toEqual({ text: "Winter", saving: false, failed: false });
  expect(selectionFeedback(initial, initial, failure)).toEqual({ text: "Spring", saving: false, failed: true });
  expect(selectionFeedback(saved, initial, { seq: 2, text: "Summer", pending: true })).toEqual({ text: "Winter", saving: false, failed: false });
});
