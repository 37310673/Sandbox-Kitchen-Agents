"""Canonical identities for the compositional kitchen's orders and finished dishes."""
from collections import Counter
from itertools import combinations, combinations_with_replacement


VEGETABLES = ("onion", "tomato", "carrot", "lettuce")


def _encode(family, vegetables, beef=0):
    counts = Counter(vegetables)
    values = tuple(counts[name] for name in VEGETABLES)
    if family == "burger":
        values = (beef, *values)
    prefix = {"soup": "soup4", "salad": "salad", "burger": "burger4"}[family]
    return prefix + ":" + ",".join(map(str, values))


SOUPS, SALADS = (
    tuple(_encode(family, group) for size in (1, 2, 3)
          for group in combinations_with_replacement(VEGETABLES, size))
    for family in ("soup", "salad")
)
BURGERS = tuple(_encode("burger", group, beef) for beef in (0, 1) for size in (0, 1, 2)
                for group in combinations(VEGETABLES, size) if beef or group)
RECIPES = (*SOUPS, *SALADS, *BURGERS)
_IDS = frozenset(RECIPES)
_ALIASES = {key.replace("soup4:", "soup:").rsplit(",", 1)[0]: key
            for key in SOUPS if key.endswith(",0")}
_ALIASES.update(lettuce_burger=_encode("burger", ["lettuce"]),
                beef_burger=_encode("burger", [], 1),
                combo_burger=_encode("burger", ["lettuce"], 1))


def canonical_recipe(recipe):
    if isinstance(recipe, str):
        canonical = _ALIASES.get(recipe, recipe)
        if canonical in _IDS:
            return canonical
    raise ValueError(f"Unrecognized composition recipe: {recipe}")


def recipe_card(recipe):
    """Describe the requested food, independent of preparation or assembly order."""
    prefix, encoded = canonical_recipe(recipe).split(":")
    family = {"soup4": "soup", "salad": "salad", "burger4": "burger"}[prefix]
    counts = [int(n) for n in encoded.split(",")]
    beef = counts.pop(0) if family == "burger" else 0
    vegetables = {name: n for name, n in zip(VEGETABLES, counts) if n}
    parts = [name if n == 1 else f"{n}× {name}" for name, n in vegetables.items()]
    if beef:
        parts.insert(0, "beef")
    return {"family": family, "vegetables": vegetables, "beef": beef, "bread": family == "burger",
            "name": (" & ".join(parts) + " " + family).capitalize()}


def recipe_stations(recipe):
    card = recipe_card(recipe)
    stations = {"serve", "plates", *card["vegetables"]}
    if card["family"] == "soup":
        return stations | {"pot"}
    if card["vegetables"]:
        stations.add("board")
    if card["bread"]:
        stations.add("bread")
    if card["beef"]:
        stations.update(("beef", "pan"))
    return stations


def identify_components(tokens):
    """Return a receipt ID, including an incomplete receipt for a plated mistake."""
    if len(tokens) == 1 and tokens[0] in SOUPS:
        return tokens[0]
    vegetables = [token[8:] for token in tokens if token.startswith("chopped_")]
    beef = tokens.count("cooked_beef")
    bread = tokens.count("bread")
    if all(name in VEGETABLES for name in vegetables) and len(vegetables) + beef + bread == len(tokens):
        if not beef and not bread:
            key = _encode("salad", vegetables)
        elif bread == 1:
            key = _encode("burger", vegetables, beef)
        else:
            key = None
        if key in _IDS:
            return key
    return "incomplete:" + "+".join(tokens)
