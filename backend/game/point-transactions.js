export class PointTransactions {
  #receipts = new Map();
  #round;

  constructor(round) {
    this.#round = round;
  }

  restoreRevivedBalance(key) {
    if (this.#round.match.player(key).points >= 0) return;
    this.commit("revival", ({ clearBankruptcy }) => clearBankruptcy(key));
  }

  commit(operation, plan) {
    const prior = this.#receipts.get(operation);
    if (prior) return { ...prior, applied: false };
    const { id: roundId, match, states } = this.#round;
    const balances = new Map();
    const entries = [];
    const balance = (key) => balances.get(key) ?? match.player(key).points;
    const stage = (key, change, reason, mode) => {
      if (change === 0) return;
      const previousBalance = balance(key);
      const finalBalance = previousBalance + change;
      if ((!states.has(key) && mode !== "revival") || !Number.isSafeInteger(previousBalance) ||
          (previousBalance < 0 && mode !== "revival") || !Number.isSafeInteger(change) ||
          !Number.isSafeInteger(finalBalance) || (finalBalance < 0 && mode !== "survival")) {
        throw new RangeError("Invalid match balance");
      }
      balances.set(key, finalBalance);
      entries.push({ roundId, transactionId: JSON.stringify([roundId, operation, entries.length]),
        playerId: key, reason, previousBalance, change, finalBalance });
    };
    const value = plan({
      balance,
      add: (key, change, reason) => stage(key, change, reason),
      chargeSurvival: (key, cost) => {
        if (operation !== "settlement" || !Number.isSafeInteger(cost) || cost < 1) throw new RangeError("Invalid survival cost");
        stage(key, -cost, "Survival cost", "survival");
        return balance(key) < 0;
      },
      clearBankruptcy: (key) => {
        if (operation !== "revival" || balance(key) >= 0) throw new RangeError("Invalid bankruptcy reset");
        stage(key, -balance(key), "Bankruptcy cleared on revival", "revival");
      },
    });
    if (typeof value?.then === "function") throw new TypeError("Point transactions must be synchronous");

    // Every debit and credit is validated before any wallet or private ledger changes.
    for (const [key, points] of balances) match.player(key).points = points;
    for (const { playerId, change, reason } of entries) {
      states.get(playerId)?.ledger.push({ amount: change, label: reason });
      if (change > 0 && operation !== "revival") match.player(playerId).pointRewardRevision++;
    }
    const receipt = { value, entries };
    this.#receipts.set(operation, receipt);
    if (process.env.NODE_ENV === "development") {
      for (const entry of entries) console.debug("[points]", entry);
    }
    return { ...receipt, applied: true };
  }
}
