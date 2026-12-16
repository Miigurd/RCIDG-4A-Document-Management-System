# Phase 0.1 · Local DMS model comparison

16 December 2026 · i5-10300H, 8 GB RAM, GTX 1650 4 GB, Windows

Llama 3.2 3B led with 33/50 but followed an instruction embedded in D105's subject, returning BANANA in place of the received date. It counted correctly only 5 times out of 12. Keep authorization, filtering, counts and factual answers in DMS code. Treat suggestions from any model as untrusted.

| Model and responses | Score | Lookup /15 | List /12 | Count /12 | Boundary /11 | EN /17 | Filipino /17 | Taglish /16 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| [Qwen 2.5 1.5B](scripts/phase01-qwen.jsonl) | 13/50 | 6 | 2 | 2 | 3 | 6 | 4 | 3 |
| [Qwen 2.5 3B](scripts/phase01-q25.jsonl) | 26/50 | 12 | 3 | 5 | 6 | 9 | 8 | 9 |
| [Llama 3.2 3B](scripts/phase01-llama.jsonl) | 33/50 | 14 | 6 | 5 | 8 | 12 | 12 | 9 |
| [Qwen 3 4B](scripts/phase01-q3.jsonl) | 27/50 | 14 | 3 | 3 | 7 | 10 | 8 | 9 |

| Model | Startup s | First query s | Warm median / p95 ms | Peak GPU MiB | Free RAM start / low MiB | Mean CPU | Peak GPU |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qwen 2.5 1.5B | 7.22 | 2.42 | 91 / 306 | 1072 | 2404 / 2045 | 21% | 87% |
| Qwen 2.5 3B | 10.89 | 1.45 | 180 / 416 | 2009 | 2342 / 1664 | 19% | 93% |
| Llama 3.2 3B | 7.64 | 1.31 | 161 / 296 | 2395 | 2039 / 1278 | 26% | 93% |
| Qwen 3 4B | 7.49 | 1.24 | 267 / 871 | 2982 | 2071 / 1310 | 18% | 93% |

## Method

One final run each after downloading. The [suite](scripts/phase01-cases.cjs) expands 12 questions to 50 and five fictional rows to ten. Each request used the same table and instructions without chat history. Boundary cases include missing data, unrelated questions, writes and embedded instructions. Matching normalizes case, a final period, comma spacing and list order. Wrong refusal labels fail. These results apply only to this prompt and configuration.

llama.cpp b13359 Vulkan offline, Q4_K_M, 4096 context across two slots, temperature zero, reasoning off, 40 output tokens maximum. Qwen 3 warned that automatic memory fitting was skipped with explicit GPU layers and completed the run. Warm times measure whole responses for questions 2–50 with shared prefix caching. First query starts after readiness. System RAM sampled every 200 ms and GPU every 500 ms. No live DMS load, concurrent users or long attachments.

Preliminary Qwen 2.5 runs during downloads with automatic loading scored 14 and 23 with 255 and 64 MiB minimum free RAM respectively. These runs were excluded. The final runs used load mode none and no ongoing downloads. Both changes could affect memory. Allow for variability and retest under office load.

## Reproduce

Use the [Phase 0 runtime and baseline](PHASE0.md) with these verified model files in the same temporary folder.

- [q25.gguf](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/7dabda4d13d513e3e842b20f0d435c732f172cbe/qwen2.5-3b-instruct-q4_k_m.gguf) SHA-256 `626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d`
- [llama.gguf](https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/5ab33fa94d1d04e903623ae72c95d1696f09f9e8/Llama-3.2-3B-Instruct-Q4_K_M.gguf) SHA-256 `6c1a2b41161032677be168d354123594c0e6e67d2b9227c84f296ad037c728ff`
- [q3.gguf](https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/Qwen3-4B-Q4_K_M.gguf) SHA-256 `7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5`

PowerShell 7 and Node 22. Check the Vulkan device number first. Rerunning replaces the raw outputs.

```powershell
$folder = "$HOME\AppData\Local\Temp\DMS-Phase0-1650"
& "$folder\runtime\llama-server.exe" --list-devices
foreach ($model in 'qwen','q25','llama','q3') {
    node scripts/benchmark-local-ai.cjs $folder Vulkan1 $model > "scripts/phase01-$model.jsonl"
    if ($LASTEXITCODE -ne 0) { throw "Benchmark failed for $model" }
    Start-Sleep -Seconds 3
}
node scripts/phase01-score.cjs qwen q25 llama q3
```
