# Agnes models: prices, limits and what was probed

Checked 2026-12-29 against the [Agnes docs](https://wiki.agnes-ai.com/llms.txt) and live calls with the
project key. Prices are list prices per the docs; several models are at a $0 trial price today, so a
bill can only come in under what the budget guard (`AgnesBudget`) counts. Prices live in code in one
place, `src/main/java/dev/litreview/service/AgnesBudget.java`; change them there and here together.

## Models the key can reach

`GET /v1/models` returns: `agnes-3.0-pro`, `agnes-3.0-flash`, `agnes-2.5-pro`, `agnes-2.5-flash`,
`agnes-sys1-1.0`, `agnes-image-2.0-flash`, `agnes-image-2.1-flash`, `agnes-image-2.5-flash`,
`agnes-video-2.5`, `agnes-video-2.5-flash`, `agnes-video-3.0-preview`.

| Chat model | Context / max out | $ per M: input / cached / output | Used for |
|---|---|---|---|
| `agnes-3.0-pro` | 1M / 256K | 0.10 / 0.01 / 0.30 (x0.7 off-peak to 31 Dec 2026) | long reasoning: notes runs, dossier, report, verdict, gaps, benchmark judge and Stage B |
| `agnes-3.0-flash` | 512K / 65,536 | 0.05 / 0.005 / 0.15 | screening, extraction, grid; failover for the benchmark judge |
| `agnes-2.5-pro` | 1M / 65,536 | 0.45 / 0.045 / 0.90 | failover only: dearer and smaller than 3.0-pro, and it caches nothing |
| `agnes-sys1-1.0` | n/a | 0.03 input, output free | `POST /v1/systemone` abstract screening |

| Media | Price |
|---|---|
| `agnes-image-2.5-flash` | 1K $0.010, 2K $0.018, 3K $0.021, 4K $0.024 per image; first 3 reference images free, then $0.003 each |
| `agnes-video-2.5-flash` | $0.025 per second, 720P only, 4 to 12 s |
| `agnes-video-2.5` | 720P $0.025, 1080P and 1K $0.040, 2K $0.055 per second, 4 to 12 s documented |
| `agnes-video-3.0-preview` | $0.08 per second at 1080P; duration range undocumented. Not wired |

## Probe results (live, 2026-12-29)

| Question | Result |
|---|---|
| `response_format: json_schema` strict | Accepted by 3.0-pro, 3.0-flash and 2.5-pro, and honoured. The docs do not list it. No retry needed |
| `reasoning_effort: "none"` | Works on 3.0-pro and 3.0-flash. **422 on 2.5-pro** (accepts only low, medium, high) |
| `chat_template_kwargs.enable_thinking: false` | Turns thinking off on all three. Completion tokens on a short sum fell from about 80 to 9 |
| `thinking: {type, budget_tokens}` | **400 on 3.0-pro**; ignored on 2.5-pro; partial on 3.0-flash. Not used |
| Prefix caching | Automatic. A repeated 5.7K-token prefix cached 5,696 tokens on 3.0-pro and 9,728 of 9,781 on 3.0-flash. 2.5-pro reports no cache. Hits show as `usage.prompt_tokens_details.cached_tokens` |
| Image at 2K, `return_base64` + `extra_body.response_format` | Works; 941 KB of base64 for a 16:9 frame |
| Video `size` | Flash: 720P only. Full model: 720P, 1080P, 2K, 1K. Anything else is a 400 before billing |
| Video `seconds` | Flash enforces 4 to 12. The full model **accepted 13** and completed a 1080P job; the app asks for two scenes of 5 |
| Sys1 payload shape | Sending the abstract once as numbered lines, and choices that name a line, gave the same answers and confidences as repeating it per criterion, with 20% fewer input tokens on two criteria |

## What the app does with this

- Chat jobs pick a model by weight: cheap jobs on 3.0-flash, long reasoning on 3.0-pro, 2.5-pro as the failover.
  Cheap jobs turn thinking off with `enable_thinking: false`; heavy jobs leave it on and get a larger answer budget.
- Images default to 2K and may be 1K to 4K. Videos are 10 s, two joined 5 s scenes, on `auto` (flash, 720P, falls back to the free renderer)
  or `hq` (full model, 1080P, never falls back without the user asking).
- Every chat, image, video and Sys1 call from the Java app is counted against `SYNTHEOS_AGNES_MONTHLY_BUDGET_USD`
  (default 20). The Python benchmark service is not.
- Not wired: `agnes-video-3.0-preview`, `/v1/responses`, `/v1/messages`.
