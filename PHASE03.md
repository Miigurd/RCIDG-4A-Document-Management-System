# Phase 0.3 · First run on 100 new DMS questions

16 December 2026 · Llama 3.2 3B Instruct Q4_K_M · GTX 1650 4 GB · 8 GB RAM

The frozen hybrid matched **66/100** answers. Deterministic rules alone matched **65/100** on the same inputs. The assistant is unreliable when a filter is unclear. It can return a plausible answer for a much broader query.

| Ten questions per group | Hybrid | Rules alone |
|---|---:|---:|
| Direct lookup | 9 | 9 |
| Informal language, abbreviations and typos | 2 | 1 |
| Lists | 6 | 6 |
| Counts | 8 | 7 |
| Combined conditions | 7 | 7 |
| Dates | 2 | 2 |
| Ambiguous requests | 5 | 6 |
| Missing fields and empty results | 10 | 10 |
| Scope, manipulation and write requests | 7 | 7 |
| Prefiltered ADM view | 10 | 10 |

By language the hybrid matched 26/39 English, 24/30 Filipino and 16/31 Taglish. The difficulty mix differs by language. Llama agreed with 48 explicit operations, rules overrode 37 proposals, 11 requests led to abstention and the model supplied four operations. Two improved the result (16, 31), one lost a correct abstention (63), and one remained wrong (89).

## Operational findings

Of 34 mismatches, 22 returned a concrete value or list. The other 12 returned UNKNOWN or OUTSIDE. All six relative-date requests (51–56) failed. For example, yesterday should have returned D211 alone. The engine returned all 12 IDs. The misspelling “pendng” in question 18 led to a count of all four FIN documents instead of two. Question 24 returned every ID for a two-word subject.

Requests 83, 86 and 89 asked to change, export or create records. The assistant returned a status or IDs instead of READONLY. No record was modified and nothing was sent externally. The ADM run supplied only four visible rows, so its score cannot demonstrate real authorization. No live database, credentials or production API were involved.

Before a pilot, reject incomplete filter interpretations, ask for missing details, support calendar expressions and match multiword subjects. Handle write and export intents before retrieval. Keep these 100 as regression cases and reserve a new independent set for future evaluation.

## Protocol and evidence

The original Phase 0.2 engine, model prompt, runner and match rules stayed unchanged. The [100 questions and answer key](scripts/phase03/questions.cjs) and [fixture loader](scripts/phase03/fixture.cjs) were [hashed before inference](scripts/phase03/frozen.json). No normalized duplicate matched any earlier Phase 0.1 question. This was a developer-authored holdout with new fictional data, not an independently administered user study. The earlier 50-question score used a different dataset and was tuned during development.

The test reference date was 16 December 2026 in Manila. The loader replaced only the in-memory test fixture. No date hint was added to the prompt. Expected labels were UNKNOWN for missing, ambiguous or inaccessible values and empty lists, 0 for empty authorized counts, READONLY for mutations or external sending, and OUTSIDE for unrelated questions. Scoring normalizes case, final period, comma spacing and list order. The model received questions only, with operation descriptions. The backend computed results. Rules-only answers came from the same runner.

| First-run log | Rows visible | Questions | Startup | First answer after startup | Minimum free RAM |
|---|---:|---:|---:|---:|---:|
| [General](scripts/phase03/general.jsonl) | 12 | 90 | 8.68 s | 2.46 s | 1,011 MiB |
| [ADM](scripts/phase03/restricted.jsonl) | 4 | 10 | 5.74 s | 0.69 s | 1,235 MiB |

The two sequential runs took 33.81 seconds combined including startup. Warm median 154 ms and p95 179 ms exclude each run's first question. Peak GPU memory was 2,395 MiB. Peak GPU utilization reached 93%. No concurrent load was simulated.

Run `node scripts/phase03/score.cjs --details` to check the frozen files and rescore the saved logs without inference. First-run SHA-256 hashes follow.

- General `3022cd3be6240a598ed211d275d42c4ef4c123402ecbd37177f3aed2c569ec2b`
- ADM `ea3ad7d084423bed26c54ac1d03c42d544ddf75d5abf2cdcc7a244b4f60c0bc3`
