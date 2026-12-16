# From station choices to complete orders

English · [简体中文](RESULTS.zh-CN.md)

[Project](../README.md) · [Replay guide](../replays/README.md) · [Data and models](DATA_AND_MODELS.md) · [Summary CSV](../results/summary.csv) · [Per-run CSV](../results/episodes.csv)

On 24 advanced orders with the original menu, Qwen 35B passed **0/24** when choosing each station directly and **13/24** when planning skills for a scripted controller. With a trained Valen-9B controller it passed **6/24**. Enabling Thinking in a later run raised the latter to **12/24**. The planner and controller both matter, and choosing a new ingredient is only one part of the task.

## Initial frozen evaluation

Cells show passed orders. Original and shuffled columns reuse the same orders. Seconds are mean model inference time per advanced original-menu run, including the measured latency of cached replies. They exclude controller execution, engine time, training and queueing. A dash means no comparable measurement.

| System | Basic orig. /16 | Basic shuf. /16 | Adv. orig. /24 | Adv. shuf. /24 | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| CNN C | 3 | 3 | 1 | 1 | — |
| Valen A2 | 1 | 1 | 0 | 0 | — |
| Qwen 35B direct | 2 | 2 | 0 | 1 | 369.53 |
| DeepSeek direct | 6 | 7 | 2 | 3 | 305.50 |
| Qwen 4B + script | 7 | 6 | 3 | 3 | 10.60 |
| Qwen 35B + script | 14 | 12 | 13 | 17 | 9.55 |
| DeepSeek + script | 14 | 13 | 12 | 12 | 2.24 |
| Qwen 35B + CNN | 6 | 6 | 1 | 3 | 16.44 |
| Qwen 35B + Valen-4B | 8 | 9 | 4 | 6 | 15.97 |
| Qwen 35B + Valen-9B | 11 | 11 | 6 | 10 | 20.34 |
| DeepSeek + CNN | 9 | 9 | 1 | 1 | 5.31 |
| DeepSeek + Valen-4B | 7 | 11 | 5 | 6 | 4.88 |
| DeepSeek + Valen-9B | 14 | 12 | 7 | 9 | 4.68 |
| Oracle + script | 16 | — | 24 | — | — |

![Direct control and planning on basic and advanced orders](../figures/paradigms.en.svg)

The direct 35B policy delivered something five times in the advanced original-menu test and passed none. With a script executing the planner's skills, 20 runs delivered a dish and 13 passed. The engine checks ingredients, amounts and the state at loading. Some tasks require events such as a fire, so a pass can occur without delivery.

The oracle reads the target and verifies that every main task is solvable. Learned controllers change the states that a planner sees during replanning. Replacing the controller therefore cannot isolate a single causal effect. In the controller-swap analysis we replay the recorded prefix and let a script continue from a planning round. A failed order may have evidence of both a sufficient plan and a wrong plan at different points.

[Latency and pass counts](../figures/latency.en.svg) · [Failure analysis](../figures/attribution.en.svg) · [Controller latency](../results/controller-latencies.json)

## Follow-up interventions on the same tasks

| System | Basic orig. /16 | Basic shuf. /16 | Adv. orig. /24 | Adv. shuf. /24 | Seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| 35B grammar + script | 10 | 10 | 13 | 15 | 6.46 |
| 35B preview + script | 13 | 14 | 13 | 14 | 16.31 |
| 35B Thinking + script | 14 | 16 | 22 | 22 | 36.76 |
| 35B Thinking + CNN | 9 | 10 | 3 | 3 | 130.37 |
| 35B Thinking + Valen-4B | 8 | 13 | 8 | 10 | 112.74 |
| 35B Thinking + Valen-9B | 14 | 16 | 12 | 16 | 77.00 |

With rules fixed, 35B Thinking improved advanced original-menu performance from 13 to 22 passes. Ten orders changed from fail to pass and one changed from pass to fail. Grammar constraints and preview each yielded 13. Thinking changed both the inference mode and generation budget. With Valen-9B fixed, scores rose from 6 to 12 in the original order and from 10 to 16 with shuffling.

![Planning ablations, original and shuffled menus](../figures/ablation.en.svg)

A [separate DeepSeek reasoning test](../stretch/data/reasoning/audit.json) with scripted execution changed 12/24 to 24/24 on the same advanced original-menu orders. This extension sits outside the 1,560 main runs. [Reasoning chart](../stretch/reasoning.en.svg) · [Paired changes](../results/paired-changes.json) · [Whole fish replay](../media/qwen-whole-fish-soup.gif) · [Valen-9B replay](../media/valen9b-fish-soup.gif)

## New ingredients

Exactly 21 advanced original-menu orders require a new pickup. Each cell shows **fetched all required new ingredients → passed the whole order**, both out of 21. The pickup check uses dispensing events and the held item after the action.

| Planner | CNN-Skill | Valen-4B-Skill | Valen-9B-Skill |
| --- | ---: | ---: | ---: |
| Frozen Qwen 35B | 0 → 0 | 8 → 3 | 13 → 6 |
| Frozen DeepSeek | 0 → 0 | 7 → 4 | 10 → 6 |
| Follow-up 35B Thinking | 0 → 0 | 9 → 7 | 16 → 10 |

CNN's 43 training actions exclude spinach, fish and chicken pickups. Valen can score newly available candidates. The comparison also changes the input encoding, output head and pretrained backbone. It cannot establish an effect of parameter count alone.

[Pickup evidence](../results/fetch-audit.json) · [Full-order transfer chart](../figures/transfer.en.svg)

## Diagnostics and extensions

- **First pickup.** Three layouts, three new ingredients and two candidate permutations give 18 trials per condition. With complete inputs or a gray image, both Valen variants got 18/18. Replacing station names and candidate ingredient words with coordinates reduced 4B to 3/18 and 9B to 5/18. Removing both cues gave 0/18 and 1/18. Names matter for this specific pickup test. Other skills may still need vision. [Data](../stretch/data/mechanism/) · [Chart](../stretch/mechanism.en.svg)
- **DAgger.** Each Valen student matched the teacher on all 3,751 decisions across 132 clean training shifts. This round added no corrective labels. It says little about recovery from unfamiliar states. The final low-rate training pass still ran. [Training records](../results/training/)
- **Recovery training hurt performance.** The v2 training mixture included 160 original actions and 192 corrective presentations with familiar ingredients. Of the latter, 156 targeted `bin:take`. With non-reasoning DeepSeek on advanced original-menu tasks, v1 passed 7/24 and v2 passed 0/24. In all seven previously successful runs, the first divergence was an empty-handed trip to the bin. Label imbalance is a plausible explanation that needs a resampling test. The main benchmark uses v1. [Data](../stretch/data/skill_v2/) · [Chart](../stretch/ood.en.svg)
- **Wild orders.** With Valen-9B v1, both Qwen 35B Thinking and DeepSeek passed 8 of 10 feasible requests. Neither delivered an incorrect item on the two impossible requests. No delivery alone does not prove deliberate refusal. [Bilingual orders](WILD.md) · [Data](../stretch/data/wild/) · [Chart](../stretch/wild.en.svg)

## Jev has its own benchmark

The recorded gateway used a text Choice interface. Single decisions scored 18/30 against preset labels and 17/30 against engine-valid progress. The closed loop passed 1/6, a fire event. None of the five delivery tasks produced a dish. A wrong station choice changes what the model observes next, so one-step accuracy alone cannot predict an entire episode.

The gateway allowed up to 20 options per question. A two-stage route first selected a group, then a recipe or refusal. It scored 12/16 with a scripted chef doing the cooking. The replay browser also shows four overlapping orders under a shared limit of 35 choices or five consecutive ineffective actions. This stricter rule reduced even the oracle from 4/4 to 2/4.

[Jev protocol](../experiments/unified_kitchen/models/jev_eval/) · [Audit summary](../results/jev-audit.json) · [Metrics](../results/metrics.json)

## Verification

The [episode table](../results/episodes.csv) and [action log](../results/actions.jsonl.gz) align row for row. The log preserves actions, public requests, executed plans and frame digests. Run `python tools/verify_archive.py --native` at the repository root to regenerate main verdicts and compare the visible states. Other studies retain their own evidence. Replay does not recover the model's private reasoning, historical inference environment or pretraining coverage.
