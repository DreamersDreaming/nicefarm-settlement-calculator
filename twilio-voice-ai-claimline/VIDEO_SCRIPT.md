# ClaimLine — demo video script (under 3:00)

**Devpost guidance baked in:** show a live call working in the first 10–15 seconds, cut setup and dead air, keep the team story for the text description.

**Recording options**
- **Preferred (once the Twilio number is attached):** screen-record the console + a phone on speaker (or a softphone) dialing the Twilio number. Show the real phone call audio and the `/api/session/{id}` transcript pane.
- **If the number is not attached yet:** record the GitHub Pages demo in Chrome (mic → Web Speech API) side by side with the terminal running the server (`python3 -m claimline.server` + `tools/simulate_twilio_call.py`) and keep the on-screen label **“demo engine — Twilio number pending”** honest. Never imply a phone call happened if it didn’t.

**Length:** 2:40 target · 1920×1080 · English narration + on-screen captions · no copyrighted music.

| Time | Shot | Narration / on-screen text |
| --- | --- | --- |
| 0:00–0:12 | **Cold open: live call already ringing.** Phone answering. Caller: “Hi — we received 6 kilos less than invoiced on order NF-1042.” Sori: “Got it — order NF-1042: 240 kilos of strawberry, Special grade, from Hana Fresh Market. How many kilos short was the delivery?” | On-screen: **ClaimLine — after-hours settlement desk, answered.** Narration: “This is a real call to NiceFarm’s settlement line. Nobody is holding a phone.” |
| 0:12–0:35 | Caller: “We received 6 kilos less than invoiced.” Sori reads back the math: “6 kilos on this 240 kilo order is 2.5 percent, above the 1.5 percent weighing tolerance. At 16,000 won per kilo, that’s a 96,000 won credit. Your net settlement goes from 3,532,800 to 3,436,800 won. Shall I file this claim? Say yes, or press 1.” Cut to the **Live claim ticket** panel: order ledger, computation, AUTO-APPROVE badge. | Narration: “Sori doesn’t guess. It looks up the order, checks the weighing tolerance, and computes the credit from the ledger before it offers to file anything.” |
| 0:35–0:50 | Caller: “Yes, please file it.” Sori: “Filed. Your claim reference is CLM-0001. The 96,000 won credit will be applied to the settlement on January 6, 2027. Thanks for calling NiceFarm.” Ticket card turns green with **CLM-0001 · approved**. | On-screen: **CLM-0001 · approved · ₩96,000 credit** |
| 0:50–1:15 | **Second call: above the limit.** Caller: “I need to file a claim for NF-1042… we’re short 12 kilos.” Sori: “12 kilos at 16,000 won per kilo is a 192,000 won credit — that’s above my 150,000 won approval limit, so I’ll file it for senior review. A settlement lead will call you back within one business day.” Caller: “Yes.” Sori: “Filed for senior review. Your reference is CLM-0002…” | Narration: “Its authority is a policy in code: up to 150,000 won it files on the call; above that it opens a senior-review ticket with a callback promise.” |
| 1:15–1:35 | **Grade mismatch on the full order** (NF-1045) — caller: “It arrived as grade A.” Sori: “Grade A instead of Special is 600 won per kilo less. Over the full 120 kilos, that’s a 72,000 won credit…”. Confirm → filed. | On-screen caption: **grade price table × affected kg — deterministic** |
| 1:35–1:55 | **Barge-in correction.** Caller starts on damaged boxes (“Two boxes were damaged…”), Sori reads back ₩70,000 — the caller interrupts: “Actually, hold on — it’s short weight, 8 kilos.” Sori aborts mid-sentence and recomputes: “Short weight, then — 8 kilos on this 300 kilo order is 2.67 percent… that’s a 28,000 won credit.” | Narration: “Callers change their minds. An interrupt cancels the speech, not the state — Sori recalculates and reads the new number.” |
| 1:55–2:10 | **Keypad + settlement status.** Caller presses 2, then 1-0-4-2. Sori: “Order NF-1042: 240 kilos at 16,000 won per kilo is 3,840,000 won. After the 8 percent commission of 307,200 won, the net settlement is 3,532,800 won, scheduled for January 6, 2027.” | On-screen: **DTMF keypad · status in one turn** |
| 2:10–2:25 | **Guardrail moments (quick cuts):** “Can I talk to a real person?” → callback ticket. “Someone got sick…” → “Food safety reports need a person right away…” with no money computed. “Uhh, blorp.” → “Sorry, I didn’t catch that. I can check a settlement or file a delivery claim — what do you need?” | Narration: “Food safety, a person, or an unclear caller — each has a defined path, and none of them invents a figure.” |
| 2:25–2:40 | **Architecture card** (use the diagram in ARCHITECTURE.md): phone → Twilio number → `<Connect><ConversationRelay>` → WebSocket `/ws` → Sori engine → ledger. Split screen with the **Tool trace**: nlu → lookup_order → compute_claim → policy_check → file_ticket. End card: repo URL, live demo URL, “Track 1 · NiceFarm”. | Narration: “Twilio Conversation Relay handles the voice: speech recognition, text-to-speech and turn-taking. ClaimLine owns the conversation, the ledger math and the policy. The same engine — Python on the server, JavaScript in the browser demo — passes 17 golden scenarios byte-for-byte.” |

**Closing on-screen card**
- ClaimLine — NiceFarm Voice Claim Desk
- github.com/DreamersDreaming/nicefarm-settlement-calculator/tree/main/twilio-voice-ai-claimline
- Live demo: dreamersdreaming.github.io/nicefarm-settlement-calculator/twilio-voice-ai-claimline/
- Track 1 · Twilio Voice AI Hackathon · MIT

**Recording checklist**
- [ ] First 10–15 seconds show a call actually answering (no logo intro before it).
- [ ] Under 3:00 (target 2:40); no dead air or loading screens.
- [ ] Captions on screen for every key number (₩96,000 / ₩192,000 / ₩72,000 / ₩28,000 / ₩3,532,800 / CLM-0001).
- [ ] If recorded on the browser demo instead of a phone, on-screen label says **“demo engine — Twilio number pending”**.
- [ ] No third-party trademarks or music.
