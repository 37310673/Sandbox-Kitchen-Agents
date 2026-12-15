"""Privileged recipe oracle. All interactions use the same menu, clock, routing and hands as a model."""
class RuleChef:
    def __init__(self, expected):
        self.expected = expected
        self.program = None

    def _prepare(self, food, state):
        yield food["kind"] + ":take"
        if food["cook"] != "raw":
            yield "pan:take"
            desired = "ready" if food["cook"] == "cooked" else "burnt"
            while state()["pan"]["phase"] != desired:
                if state()["pan"]["phase"] == "fire":
                    yield "tool:take"
                    for _ in range(5):
                        yield "pan:use"
                    yield "tool:take"
                else:
                    yield "wait"
            if food["chopped"]:
                yield "pan:take"
            else:
                return "pan"
        if food["chopped"]:
            yield "board:take"
            while not state()["board"]["chopped"]:
                yield "board:use"
            return "board"
        return None

    def _recipe(self, state):
        target = self.expected
        if target.get("event") == "fire_started":
            yield "beef:take"
            yield "pan:take"
            while True:
                yield "wait"
        if target["dish"] == "soup":
            for food in target["items_at_load"]:
                source = yield from self._prepare(food, state)
                if source:
                    yield source + ":take"
                yield "pot:take"
            yield "pot:use"
            yield "plates:take"
            while state()["pot"]["phase"] != "ready":
                yield "wait"
            yield "pot:take"
        else:
            foods = list(target["items"]) + ([target["bun"]] if "bun" in target else [])
            for i, food in enumerate(foods):
                source = yield from self._prepare(food, state)
                if i == 0:
                    yield "plates:take"
                    if source:
                        yield source + ":take"
                    if len(foods) > 1:
                        yield "prep:take"
                else:
                    if source:
                        yield source + ":take"
                    yield "prep:take"
            if len(foods) > 1:
                yield "prep:take"
        yield "serve:take"
        raise RuntimeError("Oracle finished its recipe without serving")

    def act(self, state):
        self.current = state
        if self.program is None:
            self.program = self._recipe(lambda: self.current)
        return next(self.program)
