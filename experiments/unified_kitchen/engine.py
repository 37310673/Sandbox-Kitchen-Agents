"""Single-clock, single-chef soup and burger service on configurable kitchen maps.

DPT's portable world objects implement movement/carrying, chopping, beef heating,
plate contents, dispensers and extinguisher progress. This module owns the two
key bindings, mixed-soup vessel, public observations and order ledger.
"""
from collections import Counter, deque
from copy import deepcopy
import json
from pathlib import Path
from random import Random

if __package__:
    from .vendor.dpt import world_objects as dpt
else:
    from vendor.dpt import world_objects as dpt


VENDOR = Path(__file__).resolve().parent / "vendor" / "dpt"
LAYOUT = json.loads((VENDOR / "burger_s.json").read_text(encoding="utf-8"))
DIRECTIONS = {"up": (0, -1), "down": (0, 1), "left": (-1, 0), "right": (1, 0)}
NATIVE_FACING = {"left": 1, "right": 2, "down": 3, "up": 4}
ACTIONS = (*DIRECTIONS, "wait", "take", "use")
VEGETABLES = ("onion", "tomato", "carrot")
SOUPS = tuple(
    f"soup:{onions},{tomatoes},{size - onions - tomatoes}"
    for size in range(1, 4)
    for onions in range(size + 1)
    for tomatoes in range(size - onions + 1)
)
BURGERS = {
    "lettuce_burger": frozenset(("bread", "chopped_lettuce")),
    "beef_burger": frozenset(("bread", "cooked_beef")),
    "combo_burger": frozenset(("bread", "chopped_lettuce", "cooked_beef")),
}
RECIPES = (*SOUPS, *BURGERS)
SUPPLIERS = {"onion": dpt.OnionStation, "tomato": dpt.TomatoStation,
             "carrot": dpt.CarrotStation, "lettuce": dpt.LettuceStation,
             "beef": dpt.BeefStation, "bread": dpt.BreadStation, "plates": dpt.PlateStation}
SOUP_TICKS = 20


class Soup(dpt.DynamicObject, dpt.Food):
    recipe_prefix = "soup:"
    vegetables = VEGETABLES

    def __init__(self, location, ingredients):
        super().__init__(location)
        counts = Counter(ingredients)
        self.recipe = self.recipe_prefix + ",".join(str(counts[name]) for name in self.vegetables)

    def done(self):
        return True

    def file_name(self):
        return "Soup"


def component(obj):
    if isinstance(obj, Soup):
        return obj.recipe
    if isinstance(obj, dpt.Bread):
        return "bread"
    if isinstance(obj, dpt.Lettuce) and obj.done():
        return "chopped_lettuce"
    if isinstance(obj, dpt.Beef):
        if obj.overcooked():
            return "burnt_beef"
        if obj.done():
            return "cooked_beef"
    return None


def pack(obj):
    if obj is None:
        return None
    if isinstance(obj, dpt.Plate):
        return {"kind": "plate", "contents": [component(food) for food in obj.content]}
    if isinstance(obj, dpt.Lettuce):
        return {"kind": "lettuce", "state": "chopped" if obj.done() else "raw",
                "progress": obj.chop_num}
    if isinstance(obj, dpt.Beef):
        state = "burnt" if obj.overcooked() else "cooked" if obj.done() else "raw"
        return {"kind": "beef", "state": state}
    if isinstance(obj, dpt.FireExtinguisher):
        return {"kind": "extinguisher"}
    return {"kind": type(obj).__name__.lower()}


def plate_add(plate, item):
    """An empty plate can take soup; a burger plate can take distinct components."""
    token = component(item)
    existing = [component(food) for food in plate.content]
    if token is None or token in existing:
        return False
    if existing and (token.startswith("soup:") or existing[0].startswith("soup:")):
        return False
    plate.add_content(item)
    item.move_to(plate.location)
    return True


def dish_name(plate):
    tokens = [component(item) for item in plate.content]
    if len(tokens) == 1 and tokens[0].startswith("soup:"):
        return tokens[0]
    for recipe, required in BURGERS.items():
        if len(tokens) == len(required) and set(tokens) == required:
            return recipe
    return "incomplete:" + "+".join(tokens)


def layout_sites():
    names = {"CutBoard": "board", "DeliverSquare": "serve", "BeefStation": "beef",
             "BreadStation": "bread", "LettuceStation": "lettuce", "PlateStation": "plates",
             "Pan": "pan", "Dustbin": "bin", "FireExtinguisher": "tool"}
    sites = {}
    for entry in LAYOUT["STATIC_OBJECTS"] + LAYOUT["DYNAMIC_OBJECTS"]:
        name, conf = next(iter(entry.items()))
        sites[names[name]] = (conf["X_POSITION"][0], conf["Y_POSITION"][0])
    sites.update(prep=(2, 5), storage=(3, 5), onion=(2, 0), tomato=(0, 1),
                 carrot=(5, 1), pot=(5, 2))
    return sites


def reachable_worktops(grid, spawn=None):
    floor = {(x, y) for y, row in enumerate(grid) for x, tile in enumerate(row) if tile == "."}
    if spawn is not None:
        reachable = {tuple(spawn)}
        todo = deque(reachable)
        while todo:
            x, y = todo.popleft()
            for dx, dy in DIRECTIONS.values():
                pos = (x + dx, y + dy)
                if pos in floor and pos not in reachable:
                    reachable.add(pos)
                    todo.append(pos)
        floor = reachable
    return [(x, y) for y, row in enumerate(grid) for x, tile in enumerate(row)
            if tile == "#" and any((x + dx, y + dy) in floor for dx, dy in DIRECTIONS.values())]


def ordinary_counters(grid, sites, spawn=None):
    """Give each reachable, unequipped worktop a stable coordinate-based action ID."""
    stations = {tuple(pos) for pos in sites.values()}
    return {f"counter_{x}_{y}": (x, y) for x, y in reachable_worktops(grid, spawn)
            if (x, y) not in stations}


def read_map(level):
    grid, sites = level["grid"], level["sites"]
    if not grid or not grid[0] or any(not isinstance(row, str) or
            len(row) != len(grid[0]) or set(row) - {"#", "."} for row in grid):
        raise ValueError("The level grid must be rectangular and made of # and . tiles")
    if set(sites) - layout_sites().keys():
        raise ValueError("The level contains unknown station IDs")
    def cell(pos):
        if len(pos) != 2 or any(type(v) is not int for v in pos):
            raise ValueError("A coordinate must contain two integers")
        x, y = pos
        if 0 <= x < len(grid[0]) and 0 <= y < len(grid):
            return grid[y][x]
        return None

    spawn, facing = level["spawn"], level["facing"]
    if cell(spawn) != "." or facing not in DIRECTIONS:
        raise ValueError("Invalid level spawn or facing")
    if any(cell(pos) != "#" for pos in sites.values()):
        raise ValueError("Stations must be on counter tiles")
    sites = {name: tuple(pos) for name, pos in sites.items()}
    if len(sites) != len(set(sites.values())):
        raise ValueError("Stations overlap")
    if set(sites.values()).difference(reachable_worktops(grid, spawn)):
        raise ValueError("Every station must be reachable from the level spawn")
    return list(grid), sites, tuple(spawn), facing


def recipe_stations(recipe):
    needed = {"plates", "serve"}
    if recipe.startswith("soup:"):
        counts = map(int, recipe[5:].split(","))
        needed.update(food for food, count in zip(VEGETABLES, counts) if count)
        return needed | {"pot"}
    needed.update(("bread", "prep"))
    if "chopped_lettuce" in BURGERS[recipe]:
        needed.update(("lettuce", "board"))
    if "cooked_beef" in BURGERS[recipe]:
        needed.update(("beef", "pan"))
    return needed


def route(game, target):
    """Shortest steps to face the named counter. Bumping a counter only turns the chef."""
    position, facing = tuple(game.agent.location), game.facing
    if target not in game.station_positions:
        raise ValueError(f"Station is not in this level: {target}")
    goal = game.station_positions[target]
    # The archived burger_s recordings used clockwise tie-breaking between shortest paths.
    directions = ("up", "right", "down", "left") if game.level_id is None else DIRECTIONS
    queue = deque([((position, facing), ())])
    seen = {(position, facing)}
    while queue:
        (pos, direction), path = queue.popleft()
        dx, dy = DIRECTIONS[direction]
        if (pos[0] + dx, pos[1] + dy) == goal:
            return list(path)
        for direction in directions:
            dx, dy = DIRECTIONS[direction]
            step = (pos[0] + dx, pos[1] + dy)
            candidate = (step if game.walkable(step) else pos, direction)
            if candidate not in seen:
                seen.add(candidate)
                queue.append((candidate, path + (direction,)))
    raise ValueError(f"Unreachable station: {target}")


class Kitchen:
    vegetables = VEGETABLES
    board_food = dpt.Lettuce
    soup_item = Soup
    stations_for_recipe = staticmethod(recipe_stations)
    add_to_plate = staticmethod(plate_add)
    identify_dish = staticmethod(dish_name)
    pack_item = staticmethod(pack)

    @staticmethod
    def canonical_recipe(recipe):
        if recipe not in RECIPES:
            raise ValueError(f"Unrecognized recipe: {recipe}")
        return recipe

    def __init__(self, seed=0, orders=None, horizon=320, level=None):
        self.level_id = None
        if level is not None:
            self.level_id = level["id"]
            if not isinstance(self.level_id, str) or not self.level_id:
                raise ValueError("A level needs a nonempty ID")
            seed, orders, horizon = level.get("seed", 0), level["orders"], level["horizon"]
        if type(horizon) is not int or horizon < 1:
            raise ValueError("horizon must be a positive integer")
        self.seed, self.horizon, self.tick = seed, horizon, 0
        self.grid = [row.replace("-", "#").replace(" ", ".")
                     for row in LAYOUT["LEVEL_LAYOUT"].splitlines()]
        self.sites = layout_sites()
        spawn = (LAYOUT["AGENTS"][0]["X_POSITION"][0], LAYOUT["AGENTS"][0]["Y_POSITION"][0])
        facing = "up"
        if level is not None:
            self.grid, self.sites, spawn, facing = read_map(level)
        elif seed:
            rng = Random(seed)
            spawn = rng.choice([(x, y) for y, row in enumerate(self.grid)
                                for x, tile in enumerate(row) if tile == "."])
            facing = rng.choice(list(DIRECTIONS))
        self.counter_positions = ordinary_counters(self.grid, self.sites, spawn)
        self.station_positions = {**self.sites, **self.counter_positions}
        self.targets = {pos: name for name, pos in self.station_positions.items()}
        self.dispensers = {name: factory(self.sites[name]) for name, factory in SUPPLIERS.items()
                           if name in self.sites}
        self.agent = dpt.Agent(spawn, "blue", "chef", 0)
        self.facing = facing
        self.agent.change_orientation(NATIVE_FACING[facing])
        self.board = dpt.CutBoard(self.sites["board"]) if "board" in self.sites else None
        self.pan = dpt.Pan(self.sites["pan"]) if "pan" in self.sites else None
        self.fire = None
        self.pot_ingredients = []
        self.pot_elapsed = None
        self.surfaces = {"prep": None, "storage": None,
                         "tool": dpt.FireExtinguisher(self.sites["tool"]) if "tool" in self.sites else None}
        self.surfaces.update(dict.fromkeys(self.counter_positions))
        self.score = 0
        self.last_event = "start"
        self.deliveries = []
        self.expired = []
        self.pending = []
        self.orders = []
        schedule = ["soup:1,1,1", "combo_burger"] if orders is None else orders
        if isinstance(schedule, (str, bytes)):
            raise ValueError("orders must be a sequence of recipe IDs or ticket dictionaries")
        for index, entry in enumerate(schedule, 1):
            if isinstance(entry, str):
                entry = {"recipe": entry}
            recipe = self.canonical_recipe(entry["recipe"])
            issued, deadline = entry.get("issued", 0), entry.get("deadline", horizon)
            if level is not None:
                missing = self.stations_for_recipe(recipe) - self.sites.keys()
                if missing:
                    raise ValueError(f"{recipe} is missing stations: {', '.join(sorted(missing))}")
            if type(issued) is not int or type(deadline) is not int or not 0 <= issued < deadline <= horizon:
                raise ValueError("Each ticket needs 0 <= issued < deadline <= horizon")
            self.pending.append({"id": index, "recipe": recipe, "issued": issued, "deadline": deadline})
        self._tickets()
        if level is not None:
            for command in level.get("prefix", ()):
                moves = (command,) if command in ACTIONS else self.plan(command)
                for move in moves:
                    self.step(move)
            if self.done:
                raise ValueError("This level has ended at its handoff")

    def plan(self, value):
        if value == "wait":
            return ["wait"]
        target, _, verb = value.partition(":")
        if verb not in ("take", "use") or (verb == "use" and target in self.counter_positions):
            raise ValueError(f"Unknown station command: {value}")
        return route(self, target) + [verb]

    @property
    def done(self):
        return self.tick >= self.horizon or not (self.orders or self.pending)

    def walkable(self, pos):
        x, y = pos
        return 0 <= y < len(self.grid) and 0 <= x < len(self.grid[y]) and self.grid[y][x] == "."

    def _tickets(self):
        for ticket in self.orders[:]:
            if ticket["deadline"] <= self.tick:
                self.expired.append(dict(ticket, tick=self.tick))
                self.orders.remove(ticket)
                self.score -= 10
        for ticket in self.pending[:]:
            if ticket["issued"] <= self.tick:
                self.orders.append(ticket)
                self.pending.remove(ticket)

    def _deliver(self):
        plate = self.agent.holding
        if not isinstance(plate, dpt.Plate) or not plate.content:
            return "serve_unavailable"
        recipe = self.identify_dish(plate)
        ticket = min((o for o in self.orders if o["recipe"] == recipe),
                     key=lambda o: (o["deadline"], o["id"]), default=None)
        points = 20 if ticket else -10
        if ticket:
            self.orders.remove(ticket)
        self.score += points
        self.deliveries.append({"tick": self.tick + 1, "id": ticket["id"] if ticket else None,
                                "recipe": recipe, "correct": bool(ticket), "points": points})
        self.agent.holding = None
        return "served_correct" if ticket else "served_wrong"

    def _surface(self, name):
        hand = self.agent.holding
        item = self.surfaces[name]
        if hand is None and item is not None:
            self.agent.grab(item)
            self.surfaces[name] = None
            return f"picked_up_{name}"
        if hand is not None and item is None:
            if name == "tool" and not isinstance(hand, dpt.FireExtinguisher):
                return "tool_home_reserved"
            self.surfaces[name] = hand
            self.agent.put_down(self.station_positions[name])
            return f"set_down_{name}"
        if name != "tool" and hand is not None and item is not None:
            if isinstance(item, dpt.Plate) and self.add_to_plate(item, hand):
                self.agent.holding = None
                return "assembled"
            if isinstance(hand, dpt.Plate) and self.add_to_plate(hand, item):
                self.surfaces[name] = None
                return "assembled"
        return "no_effect"

    def _board_take(self):
        hand, veg = self.agent.holding, self.board.content
        if veg is None and isinstance(hand, self.board_food):
            self.board.content = hand
            self.agent.put_down(self.sites["board"])
            return "placed_" + type(hand).__name__.lower()
        if veg is not None and hand is None:
            self.agent.grab(veg)
            self.board.content = None
            return "picked_up_" + type(veg).__name__.lower()
        if veg is not None and isinstance(hand, dpt.Plate) and self.add_to_plate(hand, veg):
            self.board.content = None
            return "plated_" + type(veg).__name__.lower()
        return "no_effect"

    def _pan_take(self):
        hand, beef = self.agent.holding, self.pan.content
        if beef is None and isinstance(hand, dpt.Beef) and hand.fresh():
            self.pan.content = hand
            self.agent.put_down(self.sites["pan"])
            return "placed_beef"
        if beef is not None and self.fire is None and isinstance(hand, dpt.Plate) and self.add_to_plate(hand, beef):
            self.pan.content = None
            return "plated_beef"
        return "no_effect"

    def _pot_take(self):
        hand = self.agent.holding
        if hand is None:
            return "no_effect"
        kind = type(hand).__name__.lower()
        if kind in self.vegetables and self.pot_elapsed is None and len(self.pot_ingredients) < 3:
            self.pot_ingredients.append(kind)
            self.agent.holding = None
            return "loaded_" + kind
        if self.pot_elapsed == SOUP_TICKS and isinstance(hand, dpt.Plate):
            if self.add_to_plate(hand, self.soup_item(self.sites["pot"], self.pot_ingredients)):
                self.pot_elapsed = None
                self.pot_ingredients = []
                return "plated_soup"
        return "no_effect"

    def _take(self, target):
        hand = self.agent.holding
        if target in self.dispensers and hand is None:
            self.agent.grab(self.dispensers[target].get_food())
            return "picked_up_" + target
        if target == "plates" and isinstance(hand, dpt.Plate) and not hand.content:
            self.agent.holding = None
            return "returned_plate"
        if target in self.surfaces:
            return self._surface(target)
        if target == "board":
            return self._board_take()
        if target == "pan":
            return self._pan_take()
        if target == "pot":
            return self._pot_take()
        if target == "serve":
            return self._deliver()
        if target == "bin" and hand is not None:
            if isinstance(hand, dpt.Plate):
                if hand.content:
                    hand.content.clear()
                    return "emptied_plate"
                self.agent.holding = None
                return "discarded_plate"
            elif not isinstance(hand, dpt.FireExtinguisher):
                self.agent.holding = None
                return "discarded"
        return "no_effect"

    def _use(self, target):
        hand = self.agent.holding
        if target == "board" and hand is None and self.board.content is not None:
            if self.board.action([self.board.content], self.agent):
                return "chopped"
        if target == "pot" and hand is None and self.pot_ingredients and self.pot_elapsed is None:
            self.pot_elapsed = 0
            return "started_soup"
        if target == "pan" and isinstance(hand, dpt.FireExtinguisher) and self.fire is not None:
            self.fire.putoff()
            if self.fire.put_num >= self.fire.max_put_num:
                self.fire = None
                return "fire_out"
            return "sprayed"
        return "no_effect"

    def _advance_cookware(self):
        if self.pot_elapsed is not None:
            self.pot_elapsed = min(self.pot_elapsed + 1, SOUP_TICKS)
        beef = self.pan.content if self.pan else None
        if beef is not None and not beef.overcooked():
            self.pan.progress([beef])
            if beef.overcooked():
                self.fire = dpt.Fire(self.sites["pan"])

    def step(self, action):
        if action not in ACTIONS:
            raise ValueError(f"Unknown primitive: {action}")
        if self.done:
            raise ValueError("Shift finished")
        x, y = self.agent.location
        if action in DIRECTIONS:
            self.facing = action
            self.agent.change_orientation(NATIVE_FACING[action])
            dx, dy = DIRECTIONS[action]
            dst = x + dx, y + dy
            if self.walkable(dst):
                self.agent.move_to(dst)
                self.last_event = "walked"
            else:
                self.last_event = "faced_counter"
        elif action == "wait":
            self.last_event = "waited"
        else:
            dx, dy = DIRECTIONS[self.facing]
            target = self.targets.get((x + dx, y + dy))
            self.last_event = self._take(target) if action == "take" else self._use(target)
        self._advance_cookware()
        self.tick += 1
        self._tickets()
        return self.snapshot()

    def _pan_state(self):
        beef = self.pan.content if self.pan else None
        phase = "empty"
        progress = 0
        if beef is not None:
            progress = beef.min_progress - beef.current_progress
            if self.fire is not None:
                phase = "fire"
            elif beef.overcooked():
                phase = "burnt"
            else:
                phase = "ready" if beef.done() else "cooking"
        return {"phase": phase, "progress": progress, "duration": 30,
                "burn_at": 70, "fire_progress": self.fire.put_num if self.fire else 0}

    def snapshot(self):
        pot_phase = "empty"
        if self.pot_elapsed is not None:
            pot_phase = "ready" if self.pot_elapsed == SOUP_TICKS else "cooking"
        elif self.pot_ingredients:
            pot_phase = "loading"
        state = {
            "seed": self.seed, "tick": self.tick, "horizon": self.horizon, "done": self.done,
            "grid": self.grid[:], "sites": {name: list(pos) for name, pos in self.sites.items()},
            "chef": {"pos": list(self.agent.location), "facing": self.facing,
                     "hand": self.pack_item(self.agent.holding)},
            "board": self.pack_item(self.board.content) if self.board else None,
            **{name: self.pack_item(self.surfaces[name]) for name in ("prep", "storage", "tool")},
            "pot": {"phase": pot_phase, "ingredients": self.pot_ingredients[:],
                    "progress": self.pot_elapsed or 0, "duration": SOUP_TICKS},
            "pan": self._pan_state(), "orders": deepcopy(self.orders), "expired": deepcopy(self.expired),
            "deliveries": deepcopy(self.deliveries), "score": self.score, "last_event": self.last_event,
        }
        if self.level_id is not None:
            state["level_id"] = self.level_id
        occupied = {name: self.pack_item(self.surfaces[name]) for name in self.counter_positions
                    if self.surfaces[name] is not None}
        if occupied:
            state["counter_items"] = occupied
        return state
