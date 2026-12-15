"""Single-clock free-composition kitchen. The engine never reads the order rubric."""
from copy import deepcopy
from dataclasses import dataclass, field
from types import SimpleNamespace

from engine import ACTIONS, DIRECTIONS, Kitchen, ordinary_counters, reachable_worktops
from sandbox_recipes import FOODS, can_plate, item, receipt


@dataclass
class SandboxItem:
    kind: str
    chopped: bool = False
    chop_progress: int = 0
    cook_progress: int = 0
    cook_when_chopped: str | None = None

    def __post_init__(self):
        if self.kind not in FOODS:
            raise ValueError(self.kind)

    @property
    def cook(self):
        return "burnt" if self.cook_progress >= 70 else "cooked" if self.cook_progress >= 30 else "raw"

    def tags(self):
        return item(self.kind, self.chopped, self.cook)

    def pack(self):
        return {**self.tags(), "chop_progress": self.chop_progress}


@dataclass
class Plate:
    contents: list = field(default_factory=list)
    soup: list | None = None

    def add(self, food):
        if self.soup is not None or not isinstance(food, SandboxItem):
            return False
        if not can_plate([f.tags() for f in [*self.contents, food]]):
            return False
        self.contents.append(food)
        return True

    def dish(self):
        foods = [f.tags() for f in self.contents]
        return receipt(foods, self.soup) if foods or self.soup is not None else {"dish": "empty"}

    def pack(self):
        return {"kind": "plate", "dish": self.dish()["dish"], "contents": [f.pack() for f in self.contents],
                "soup": {"phase": "ready", "items_at_load": deepcopy(self.soup)} if self.soup else None}


def pack(obj):
    if obj is None or obj == "extinguisher":
        return {"kind": obj} if obj else None
    return obj.pack()


class SandboxKitchen:
    plan = Kitchen.plan
    walkable = Kitchen.walkable

    def __init__(self, level):
        self.level = deepcopy(level)
        self.level_id, self.seed = level["id"], level.get("seed", 0)
        self.grid = list(level["grid"])
        if not self.grid or not self.grid[0] or any(len(row) != len(self.grid[0]) or set(row) - {"#", "."}
                                                    for row in self.grid):
            raise ValueError("Invalid rectangular grid")
        self.sites = {k: tuple(pos) for k, pos in level["sites"].items()}
        self.agent = SimpleNamespace(location=tuple(level["spawn"]))
        self.facing = level["facing"]
        self.horizon = level["horizon"]
        allowed = set(FOODS) | {"plates", "pan", "pot", "board", "prep", "storage", "bin", "tool", "serve"}
        if (not self.walkable(self.agent.location) or self.facing not in DIRECTIONS or self.horizon < 1
                or self.sites.keys() - allowed or len(set(self.sites.values())) != len(self.sites)
                or set(self.sites.values()) - set(reachable_worktops(self.grid, self.agent.location))):
            raise ValueError("Invalid station layout, spawn, or clock")
        self.counter_positions = ordinary_counters(self.grid, self.sites, self.agent.location)
        self.station_positions = {**self.sites, **self.counter_positions}
        self.targets = {pos: name for name, pos in self.station_positions.items()}
        self.surfaces = dict.fromkeys(["board", "prep", "storage", "tool", *self.counter_positions])
        if "tool" in self.sites:
            self.surfaces["tool"] = "extinguisher"
        self.hand = self.pan = self.pot_elapsed = None
        self.fire = False
        self.fire_progress = self.tick = 0
        self.pot, self.fire_ticks, self.deliveries = [], [], []
        self.served_chop_states = []
        self.events = ["start"]

    @property
    def done(self):
        return self.tick >= self.horizon or bool(self.deliveries)

    def _transfer(self, obj):
        hand = self.hand
        if hand is None and obj is None:
            return obj, "no_effect"
        if hand is None:
            self.hand = obj
            return None, "picked_up"
        if isinstance(hand, Plate) and hand.add(obj):
            return None, "plated"
        if isinstance(obj, Plate) and obj.add(hand):
            self.hand = None
            return obj, "plated"
        if obj is None:
            self.hand = None
            return hand, "placed"
        return obj, "no_effect"

    def _take(self, target):
        hand = self.hand
        if target in FOODS:
            food = SandboxItem(target)
            if hand is None:
                self.hand = food
                return "dispensed"
            if isinstance(hand, Plate) and hand.add(food):
                return "plated"
        elif target == "plates":
            if hand is None:
                self.hand = Plate()
                return "took_plate"
            if isinstance(hand, SandboxItem):
                self.hand = Plate([hand])
                return "plated"
            if isinstance(hand, Plate) and hand.dish()["dish"] == "empty":
                self.hand = None
                return "returned_plate"
        elif target == "pot":
            if isinstance(hand, SandboxItem) and self.pot_elapsed is None and len(self.pot) < 3:
                self.pot.append(hand.pack())
                self.hand = None
                return "pot_loaded"
            if isinstance(hand, Plate) and hand.dish()["dish"] == "empty" and self.pot_elapsed == 20:
                hand.soup = [{k: f[k] for k in ("kind", "chopped", "cook")} for f in self.pot]
                self.pot, self.pot_elapsed = [], None
                return "soup_plated"
        elif target == "pan" or target == "board":
            if target == "pan" and self.fire:
                return "no_effect"
            obj = self.pan if target == "pan" else self.surfaces["board"]
            if obj is None and not isinstance(hand, SandboxItem):
                return "no_effect"
            updated, event = self._transfer(obj)
            if target == "pan":
                self.pan = updated
            else:
                self.surfaces["board"] = updated
            return event
        elif target in self.surfaces:
            self.surfaces[target], event = self._transfer(self.surfaces[target])
            return event
        elif target == "serve" and isinstance(hand, Plate) and hand.dish()["dish"] != "empty":
            self.served_chop_states = [(food.kind, food.cook_when_chopped) for food in hand.contents]
            self.deliveries.append({"tick": self.tick + 1, "receipt": hand.dish()})
            self.hand = None
            return "served"
        elif target == "bin" and hand is not None and hand != "extinguisher":
            self.hand = Plate() if isinstance(hand, Plate) and hand.dish()["dish"] != "empty" else None
            return "discarded"
        return "no_effect"

    def _use(self, target):
        if target == "pan" and self.hand == "extinguisher" and self.fire:
            self.fire_progress += 1
            if self.fire_progress == 5:
                self.fire = False
                self.fire_progress = 0
                return "fire_out"
            return "sprayed"
        if self.hand is None:
            food = self.surfaces["board"]
            if target == "board" and food and not food.chopped:
                food.chop_progress += 1
                food.chopped = food.chop_progress == 8
                if food.chopped:
                    food.cook_when_chopped = food.cook
                return "chopped" if food.chopped else "chopping"
            if target == "pot" and self.pot and self.pot_elapsed is None:
                self.pot_elapsed = 0
                return "soup_started"
        return "no_effect"

    def step(self, action):
        if self.done or action not in ACTIONS:
            raise ValueError(f"Primitive unavailable at tick {self.tick}: {action}")
        x, y = self.agent.location
        dx, dy = DIRECTIONS[action if action in DIRECTIONS else self.facing]
        dest = (x + dx, y + dy)
        if action in DIRECTIONS:
            self.facing = action
            event = "faced_counter"
            if self.walkable(dest):
                self.agent.location = dest
                event = "walked"
        elif action == "wait":
            event = "waited"
        else:
            target = self.targets.get(dest)
            event = self._take(target) if action == "take" else self._use(target)
        self.events = [event]
        self.tick += 1
        if self.pot_elapsed is not None and self.pot_elapsed < 20:
            self.pot_elapsed += 1
            if self.pot_elapsed == 20:
                self.events.append("soup_ready")
        if self.pan and self.pan.cook_progress < 70:
            self.pan.cook_progress += 1
            if self.pan.cook_progress == 30:
                self.events.append("pan_ready")
            if self.pan.cook_progress == 70:
                self.fire = True
                self.events.append("fire_started")
                self.fire_ticks.append(self.tick)
        return self.snapshot()

    def snapshot(self):
        pan_phase = ("empty" if self.pan is None else "fire" if self.fire else
                     {"raw": "cooking", "cooked": "ready", "burnt": "burnt"}[self.pan.cook])
        pot_phase = ("ready" if self.pot_elapsed == 20 else "cooking" if self.pot_elapsed is not None
                     else "loading" if self.pot else "empty")
        return {"ruleset": "sandbox", "level_id": self.level_id, "seed": self.seed, "grid": list(self.grid),
                "sites": {k: list(v) for k, v in self.sites.items()}, "tick": self.tick, "horizon": self.horizon,
                "done": self.done, "chef": {"pos": list(self.agent.location), "facing": self.facing,
                                            "hand": pack(self.hand)},
                **{k: pack(self.surfaces[k]) for k in ("board", "prep", "storage", "tool")},
                "counter_items": {k: pack(self.surfaces[k]) for k in self.counter_positions if self.surfaces[k]},
                "pot": {"phase": pot_phase, "ingredients": deepcopy(self.pot),
                        "progress": self.pot_elapsed or 0, "duration": 20},
                "pan": {"phase": pan_phase, "item": pack(self.pan), "progress": self.pan.cook_progress
                        if self.pan else 0, "duration": 30, "burn_at": 70, "fire_progress": self.fire_progress},
                "orders": [] if self.done else [{"id": 1, "request": self.level["request"], "issued": 0,
                                                   "deadline": self.horizon}],
                "request": self.level["request"], "deliveries": deepcopy(self.deliveries), "expired": [],
                "score": len(self.deliveries), "last_event": self.events[-1], "events": list(self.events),
                "fire_ticks": list(self.fire_ticks)}
