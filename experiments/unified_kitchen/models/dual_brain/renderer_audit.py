"""Compare the RGB pixels read by the policy across independent lossless PNG encoders."""
import gzip
from hashlib import sha256
from io import BytesIO
import json
import platform
import PIL
from PIL import Image
from deepseek_client import dump
from experiment import HERE, read
from skill_data import DATA
from sandbox_observation import draw_rgb
from training_leakage_audit import digest


def same_rgb(archive, rendered):
    with Image.open(archive) as reference, Image.open(BytesIO(rendered)) as observed:
        return reference.size == observed.size and reference.convert("RGB").tobytes() == observed.convert("RGB").tobytes()


def verify_renderer():
    report = dict(platform=platform.system(), pillow=PIL.__version__, splits={})
    for split in ("train", "validation"):
        data = DATA / (split + ".jsonl.gz")
        shift = None
        decisions = same_encoding = 0
        with gzip.open(data, "rt", encoding="utf8") as source:
            for line in source:
                row = json.loads(line)
                if shift != row["shift"]:
                    shift = row["shift"]
                    replay = read(DATA / "replays" / split / (shift + ".json.gz"))
                rendered = draw_rgb(replay["frames"][row["tick"]]["state"])
                image = DATA / "images" / (row["png_sha256"] + ".png")
                if not same_rgb(image, rendered):
                    raise ValueError(f"Different model input pixels at {shift}, tick {row['tick']}")
                if digest(image) != row["png_sha256"]:
                    raise ValueError(f"Reference PNG digest differs at {shift}, tick {row['tick']}")
                same_encoding += int(sha256(rendered).hexdigest() == row["png_sha256"])
                decisions += 1
        report["splits"][split] = dict(decisions=decisions, identical_rgb=decisions,
                                       identical_png_bytes=same_encoding, dataset_sha256=digest(data))
    dump(HERE / "renderer_audit.json", report)
    print(report, flush=True)


if __name__ == "__main__":
    verify_renderer()
