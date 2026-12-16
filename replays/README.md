# Kitchen replay library

English · [简体中文](README.zh-CN.md)

[Download the complete ZIP](https://github.com/37310673/Sandbox-Kitchen-Agents/archive/refs/heads/main.zip) · [Full CSV index](inventory.csv) · [Results](../docs/RESULTS.md) · [Data and models](../docs/DATA_AND_MODELS.md)

Extract the entire archive and open **`replays/index.html`** in a recent Chrome or Edge browser. You can also start from the project homepage and select **Benchmarks & replays**. The viewer uses local files. No server, model access or Python environment is needed.

## Four ways to explore

1. **Change the planning configuration.** Advanced defaults to a fixed Valen-9B controller with two 35B configurations. The initial run passed 6/24 and Thinking passed 12/24. Pick **09** under **B only** and watch whether the first fish enters the pot or the pan. Switch both selectors to the corresponding scripted controllers to see ten gains and one loss. Thinking also changes the generation budget.
2. **Separate pickup from completion.** New foods covers 21 original-menu advanced orders requiring a new station. Compare the two counts. The Spinach highlight shows the first pickup on basic order `probe-09` with DeepSeek fixed and CNN or Valen-9B executing the plan. New ingredients were absent from project supervision. Foundation training is unknown.
3. **Change the stopping rule.** In the Jev tab, compare two beef soups, spinach salad and a chicken burger. Under the common rule, runs stop after 35 choices or five consecutive ineffective choices. Only correct deliveries count. Even the oracle falls from 4/4 to 2/4. The same-task menu can take you back to the original protocol.
4. **Find a failure.** Select a benchmark row and filter by **Failed**. Choose **Match** to view alternative runs or **Left** and **Right** to build your own comparison. Search by order, ingredient, model, task ID or archive ID. **Reset filters** restores the full library. Use **All studies** for a breakdown by setting within any of 55 groups.

Playback aligns game steps. A shorter run remains on its last frame. Scrub, step once, or jump between station decisions. The **Include idle tail** checkbox restores recorded waiting steps. Latency appears only when recorded and is independent of playback speed. Expand the verdict panel for delivery details. English translations of multilingual orders appear in the viewer. The [bilingual order guide](../docs/WILD.md) and exported logs preserve the original requests.

Export a table as CSV or an expanded record as JSON. Archive JSON serves analysis. For the manual kitchen's **Replay JSON** format, use [the native export command](../README.md).

## Which runs belong together?

- **Main benchmark.** 40 distinct orders, 78 settings, 1,560 runs. Each of the 16 basic and 24 advanced orders has 13 frozen systems × 2 menu orders, one original-menu oracle and 6 follow-up configurations × 2 menu orders. This gives 1,080 initial runs including the oracle and 480 follow-ups. Menu shuffling changes the presentation of candidates. A repeated order remains the same question.
- **Scoring.** Delivery tasks check ingredients, quantities and preparation. Event tasks check specified events. Planner latency includes the original measured time on cached responses. A dash indicates missing or inapplicable measurements.
- **Jev.** Thirty single-step items include 26 playable branches and four text schedules. Only the event task passed in the six closed-loop trials. A script cooks after two-stage routing. A budget limit stopped both reworded trials. There is no complete 40-order Jev evaluation.
- **Transfer and diagnostics.** Separate studies test familiar skills given correct plans, first pickups under input masking, recovery from unusual starts and v2 performance over full orders. Masking affects the agent input. Replays show the actual environment. For skill probes, the current skill determines the verdict. The original level goal supplies context.
- **Wild.** Each planner faces ten feasible and two infeasible requests. An absent delivery alone does not establish deliberate refusal. Ten scripted feasibility runs are listed separately.
- **Language Kitchen.** A complete test has 126 main cases plus 18 controls for feasible orders and refusals. Partial runs appear separately. The 1,866 records include training, validation, pilots and tests. Thirteen intermediate call caches are excluded.
- **Historical records.** Training, previews, counterfactual continuations, archived copies and pilots do not enter the main score. Records without a common episode verdict are unscored. No win rate combines unrelated task families.

## Coverage

The archive contains **9,418 records** with **7,833 distinct stored payloads**. It covers 4,163 sandbox runs and 4,190 classic kitchen runs with game states, 1,061 event timelines and four text questions. Early timelines show only recorded events and state changes. Multiple records can share the same physical branch or demo.

| Group | Records | Studies (record counts) |
| --- | ---: | --- |
| Main runs and validation | 1,825 | Advanced · 24 orders (936) · Basic · 16 orders (624) · Familiar ingredient validation (54) · Planner validation (42) · Sandbox baseline validation (48) · Basic scripted runs (32) · Legacy recipe compatibility (89) |
| Jev and shared controls | 150 | Jev closed loop (28) · Jev single step (30) · Jev two-stage routing (16) · Shared stopping rule (76) |
| Follow-ups and mechanism tests | 450 | Wild orders (24) · Wild feasibility runs (10) · DeepSeek reasoning (24) · 9B v2 on advanced orders (24) · First pickup probes (288) · Held-out recovery layouts (32) · Recovery states (48) |
| Diagnostics and training | 1,776 | Controller swaps (1,133) · Format and argument recovery (73) · Preview and review (94) · Pilot runs (28) · Skill demonstrations (150) · DAgger rollouts (276) · Demo copies (22) |
| Language and multi-order tasks | 3,070 | Language Kitchen (1,866) · Language demonstrations (156) · Early free-form orders (32) · Pan timing (4) · Mixed recipes (636) · Mixed shift training (32) · Recipe cards (36) · Rule composition (36) · Order queue (144) · Order commitment (102) · Live order changes (26) |
| Classic kitchen and navigation | 1,086 | Early scaling study (464) · Classic demos and evaluations (49) · Classic teacher actions (280) · Continuous service (36) · Queue visibility (4) · Service feasibility (1) · Station navigation (216) · Navigation and delivery (36) |
| Early experiments · Event timelines | 1,061 | Early comparisons (408) · Learning curves (56) · Solo burgers (6) · Burger service (57) · Burger demonstrations (172) · Burger transfer (90) · Cooking generalization (182) · Joint tasks (50) · Recovery probe (1) · Early solo tasks (7) · Environment limits (32) |

## Verify the archive

Run from the repository root. The first command uses the Python 3.10+ standard library. The second also needs Pillow.

```sh
python tools/verify_archive.py
python tools/verify_archive.py --native
```

The first command checks the catalog, references, timing, common sensitive fields and all 31 shards. It matches the 1,560 main rows, 78 summaries and 243 pickup labels. The second adds native replay from the [action log](../results/actions.jsonl.gz), comparing the verdict and every public frame and action. The main replay check does not extend to the separate historical protocols.

Each [index](inventory.csv) row has a `suite`, `split` and `ordering`. Blank `passed` means unscored. `playback_end` is the normal stop and `terminal_index` includes the tail. `decisions` excludes setup and idle steps, or counts timeline events. [Main episodes](../results/episodes.csv) keep the full clock and decision count.

Evidence types are `native` for engine trajectories, `frames` for saved frames, `branch` for one action from a supplied state and `events` for timelines or questions. `id` identifies the row. `source_label_sha256` fingerprints its source label. `shard` and `payload` locate the shared data. `gzip_sha256` fingerprints each compressed item before bundling. The local JS files contain Base64-encoded gzip data. Only selected gameplay fields are published. Raw model replies, service settings, credentials and private paths are excluded.
