# Skill supervision and training

English · [简体中文](README.zh-CN.md)

[Example row](../docs/examples/train-000.json) · [RGB observation](../docs/examples/train-000.png) · [Training and validation files](../experiments/unified_kitchen/models/dual_brain/skill_dataset/) · [Model interfaces](../docs/DATA_AND_MODELS.md)

Training has 132 shifts and 3,751 labeled station choices. Validation has 18 shifts and 526 choices. PNGs are grouped by the first hexadecimal digit of their hash. For example, `images-0-3.zip` holds hashes starting with 0, 1, 2 or 3. The teacher archive stores all 150 demonstrations. The generator and judge can inspect the final target. A student sees only the current skill and observation and learns the teacher's next station action.

## Verify or unpack

Run at the repository root. The second command optionally extracts the data to the locations expected by the training scripts.

```sh
python tools/verify.py --data-only
python tools/verify.py --data-only --unpack
```

The [generator](../experiments/unified_kitchen/models/dual_brain/skill_data.py) uses seeded orders with familiar ingredients. Use the supplied files for comparisons. PNG encoding may differ even for identical pixels. See the [RGB audit](../experiments/unified_kitchen/models/dual_brain/renderer_audit.json).

## Training code

- **CNN** uses [cnn_skill.py](../experiments/unified_kitchen/models/dual_brain/cnn_skill.py). With the archives extracted and CPU PyTorch, NumPy and Pillow installed, run `python experiments/unified_kitchen/models/dual_brain/cnn_skill.py`. Outputs go to the local `weights/cnn` folder.
- **Valen** uses [valen_skill.py](../experiments/unified_kitchen/models/dual_brain/valen_skill.py). The implementation includes Linux resource monitoring, BF16, LoRA, early stopping and DAgger. Retraining needs a compatible GPU, PyTorch, Transformers, Safetensors, the [Valen runtime](https://github.com/Valen-Team/Valen/tree/f6df4fdbc45bf44a4ffbebaeda53f5fe6e49b339) and local checkpoints in `cache/model/`. See the [4B identity](../results/training/valen-4b/model_identity.json) and [9B provenance](../experiments/unified_kitchen/models/dual_brain/valen_9b_provenance.json).
- **Historical baselines** have an [exposure audit](../experiments/unified_kitchen/models/sandbox_kitchen/training_exposure.json). This package omits private workers, training databases and historical model weights. Paid service entry points are disabled.

The release checks reconstruct saved episodes and verify data. They do not retrain models or issue online inference requests.
