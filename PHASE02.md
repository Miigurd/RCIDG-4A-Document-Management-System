# Phase 0.2 · Llama 3.2 3B with local DMS query rules

Use rules first for routine queries. The rules produced every final answer on this familiar set. Test unseen phrasing before deciding where model inference adds value.

| Method | Lookups | Lists | Counts | Boundaries | Total |
|---|---:|---:|---:|---:|---:|
| [Phase 0.1 direct answers](scripts/phase01-llama.jsonl) | 14 | 6 | 5 | 8 | 33/50 |
| Model operation with backend filters, replay | 9 | 12 | 5 | 6 | 32/50 |
| Rules alone, replay | 15 | 12 | 12 | 11 | 50/50 |
| [Final hybrid run](scripts/phase02-llama.jsonl) | 15 | 12 | 12 | 11 | 50/50 |

The [original questions, ten synthetic records and expected answers](scripts/phase01-cases.cjs) were unchanged. The model received the question and operation descriptions only. The [prototype](scripts/phase02-hybrid.cjs) parsed explicit cues, applied filters to in-memory rows and returned fixed-format results. It received no expected answers or category labels. The scorer checked normalized values and list membership using the original rules. Llama agreed with 30 operations. Explicit rules overrode 20 proposals. No model proposal changed a rules-only answer. The 32/50 diagnostic replays the model's operation choice with compatible filters and no rule corrections. It measures resulting answers, not classification accuracy.

The [initial run](scripts/phase02-initial.jsonl) scored 49/50. Correcting recognition of Filipino “dokumento” resolved the total count question. The full rerun matched 17/17 English, 17/17 Filipino and 16/16 Taglish. D105 returned the correct date because row text never entered the model prompt. This is a known benchmark used during development. It cannot estimate accuracy on unseen questions.

After timing, additional checks exposed dropped filters for an unknown section and a month without a year. Added guards for those forms and replayed all 50 model outputs unchanged. Ten supplemental assertions cover modified rows, prefiltered views, invalid operations and missing filters. Other unsupported wording may still silently broaden results. Production would require explicit filter validation, real session and section controls, clarification for ambiguous questions and independent tests.

## Local measurements

Same Phase 0.1 hardware and runtime. One sequential timed rerun, 8.44 s startup, 2.40 s first complete response, 150 ms median and 168 ms p95 for the remaining 49. Total 19.37 s including startup. Peak GPU memory 2,395 MiB, minimum free system RAM 1,272 MiB, average system CPU 32%, peak GPU utilization 92%. Repeated prompts benefit from caching. No live DMS data, real authorization or concurrent load was tested.

## Reproduce

Use the [Phase 0.1 setup](PHASE01.md). The first command below verifies existing logs without launching the model. The following commands rerun inference and replace the final log.

```powershell
node scripts/phase02-score.cjs
$folder = "$HOME\AppData\Local\Temp\DMS-Phase0-1650"
node scripts/benchmark-local-ai.cjs $folder Vulkan1 llama hybrid > scripts/phase02-llama.jsonl
node scripts/phase02-score.cjs
```
