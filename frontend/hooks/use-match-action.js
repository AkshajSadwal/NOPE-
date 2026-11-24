"use client";

import { useEffect, useRef, useState } from "react";

export function useMatchAction({ scope, phase, online, receipt, issue }) {
  const journal = useRef(null);
  const [pending, setPending] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const receiptId = receipt?.requestId;

  useEffect(() => {
    const current = journal.current;
    if (!current || current.scope !== scope) return;
    if (current.inFlight && current.inFlight.requestId === receiptId) current.inFlight.confirmed = true;
    for (const [signature, requestId] of current.uncertain) {
      if (requestId === receiptId) current.uncertain.delete(signature);
    }
  }, [receiptId, scope]);

  async function act(kind, fields) {
    if (!online || !scope) return;
    if (journal.current?.scope !== scope) journal.current = { scope, uncertain: new Map(), inFlight: null };
    const current = journal.current;
    if (current.inFlight && current.inFlight.requestId !== receiptId) return;
    if (current.inFlight) current.inFlight.confirmed = true;
    const body = kind === "solve" ? { kind, ...fields } : { kind, roundId: scope, ...fields };
    const signature = JSON.stringify(body);
    const retry = current.uncertain.get(signature);
    const requestId = retry && retry !== receiptId ? retry : crypto.randomUUID();
    const submitted = { scope, phase, requestId };
    const attempt = { ...submitted, confirmed: false };
    current.inFlight = attempt;
    setPending(submitted);
    setFeedback(null);
    try {
      const reply = await issue("action", { ...body, requestId }, true);
      const uncertain = reply.error === "CONNECTION" || reply.error === "INTERNAL_ERROR" ||
        (retry === requestId && reply.error === "RATE_LIMIT");
      if (uncertain && !attempt.confirmed) current.uncertain.set(signature, requestId);
      else if (current.uncertain.get(signature) === requestId) current.uncertain.delete(signature);
      if (current.inFlight === attempt && journal.current === current && reply.error) {
        setFeedback({ ...submitted, error: reply.error });
      }
    } finally {
      if (current.inFlight === attempt) current.inFlight = null;
      setPending((previous) => previous === submitted ? null : previous);
    }
  }

  const latest = feedback && feedback.scope === scope && feedback.phase === phase ? feedback : null;
  const error = pending && pending.phase === phase && pending.scope === scope && pending.requestId === receiptId
    ? receipt.error : latest && (latest.requestId === receiptId ? receipt.error : latest.error);
  return { act, disabled: !online || Boolean(pending && pending.scope === scope && pending.requestId !== receiptId),
    error: error === "CONNECTION" ? "ACTION_UNCONFIRMED" : error };
}
