export function selectionFeedback(authoritative, accepted, attempt) {
  const saved = authoritative.seq >= accepted.seq ? authoritative : accepted;
  const outstanding = attempt && attempt.seq > saved.seq ? attempt : null;
  return {
    text: outstanding?.pending ? outstanding.text : saved.text,
    saving: Boolean(outstanding?.pending),
    failed: Boolean(outstanding?.error),
  };
}
