export function selectionFeedback(authoritative, attempt) {
  const outstanding = attempt && attempt.seq > authoritative.seq ? attempt : null;
  return {
    text: outstanding?.pending ? outstanding.text : authoritative.text,
    saving: Boolean(outstanding?.pending),
    failed: Boolean(outstanding?.error),
  };
}
