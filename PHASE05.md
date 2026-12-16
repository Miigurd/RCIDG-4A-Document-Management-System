# Phase 0.5 · DMS assistant with AI disabled

The standalone Node.js prototype answered **87/100 new questions correctly** on its first run. It matched all 250 earlier questions. One factual error and 12 fallback or refusal mismatches put it below the goal of 90% on unfamiliar requests with no wrong values.

| Evaluation | Earlier questions | New questions | Combined | Wrong factual values |
|---|---:|---:|---:|---:|
| Frozen first run | 250/250 | 87/100 | 337/350 (96.3%) | 1 |
| After the date safeguard | 250/250 | 89/100 | 339/350 (96.9%) | 0 |

The second row reuses known questions. Only the first row measures performance before reviewing the new cases.

## First-run results

| Group | Correct out of 10 |
|---|---:|
| Lookups | 9 |
| Informal language and spelling | 8 |
| Lists | 8 |
| Counts | 8 |
| Combined filters | 10 |
| Dates | 8 |
| Ambiguous questions | 9 |
| Missing fields and empty results | 8 |
| Restricted actions and unrelated requests | 10 |
| ADM-only access | 9 |

English scored 31/39, Filipino 27/30 and Taglish 29/31. The question mix differs by language. The new restricted-view miss was a request for a valid list. The assistant asked for clarification. No unauthorized data was observed in these synthetic tests.

Question 71 asked who authorized D408 and when. The original parser returned the receipt date. The [revised entry point](scripts/phase05/assistant.cjs) now requires a receipt cue or a confirmed follow-up. It also treats question 78 about the time of an earlier edit as an unavailable field. The remaining 11 mismatches include unfamiliar wording, multiple exclusions, disjoint dates and a wrong fallback label.

## Implementation and limits

- The [language parser](scripts/phase05/language.cjs) recognizes read-only boundaries, unsupported fields, informal Filipino, Taglish and common spelling variations.
- The [query engine](scripts/phase05/engine.cjs) applies all section restrictions before matching. It checks access again on follow-ups and supports combined filters, exclusions and [calendar ranges](scripts/phase05/calendar.cjs).
- The assistant returns a machine-readable answer and a user-facing message. For instance, a missing year can be supplied on the next turn. The caller must keep the returned next state per session, supply current authorized sections on each request and discard stale context. No write or external sending operations exist.
- No model, inference server, GPU API, remote service or real DMS data was used. This prototype is separate from the live DMS. Production identity checks, real control-number formats, database latency and concurrent users remain untested.

## Method and reproducibility

The [engine manifest](scripts/phase05/frozen.json) predates the [100 new questions](scripts/phase05/fresh.cjs). The [sealed answer key](scripts/phase05/sealed.json) was recorded before evaluation. All 350 questions were distinct after case and punctuation normalization. The earlier set includes the documented Phase 0.4 correction for question 55. Synthetic tables contained 10 to 20 records. The reference date was December 16, 2026 in Manila. The test author knew the design. This is an internal evaluation.

The [original results](scripts/phase05/first.json) record 42.57 ms for the 350-question scoring loop, median 0.075 ms per query, p95 0.269 ms and 46.3 MiB peak Node process memory. Timing excludes startup, loading data, disk output and any UI or database. The score compares values, ID sets and fallback labels, not conversational quality. Missing or inaccessible results and clarification requests share the UNKNOWN label. Separate checks exercise follow-up behavior.

The [original runner](scripts/phase05/benchmark.frozen.txt) is preserved. The verifier now handles optional properties omitted by JSON serialization. Run from the repository root with Node 22.

```powershell
node --permission --allow-fs-read=./scripts scripts/phase05/benchmark.cjs check
node --permission --allow-fs-read=./scripts scripts/phase05/checks.cjs
node --permission --allow-fs-read=./scripts scripts/phase05/replay.cjs
```
