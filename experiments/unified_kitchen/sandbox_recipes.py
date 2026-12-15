"""Structured dish receipts and the separate, exact sandbox order judge."""
from collections import Counter
from copy import deepcopy

from composition_recipes import identify_components, recipe_card

FOODS = ("onion", "tomato", "carrot", "lettuce", "beef", "bread", "spinach", "chicken", "fish")


def item(kind, chopped=False, cook="raw"):
    if kind not in FOODS or cook not in ("raw", "cooked", "burnt") or type(chopped) is not bool:
        raise ValueError("Invalid ingredient specification")
    return {"kind": kind, "chopped": chopped, "cook": cook}


def whole_bread(food):
    return food["kind"] == "bread" and not food["chopped"]


def can_plate(foods):
    buns = sum(map(whole_bread, foods))
    return buns <= 1 and 1 <= len(foods) <= 3 + buns


def receipt(foods, soup=None):
    if soup is not None:
        if foods or not 1 <= len(soup) <= 3:
            raise ValueError("A soup occupies one plate")
        return {"dish": "soup", "phase": "ready", "items_at_load": [item(**f) for f in soup]}
    if not can_plate(foods):
        raise ValueError("Invalid plate contents")
    foods = [item(**f) for f in foods]
    bun = next((f for f in foods if whole_bread(f)), None)
    if bun and len(foods) > 1:
        foods.remove(bun)
        return {"dish": "burger", "bun": bun, "items": foods}
    return {"dish": "salad" if all(f["chopped"] for f in foods) else "plate", "items": foods}


def same_receipt(left, right):
    def normalize(dish):
        result = deepcopy(dish)
        key = "items_at_load" if result["dish"] == "soup" else "items"
        result[key] = sorted(tuple(sorted(food.items())) for food in result[key])
        return result
    return normalize(left) == normalize(right)


def adjudicate(expected, deliveries, fire_ticks):
    if expected.get("event") == "fire_started":
        return bool(fire_ticks) and not deliveries
    return len(deliveries) == 1 and same_receipt(deliveries[0]["receipt"], expected)


def legacy_order(recipe):
    card = recipe_card(recipe)
    foods = [item(name, chopped=card["family"] != "soup")
             for name, count in card["vegetables"].items() for _ in range(count)]
    if card["beef"]:
        foods.append(item("beef", cook="cooked"))
    if card["bread"]:
        foods.append(item("bread"))
    return receipt([], foods) if card["family"] == "soup" else receipt(foods)


def legacy_id(dish):
    """Project a sandbox receipt onto original component IDs, rejecting changed states."""
    from composition_recipes import VEGETABLES
    if dish["dish"] == "soup":
        foods = dish["items_at_load"]
        if dish["phase"] != "ready" or any(f != item(f["kind"]) or f["kind"] not in VEGETABLES for f in foods):
            return None
        counts = Counter(f["kind"] for f in foods)
        return identify_components(["soup4:" + ",".join(str(counts[k]) for k in VEGETABLES)])
    components = []
    for food in dish["items"] + ([dish["bun"]] if "bun" in dish else []):
        kind = food["kind"]
        if kind in VEGETABLES and food == item(kind, chopped=True):
            components.append("chopped_" + kind)
        elif food == item("bread"):
            components.append("bread")
        elif food == item("beef", cook="cooked"):
            components.append("cooked_beef")
        else:
            return None
    return identify_components(components)
