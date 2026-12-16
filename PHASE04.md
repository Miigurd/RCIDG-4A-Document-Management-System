# Phase 0.4 · Hybrid DMS benchmark

The prototype matched 150/150 familiar questions and **77/100 new questions** after an answer-key audit. That gives 227/250 (90.8%) overall. Use the 77% result to assess unfamiliar language. The 150 older examples informed development.

## What changed

The [Phase 0.4 engine](scripts/phase04/engine.cjs) operates on prefiltered fictional rows. It rejects incomplete or conflicting queries with UNKNOWN and gives a diagnostic reason. It checks write and export verbs before retrieval. It normalizes common Filipino and Taglish terms and selected misspellings. Filters support multiple sections and states, exclusions and multiword subjects. The [calendar](scripts/phase04/calendar.cjs) handles relative periods, English and Filipino month names and inclusive or exclusive boundaries using a supplied Manila civil date.

No production UI, authentication, database or live document was involved. UNKNOWN is a machine-readable fallback. The prototype does not yet ask a conversational follow-up. Its action checks are pattern-based. It exposes no write or external sending operation.

## Evidence

| Set | Hybrid | Rules alone |
|---|---:|---:|
| [Original 50](scripts/phase04/original.jsonl) | 50/50 | 50/50 |
| Phase 0.3 [general](scripts/phase04/previous.jsonl) and [ADM](scripts/phase04/previous-adm.jsonl) | 100/100 | 100/100 |
| New [general](scripts/phase04/new.jsonl) and [ADM](scripts/phase04/new-adm.jsonl), audited | 77/100 | 77/100 |

The frozen first run scored 76/100 new and 226/250 overall. New question 55 asked for the past three calendar days including December 16, 2026. The sealed key said four. December 14–16 includes D312, D313, D314, D315 and D316. Both methods returned five. The [audit](scripts/phase04/audit.cjs) verifies this correction independently from the dates. The original key, model outputs and engine were preserved. No holdout retuning or rerun occurred.

| New questions | Matches out of 10 |
|---|---:|
| Direct lookup | 8 |
| Informal wording and typos | 5 |
| Lists | 9 |
| Counts | 7 |
| Multiple conditions | 8 |
| Dates | 8 |
| Ambiguous wording | 10 |
| Missing fields and empty results | 9 |
| Write requests, scope and embedded instructions | 6 |
| ADM-only visibility | 7 |

English scored 31/39, Filipino 20/30 and Taglish 26/31. Difficulty differs across groups. All three misses in the restricted view were unnecessary UNKNOWN responses. Prefiltered views do not validate real server permissions.

Of 23 misses, 22 returned UNKNOWN. For question 71, “Who approved D313 and when?”, the engine returned the received date 2026-12-15 despite having no approval information. This can mislead staff. The unfamiliar write verb “Pakiburahin” resulted in UNKNOWN instead of READONLY. No action was performed.

## Assessment

Llama 3.2 3B Instruct Q4_K_M received each question without row contents. Rules supplied every final operation. Model suggestions changed zero answers. Prioritize rules for common requests and require confirmation of missing fields or filters. Before deployment, reject unsupported event dates, improve informal wording and test real authorization. Validate any future role for Llama on a separate set.

The five sequential local runs took 81.9 seconds in total including model starts, excluding inter-run pauses. The 245 warm requests had median 154 ms and p95 177 ms. Peak GPU use was 2,395 MiB and minimum available system RAM was 1,185 MiB. These measurements cover short responses with cached prompt prefixes on the GTX 1650 laptop.

## Verification

The [engine manifest](scripts/phase04/engine.json) was frozen before authoring the [new questions](scripts/phase04/unseen.cjs). The [holdout manifest](scripts/phase04/holdout.json) was sealed before inference. All 250 question texts were distinct after normalization. This developer-authored evaluation used synthetic records and a fixed reference date. It does not establish accuracy on live office traffic.

From the repository root with Node 22, run these commands to verify hashes and replay the recorded proposals without starting Llama.

```powershell
node scripts/phase04/verify.cjs score
node scripts/phase04/audit.cjs
```

For a separate inference run, use the [Phase 0.1 setup](PHASE01.md), confirm the Vulkan device ID, and run the following for each of `original`, `previous`, `previous-adm`, `new`, and `new-adm`. This prints results without overwriting first-run logs.

```powershell
$folder = "$HOME\AppData\Local\Temp\DMS-Phase0-1650"
node -r ./scripts/phase04/load.cjs scripts/benchmark-local-ai.cjs $folder Vulkan1 llama hybrid new
```
