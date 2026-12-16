# 技能监督数据与复现实验

[English](README.md) · 简体中文

[训练输入示例](../docs/examples/train-000.json) · [对应 RGB](../docs/examples/train-000.png) · [训练与验证文件](../experiments/unified_kitchen/models/dual_brain/skill_dataset/)

## 只想查看数据

`train.jsonl.gz` 与 `validation.jsonl.gz` 每行一个工位选择，含当前技能、公开观察、候选菜单、教师标签和 PNG 的 SHA-256。以图片散列的首位为索引，`images-0-3.zip` 存放首位为 0、1、2、3 的文件，其余三包同理。`teacher-replays.zip` 包含 132 局训练和 18 局验证的教师轨迹。看到整局判分字段的是数据生成器和审计代码，训练记录只取当前观测及下一步动作。

在仓库根目录执行以下命令。第一行校验压缩文件与教师记录，第二行可选，用于将它们解包到训练脚本查找的位置。

```sh
python tools/verify.py --data-only
python tools/verify.py --data-only --unpack
```

## 阅读训练代码

[生成器](../experiments/unified_kitchen/models/dual_brain/skill_data.py)按设定种子生成旧食材订单。模型比较应使用随包保存的同一份数据。另行重新渲染时，PNG 编码可能随软件环境而变，像素相同也可能产生不同文件摘要。见[跨环境 RGB 核查](../experiments/unified_kitchen/models/dual_brain/renderer_audit.json)。

- CNN 使用 [cnn_skill.py](../experiments/unified_kitchen/models/dual_brain/cnn_skill.py)。解包数据并安装 CPU 版 PyTorch、NumPy 和 Pillow 后，可从根目录运行 `python experiments/unified_kitchen/models/dual_brain/cnn_skill.py`。结果写到本地 `weights/cnn`。复核历史分数不需要重新训练。
- Valen 使用 [valen_skill.py](../experiments/unified_kitchen/models/dual_brain/valen_skill.py)。源码保留了 Linux 环境的资源统计、BF16、LoRA、早停和 DAgger 流程。需要兼容 GPU、PyTorch、Transformers、Safetensors 和 [Valen 源码](https://github.com/Valen-Team/Valen/tree/f6df4fdbc45bf44a4ffbebaeda53f5fe6e49b339)。脚本在仓库根目录的 `cache/model/` 中寻找 4B 和 9B 的本地检查点。见 [4B 身份信息](../results/training/valen-4b/model_identity.json)与 [9B 文件登记](../experiments/unified_kitchen/models/dual_brain/valen_9b_provenance.json)。历史训练用过的权重未包含在本仓库中。
- 主实验的模型服务代码供阅读和对照。付费推理入口已替换为离线保护，早期纯策略工作进程及各自训练数据库没有纳入这个发布包。旧数据保留[训练来源和暴露审计](../experiments/unified_kitchen/models/sandbox_kitchen/training_exposure.json)。

可复现范围以根目录的重放命令为准。本次公开包验收没有重新运行训练或进行新的在线模型推理。
