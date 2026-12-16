# From a customer request to a station action

English · [简体中文](DATA_AND_MODELS.zh-CN.md)

[Project](../README.md) · [Results](RESULTS.md) · [Training](../data/README.md) · [Replay guide](../replays/README.md)

## Follow one order

The customer in `hard-03` asks for *“A soup of seared seafood, whole and on its own.”* Fish is the only available seafood. This example follows the original-menu Qwen 35B Thinking run with a scripted controller, a follow-up intervention.

| Initial state for inspection | First training observation |
| --- | --- |
| ![Initial state for fish soup](examples/hard-03.png) | ![Teacher example for picking up an onion](examples/train-000.png) |
| The planner received a text description of the public state. | Skill `fetch(onion)`, target `onion:take`. |

1. **Plan.** The [planner input](examples/planner-input.json) includes the skill definitions, request, available stations, public state and reason to plan. The judge's target is hidden. The [opening plan](examples/planner-output.json) was

```json
{"skills":["fetch(fish)","fry_held(cooked)","load_pot_held()","boil_and_serve_soup()"]}
```

2. **Select a station.** For `fetch(fish)` the script selected `fish:take`. A [sample learned-controller input](examples/skill-input.json) built at the same state includes the current skill, physical state, RGB and 40 candidates. It illustrates the interface. The recorded choice here belongs to the script.
3. **Move.** Pathfinding expands that choice into `down → left → down → left → take`. After five ticks the agent holds the fish and the engine emits `dispensed`. Then `pan:take` puts the fish in the frying pan. The meaning of `take` depends on the station and the held item.
4. **Judge.** The agent made 53 station choices. The [action and delivery log](examples/actions-and-delivery.json) shows what entered the pot, whether the fish was whole and seared at that instant and whether the dish reached the customer.

## Data splits

| Split | Size | Purpose |
| --- | --- | --- |
| Historical recipes | CNN C used 1,200 rows split evenly between soup and burgers. Valen A2 used 1,600 rows in the last stage after stages of 326, 3,000 and 8,918 rows. | Both policies were frozen before the sandbox test. Training stages may overlap. |
| Skill training | 132 shifts, 572 skill segments, 3,751 actions and 1,389 distinct PNGs | Same scripted demonstrations for all three learned skill controllers. |
| Skill validation | 18 shifts, 79 segments, 526 actions and 475 distinct PNGs | Checkpoint selection and closed-loop tests given correct skills. CNN, 4B and 9B passed 18, 16 and 18. |
| Planner validation | 6 separate orders | Check planning prompts and interfaces. |
| Basic test | 16 orders in 8 pairs | Eight composition tasks and eight transfer tasks. Six actually require a new pickup. |
| Advanced test | 24 orders in 12 pairs on 3 layouts | Eight each for implicit requirements, combined preparation and recovery. Twenty-one need a new pickup. Tasks include initial fires and revised requests. |
| Other probes | Jev, masking, recovery, multilingual orders and reasoning | Separate protocols and denominators. |

**Two menu orders.** `native` and deterministic `shuffled` change how stations or candidates appear. Actions and judging retain their meaning. The oracle runs only on the original menu. Forty main orders yield 78 settings and 1,560 trajectories, including 1,080 initial runs and 480 follow-ups. The same questions appear in both stages.

**Zero-shot scope.** Skill demonstrations contain onion, tomato, carrot, lettuce, beef and bread. Spinach, chicken and fish were absent from both training and validation demonstrations. The audit checks layout geometry and exact order text across splits. Four of 16 basic tasks share a final dish target with training, compared with zero of 24 advanced tasks. The claim concerns project supervision. Foundation-model pretraining remains unknown.

[Historical exposure](../experiments/unified_kitchen/models/sandbox_kitchen/training_exposure.json) · [Leakage checks](../experiments/unified_kitchen/models/dual_brain/training_leakage_audit.json) · [Target overlap](../experiments/unified_kitchen/models/dual_brain/order_overlap_audit.json) · [Basic protocol](../experiments/unified_kitchen/models/sandbox_kitchen/protocol.json) · [Advanced protocol](../experiments/unified_kitchen/models/dual_brain/hard_protocol.json)

## Model inputs and outputs

| Method | Project training | Inputs | Output |
| --- | --- | --- | --- |
| Legacy CNN C | From scratch on old curriculum | RGB and structured state, including hand and pots. No semantic encoder for free-form requests. | Mask unavailable classes in a 103-action head and choose one station. |
| Legacy Valen A2 | Multiple earlier stages | RGB, public description with the order, available candidates | One current station choice. |
| Jev 1.13.0 | Archived inference | Text-only gateway. Compressed request, rules, state, up to five previous steps and short option labels. | One choice mapped to a station. A separate probe selects a recipe group and then a recipe or refusal. |
| Qwen 35B direct | None | RGB, public description and order, rules, six recent station actions and events, menu | A bare ID such as `fish:take`. Retry one malformed response, then wait. |
| DeepSeek Flash direct | None | Similar text, history, rules and menu without an image | One object such as `{"action":"fish:take"}`. |
| Qwen3.5-4B, Qwen4-35B or DeepSeek Flash planner | None | Text containing order, public state, stations, skill rules and planning trigger | An ordered `skills` list. Up to four planning calls, including replanning after errors or revisions. |
| Scripted controller | None | Current skill, initial skill state and current physical state | A station action chosen by rules. |
| CNN-Skill | Trained from scratch | 56 × 56 RGB, skill and argument encoding, hand, worktop, pots and progress | Fixed head over 43 training-menu actions, intersected with the available menu. |
| Valen-4B-Skill and Valen-9B-Skill | LoRA and native decision head | RGB, skill text, public physical state, layout and candidate descriptions | Score a variable number of candidates and select the highest. |

The 35B checkpoint can choose one station directly or plan several skills. This comparison changes observation modality, output granularity and execution at once. Thinking reuses the weights but changes inference settings. Only usable plans appear in the replay.

## A supervised example

In the [first row](examples/train-000.json), `train-000` at tick 0, `skill` is `fetch(onion)`. The text starts with the skill and describes the physical state. `png_sha256` references the image. The menu has 34 candidates and the teacher selected `onion:take`. Shift and tick identify the source.

The teacher knows the target. The student sees the active skill without the whole order, future plan, answer key or later revisions. Training minimizes negative log probability of the teacher action among candidates. CNN uses AdamW at 0.002. Both Valen variants train the decision head and rank-8 LoRA parameters with alpha 16 and a supervised learning rate of 0.00002.

[Training logs](../results/training/) · [Generator](../experiments/unified_kitchen/models/dual_brain/skill_data.py) · [CNN](../experiments/unified_kitchen/models/dual_brain/cnn_skill.py) · [Valen](../experiments/unified_kitchen/models/dual_brain/valen_skill.py) · [Planner](../experiments/unified_kitchen/models/dual_brain/brain.py) · [Skill definitions](../experiments/unified_kitchen/models/dual_brain/skill_dsl.py) · [Judge](../experiments/unified_kitchen/models/dual_brain/experiment.py) · [Direct prompt](../experiments/unified_kitchen/models/sandbox_kitchen/prompt.json) · [Jev encoding](../experiments/unified_kitchen/models/jev_eval/kitchen_choice.py) · [Routing protocol](../experiments/unified_kitchen/models/jev_eval/two_step_protocol.json)
