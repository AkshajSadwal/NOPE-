import { expect, it } from "vitest";
import { selectionFeedback } from "../frontend/lib/selection-feedback.js";

it("keeps a newer accepted server choice after a lost or late acknowledgment", () => {
  const initial = { seq: 1, text: "Spring" };
  const saved = { seq: 3, text: "Winter" };
  const failure = { seq: 3, error: "CONNECTION" };
  const pending = { seq: 2, text: "Summer", pending: true };
  expect(selectionFeedback(saved, failure)).toEqual({ text: "Winter", saving: false, failed: false });
  expect(selectionFeedback(initial, failure)).toEqual({ text: "Spring", saving: false, failed: true });
  expect(selectionFeedback(saved, pending)).toEqual({ text: "Winter", saving: false, failed: false });
  expect(selectionFeedback(initial, pending)).toEqual({ text: "Summer", saving: true, failed: false });
});
