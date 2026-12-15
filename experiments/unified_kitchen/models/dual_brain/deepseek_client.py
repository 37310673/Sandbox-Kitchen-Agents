"""Offline export. Keep the common JSON writer, disable paid inference."""
from pathlib import Path
import json


def dump(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8", newline="\n")


def ask(*args, **kwargs):
    raise RuntimeError("This release is offline. Replay results with tools/verify.py.")
