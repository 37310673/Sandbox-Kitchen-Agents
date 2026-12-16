# Sandbox Kitchen Agents

[English](README.md) · 简体中文

**From Language Models to Game Agents · 深度学习课程项目 · 厨房分支**

顾客说「给我一碗整鱼汤，鱼先煎过」。模型能读懂这句话，能把鱼从正确的工位拿起来，还能在规定时间内把它做对吗？这三个环节可以分别测。我们做了一个单人厨房沙盒，把语言规划、工位选择和游戏执行拆开，逐局保存真实状态和交付记录。

[下载全部文件 ZIP](https://github.com/37310673/Sandbox-Kitchen-Agents/archive/refs/heads/main.zip) · [数据和模型速查](docs/DATA_AND_MODELS.zh-CN.md) · [完整成绩与消融](docs/RESULTS.zh-CN.md) · [逐局明细](results/episodes.csv)

## 全部实验与回放

下载并完整解压后，双击 **`replays/index.html`** 打开离线浏览器。可按订单、模型、候选顺序和成败筛选，任选两个方案同步播放。进阶和基础考场提供逐题对照，点击只在一边通过的题号即可定位差异。

**主表共 40 道订单、78 组设置、1,560 局**，首次冻结与后续干预分开报告。回放库覆盖 55 组实验，收录 9,418 条记录，含 8,353 条游戏画面、1,061 条早期事件和 4 道文字题。档案还包括训练、诊断分支与复用副本。

[回放指南与覆盖清单](replays/README.zh-CN.md) · [逐条索引 CSV](replays/inventory.csv) · [浏览器源文件](replays/index.html) · [原生复核脚本](tools/verify_archive.py)

## 组会从这里开始

下载后**先解压，再双击根目录的 `index.html`**。离线演示无需 Python、显卡或 API。GitHub 文件预览只显示 HTML 源码。

1. 先看「同样的牛肉，两种汤」。一个订单要求牛肉生着入锅，一个要求先煎熟。对比第一段计划和煎锅事件。
2. 再看「谁漏掉了煎鱼」。两边用同一套 Valen-9B 权重，都能交汤。拉到最后一拍，展开交付回执，核对鱼入锅时的熟度。
3. 最后看「新食材 · 菠菜」。固定 DeepSeek 规划协议，比较 CNN 和 Valen-9B 在第一次取料时选择的工位。想自己试，可以在右上角切换到手动厨房。

![冻结与 Thinking 的同题对照，两边使用相同的 Valen-9B 技能执行器](media/valen9b-fish-soup.gif)

## 我们训练了什么

- **游戏环境**自建工位、移动、切菜、煎锅、汤锅、灭火和交付判定。实验在这个可重放的沙盒里进行，未接入商业游戏客户端。
- **规划器**使用已有 Qwen 和 DeepSeek 模型。输入当前顾客请求、公开状态、工位和技能规则，输出一串技能。课程实验没有微调规划器。
- **技能执行器**学习「当前技能与厨房状态 → 下一次工位动作」。CNN 从头训练，Valen-4B 和 Valen-9B 微调 LoRA 与决策头。三者共用 132 局、3,751 条教师动作示范。另有 18 局、526 条独立验证示范。
- **对照**包括历史直接决策头、Jev、逐步问大模型、规则技能执行器和读取标准答案的 Oracle。Jev 单独评测，Oracle 只检查题目可解性。

## 先看这几项结果

进阶考场、原序菜单、同一批 24 张订单。下表给出通过的局数。两阶段复用题目，后续列用于解释机制。

| Qwen 35B 的决策方式 | 首次冻结 | 后续开启 Thinking |
| --- | ---: | ---: |
| 每一步直接选工位 | 0/24 | 未测 |
| 给出技能计划，由规则执行 | 13/24 | 22/24 |
| 给出技能计划，由 CNN-Skill 执行 | 1/24 | 3/24 |
| 给出技能计划，由 Valen-4B-Skill 执行 | 4/24 | 8/24 |
| 给出技能计划，由 Valen-9B-Skill 执行 | 6/24 | 12/24 |

**最有解释力的差距在取料与交付之间。** 首次冻结的 Qwen 35B 搭配 Valen-9B 时，在需要新食材的 21 局里，有 13 局取齐了新食材，最后做对 6 局。CNN 的固定输出词表没有三个新取料动作。换用动态候选头解决了「能选」的问题，完整烹饪还考验加工、时序、恢复和上菜。

这里的「新」限于本项目的厨房监督训练。基础模型的预训练语料未知。完整成绩包括原序、乱序、失败个案与其他规划器，见[结果说明](docs/RESULTS.zh-CN.md)。

## 复核与二次使用

Python 3.10 及以上版本，在仓库根目录运行。依赖只有 Pillow，安装后可全程离线。

```sh
python -m pip install -r requirements.txt
python tools/verify.py --quick
python tools/verify.py
```

使用 `python tools/verify_archive.py --native` 可以进一步检查新增回放库的索引和分片，并将主实验的全部浏览器画面与原生重放逐帧核对。

快速检查重放每组首局。完整检查重建 1,560 局游戏的每一帧，核对判分、78 组统计和 150 局教师示范，校验训练图片及划分。40 张不同订单被各系统重复使用，不能把 1,560 局当作独立题目。

```sh
python tools/verify.py --case qwen35-thinking/hard/native/hard-03 --out fish.json
```

把导出的 `fish.json` 拖进手动厨房的 **Replay JSON** 面板，可以逐拍检查一道题。用 `python tools/verify.py --data-only --unpack` 可把所有训练图片和教师轨迹展开到实验脚本的默认目录。

| 要找的东西 | 入口 |
| --- | --- |
| 实验对比与完整回放库 | [操作说明](replays/README.zh-CN.md) · [索引 CSV](replays/inventory.csv) · [浏览器](replays/index.html) |
| 组会首页和八组双屏回放 | [首页源文件](index.html) · [回放源文件](demo/index.html) · [精选 GIF](media/) |
| 可手动操作的小游戏与计分逻辑 | [Web](experiments/unified_kitchen/web/sandbox.html) · [引擎](experiments/unified_kitchen/sandbox_engine.py) · [判分](experiments/unified_kitchen/sandbox_recipes.py) |
| 真正送入模型的一条训练例子和一道考题 | [示例](docs/examples/) · [接口说明](docs/DATA_AND_MODELS.zh-CN.md) |
| 数据、训练代码、规划及消融 | [主实验](experiments/unified_kitchen/models/dual_brain/) · [图片与教师轨迹](data/) · [训练记录](results/training/) |
| 主实验汇总、逐局选择与原生校验 | [CSV](results/summary.csv) · [动作日志](results/actions.jsonl.gz) · [复核脚本](tools/verify.py) |
| 机制、困难状态纠错、跨语言与推理对照 | [补充实验数据](stretch/data/) · [图表](figures/) |

**发布边界**　本仓库支持离线游玩、数据检查和轨迹复算。保留主要训练与推理方法源码以说明实现。重新训练或生成新模型轨迹需要另行准备模型权重、Valen 运行库和相应的 GPU 环境。历史纯策略的服务端、原始 API 回包、私有服务器配置和付费请求客户端均省略，调用入口已禁用。计时来自原实验日志，复核脚本能检查汇总计算，无法重现当时的推理速度。

游戏素材与部分机制来自开源项目，见 [DPT-Agent 来源及许可证](experiments/unified_kitchen/vendor/dpt/ORIGIN.txt)、[DPT 许可证](experiments/unified_kitchen/web/assets/DPT-LICENSE.txt) 与 [Overcooked-AI 许可证](experiments/unified_kitchen/web/assets/OVERCOOKED-AI-LICENSE.txt)。各来源保留原有授权。
