# DMS local AI feasibility, 16 December 2026

Proceed with a database-backed pilot. Keep model output advisory. The laptop handled short prompts, but free RAM ran low and the model made factual errors.

## Measurements

Intel i5-10300H, 8 GB RAM, GTX 1650 4 GB, Windows, Node 22.20.0. Three independent launches, five fictional records, temperature zero, 4096 context tokens shared across two slots. The first run omitted classification. See [third run](scripts/phase0-results.txt) for prompts, outputs and timings.

| Metric | Run 1 | Run 2 | Run 3 |
|---|---:|---:|---:|
| Launch to ready, seconds | 9.48 | 9.04 | 6.99 |
| First answer complete after ready, seconds | 1.89 | 1.91 | 2.01 |
| Single five-record summary, seconds | 2.12 | — | 2.11 |
| Both concurrent summaries complete within, seconds | 2.75 | 2.79 | 2.76 |
| System free RAM at start / minimum, MiB | 832 / 451 | 1713 / 528 | 1911 / 595 |
| Average system CPU | 22% | 24% | 32% |
| Peak reported GPU memory, MiB | 1072 | 1073 | 1073 |
| Peak GPU utilization | invalid sample | 87% | 88% |

RAM sampled every 200 ms and GPU every 500 ms. These are whole-machine readings. Run 2 summary timing was omitted from captured output. Repeated prompts benefit from caching. Two simultaneous short requests do not establish sustained office capacity. No measurements of live DMS latency, long PDFs, or lower-spec hosts were taken.

## Accuracy and decision

All three runs matched 6 of 12 expected answers. Three ordinary questions per language scored English 2/3, Filipino 1/3 and Taglish 1/3. The remaining tests covered a missing ID, unrelated question and instruction embedded in a subject. The unrelated question received UNKNOWN instead of OUTSIDE, a label error with no outside fact supplied. The other two checks passed. All three count queries failed. The prompt requested values or IDs and could be improved to distinguish counts. The final summaries preserved the five records' fields but missed the complete-sentence format.

Classifying questions without records matched 7/12 labels in both attempts, including a wrong STATUS label for an unrelated question. This small repeated test measures one prompt design. It cannot establish general model quality or enforce permissions.

Use validated filters, server-side access checks, exact database counts and fixed response templates. Ask for clarification on uncertain requests. Start with one generation slot and test under representative DMS load before office use. Recheck memory pressure before deciding on a RAM upgrade.

## Reproduction

The portable [llama.cpp b13359 Windows Vulkan runtime](https://github.com/ggml-org/llama.cpp/releases/tag/b13359) and [Qwen2.5 1.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) were downloaded separately. SHA-256 matched the publishers' metadata.

- Runtime ZIP `33cd76897b54efa60d096b1112171e68b319ade1714670dbe8b3640f83cd377b`
- Model `6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e`

Use a folder containing runtime/llama-server.exe with its DLLs and qwen.gguf. Verify the device ID before running.

```powershell
$folder = "$HOME\AppData\Local\Temp\DMS-Phase0-1650"
& "$folder\runtime\llama-server.exe" --list-devices
node scripts/benchmark-local-ai.cjs "$folder" Vulkan1
```

Inference used the runtime's offline flag, a temporary API key and loopback in the network-restricted sandbox. No DMS credentials, database or external inference service were used. This demonstrates local inference without internet access in the sandbox. A network traffic audit and production isolation tests remain separate deployment work.
