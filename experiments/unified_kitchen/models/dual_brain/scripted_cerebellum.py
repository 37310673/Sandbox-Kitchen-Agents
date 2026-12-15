"""One public-state station decision for a single skill."""
from skill_dsl import hand

def action(skill, s, start):
    n, arg, held = skill.name, skill.arg, hand(s)
    if n == "fetch":
        # A revised ticket can start with the previous ingredient still in hand.
        return "bin:take" if held else arg + ":take"
    if n == "chop_held":
        return "board:use" if s["board"] and not s["board"]["chopped"] else "board:take"
    if n == "fry_held":
        phase = s["pan"]["phase"]
        return "pan:take" if phase == "empty" or (arg == "cooked" and phase == "ready") else "wait"
    if n == "load_pot_held":
        return "pot:take"
    if n == "boil_and_serve_soup":
        if held.get("soup"):
            return "serve:take"
        if s["pot"]["phase"] == "loading":
            return "pot:use"
        if not held:
            return "plates:take"
        return "pot:take" if s["pot"]["phase"] == "ready" else "wait"
    if n == "plate_held":
        return "prep:take" if s["prep"] or held.get("kind") == "plate" else "plates:take"
    if n == "serve_plate":
        return "serve:take" if held.get("kind") == "plate" else "prep:take"
    if s["pan"]["phase"] == "fire":
        return "pan:use" if held.get("kind") == "extinguisher" else "tool:take"
    if held.get("kind") == "extinguisher":
        return "tool:take"
    return "bin:take" if held else "pan:take"
