# Sandbox Kitchen Agents

English · [简体中文](README.zh-CN.md)

**From Language Models to Game Agents** · Deep Learning course project · Kitchen track

A customer asks for soup with a whole seared fish, a whole raw onion and chopped raw spinach. Two agents serve soup. Only one gets it right. The kitchen checks each ingredient **as it enters the pot**, so boiling a raw fish later cannot fix the missed sear.

**[Download the complete ZIP](https://github.com/37310673/Sandbox-Kitchen-Agents/archive/refs/heads/main.zip)** · [Results and ablations](docs/RESULTS.md) · [Data and models](docs/DATA_AND_MODELS.md) · [Replay guide](replays/README.md)

## Watch the experiment

Extract the ZIP first, then open **`index.html`** in a recent Chrome or Edge browser. The site opens in English. Select **中文** for Chinese or **English** to switch back. The manual kitchen uses English. All replays work offline without a GPU, Python, model weights or API access. GitHub shows the source when you open an HTML file in the repository.

1. Open **Highlights → Who skipped the pan?** Compare the same Valen-9B controller with two Qwen 35B planners. Pause at the first pot action on each side, then expand the delivery log.
2. Open **Benchmarks & replays → Advanced**. Choose two systems and click any order number where only one passed. The browser also shows failures, tied outcomes and shuffled menus.
3. Try **Spinach**. Compare a fixed CNN action vocabulary with Valen's scoring of the available stations. Then try the task yourself in **Play the kitchen**.

![Two genuine replays of order hard-09 with the same Valen-9B controller](media/valen9b-fish-soup.gif)

## What changed the outcome?

The table holds the 24 advanced orders and original station order fixed. Qwen 35B makes the high-level decisions. Scores count fully satisfied orders. The Thinking column is a follow-up on the same questions.

| Decision method | Initial freeze | Thinking follow-up |
| --- | ---: | ---: |
| Choose one station at each decision | 0/24 | Untested |
| Plan skills, execute with a script | 13/24 | 22/24 |
| Plan skills, execute with CNN-Skill | 1/24 | 3/24 |
| Plan skills, execute with Valen-4B-Skill | 4/24 | 8/24 |
| Plan skills, execute with Valen-9B-Skill | 6/24 | 12/24 |

**Planning helped, and execution still mattered.** The scripted controller led on this benchmark. With the frozen 35B planner, Valen-9B collected all required new ingredients on 13 of 21 relevant orders and completed 6. CNN's action vocabulary lacked all three new pickup choices. An agent that can pick the right station still needs to cook, recover and serve.

The game is a custom single-player sandbox. Results apply to this environment. We trained the CNN and adapted Valen-4B and Valen-9B with LoRA and decision heads on the same 3,751 teacher actions across 132 shifts. The planners received no project-specific fine-tuning. We evaluated legacy direct policies, Jev, direct language-model control, scripted execution and an oracle that reads the target. Jev has a separate task set.

## Evidence and scope

| What to inspect | Where to look |
| --- | --- |
| **40 distinct main orders**, 78 settings, 1,560 runs | [Summary CSV](results/summary.csv) · [Episodes](results/episodes.csv) · [Action log](results/actions.jsonl.gz) |
| 55 studies and protocol groups, 9,418 archive records | [Guide](replays/README.md) · [Index CSV](replays/inventory.csv) · [Browser source](replays/index.html) |
| Eight paired demos, real game logic and art credits | [Player](demo/index.html) · [GIFs](media/) · [Sandbox](experiments/unified_kitchen/web/sandbox.html) · [Engine](experiments/unified_kitchen/sandbox_engine.py) · [Judge](experiments/unified_kitchen/sandbox_recipes.py) |
| Inputs, supervision and controller training | [Examples](docs/examples/) · [Dataset](data/README.md) · [Training logs](results/training/) · [Source](experiments/unified_kitchen/models/dual_brain/) |
| Follow-ups, probes and negative results | [English charts and tables](docs/RESULTS.md) · [Data](stretch/data/) · [Wild orders in English](docs/WILD.md) |

Of the 9,418 records, 8,353 have game states, 1,061 are event timelines and four are text questions. Training, counterfactuals and copies are searchable. Only the designated 1,560 main runs enter the main tables. Original multilingual inputs stay intact, with English translations in the viewer and the order guide.

## Verify locally

Run from the repository root with Python 3.10 or later. After installing Pillow, checks run offline.

```sh
python -m pip install -r requirements.txt
python tools/verify.py --quick
python tools/verify.py
python tools/verify_archive.py --native
```

The quick check replays one run per setting. The full check rebuilds all main runs, checks the 78 summaries, 150 demonstrations, image data and split boundaries. The archive check also compares the browser's public frames and actions with native replay. Regenerate the nine English figures from the shipped data with `python tools/english_figures.py`.

```sh
python tools/verify.py --case qwen35-thinking/hard/native/hard-03 --out fish.json
```

Drop `fish.json` into the manual kitchen's **Replay JSON** panel. See the [dataset guide](data/README.md) for extraction and retraining requirements. The historical policy servers, model weights, private configuration, paid clients and raw provider responses are omitted. Logs preserve original timings. Offline replay verifies outcomes without repeating inference.

See [DPT-Agent provenance](experiments/unified_kitchen/vendor/dpt/ORIGIN.txt), the [DPT license](experiments/unified_kitchen/web/assets/DPT-LICENSE.txt) and the [Overcooked-AI license](experiments/unified_kitchen/web/assets/OVERCOOKED-AI-LICENSE.txt) for third-party assets and mechanics.
