# NOPE V2.0 — Master Game Design

**Revision:** 0.7 · 25 November 2026  
**Status:** Approved design for implementation. Core rules, nine abilities, 39 quests, 24 active events, answer locking, difficulty progression and admin configuration recorded. Arithmetic finale, original Epic Mode at 5%, results timing and early-ready rules are now approved. Command Center (design B) is approved for desktop and mobile.\
**Baseline:** NOPE version 8 (existing Word Survival game).  

## 1. Design goals

- Reduce reliance on luck while retaining NOPE's unpredictable events and psychological gameplay.
- Reward negotiation, deception, prediction, risk management, knowledge and spending decisions.
- Give every surviving player an individual secret objective each round.
- Make human-to-human answer matches useful rather than inherently lethal.
- Decide a two-player or round-limit multiplayer finale through arithmetic skill rather than a random answer collision.
- Preserve the existing visual identity, including the six-second holographic event spin and Electric Warp audio.

### How to read this document

**Confirmed** means explicitly requested or accepted by the user. **Working rule** means a previously proposed detail accepted in principle or a practical interpretation that may still require balancing. **Open** means no final decision has been made. The latest user decision overrides an earlier proposal. The selected 39-quest catalogue is recorded in Section 7; implementation details explicitly marked working are not additional user decisions.

## 2. Core match rules (confirmed)

| Setting | Rule |
| --- | --- |
| Standard answer mode | SELECT only. Remove TYPE mode and its admin mode switch. |
| Starting balance | 3 PT per player per match. |
| Maximum balance | Unlimited (no gameplay cap). |
| Points lifetime | Carry between rounds of the same match; reset for a new match. |
| Shop | Inside an active match/round only, never at home or in the lobby. |
| Ability purchases | No overall purchase limit; each purchase immediately activates or executes the ability. Individual repeat restrictions still apply. |
| Quests | Exactly one private quest per eligible living player at the start of every standard round, subject to BLACKOUT and paid rerolls. |
| Human collisions | Not an elimination condition by default. A particular quest or retained event may impose a different rule, if explicitly designed and approved. |
| AI collision | Eliminates an unprotected player. |
| Invalid or missing answer | Eliminates the player under normal rules. |
| Failed reward quest | No quest reward; fixed higher-value quests may deduct PT under Section 7.7; does not itself eliminate. |
| Failed survival quest | Eliminates unless the player successfully uses SECOND CHANCE to satisfy the condition. |
| One player remains | Immediate winner. |
| Exactly two players remain | Start the mathematics finale instead of another ordinary round. |
| Maximum ordinary rounds | 11. After round 11, all remaining players compete simultaneously in the mathematics finale if two or more remain. |
| Zero players remain | End match with no winner. No replay or random winner. |
| Epic Mode | Original A/B majority-vote variant at 5% per match, with mathematics finale when exactly two remain. See Section 9.1. |
| Ordinary event selection | Default 100% when eligible; admin may change probability and event weights. |

The old SELECT/TYPE admin option is superseded by the SELECT-only decision. Keep other existing admin functionality where compatible. The earlier proposal to apply admin settings to newly started matches remains the working assumption; no change to active-match settings is specified here.

## 3. Standard round timeline

| Phase | Duration | Behaviour |
| --- | ---: | --- |
| Event selection | 6 seconds | Existing holographic spin with synchronized Electric Warp sound. |
| Briefing | 15 seconds | Show event details, category/risk information and private quest; BLACKOUT purchase window. |
| Discussion and answer selection | 90 seconds | Chat, negotiate, bluff, choose/change answers, buy permitted abilities. No separate answer phase. |
| OVERTIME (optional) | +30 seconds | One purchase extends the discussion and answer window for everybody. |
| Preliminary resolution / SECOND CHANCE | Conditional | Privately offer eligible players a rescue purchase before finalizing eliminations. |
| Results | 10 seconds | Reveal round results without exposing private quest, balance or ability data. |

Normal round time before resolution: **111 seconds** (6 + 15 + 90). With OVERTIME: **141 seconds** (6 + 15 + 120). Including the normal 10-second results phase: 121 seconds normally or 151 seconds with OVERTIME, excluding special event adjustments and SECOND CHANCE. Results and discussion may end earlier only as explicitly specified.

**Working rules:** Answers remain hidden until final resolution except authorized event/ability views. Players may change their selection until they manually lock it or the applicable answer deadline arrives. A manual lock is irreversible except through paid SECOND CHANCE. Players can continue chatting and buying eligible abilities after locking. At the deadline, automatically lock any selected answer; no selection means elimination. See Section 8.3 for timing interactions. The server is authoritative for phase deadlines and accepted answers. An event that modifies timing needs an explicit V2.0 timing rule. No final result or secret AI answer is broadcast while answer changes are still permitted.

## 4. AI risk and rewards

### Standard probability model (confirmed)

- Select two distinct valid answers as public HIGH RISK options.
- Each has exactly 25% probability of being the AI's selected answer.
- All other valid answers share the remaining 50%. Working default: distribute uniformly among them.
- Example: 7 valid answers = 25%, 25%, and five options at 10% each.
- Lock the AI answer before the player answer window opens; never adapt it to current human selections, chat or purchases.
- Keep the same locked AI answer through OVERTIME and SECOND CHANCE. Any exceptional event must be explicitly reconciled with this guarantee.
- Display the high-risk choices to everyone. Display actual per-option risk for other answers where useful, not fabricated risk estimates.

### High-risk point reward (confirmed)

A player earns **+1 PT** if their final answer is high risk, they survive the round, and they have not purchased/used any ability in that round. Any successful ability purchase disqualifies the buyer from this reward, including BLACKOUT and OVERTIME. Quest rewards remain available after ability use. A rejected purchase does not count as an ability use (working rule).

### Category feasibility (working rule)

Use at least five valid options in an ordinary round by default. Four options are all 25%, defeating meaningful risk differentiation; three or fewer cannot support the intended high/low risk split. Do not delete existing category data: filter eligible categories at runtime. AI-FREE ZONE requires at least seven options at default settings. Use the difficulty schedule in Section 8.2. Validate any admin probability override against the eligible pool.

## 5. Privacy, player identity and messaging (confirmed)

- Assign stable match-local player numbers: `Player 1: Shin`, `Player 2: Akshaj`, etc. Never renumber after a player is eliminated or reconnects.
- Keep exact points, individual quests, quest outcomes and ability purchases/effects private even after results, except effects that must be visible to affected players or to the round as a whole, and OPEN SECRETS (public quest details and targets during that event).
- Public discussion is allowed during the normal answer/discussion window.
- A message addressing `@player1`, `@player2`, etc. is a private message, not a public mention. Only its sender and authorized recipient can see the message.
- Working syntax: `@player2 I will choose Europe.` The server resolves the stable player number and sends only to that recipient and the sender. Invalid targets should produce private errors, never a public fallback.
- If a quest steals or negatively manipulates a player's points, the affected player receives a private notification that another player completed a quest and changed their points. Suggested content: amount and own new balance; do not identify the actor or expose their quest unless separately approved.
- Other players must not learn the purchaser of BLACKOUT or OVERTIME from automatic notifications. Affected users may know the effect is active, and everyone necessarily sees a shared timer extension.
- Do not send private data in shared socket payloads and merely hide it in the UI. Reconnect and history must respect the same privacy boundaries.

### Chat audience separation (confirmed)

| Sender | Recipient audience | Public channel | Private `@playerN` messages |
| --- | --- | --- | --- |
| Living | Living | Yes | Yes |
| Living | Eliminated | No | No |
| Eliminated | Living | No | No |
| Eliminated | Eliminated | Yes, eliminated-only | Yes |

Eliminated players have a separate public chat channel visible only to eliminated players, in addition to private messages to one another. Living players cannot read that channel or receive private messages from eliminated players. The same separation applies during OVERTIME. Enforce audience isolation on the server for live delivery and chat history, not merely by hiding messages in the UI. If an event revives a player, update their audience permissions without exposing eliminated-only history to living players (working rule).

## 6. Ability catalogue — nine selected abilities

Costs shown are confirmed starting costs. BLACKOUT has a dynamic price. IDs are the original proposal identifiers, not necessarily implementation IDs; no need to renumber existing events or abilities for display.

| Original # | Ability | Cost | Purchase window | Repeat rule |
| ---: | --- | ---: | --- | --- |
| 1 | AI SHIELD | 3 PT | Discussion | Once per player per round |
| 2 | INTEL | 1 PT | Discussion | Once per player per round |
| 3 | SECOND CHANCE | 3 PT | Preliminary resolution | Once per player per round |
| 4 | SAFE ZONE | 1 PT | Discussion | Repeatable; distinct safe answers |
| 5 | QUEST REROLL | 4 PT | Discussion | Repeatable; different feasible quest |
| 6 | POINT VAULT | 2 PT | Discussion | Once per player per round |
| 8 | THE SPY | 3 PT | Discussion | Repeatable; paid snapshot each time |
| 9 | BLACKOUT | 7 PT initially | Initial 15-second briefing only | At most one successful activation per round; no round cooldown |
| 11 | OVERTIME | 2 PT | Normal 90-second discussion | Once per round globally |

No overall limit on the number of distinct abilities a player can buy. Purchases must be affordable, validated and charged atomically on the server; only successful purchases deduct points and disable the buyer's high-risk reward. Repeated or stale client requests must not double-charge. No refunds for valid purchases that turn out not to be useful. Reject purchases that cannot execute (e.g., already-active shield, no additional safe answer, or unavailable reroll) without charging.

### 6.1 AI SHIELD — 3 PT

- Immediately activates protection from the AI-answer collision for the current round.
- Does not protect against missing/invalid answers, failed survival quests or unrelated event elimination rules.
- A shielded player can deliberately choose a required quest answer even if the AI chose it.
- Non-stackable; expires at round end.
- Can combine with other abilities, including SECOND CHANCE for a failed survival quest.

### 6.2 INTEL — 1 PT

- Privately reveal the first character/letter of the AI's locked canonical answer.
- Numeric or other non-letter answers use the first displayed character (working rule).
- No repeat purchase of the same clue. No AI answer replacement after revealing a clue.

### 6.3 SECOND CHANCE — 3 PT

The user accepted the previously suggested retry design, not guaranteed immunity.

- Offered privately to a player provisionally facing elimination for an AI collision, killer-word collision or failed survival quest, provided they can afford it and the ability is available.
- Five seconds to buy or accept elimination; after purchase, up to 15 seconds to choose another answer.
- The AI answer stays locked; the original current quest remains in force.
- Other players' answers stay locked unless they also have an authorized retry. No public answer reveal during retry.
- Check survival conditions again; no guaranteed rescue, no refund and no second retry in the same round.
- Ability cannot be purchased in advance under the current design.
- A successful retry can still earn quest rewards but not high-risk rewards.
- Working scope: not offered for timeout/missing/invalid answers or unrelated event eliminations other than THE KILLER WORD unless explicitly approved later.

**Resolution rule:** protect initially fulfilled mandatory quests against new failure caused solely by another player's retry; evaluate reward and manipulation quests on final answers. See Section 7.9. No repeated rescue windows.

### 6.4 SAFE ZONE — 1 PT

- Privately reveal one random valid option that is definitely not the AI's locked answer or, during THE KILLER WORD, the independent killer word.
- High-risk answers may be revealed if they happen to be safe in this round.
- Repeat purchases reveal a different safe answer each time. No charge if there are no additional eligible answers to reveal.
- Does not guarantee safety from quests or unrelated hazards; the revealed option is guaranteed safe from both AI and killer word when present.
- The buyer forfeits the high-risk reward even if the revealed safe option is marked high risk.

### 6.5 QUEST REROLL — 4 PT

- Immediately replace the current quest with any different eligible quest, regardless of type.
- A mandatory survival quest may become a reward/competitive quest, and a reward quest may become a survival quest.
- The new quest may not be the same as the one being replaced. Exclude the same quest template, not merely the same target (delegated design choice).
- Repeat purchases permitted when affordable and at least one other eligible quest exists.
- No simultaneous second quest; the previous quest is discarded, not banked or rewarded.
- Only usable while the player's quest system is active.

### 6.6 POINT VAULT — 2 PT

- Immediately protects the player's remaining points from theft or negative manipulation caused by other players' quests for the remainder of this round.
- Does not block their own purchases, ordinary costs, or forfeiture of a reward they did not earn.
- Non-stackable; expires at round end.
- A theft quest against a protected target transfers zero protected points. No consolation reward for a blocked theft (working rule). It does not block the player's own quest failure penalty.

### 6.7 THE SPY — 3 PT

- The purchaser selects one specific living player and one valid answer, then pays to check whether that player currently has that answer selected.
- Private result: YES or NO. This does not reveal the player's full answer or future choice.
- Uses the target's server-accepted answer at the moment of purchase; the target may change it later.
- If the target has no selected answer, reject without charging and return a private `NO ANSWER SELECTED` message.
- Target receives no automatic spying notification.
- Repeat purchases permitted; each valid check costs 3 PT.
- No access to the target's private quest, points, ability history or private chat.

### 6.8 BLACKOUT — starts at 7 PT, price increases after every purchase

**Confirmed final rules:**

- Only purchasable in the initial 15-second briefing, before the discussion begins.
- Initial cost is 7 PT. Each successful purchase increases the price globally by 1 PT for the remainder of that match, regardless of who buys it. Reset to 7 PT for a new match.
- No cooldown and no consecutive-round restriction.
- At most one successful activation per round; first valid server-accepted purchase wins. Reject competing or repeated purchases without charge or price increase.
- Cancel every player's quest, including the purchaser's. No cancelled quest can reward, manipulate points or cause elimination. No player can reroll a cancelled quest.
- Only the purchaser retains access to their otherwise eligible abilities. All other players' abilities are disabled for the entire round, including SECOND CHANCE and OVERTIME.
- The purchaser cannot earn the high-risk reward because BLACKOUT counts as an ability purchase. Other players can earn +1 PT for a surviving high-risk answer under the normal eligibility rules.
- Existing balances remain intact except for the purchaser's cost. Chat, answer selection, active event and AI threat continue normally.
- Announce the round-wide effect without identifying the purchaser. The effect expires at round end; the increased price persists until match end.

| Feature | Purchaser | All other players |
| --- | --- | --- |
| Quest | Cancelled | Cancelled |
| Ability access | Available where otherwise eligible | Disabled |
| High-risk reward | Unavailable | Available if eligible |
| Existing points | Deduct purchase cost | Unchanged |
| Chat / answer selection | Available | Available |

Example: the first BLACKOUT costs 7 PT; the next successful BLACKOUT, in a later round, costs 8 PT even if purchased by a different player; the third costs 9 PT.

### 6.9 OVERTIME — 2 PT

- One player pays 2 PT before the applicable discussion/ability cutoff (normally 90 seconds; earlier during TIME THIEF).
- Extend the discussion deadline by 30 seconds **for everyone**, not just the purchaser.
- The full discussion window becomes 120 seconds. No individual extra timer, no locked-out non-buyers, and no second OVERTIME purchase that round.
- Every living player who has not manually locked may continue choosing and changing answers during the extension. Manual locks are not reopened.
- Treat the extension as normal discussion: permitted chat and normal discussion-phase abilities remain available, except OVERTIME already used; BLACKOUT remains briefing-only and SECOND CHANCE remains resolution-only. This is the working interpretation of the user's instruction to make it normal discussion with extended time.
- Other players do not pay and do not lose their high-risk reward merely because they benefited from someone else's purchase.
- Do not reveal the purchaser's identity automatically. The extended deadline is visible to everyone.
- The separate living and eliminated public/private chat audiences in Section 5 apply throughout.

## 7. Quest system — 39 approved quests

The edited user catalogue plus subsequent chat decisions form the baseline. Q14 is retired; retain all other quest IDs. The following catalogue supersedes the earlier candidate ideas.

### Assignment framework

| Category | Probability | Quest count |
| --- | ---: | ---: |
| Cooperation | 35% | 8 |
| Deception | 20% | 7 |
| Point Manipulation | 20% | 8 |
| Individual Challenges | 15% | 8 |
| Mandatory Survival | 10% | 8 |
| Total | 100% | 39 |

- Exactly one private quest per living player per ordinary round; BLACKOUT cancels every quest, including the purchaser's. A reroll replaces, never stacks.
- **Delegated design choice:** all eligible quest templates within the selected category have equal probability initially; no rarity tiers in V2.0. This is simpler to balance and test. If a category has no feasible quest, renormalize the remaining category weights proportionally. Admin-configurable quest weights, rewards, penalties and enable/disable controls are part of the expanded configuration design.
- **Delegated repetition rules:** duplicate quests across different players are allowed. Avoid giving a player the same template in consecutive rounds when alternatives exist. QUEST REROLL excludes the currently assigned template, even if a different target is possible; any eligible category is allowed. Previous-round exclusion is a soft preference, not a reason to assign an impossible quest.
- Assign specific targets from eligible other living players, using stable player numbers. Multi-target quests require distinct targets other than the owner. Exclude quests that cannot be fulfilled with the player count, answer pool, event or available history; do not reveal point balances or rankings through assignment.
- All quest details, outcomes and ability effects remain private subject to the existing affected-player notifications, public round effects and OPEN SECRETS (public quest details/targets only). Ability use does not block a quest reward unless the quest expressly forbids it.
- Match comparisons use valid final human answers, including humans eliminated in that round, not AI answers or players eliminated in earlier rounds. See the SECOND CHANCE exception in Section 7.9.

### 7.1. Cooperation quests

Failure penalties follow Section 7.7.

| ID | Quest | Objective | Reward |
|---|---|---|---|
| Q01 | PARTNERS IN CRIME | Match any other player. | +1 PT |
| Q02 | PERFECT DUO | Match exactly one other player. | +2 PT |
| Q03 | THE TRIO | Match exactly two other players. | +3 PT (failure: −1 PT) |
| Q04 | THE POPULAR ONE | Choose the answer selected by the most humans, with at least one match. | +2 PT |
| Q05 | SOULMATES | Match a specifically assigned player. | +2 PT |
| Q06 | THE BODYGUARD | Match your assigned player; both must survive. | Both +1 PT |
| Q07 | THE ALLIANCE | Match both of your two assigned players. | +3 PT (failure: −1 PT) |
| Q08 | UNITED WE STAND | At least half of all living players select your answer, including you. | +2 PT |

### 7.2. Deception quests

Failure penalties follow Section 7.7.

| ID | Quest | Objective | Reward |
|---|---|---|---|
| Q09 | LONE WOLF | Nobody else selects your answer. | +1 PT |
| Q10 | THE BETRAYER | Select a different answer from your assigned target. | +1 PT |
| Q11 | DOUBLE AGENT | Match your first assigned target but not your second. | +2 PT |
| Q12 | SECRET ALLIANCE | Match your assigned target and nobody else. | +2 PT |
| Q13 | THE MINORITY | Select the least popular answer among those chosen by humans. | +1 PT |
| Q15 | THE IMPOSTER | Match at least one human without matching either of your two assigned targets. | +2 PT |
| Q16 | BROKEN TRUST | Avoid matching the player you matched in the previous round. | +1 PT |

### 7.3. Point manipulation quests

Variable/conditional transfers have no failure penalty. POINT VAULT blocks negative manipulation; deductions cannot exceed the available balance.

| ID | Quest | Objective | Reward / Effect |
|---|---|---|---|
| Q17 | THE THIEF | Match a specific player. | Steal half their PT, rounded down. |
| Q18 | PICKPOCKET | Match any other player. | Steal 1 PT from one matched player. |
| Q19 | THE TAX COLLECTOR | Match at least two players. | Steal 1 PT from each, maximum 3 PT. |
| Q20 | THE SABOTEUR | Match a specific player. | Deduct 3 PT from them; you gain nothing. |
| Q21 | ROBIN HOOD | Match your assigned player. | Transfer up to 2 PT from them to another assigned player. |
| Q22 | THE EXTORTIONIST | Avoid matching your assigned target. | Steal 1 PT from them. |
| Q23 | THE DOUBLE HEIST | Match both assigned targets. | Steal up to 3 PT from each. |
| Q24 | THE GAMBLING PARTNER | Match your assigned target on a high-risk answer and survive. | Steal 50% of their remaining PT, rounded up. |

### 7.4. Individual challenge quests

Failure penalties follow Section 7.7.

| ID | Quest | Objective | Reward |
|---|---|---|---|
| Q25 | RISK TAKER | Select a high-risk answer and survive. | +1 PT |
| Q26 | PLAY IT SAFE | Select a low-risk answer and survive. | +1 PT |
| Q27 | NO HELP NEEDED | Survive without purchasing any ability. | +1 PT |
| Q28 | THE LOYAL ONE | Never change your first selected answer and survive. | +1 PT |
| Q29 | THE EARLY BIRD | Select your final answer within the first 15 seconds of discussion. | +1 PT |
| Q30 | LAST RESORT | Purchase SECOND CHANCE and successfully survive. | +2 PT |
| Q31 | THE CONTRACTOR | Select a specific answer assigned privately to you and survive. | +2 PT |
| Q32 | HIGH STAKES | Select a high-risk answer without abilities and match at least one human. | +3 PT (failure: −1 PT) |

### 7.5. Mandatory survival quests

Failure results in elimination unless the player successfully rescues themselves with SECOND CHANCE. No extra quest points are awarded by default; normal high-risk rewards remain available when eligible.

| ID | Quest | Mandatory requirement |
|---|---|---|
| Q33 | FIND A FRIEND | Match at least one other player. |
| Q34 | TRUST NOBODY | Do not match any other player. |
| Q35 | THE CONTRACT | Match your specifically assigned target. |
| Q36 | AVOID THE TARGET | Do not match your specifically assigned target. |
| Q37 | EXCLUSIVE ALLIANCE | Match exactly one other player. |
| Q38 | DANGER ZONE | Select one of the high-risk answers. |
| Q39 | SAFE PLAY | Select a low-risk answer. |
| Q40 | THE CHOSEN PATH | Select one of two privately assigned answers. |

### 7.6 Quest interpretation and eligibility (working details)

- Same answer means identical canonical answer ID, not display order. Count other humans excluding the quest owner unless a quest explicitly includes the owner. For popularity, ties at the highest/lowest nonzero count qualify; Q04 also requires another matching human. Q08 uses the living-at-round participation count, including the owner; exclude formal departures before resolution. Round up the half-player requirement.
- Q10/Q22/Q36 and other target-avoidance objectives require an actual valid answer by both owner and target; lack of an answer is not a different answer. Q16 requires a previously matched target still eligible; choose one privately if multiple existed. Q15 needs two distinct assigned targets plus at least one other possible match.
- Q29 uses the time of the final accepted selection: within 15 seconds after discussion starts, with no later answer change. Q28 fails if an accepted answer is ever changed. Repeated submission of the same answer does not count as a change.
- Q30 requires successful paid SECOND CHANCE and survival. Q31 privately assigns a feasible valid option; Q40 assigns two distinct feasible options. Mandatory quests are not assigned if their objective is impossible under known rules. Q19 chooses eligible matched targets in stable player-number order if more than three are available; Q18 chooses one eligible matched target using a server-side random choice (proposed implementation defaults).
- **Latest same-round elimination decision:** a player eliminated during this round remains a valid target for theft and other matching quests. The quest owner can receive points from them. The user's wording also appears to allow an eliminated quest owner to receive earned points; working interpretation: completed quests pay even if their owner is eliminated in the same round, except quests explicitly requiring survival (including Q06, Q24, Q25–Q28, Q30, Q31). This interpretation should be verified if needed; it does not revive a player or change the normal +1 high-risk reward's survival requirement. Players eliminated in prior rounds cannot receive new ordinary quests or participate in matching. Retained points may matter if revived later; event interaction remains to be designed.

### 7.7 Quest rewards and failure penalties (confirmed)

| Fixed reward | Failure penalty |
| --- | ---: |
| +1 or +2 PT | None |
| +3 or +4 PT | −1 PT |
| +5 PT | −2 PT |
| Conditional/variable transfer or effect | None |
| Mandatory survival | Elimination unless successfully rescued |

Q03, Q07 and Q32 are the current fixed +3 PT quests and each costs 1 PT on failure. Q24 steals half rounded up; Q17 steals half rounded down. Point balances cannot become negative. POINT VAULT protects against other players' negative manipulation, not one's own failure penalty. Cancelled quests never pay, penalize or eliminate; the specific departure compensation below is an exception independent of quest rewards. A completed fixed reward may stack with the ordinary +1 high-risk reward if its separate conditions hold.

### 7.8 Point manipulation and priority (confirmed policy, working transaction details)

- Evaluate all quest conditions before transferring points; do not transfer at answer selection time. Apply theft and negative manipulation in ascending order of the quest owners' final server-accepted answer locks. Use the server-accepted manual lock or automatic deadline lock sequence, not the time of an editable selection. A paid SECOND CHANCE opens the lock and a subsequent final lock receives a new priority. Identical resubmission cannot change priority. Assign deterministic server sequence numbers for simultaneous automatic locks (stable player number as working tie-break).
- Recompute each deduction using the target's then-remaining balance. E.g., two Q17 thieves targeting a balance of 12 PT: first receives 6, next receives 3, target keeps 3. Q24 rounds its own 50% deduction up. Cap any fixed deductions at available PT; never overdraw. Q20 burns deducted PT instead of awarding them; Q21 transfers to its assigned recipient. POINT VAULT blocks all hostile deductions (no consolation payout).
- Working settlement order: take remaining balances after purchases and apply own quest failure penalties; then process hostile effects by lock priority; credit stolen transfers, positive quest rewards and high-risk rewards at settlement. Hold incoming credits out of the spendable theft base until all deductions are evaluated to avoid order-dependent re-stealing. All changes and notifications are idempotent and finalized once. This settlement ordering beyond the confirmed theft priority is a design default, subject to playtesting.
- Victims get a private notification of the amount lost or manipulated, without revealing the quest owner's identity or quest details. A blocked attempt may show a generic private POINT VAULT notice. No public balance changes or theft details.

### 7.9 SECOND CHANCE and final answer resolution (confirmed)

- At the end of discussion/OVERTIME, freeze a preliminary answer snapshot and record fulfilled survival quests.
- Offer simultaneous private rescue windows to eligible players facing AI collision or failed mandatory quests. AI stays locked; no public answer reveal. Non-retrying players retain their answers.
- Re-evaluate retrying players against the final snapshot. A player who fulfilled their mandatory quest initially cannot be newly eliminated solely because another player changed their answer during SECOND CHANCE. This protects the quest condition only, not other independent elimination conditions.
- Evaluate reward and manipulation quests against final answers, even if a previously fulfilled reward quest becomes unsuccessful after retries. No second rescue window or cascading retries.

### 7.10 Player departure (confirmed)

- If a specifically assigned quest target formally leaves the match, cancel every active quest related to that target, and give each affected quest owner +1 PT compensation privately. Cancel the whole multi-target quest, not merely that target. No replacement, penalty, reward, manipulation or quest-based elimination. Once per cancelled quest, even if several targets leave.
- A temporary disconnect alone is not departure. Normal same-round elimination is not departure. BLACKOUT cancellations do not pay departure compensation; no double credit. Handle formal departures atomically before final settlement; do not retroactively undo resolved rounds.
- Revival, reconnect and timeout specifics still require event-level review. The catalogue is selected, but final eligibility and economy need playtesting before implementation.

## 8. Event catalogue — 24 active events

The user selected 17 retained events and seven new ones. Original IDs remain stable; never reuse retired IDs. Unless otherwise stated, the following mechanics are accepted design defaults from the event discussion, not tested balance results. The event catalogue is admin-configurable; default event probability is 100% when an eligible enabled event exists. Select by configured relative weight among eligible events, initially equal weights; avoid immediately repeating an event when alternatives exist (working default). Do not spin an impossible event.

| ID | Event | V2.0 mechanic |
| ---: | --- | --- |
| 1 | THE DEAD HAVE WIFI | Randomly revive one eligible eliminated player; exact previous balance, even 0 PT. New quest and living-chat access; no eliminated-chat access while alive. No permanently departed players. Requires eligible eliminated player and at least three living players before revival. |
| 2 | THE CHOSEN ONE | Random living player receives free AI immunity for the round. Human matches are safe by default, including matching the chosen player. Mandatory quests still apply. No ability-use flag for free immunity. |
| 3 | THE KILLER WORD | Lock a distinct additional killer word; publicly reveal its first character. Prefer pools with shared first characters. AI SHIELD does not protect from it; SECOND CHANCE can retry. SAFE ZONE reveals an answer safe from both threats. |
| 4 | THINK OUTSIDE THE BOX | Increase answer count by 2–10 where feasible; maintain AI risk model. |
| 5 | TIGHT SQUEEZE | Reduce the answer count by approximately 10%, never below the configured ordinary minimum (5 by default). Skip if no actual reduction is possible. |
| 6 | THE CURSED ONE | Random living player sees others' current answers, not private points/quests/abilities. Exclusive additional 6.7s after shared discussion/extensions; no additional purchases in exclusive extension. |
| 7 | EXTRA BREATH | Add 30s to normal discussion; shared OVERTIME may add another 30s. |
| 8 | THE SIDEEFFECT | Subtract 30s from normal discussion; shared OVERTIME may add 30s. |
| 10 | LEAKED INTEL | Publicly reveal one AI-safe answer, possibly high risk; event info is not an ability purchase. |
| 11 | MONKEY SEE, MONKEY DO | Everyone sees everyone's current answers live; THE SPY unavailable because redundant. Private quests/points/abilities remain hidden. |
| 14 | THE MENTALIST | Public first character of locked AI answer; INTEL unavailable because redundant. |
| 16 | TRUST ISSUES | Hide all risk indicators; underlying probabilities and high-risk rewards unchanged. Reveal risks after resolution. Exclude quests requiring risk knowledge. |
| 17 | TIME THIEF | Answer and ordinary ability cutoff 10s before discussion ends; chat continues. OVERTIME bought before cutoff extends the deadline and cutoff by 30s. |
| 19 | THE SPIES | Privately assign each living player another living player whose current answer they can monitor. Target does not know watcher. THE SPY remains available for other targets. |
| 20 | OUT OF INDIA | 15s category vote between two feasible categories; random tie-break. Generate final pool, risk, AI and quests after vote; then normal briefing. |
| 22 | AI-FREE ZONE | Two distinct public 0% answers outside the two high-risk options; two high-risk options remain 25% each, remaining 50% evenly split over other eligible choices. Default minimum seven options. |
| 23 | SECOND THOUGHTS | If at least one player matches locked AI at shared answer cutoff, extend answer time once by 10s; no public disclosure of the triggering player/answer, no ordinary ability purchases. Paid SECOND CHANCE still available afterward. |
| 25 | INFLATION | Increase all ability prices by 1 PT this round. |
| 26 | BLACK FRIDAY | Decrease all ability prices by 1 PT this round, floor 1 PT. |
| 28 | IDENTITY CRISIS | One optional free quest reroll per player; different eligible quest; does not count as an ability purchase. |
| 30 | OPEN SECRETS | Publicly display current quests and assigned targets; update when rerolled/cancelled. Points and abilities remain private. |
| 33 | NO MERCY | Disable SECOND CHANCE for all players this round. |
| 34 | THE BROKER | Private immediate voluntary PT transfers between living players, maximum 3 PT total outgoing per sender per round. Unlimited incoming, no reversal. POINT VAULT does not block voluntary transfers. |
| 37 | SYSTEM OFFLINE | All nine abilities disabled for the round, including BLACKOUT/OVERTIME/SECOND CHANCE. Quests, risk rewards, chat and answers remain available. |

Retired original IDs: 9 AIHOOD, 12 THE GAMBLER, 13 TOUCH GRASS, 15 THE PARROT, 18 THE TWISTED FATE, 21 THE LOTTERY OF DOOM, 24 DANGEROUS ALLIANCE. Unselected new proposals (27, 29, 31, 32, 35, 36) are not active. SYSTEM OFFLINE is the working name for the approved no-ability event.

### 8.1 Event precedence and eligibility

- Only one ordinary event per round; prepare eligible pool before spinning. A revival happens before assigning that round's quests; no revival after the match has already entered the math finale or ended.
- BLACKOUT works during any otherwise compatible briefing; SYSTEM OFFLINE disables it. BLACKOUT cancels all quests, including free rerolls and public quest displays. Non-buyers lose ability access, not normal high-risk eligibility. Temporary INFLATION/BLACK FRIDAY modifiers apply to current BLACKOUT price without changing its underlying permanent +1 progression.
- Exclude Q30 LAST RESORT when SECOND CHANCE is unavailable for the round. Exclude quests requiring ability use during SYSTEM OFFLINE; exclude Q25/Q26/Q32/Q38/Q39 and Q24 when risk knowledge is hidden in TRUST ISSUES. Free event information, immunity and free rerolls do not count as ability purchases.
- Event-specific public answers or quests are explicit privacy exceptions; do not reveal private data beyond the event scope. Reconnects receive only currently authorized views.
- With a paid shield, killer-word danger still applies; SAFE ZONE excludes both killer and AI answers. All mandatory quests remain binding unless cancelled or rescued. No default human-collision elimination.
- Event duration and category bounds must remain feasible after admin changes. If no compatible event exists, use a normal round without an event, rather than violating the risk model.

### 8.2 Difficulty progression (delegated and adopted)

| Ordinary round | Target valid answer count |
| ---: | --- |
| 1 | 18–25 |
| 2 | 15–20 |
| 3 | 12–16 |
| 4 | 10–14 |
| 5 | 9–12 |
| 6 | 8–10 |
| 7 | 7–9 |
| 8 | 6–8 |
| 9 | 5–7 |
| 10 | 5–6 |
| 11 | 5 |

Events may alter the target counts subject to minimums and actual catalog availability. Keep all production category files; filter or select feasible categories instead of deleting small categories. Working fallback: choose the nearest feasible size consistent with the event and AI constraints; skip incompatible events. Admin can adjust the schedule. If max rounds is changed, validate the schedule or repeat the final configured range (working default).

### 8.3 Manual answer lock and extensions

- A selected answer is editable until LOCK ANSWER is accepted. Manual lock prevents changes even during shared OVERTIME or free event extensions; only paid SECOND CHANCE may reopen it. Chat and eligible purchases continue after manual lock.
- At the final applicable answer deadline, automatically lock remaining selected answers. Missing answers cause elimination. For SECOND THOUGHTS evaluate the trigger at the provisional deadline before automatic lock and defer automatic locks until its extension ends. For THE CURSED ONE, defer only that player's automatic lock until their exclusive window ends; a manual lock still stands. These are working precedence decisions preserving the user's explicit lock rule; the earlier proposal to let everybody change during free extensions is superseded.
- OVERTIME extends the shared discussion for all, not a private window. Normal phase permissions continue except no further OVERTIME purchase. Living and eliminated chat remain isolated. TIME THIEF's final 10s have chat but no normal purchases or answer changes.
- Do not release final results while any authorized answer window remains open. Server orders all locks and purchases atomically. Do not let a client forge timestamps.

## 9. Mathematics finale — skill-based arithmetic

**Confirmed in revision 0.5:** arithmetic difficulty and timing proposals accepted, simultaneous finale for all eligible survivors, and original Epic Mode (Option A) retained at 5%.

- Trigger when exactly two players remain alive (including Epic Mode), or after 11 ordinary rounds if at least two remain. All remaining living players compete simultaneously (no brackets or pairwise duels). A sole survivor wins immediately; zero survivors means no winner.
- First player to score three correct answers wins the match. All finalists receive the same question; the first correct server-accepted submission earns one duel point, then move to the next question.
- Generate random arithmetic using addition, subtraction, multiplication and division only. Typed numerical answers are used in the finale; ordinary gameplay remains SELECT-only.
- Addition and subtraction: two- or three-digit operands (examples: 127 + 86, 234 − 157). Multiplication: one- or two-digit operands (17 × 8). Division: exact integer results, nonzero divisors (225 ÷ 15).
- Working implementation defaults, editable by admin: addition/subtraction operands 10–999; subtraction order larger minus smaller; multiplication operands 2–19; division generated from divisor 2–15 and quotient 2–20 to guarantee exact results. These exact ranges and nonnegative subtraction are implementation choices, not separately confirmed numerical limits.
- 15-second question timeout; if nobody answers correctly, replace the question without awarding a point. Two-second per-player cooldown after an incorrect answer. Three-second countdown between questions; server rejects answers before reveal or after deadline.
- Disable ordinary events, AI, quests, abilities, PT advantages and chat during finale. Duel score is separate from match points; finalist scores are public.
- Server generates questions, validates answers, accepts at most one winner per question and synchronizes reveal/deadline. Do not trust client timestamps or client-calculated scores. Correct submissions are ordered by server acceptance. Prevent duplicate scoring, stale question IDs and replayed submissions.
- Working safeguards: preserve scores on reconnect within the existing reconnect grace period; permanent forfeits remove the finalist, zero remaining means no winner and one remaining wins. Test network latency, reconnects and simultaneous answers; server ordering does not eliminate latency disadvantage. Do not promise perfect fairness without testing.

### 9.1 Epic Mode — original variant (Option A, confirmed)

- Roll the configurable 5% probability once at match creation, not every round. Keep the original rare A/B majority survival mode separate from the standard V2.0 game.
- The original v8 code (`backend/game/epic.js`, `backend/game/match.js`) samples two valid category answers as A and B, uses a 15-second answer window, and eliminates players choosing the minority answer. A nonempty tie uses the original random coin flip. Missing/invalid answers and forfeits eliminate. No ordinary AI, quest system, point shop, risk rewards or ordinary events during Epic rounds.
- Preserve the original Epic intro, majority/tie presentations and existing Epic round mechanics, except the new endgame priority: when exactly two remain, enter the same arithmetic finale rather than playing another coin-flip round. One survivor wins; zero survivors means no winner. Check survivor count before starting another round, including at initial start where applicable.
- Original Epic round cap is the starting roster size; with more than two survivors at that cap, preserve the original draw (no sole winner). This is the working interpretation of Option A's "keep original" instruction; the 11-round ordinary limit is not applied to Epic. It can be revisited if a universal math finale at the Epic cap is desired.
- Preserve original Epic timings unless explicitly configured; standard 90-second discussion, ready mechanic and quest briefing are not automatically imported into this variant. New living/eliminated chat isolation applies wherever chat is available; finale disables chat.

### 9.2 Results and early finish (confirmed)

- Standard round results last 10 seconds. Show permitted public answers and eliminations, and each player's private quest outcome, balance changes and notices. Do not leak others' private data. Preserve existing voice playback and ensure an announcement is not truncated by the phase transition; handle any timing conflict as a technical integration issue rather than changing the accepted default silently.
- LOCK ANSWER commits the answer but does not by itself end discussion. Players may still chat and purchase eligible abilities.
- Add a separate READY control. End the discussion early only when every eligible living participant has both locked an answer and indicated readiness. Otherwise continue until the configured deadline. Readiness is not a substitute for locking. Working default: readiness can be withdrawn before the server commits the transition; reset it every round. Do not bypass required event extensions, Second Chance or other resolution phases. Keep server-side checks authoritative and atomic; temporarily disconnected players still count unless formally removed.

## 10. Round resolution and technical invariants (working design)

This is the agreed quest-resolution direction with working settlement details; apply event precedence in Section 8:

1. Finalize event and AI lock before play; assign feasible private quests; allow briefing BLACKOUT.
2. Accept discussion answers and validated immediate ability purchases; extend the shared deadline once if OVERTIME is purchased.
3. Freeze normal submissions at the final discussion deadline or accepted all-locked/all-ready early finish, subject to event extensions. Evaluate preliminary elimination eligibility without revealing secrets.
4. Offer eligible SECOND CHANCE purchases simultaneously and privately; lock remaining answers and collect retry answers.
5. Resolve final answer snapshot, AI collision/protection, event conditions and mandatory quests. Apply the initial mandatory-quest protection in Section 7.9 and the event precedence in Section 8.
6. Calculate quest outcomes using the final answers; apply penalties and point manipulation in final answer-lock order against remaining balances as specified in Section 7.8. Enforce POINT VAULT, nonnegative balances and no duplicate rewards.
7. Credit eligible high-risk rewards, fixed quest rewards, transferred points and any outstanding departure compensation exactly once; issue private notices and reveal permitted public results.
8. Show standard results for 10 seconds, then count living players: zero = no winner; one = winner; two = Final Duel; three or more before round limit = next standard round; three or more at round limit = simultaneous mathematics finale. Revival cannot postpone an already-triggered finale.

### Server authority and private state

- Maintain server-authoritative match state, AI choice, points, purchases, quests, phase clocks and final scoring.
- Serialize or atomically validate simultaneous purchases and point transfers; handle stale/duplicate requests and reconnects.
- Do not leak AI answer, other players' selected answers or private data through shared socket state, history, spectator views, or debugging payloads.
- Preserve the category files and the existing event audio and animation.

## 11. Central configuration and admin controls

**Confirmed requirement:** centralize tunable values in proper configuration files and expand the admin panel to control probabilities and other balancing variables. Do not scatter magic numbers across gameplay logic.

Proposed file layout (adapt to existing project conventions): `backend/config/game-defaults.js`, `game-config.schema.js`, `game-config.service.js`, `ability-catalog.js`, `quest-catalog.js`, `event-catalog.js`. Existing persistent admin settings should be extended, not needlessly replaced. Catalogs supply stable IDs and mechanics; one canonical default for each variable; no duplicate independent client defaults.

| Configuration group | Default / editable fields |
| --- | --- |
| Match | 3 starting PT; unlimited storage; 11 ordinary rounds; 5% Epic Mode; 100% eligible event probability. |
| Timing | 6000ms spin, 15000ms briefing, 90000ms discussion, 30000ms overtime, 5000ms rescue decision, 15000ms rescue answers; 10000ms results; ready-based early finish enabled. |
| AI | Two high-risk answers, 25% each, +1 PT reward, minimum 5 options; no high-risk reward after successful ability purchase. |
| Abilities | All nine starting prices and enable flags as in Section 6; BLACKOUT initial 7, increment 1, no cooldown; shared OVERTIME maximum one. |
| Quests | Category weights 35/20/20/15/10, per-quest weights initially equal, individual enable flags, fixed rewards/penalties and configurable conditional amounts; departure compensation 1 PT. |
| Events | 24 active IDs, per-event enable flags and weights initially equal, timing/risk/cost modifiers, broker cap 3 PT, and other tunables in Section 8. |
| Difficulty | Eleven target answer-count ranges from Section 8.2. |
| Finale | Winning score 3, operators + − × ÷, 15s question timeout, 2s incorrect cooldown, 3s next-question countdown, editable operand ranges (Section 9). Epic: 5% match-start probability, original 15s answer window and original round cap. |

Admin dashboard sections: General, AI/difficulty, Abilities, Quests, Events, Timing, Finale/Epic. Keep existing authenticated admin authorization. Provide individual toggles and relative weights, category probability totals, cost/reward controls, default reset, JSON import/export and configuration revision history (working UI/architecture defaults). Persist overrides in PostgreSQL and snapshot validated effective configuration for every newly started match; ongoing matches retain their snapshot. Validate probability totals, nonnegative integers, feasible AI pools, event compatibility, at least one usable choice where required, and timing bounds. Reject invalid publications atomically. Do not expose private match data via configuration APIs. Keep production environment variables separate and unchanged.

## 11.1 Approved UI/UX — Command Center (B)

**Confirmed in revision 0.6:** Command Center B on desktop and mobile.

### Desktop arena

- Three-column Command Center: private quest and ability shop on the left; event information, category, answer grid, LOCK ANSWER and READY controls in the center; player roster and living chat on the right.
- Persistent match header with local player's balance, round progression, difficulty and authoritative countdown. Keep other players' points, abilities and quests out of public views except explicit event exceptions.
- Keep the existing NOPE dark navy panels, cyan and blue accents, robot mascot, bold headings, monospaced timers, holographic event spin and Electric Warp audio. Use violet for private quest information, gold for PT, red for threats and green for confirmed safe or successful states; include text labels rather than relying on color alone.
- Narrow desktop/tablet layouts compress sidebars before switching to the mobile presentation. Long answer names wrap without clipping or changing the meaning of a control.

### Mobile arena

- Command Center B uses a single-column arena, compact private quest strip with a details shortcut, active event panel, responsive two-column answer grid, separate LOCK ANSWER and READY controls and a direct shortcut to the ability shop.
- Bottom navigation: Arena, Quest, Abilities, Chat. Quest and shop open as dedicated mobile panels; Chat includes the player roster and private-message access. Maintain selection, lock state, unread messages and timer when changing tabs.
- Round timer and own PT balance remain accessible on every tab; use a compact persistent header in production. Use at least 44 CSS px touch targets, safe-area spacing, keyboard-aware chat/input layouts, full-width purchase dialogs on small screens, and no page-level horizontal scrolling. Test 320px and 390px widths as well as landscape, tablets and desktop. Preserve keyboard access, focus management, reduced-motion support and readable labels.

### Screens and interaction requirements

| Screen | Approved design direction |
| --- | --- |
| Homepage and lobby | Retain NOPE identity and existing match entry flow; no ability purchases outside a match. |
| Event selection | Preserve the existing synchronized six-second holographic animation and audio. |
| Briefing | Event details, private quest, category/risk information where permitted, 15-second timer and BLACKOUT purchase. |
| Discussion | Command Center B; answer selection, permanent lock, readiness, private ability purchases and scoped chat. |
| Second Chance | Private offer and retry with clear cost, deadline and eligibility. |
| Results | Public permitted answers and survival outcomes, private quest result, PT ledger and manipulation notices. |
| Eliminated view | Spectator status and isolated eliminated-player public/private chat; no living private information. |
| Mathematics finale | Shared question, public scores, countdown, numerical input; no ordinary chat, quests or abilities. |
| Epic Mode | Preserve original A/B gameplay and presentation, with approved finale transition. |
| Winner/no-winner | Distinct final outcome, existing navigation back to home or lobby. |
| Admin | Responsive dashboard, validated configurable values, weights, toggles, history, reset and import/export as specified in Section 11. |

The arena renders server-authoritative deadlines, balances, eligibility, and scores. It handles BLACKOUT, event modifiers, rescue, overtime, insufficient PT, pending and rejected actions, and reconnect. The server delivers private content only to authorized recipients. The layout supports large answer pools, long labels, and mobile keyboards.

## 12. Open decisions and next steps

### Clarifications before quest design — resolved in revision 0.2

- BLACKOUT cancels all quests, including the purchaser's, and disables all other players' abilities. Only the purchaser retains ability access. The purchaser forfeits the high-risk reward; other players remain eligible.
- BLACKOUT's price increases globally within the match and resets to 7 PT in a new match.
- Eliminated players have their own public and private chat, isolated from living players. This applies during OVERTIME too.

### To finalize in the next design phases

- Playtest the selected quest catalogue and economy; confirm the working interpretation of rewards for eliminated quest owners if necessary.
- Event catalogue and primary precedence are now recorded in Section 8. Playtest the proposed eligibility rules and extension edge cases.
- Epic Mode, arithmetic finale, 10-second standard results, and all-locked/all-ready early finish accepted in revision 0.5. Verify working defaults for Epic cap, arithmetic ranges, reconnect and latency handling during implementation planning.
- UI/UX direction approved: Command Center B for desktop and mobile (Section 11.1). Verify production responsiveness and interactions during implementation and testing.
- Playtest economy: SAFE ZONE costs 1 PT, SECOND CHANCE and AI SHIELD both 3 PT, QUEST REROLL 4 PT and unlimited stored points. These are confirmed design prices, not a claim that balance has been empirically tested. Watch for repeated protection or quest farming that stalls matches.

## 13. Decision history (latest overrides earlier)

| Item | Final/latest direction |
| --- | --- |
| Starting points / cap | 3 PT / unlimited; supersedes earlier 0 PT / 10 PT cap proposal. |
| Ability purchase limit | Unlimited across different purchases, with per-ability eligibility. |
| High-risk reward | No reward for anyone who successfully uses an ability; quest reward remains available. |
| Quest privacy | Always private, including after results; private victim notices for manipulation. |
| Standard human collisions | No default elimination. |
| Answer mode | SELECT only, superseding retain-admin-switch proposal. |
| All eliminated | No winner, superseding replay proposal. |
| Round timers | 15-second briefing, 90-second discussion; 6-second existing spin. |
| SECOND CHANCE | 3 PT, superseding 5 PT. |
| SAFE ZONE | 1 PT, superseding 2 PT. |
| QUEST REROLL | 4 PT; may change quest type; supersedes same-type restriction. |
| THE SPY | 3 PT, yes/no check of a selected player and answer, not full-answer reveal. |
| BLACKOUT | Starts 7 PT, +1 globally per successful purchase within the match; no cooldown; cancels every quest, disables all non-buyer abilities; only non-buyers remain eligible for high-risk reward. |
| Chat separation | Living and eliminated players each have separate public and private chat; no cross-group messaging. |
| OVERTIME | 2 PT; one shared +30-second extension per round, unlocked players may change answers; manual locks remain binding. |
| Epic Mode | Original A/B majority mode at 5% per match; exactly two survivors enter math finale. |
| Endgame | One survivor wins immediately; exactly two or all survivors at round 11 enter simultaneous first-to-three arithmetic finale. |
| Quest catalogue | 39 quests; Q14 removed; Q06 both survive; Q24 steals half rounded up. |
| Quest assignment | 35/20/20/15/10 category weights; equal eligible template probability and repetition safeguards as delegated choices. |
| Quest penalties | Fixed +3/+4 rewards: −1 on failure; fixed +5: −2; variable transfers: none. |
| Point theft priority | Earlier final answer lock first, sequential deduction of remaining balance. |
| Same-round elimination | Valid theft target; earned points for eliminated owners interpreted as allowed unless explicitly survival-dependent (working interpretation). |
| Quest rescue | Protect initially fulfilled survival quests from other players' retry changes; final answers for reward quests. |
| Target leaves | Cancel related quests and privately compensate each affected quest owner +1 PT, once. |
| Events | 24 active events; THE GAMBLER retired, seven new events selected; revival preserves exact balance. |
| SAFE ZONE | Revealed answer safe from AI and killer word. |
| Lock button | Irreversible manual lock except paid SECOND CHANCE; automatic lock at final answer deadline. |
| Admin configuration | Central defaults and catalogs, persistent validated admin overrides and per-match snapshots. |
| Difficulty | Adopted 11-round schedule in Section 8.2. |
| Maximum rounds | 11; all survivors compete simultaneously if two or more remain at limit. |
| Mathematics finale | Same question for all, first to 3 correct, typed integer answers, 15s timeout, 2s incorrect cooldown, 3s next-question countdown; no chat/abilities/quests/events. |
| Results | 10 seconds per ordinary round. |
| Early finish | Separate READY control; all living players must lock and ready before early transition. |
| UI/UX | Command Center B on desktop and mobile; no additional UI changes requested. |

## 14. Architecture and data safeguards

NOPE uses Node ESM, Socket.IO, Next.js, and Prisma/PostgreSQL. The standard game uses one engine. Epic Mode remains a separate variant. The game retains its authentication, room entry, category and voice assets, and visual identity.

### 14.1 Engine, configuration, and presentation

- Configuration uses centralized catalogs, validated and versioned admin overrides, and immutable per-match snapshots. The standard game uses SELECT. Event and quest IDs stay stable, and retired events are excluded from selection. Event text and visuals remain available when a recording is missing.
- The standard engine owns phase transitions, clocks, category feasibility, weighted AI selection before play, answer locks, readiness, private quest assignment, chat isolation, finalization, and reconnect. Public and per-player private state use separate projections.
- The round engine resolves ability purchases, quests, and events deterministically using the defined lock priority, rescue windows, compatibility checks, and cancellation rules. The mathematics finale and Epic retain their own rules.
- Command Center B uses server actions and deadlines. Its responsive panels support keyboard access, reduced motion, and existing event audio and animation.

### 14.2 Security and consistency

Use one server-side serialized mutation path per match (or equivalent atomic state transitions). Validate identity, membership, phase, round/question ID, deadline, allowed target and affordability before any mutation. Deduplicate retries and ensure one settlement/score/purchase per accepted action; server lock sequence is authoritative. Use integer PT with safe arithmetic, no gameplay balance cap, no negative balance. Keep AI answer and private balances, quests, purchased abilities, spy results, PMs and point notices out of public broadcasts, spectator responses, replay/history and logs exposed to users. Explicit event disclosures are the only exceptions. Authorize each reconnect snapshot and private recipient on server; remove stale audience access when eliminated/revived. Preserve server auth and existing admin verification, enforce payload/rate limits and avoid HTML injection. Do not assume hidden UI is security.

### 14.3 Data and migrations

Forward migrations preserve existing PostgreSQL records and deployed migration history. Rehearse migrations against a verified disposable NOPE database. Back up and verify the target database before applying production migrations. Keep production configuration and secrets separate from source.
