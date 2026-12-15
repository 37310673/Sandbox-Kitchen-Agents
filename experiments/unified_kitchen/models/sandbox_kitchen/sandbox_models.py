"""Frozen policies see public RGB, state and presented menu. No private case object enters here."""
import json
import math
import sys
from time import perf_counter

from sandbox_cases import HERE, KITCHEN, sha
from sandbox_observation import caption

PROMPT_PATH = HERE / "prompt.json"
PROMPT = json.loads(PROMPT_PATH.read_bytes())


def csv_menu(options):
    return [o["value"] for o in options]


def legacy_caption(state):
    def pack(obj):
        if not obj:
            return None
        kind = obj["kind"]
        if kind == "plate":
            if obj["soup"]:
                return {"kind": "plate", "contents": ["soup:" + ",".join(
                    str(sum(f["kind"] == v for f in obj["soup"]["items_at_load"])) for v in ("onion","tomato","carrot"))]}
            return {"kind": "plate", "contents": [
                (f["cook"] + "_" if f["cook"] != "raw" else "chopped_" if f["chopped"] else "") + f["kind"]
                for f in obj["contents"]]}
        if kind == "beef":
            return {"kind": kind, "state": obj["cook"]}
        if "chopped" in obj:
            return {"kind": kind, "state": "chopped" if obj["chopped"] else obj["cook"],
                    "progress": obj["chop_progress"]}
        return {"kind": kind}
    public = {"tick": state["tick"], "chef": {"hand": pack(state["chef"]["hand"])},
              "orders": [{**o, "recipe": "customer " + o["request"]} for o in state["orders"]],
              "pot": {**state["pot"], "ingredients": [f["kind"] for f in state["pot"]["ingredients"]]},
              "pan": {k:v for k,v in state["pan"].items() if k != "item"}}
    public.update({k:pack(state[k]) for k in ("board","prep","storage","tool")})
    return caption(state) + "\nCurrent kitchen: " + json.dumps(public,separators=(",",":"))


def make_prompt(state, options, history):
    recent = history[-PROMPT["history_length"]:]
    notes = " / ".join(f'{d["choice"]} -> {",".join(d["events"])}' for d in recent) or "none"
    return PROMPT["user_template"].format(rules=PROMPT["rules"], caption=caption(state), history=notes,
                                          menu=", ".join(csv_menu(options)))


def parse(text, values):
    candidate = text.strip()
    if candidate in values:
        return candidate
    return None


def score_result(values, scores):
    if len(values) != len(scores) or not scores or not all(map(math.isfinite, scores)):
        raise ValueError("Bad score vector")
    return values[max(range(len(scores)), key=scores.__getitem__)]


class FrozenHead:
    def __init__(self, name):
        import torch
        torch.set_num_threads(1)
        self.name = name
        sys.path.insert(0, str(KITCHEN/"models/order_commit"))
        if name == "cnn_c":
            from live_cnn_worker import CnnPolicy
            self.policy = CnnPolicy()
            meta = json.loads((KITCHEN/"models/mixed_course_v1/cnn/C/training.json").read_bytes())
            self.actions = set(meta["actions"])
            if len(self.actions) != 103:
                raise ValueError("Unexpected size for CNN C vocabulary")
        elif name == "a2":
            from live_worker import Policy
            self.policy = Policy()
        else:
            raise ValueError(name)
        self.identity = {**self.policy.identity, "device": "cpu" if name == "cnn_c" else torch.cuda.get_device_name()}

    def batch(self, rows):
        import torch
        rows_used, texts, vectors = [], [], []
        with torch.inference_mode():
            for state, png, options, _ in rows:
                if self.name == "cnn_c":
                    options = [o for o in options if o["value"] in self.actions]
                    text = legacy_caption(state)
                    vectors.append(self.policy.cook(png, text, options))
                else:
                    text = caption(state)
                rows_used.append(options)
                texts.append(text)
            if self.name == "a2":
                from valen_io import compile_item
                predictor = self.policy.predictor
                items = [compile_item(predictor, row[1], text, opts)
                         for row, text, opts in zip(rows, texts, rows_used, strict=True)]
                vectors = [v.float().tolist() for (v,) in predictor.model.forward_state_batch(items, max_tokens=2400)]
        results = []
        for row, opts, text, vector in zip(rows, rows_used, texts, vectors, strict=True):
            values = csv_menu(opts)
            choice = score_result(values, vector)
            results.append((choice, {"values": values, "scores": vector, "input_text": text,
                                      "rgb_sha256": sha(row[1]), "masked": len(row[2])-len(values)}))
        return results


class Qwen:
    def __init__(self):
        sys.path.insert(0, str(KITCHEN/"models/language_kitchen"))
        from prompt_backends import VLLMBatch
        self.backend = VLLMBatch(PROMPT["checkpoint"])
        self.identity = self.backend.identity

    def batch(self, rows):
        calls = [{"system": PROMPT["system"], "user": make_prompt(state, opts, hist), "png": png,
                  "thinking": PROMPT["enable_thinking"]} for state, png, opts, hist in rows]
        traces = [{"calls": [], "input_text": call["user"], "rgb_sha256": sha(call["png"])} for call in calls]
        choices = [None]*len(rows)
        remaining = list(range(len(rows)))
        for attempt in range(PROMPT["retries"]+1):
            if not remaining:
                break
            batch = [calls[i] for i in remaining]
            start = perf_counter()
            replies = self.backend.generate(batch, PROMPT["max_new_tokens"])
            ms = (perf_counter()-start)*1000
            retry = []
            for i, reply in zip(remaining, replies, strict=True):
                traces[i]["calls"].append({**reply, "elapsed_ms": ms, "batch_size": len(batch)})
                choices[i] = parse(reply["text"], csv_menu(rows[i][2]))
                if choices[i] is None and attempt == 0:
                    calls[i]["user"] += PROMPT["retry_suffix"]
                    retry.append(i)
            remaining = retry
        return [(act or PROMPT["fallback"], {**trace, "fallback": act is None})
                for act, trace in zip(choices,traces, strict=True)]
