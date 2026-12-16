# 顾客说一句话，模型究竟做了什么？

[English](DATA_AND_MODELS.md) · 简体中文

[回到项目首页](../README.zh-CN.md) · [结果与消融](RESULTS.zh-CN.md)

## 按一张真实订单走一遍

进阶题 `hard-03` 的原文是 *A soup of seared seafood, whole and on its own.* 顾客要一碗只用整份海鲜的汤，海鲜先煎过。可取的海鲜只有鱼。下面采用 Qwen 35B Thinking 配规则执行器的原序轨迹，属于后续干预。

| 规划时的公开画面，供人核对 | 小脑训练集第一条示范的 RGB |
| --- | --- |
| ![进阶整鱼汤开局](examples/hard-03.png) | ![取洋葱的训练样本](examples/train-000.png) |
| 文字规划器收到顾客请求与公开状态，没有收到这张图 | 教师给出的当前技能为 `fetch(onion)`，标签为 `onion:take` |

1. **规划器读单。** [实际输入格式](examples/planner-input.json)包含技能说明、顾客原话、可用工位、当前公开状态和发起本次规划的原因。看不到标准答案。实际的[开局输出](examples/planner-output.json)如下。

```json
{"skills":["fetch(fish)","fry_held(cooked)","load_pot_held()","boil_and_serve_soup()"]}
```

2. **执行器完成当前技能。** 第一次要做的是 `fetch(fish)`。本局规则执行器选了 `fish:take`。若在同一状态换成学习型执行器，观测由同一个状态构造，见[技能输入样例](examples/skill-input.json)，包含当前技能、物理状态、RGB 和 40 个候选。这个示例展示了接口，没有把脚本动作当作 Valen 的预测。
3. **引擎推动游戏。** `fish:take` 被寻路器展开成 `down → left → down → left → take`。5 拍后手里出现鱼，产生 `dispensed` 事件。接着 `pan:take` 把鱼放入煎锅。同一个 `take` 会随工位和手持物改变含义。它可以取物、放下、装盘或上菜。
4. **检查结果。** 这局共执行 53 次工位选择。引擎检查汤里实际装了什么、装入时是否整份且已煎熟，以及最后是否送达。见[每步操作与交付回执](examples/actions-and-delivery.json)。只看最终端出一碗汤的画面，会漏掉先后顺序的错误。

## 数据划分

| 数据 | 数量 | 用途与边界 |
| --- | --- | --- |
| 旧菜谱历史训练 | CNN C 有 1,200 行，汤与汉堡各 600 行。Valen A2 末轮有 1,600 行，前序阶段分别有 326、3,000、8,918 行 | 历史纯策略，进入沙盒时已冻结。各阶段不能直接相加当成独立样本 |
| 技能监督训练 | 132 局，572 段技能，3,751 步，1,389 张不同的 PNG | 脚本教师演示。三种 Skill 小脑共用同一套标签 |
| 技能验证 | 18 局，79 段技能，526 步，475 张不同的 PNG | 选择检查点，另用正确技能序列测闭环。CNN、4B、9B 的闭环通过数依次为 18、16、18 |
| 规划协议验证 | 6 张独立订单 | 检查整局规划接口与提示。与上面的 18 局用途不同 |
| 基础测试 `test` | 16 张订单，8 对 | 8 道组合题、8 道迁移题。配对订单改变一个关键要求。按实际必须取新食材这一条件筛选，得到 6 道 |
| 进阶测试 `hard` | 24 张订单，12 对，3 张地图 | 隐含要求、组合烹饪、恢复任务各 8 道。21 道必须取新食材，另有开局起火或顾客临时改口等条件 |
| 补充探针 | Jev、遮挡、困难状态纠错、跨语言与推理实验各有独立设计 | 单独看自己的分母。没有将这些实验累加进主表 |

**同一题评两次的目的。** 原序 `native` 和确定性乱序 `shuffled` 使用相同的考题。乱序改变工位或候选的呈现顺序，动作含义与裁判保持一致。两列分开报告。Oracle 只测原序。40 张主考题共产生 78 组、1,560 条轨迹，其中首次冻结 1,080 条，后续 480 条。复用订单的消融也不能称为新的盲测。

**零样本如何界定。** 技能示范只使用洋葱、番茄、胡萝卜、生菜、牛肉和面包。菠菜、鸡肉、鱼这三个词未出现在训练与验证示范中。训练与验证、考题之间按地图几何和订单原文检查分离。按最终目标菜品比较，基础题仍有 4/16 与训练目标相同，进阶题为 0/24。没有审计基础模型的通用预训练语料。这里研究的是相对厨房监督数据的食材迁移。

证据包括[历史训练来源](../experiments/unified_kitchen/models/sandbox_kitchen/training_exposure.json)、[技能数据审计](../experiments/unified_kitchen/models/dual_brain/training_leakage_audit.json)、[最终目标交集](../experiments/unified_kitchen/models/dual_brain/order_overlap_audit.json)、[验证及基础题](../experiments/unified_kitchen/models/sandbox_kitchen/protocol.json)和[进阶题](../experiments/unified_kitchen/models/dual_brain/hard_protocol.json)。

## 每个模型吃什么、吐什么

| 方法 | 项目内训练 | 实际输入 | 直接输出 |
| --- | --- | --- | --- |
| 历史 CNN C | 旧课程从头训练，测试冻结 | RGB 和旧状态编码，含手持物、锅等结构特征。缺少自由顾客句子的语义编码 | 103 类旧动作头打分，屏蔽当前不可用动作，选一个工位 |
| 历史 Valen A2 | 旧课程多阶段训练，测试冻结 | RGB、含订单的公开描述、当步可用候选 | 在当前菜单选一个工位 |
| Jev `jev-1.13.0` | 无，存档的服务推理 | 该网关使用纯文本。压缩订单、规则、状态、至多 5 步历史和短候选名 | 单步选择一个候选并映射回工位。另测先选菜品组、再选组内配方或拒单 |
| Qwen 35B 逐步直选 | 无 | 当前 RGB、含订单的公开描述、规则、最近 6 个工位动作与事件、候选菜单 | 一个裸动作 ID，例如 `fish:take`。格式失败再试一次，仍失败则等待 |
| DeepSeek Flash 逐步直选 | 无 | 同类文字描述、历史、规则与菜单，无图像 | 一个动作对象 `{"action":"fish:take"}` |
| Qwen3.5-4B、Qwen4-35B、DeepSeek Flash 做规划器 | 无 | 纯文本，含订单、公开状态、可用工位、技能规则、此次规划原因 | 一次给有序 `skills` 列表。最多发起 4 次规划，后续可因执行错误或改单重规划 |
| 规则小脑 | 无 | 当前技能、技能开始时和当前的物理状态 | 规则选一步工位动作 |
| CNN-Skill | 从头训练 | 56 × 56 RGB，技能名和参数编码，手持、台面、锅和进度特征 | 训练菜单并集构成 43 类固定头，与当步可用动作取交集再选一个 |
| Valen-4B-Skill、Valen-9B-Skill | 在已有底座上训练 LoRA 和原生决策头 | RGB、当前技能文字、公开物理状态、布局及当前候选描述 | 给可变数量的候选各打一个分，取最高分对应的动作 |
| Oracle | 无 | 直接读取目标菜品与规则，是有答案的上限对照 | 正确技能序列，交给规则执行器验证可解性 |

同一个 Qwen 35B 检查点在两种任务中使用不同输入与输出。逐步直选每次推理只能确定一个工位，分层规划一次可以覆盖多个技能。两者同时改变了观测模态、输出粒度和执行机制，因此成绩差距不能全部归给其中一个因素。后续 Thinking 使用相同权重，切换推理配置，保留最终计划。

## 一条监督样本究竟是什么

打开[第一条训练记录](examples/train-000.json)即可看到 `train-000` 在第 0 拍的输入与标签。`skill` 是 `fetch(onion)`，`text` 从当前技能开始，后面接物理状态。`png_sha256` 指向图片，`menu` 列出本步 34 个候选，`target` 为 `onion:take`。`shift` 和 `tick` 用于追溯。

教师在生成数据时能看标准答案。训练学生时，每一步只给当前技能，不给整张订单、后续计划、标准答案或未来改单。损失是教师动作在候选集上的负对数概率。CNN 用 AdamW，学习率 0.002。两种 Valen 都用 LoRA rank 8、alpha 16，训练决策头与低秩参数，监督学习率为 0.00002。训练日志与检查点摘要在[这里](../results/training/)。

- [生成示范与观测](../experiments/unified_kitchen/models/dual_brain/skill_data.py) · [CNN](../experiments/unified_kitchen/models/dual_brain/cnn_skill.py) · [Valen](../experiments/unified_kitchen/models/dual_brain/valen_skill.py)
- [规划输入模板](../experiments/unified_kitchen/models/dual_brain/brain.py) · [八种技能及完成条件](../experiments/unified_kitchen/models/dual_brain/skill_dsl.py) · [闭环与原生审计](../experiments/unified_kitchen/models/dual_brain/experiment.py)
- [直选提示](../experiments/unified_kitchen/models/sandbox_kitchen/prompt.json) · [Jev 文本编码](../experiments/unified_kitchen/models/jev_eval/kitchen_choice.py) · [Jev 两段路由协议](../experiments/unified_kitchen/models/jev_eval/two_step_protocol.json)
