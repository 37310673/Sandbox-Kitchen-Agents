"""Read-only access to the versioned solo-kitchen benchmark and its train labels."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3

DATABASE = Path(__file__).resolve().parent / "kitchen_levels.sqlite3"
STRESS_MANIFEST = DATABASE.parent / "stress_v1/manifest.json"


def _connect():
    conn = sqlite3.connect(DATABASE.as_uri() + "?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def default_level_id():
    return "S-TR-001"


def list_levels(track=None, split=None):
    """List the v1.1 levels, or the separately registered long shifts with split='stress'."""
    if split == "stress":
        fields = ("id", "track", "split", "kind", "suite", "condition", "pair_id", "title", "layout",
                  "layout_family", "geometry_sha256", "palette", "recipes", "order_count", "horizon")
        levels = json.loads(STRESS_MANIFEST.read_bytes())["levels"]
        return [{key: level[key] for key in fields} for level in levels
                if track is None or level["track"] == track]
    query = "SELECT metadata FROM levels WHERE (? IS NULL OR track=?) AND (? IS NULL OR split=?) ORDER BY serial"
    with closing(_connect()) as db:
        return [json.loads(row[0]) for row in db.execute(query,(track,track,split,split))]


def get_level(level_id):
    if isinstance(level_id, str) and "-ST-" in level_id:
        for level in json.loads(STRESS_MANIFEST.read_bytes())["levels"]:
            if level["id"] == level_id:
                return level
        raise KeyError(level_id)
    with closing(_connect()) as db:
        row = db.execute("SELECT config FROM levels WHERE id=?", (level_id,)).fetchone()
        if row is None:
            raise KeyError(level_id)
        return json.loads(row[0])


def iter_training_demos(track=None):
    """Yield complete supervised trajectories; no test or validation action table is stored."""
    with closing(_connect()) as db:
        for meta in list_levels(track,"train"):
            rows = db.execute("SELECT tick,action,primitive_moves,public_state,input_sha256 "
                              "FROM train_decisions WHERE level_id=? ORDER BY decision_index",(meta["id"],))
            steps = [{"tick":r[0],"action":r[1],"moves":json.loads(r[2]),"public":json.loads(r[3]),
                      "input_sha256":r[4]} for r in rows]
            yield {"level_id":meta["id"],"track":meta["track"],"steps":steps}


def iter_training_examples(track=None):
    """Yield (original PNG bytes, English prompt, available action IDs, teacher action) from SQLite."""
    import hashlib
    query = """SELECT d.tick, d.action, i.png, p.prefix, d.public_state, d.input_sha256
               FROM train_decisions d JOIN images i ON i.sha256=d.image_sha256
               JOIN prompts p ON p.id=d.prompt_id WHERE d.level_id=? ORDER BY d.decision_index"""
    with closing(_connect()) as db:
        for meta in list_levels(track,"train"):
            choices=json.loads(db.execute("SELECT choices FROM action_menus WHERE level_id=?",
                                         (meta["id"],)).fetchone()[0])
            actions=tuple(option["value"] for option in choices)
            for tick,action,image,prefix,public,expected in db.execute(query,(meta["id"],)):
                text=prefix+public
                actual=hashlib.sha256(image+b"\0"+text.encode()).hexdigest()
                if actual!=expected or action not in actions:
                    raise ValueError(f"Invalid training example: {meta['id']} at {tick}")
                yield image,text,actions,action
