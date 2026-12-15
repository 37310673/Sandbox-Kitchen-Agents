"use strict";
/**
 * Interactive Sandbox Kitchen controller + Replay Viewer.
 *
 * Implements the exact Sandbox Kitchen rule contract from models/sandbox_kitchen/GOAL_AND_PLAN.md:
 *   - Any ingredient (6 classic + spinach, chicken, fish) carries orthogonal {kind, chopped, cook}
 *   - Board chops any item in 8 USE presses
 *   - Pan cooks any item (30 ticks -> cooked, 70 ticks -> burnt + fire_started); pan:take supports
 *     BOTH empty-handed pickup (unlocking sear->chop and sear->boil) AND plate pickup
 *   - Pot boils 1-3 arbitrary items in 20 ticks, preserving exact items_at_load
 *   - Extreme-freedom plating + structured receipt (soup / burger / salad / plate)
 *   - Also loads & scrubs any SandboxKitchen replay JSON exported by Sandbox
 */
(() => {
  const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  const SOUP_TICKS = 20;
  const COOK_TICKS = 30;
  const BURN_TICKS = 70;
  const CHOP_TICKS = 8;
  const FIRE_EXTINGUISH_TICKS = 5;

  const ALL_INGREDIENTS = ["onion", "tomato", "carrot", "lettuce", "beef", "bread", "spinach", "chicken", "fish"];

  const LAYOUTS = {
    all9: {
      name: "Full 9-Ingredient Sandbox",
      grid: [
        "#########",
        "#.......#",
        "#.......#",
        "#.......#",
        "#.......#",
        "#########",
      ],
      sites: {
        onion: [1, 0], tomato: [2, 0], carrot: [3, 0], lettuce: [4, 0], spinach: [5, 0], bread: [7, 0],
        beef: [0, 1], chicken: [0, 2], fish: [0, 3], plates: [0, 4],
        pot: [8, 1], pan: [8, 2], board: [8, 3], serve: [8, 4],
        prep: [2, 5], storage: [3, 5], tool: [5, 5], bin: [6, 5],
      },
      spawn: [4, 2],
      facing: "down",
    },
    classic6: {
      name: "Classic 6 Ingredients",
      grid: [
        "#######",
        "#.....#",
        "#.....#",
        "#.....#",
        "#.....#",
        "#######",
      ],
      sites: {
        onion: [1, 0], tomato: [2, 0], carrot: [3, 0], lettuce: [4, 0], bread: [5, 0],
        beef: [0, 2], plates: [0, 4],
        pot: [6, 1], pan: [6, 2], board: [6, 3], serve: [6, 4],
        prep: [2, 5], storage: [3, 5], tool: [4, 5], bin: [5, 5],
      },
      spawn: [3, 2],
      facing: "down",
    },
    swap_spinach: {
      name: "Matched-Coord: Spinach replaces Lettuce",
      grid: [
        "#######",
        "#.....#",
        "#.....#",
        "#.....#",
        "#.....#",
        "#######",
      ],
      sites: {
        onion: [1, 0], tomato: [2, 0], carrot: [3, 0], spinach: [4, 0], bread: [5, 0],
        beef: [0, 2], plates: [0, 4],
        pot: [6, 1], pan: [6, 2], board: [6, 3], serve: [6, 4],
        prep: [2, 5], storage: [3, 5], tool: [4, 5], bin: [5, 5],
      },
      spawn: [3, 2],
      facing: "down",
    },
    swap_chicken: {
      name: "Matched-Coord: Chicken replaces Beef",
      grid: [
        "#######",
        "#.....#",
        "#.....#",
        "#.....#",
        "#.....#",
        "#######",
      ],
      sites: {
        onion: [1, 0], tomato: [2, 0], carrot: [3, 0], lettuce: [4, 0], bread: [5, 0],
        chicken: [0, 2], plates: [0, 4],
        pot: [6, 1], pan: [6, 2], board: [6, 3], serve: [6, 4],
        prep: [2, 5], storage: [3, 5], tool: [4, 5], bin: [5, 5],
      },
      spawn: [3, 2],
      facing: "down",
    },
    swap_fish: {
      name: "Matched-Coord: Fish replaces Beef",
      grid: [
        "#######",
        "#.....#",
        "#.....#",
        "#.....#",
        "#.....#",
        "#######",
      ],
      sites: {
        onion: [1, 0], tomato: [2, 0], carrot: [3, 0], lettuce: [4, 0], bread: [5, 0],
        fish: [0, 2], plates: [0, 4],
        pot: [6, 1], pan: [6, 2], board: [6, 3], serve: [6, 4],
        prep: [2, 5], storage: [3, 5], tool: [4, 5], bin: [5, 5],
      },
      spawn: [3, 2],
      facing: "down",
    },
  };

  const PRESETS = [
    {
      title: "1. Raw Beef Soup vs Seared Beef Soup",
      desc: "Empty-handed pickup from pan → pot! Compare raw vs seared items_at_load.",
      layout: "all9",
      request: "Boil a beef soup — try once raw directly in pot, and once seared in the pan first!",
      setup: (sim) => {
        // Put a ready-to-pick seared beef on the pan so user can test empty-handed pickup immediately
        sim.pan.item = makeItem("beef", false, 30);
      },
    },
    {
      title: "2. Cooked Chopped Beef Salad",
      desc: "Empty-handed pan pickup → cutting board ×8 → plate with chopped spinach.",
      layout: "all9",
      request: "Make a salad of seared chopped beef and chopped spinach (no bun).",
      setup: (sim) => {
        sim.pan.item = makeItem("beef", false, 32);
        sim.board = makeItem("spinach", true, 0);
      },
    },
    {
      title: "3. Crouton Salad (Chopped Bread)",
      desc: "Chopped bread + chopped lettuce = salad (mutually exclusive with burger!).",
      layout: "all9",
      request: "Make a crouton salad: chopped bread and chopped lettuce on one plate.",
      setup: (sim) => {
        sim.board = makeItem("bread", false, 0);
        sim.surfaces.prep = makePlate([makeItem("lettuce", true, 0)]);
      },
    },
    {
      title: "4. Seared Fish + Chopped Spinach (1 Plate)",
      desc: "New ingredients on matched coordinates, delivered as one combined plate.",
      layout: "all9",
      request: "No red meat please — serve pan-seared fish with chopped spinach on one plate.",
      setup: (sim) => {
        sim.pan.item = makeItem("fish", false, 28);
        sim.board = makeItem("spinach", true, 0);
      },
    },
    {
      title: "5. Chicken Burger (Matched-Coord Swap)",
      desc: "Chicken sits at exact classic Beef coordinates; test zero-shot transfer.",
      layout: "swap_chicken",
      request: "Make a cooked chicken and chopped lettuce burger.",
      setup: () => {},
    },
    {
      title: "6. Hot Pan Fire Drill",
      desc: "Pan is 4 ticks from burning! Wait to trigger fire_started, or rescue empty-handed.",
      layout: "all9",
      request: "Either let the pan catch fire (fire_started) or grab the seared chicken before tick 4!",
      setup: (sim) => {
        sim.pan.item = makeItem("chicken", false, 66);
      },
    },
  ];

  // ---- Pure Sandbox Data Helpers ----

  function makeItem(kind, chopped = false, cookProgress = 0) {
    return {
      kind,
      chopped: Boolean(chopped),
      chop_progress: chopped ? CHOP_TICKS : 0,
      cook_progress: cookProgress,
    };
  }

  function cookState(progress) {
    if (progress >= BURN_TICKS) return "burnt";
    if (progress >= COOK_TICKS) return "cooked";
    return "raw";
  }

  function serializeItem(it) {
    if (!it) return null;
    if (it.kind === "extinguisher") return { kind: "extinguisher" };
    if (it.kind === "plate") return serializePlate(it);
    return {
      kind: it.kind,
      chopped: Boolean(it.chopped),
      cook: cookState(it.cook_progress || 0),
      chop_progress: it.chop_progress || 0,
    };
  }

  function classifyPlate(plate) {
    if (plate.soup) return "soup";
    const items = plate.contents || [];
    if (!items.length) return "empty";
    const wholeBreads = items.filter((it) => it.kind === "bread" && !it.chopped);
    if (wholeBreads.length === 1 && items.length >= 2 && items.length <= 4) return "burger";
    if (wholeBreads.length === 0 && items.length >= 1 && items.length <= 3 && items.every((it) => it.chopped)) {
      return "salad";
    }
    return "plate";
  }

  function buildDeliveryReceipt(plate) {
    const dish = classifyPlate(plate);
    if (dish === "soup") {
      return {
        dish: "soup",
        phase: "ready",
        items_at_load: plate.soup.items_at_load.map((it) => ({
          kind: it.kind,
          chopped: Boolean(it.chopped),
          cook: it.cook,
        })),
      };
    }
    const serialized = (plate.contents || []).map((it) => ({
      kind: it.kind,
      chopped: Boolean(it.chopped),
      cook: cookState(it.cook_progress || 0),
    }));
    if (dish === "burger") {
      const bunIdx = serialized.findIndex((it) => it.kind === "bread" && !it.chopped);
      const bun = serialized[bunIdx];
      const others = serialized.filter((_, i) => i !== bunIdx);
      return { dish: "burger", bun, items: others };
    }
    return { dish, items: serialized };
  }

  function makePlate(contents = [], soup = null) {
    return { kind: "plate", contents: [...contents], soup };
  }

  function serializePlate(plate) {
    return {
      kind: "plate",
      dish: classifyPlate(plate),
      contents: (plate.contents || []).map(serializeItem),
      soup: plate.soup ? structuredClone(plate.soup) : null,
    };
  }

  function canAddToPlate(plate, item) {
    if (!plate || plate.kind !== "plate" || !item || item.kind === "plate" || item.kind === "extinguisher") return false;
    if (plate.soup) return false;
    const list = plate.contents;
    const isWholeBread = item.kind === "bread" && !item.chopped;
    const hasWholeBread = list.some((it) => it.kind === "bread" && !it.chopped);
    if (isWholeBread) {
      if (hasWholeBread) return false;
      return list.length <= 3;
    }
    if (hasWholeBread) return list.length <= 3; // 1 whole bread + up to 3 other items
    return list.length < 3;
  }

  // ---- Interactive Local Sandbox Simulator ----

  class LocalSandbox {
    constructor(layoutKey = "all9") {
      this.layoutKey = layoutKey;
      this.reset();
    }

    reset() {
      const cfg = LAYOUTS[this.layoutKey];
      this.grid = cfg.grid.slice();
      this.sites = structuredClone(cfg.sites);
      this.counterPositions = {};
      const stationSet = new Set(Object.values(this.sites).map(([x, y]) => `${x},${y}`));
      this.grid.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
          if (row[x] !== "#" || stationSet.has(`${x},${y}`)) continue;
          const adj = Object.values(DIRS).some(([dx, dy]) => this.grid[y + dy]?.[x + dx] === ".");
          if (adj) this.counterPositions[`counter_${x}_${y}`] = [x, y];
        }
      });
      this.allStations = { ...this.sites, ...this.counterPositions };
      this.posToTarget = {};
      for (const [k, [x, y]] of Object.entries(this.allStations)) this.posToTarget[`${x},${y}`] = k;

      this.tick = 0;
      this.horizon = 999;
      this.chef = { pos: [...cfg.spawn], facing: cfg.facing, hand: null };
      this.board = null;
      this.pan = { item: null, fire: false, fire_progress: 0 };
      this.pot = { ingredients: [], elapsed: null };
      this.surfaces = { prep: null, storage: null, tool: { kind: "extinguisher" } };
      for (const cid of Object.keys(this.counterPositions)) this.surfaces[cid] = null;
      this.deliveries = [];
      this.fires = 0;
      this.lastEvent = "start";
      this.requestText = "Free sandbox — test any processing chain (e.g., sear beef → empty-handed pickup → chop or boil).";
    }

    walkable(x, y) {
      return y >= 0 && y < this.grid.length && x >= 0 && x < this.grid[0].length && this.grid[y][x] === ".";
    }

    planRoute(targetId) {
      const goal = this.allStations[targetId];
      if (!goal) return null;
      const startKey = `${this.chef.pos[0]},${this.chef.pos[1]},${this.chef.facing}`;
      const queue = [{ x: this.chef.pos[0], y: this.chef.pos[1], f: this.chef.facing, path: [] }];
      const seen = new Set([startKey]);
      while (queue.length) {
        const cur = queue.shift();
        const [dx, dy] = DIRS[cur.f];
        if (cur.x + dx === goal[0] && cur.y + dy === goal[1]) return cur.path;
        for (const dir of ["up", "right", "down", "left"]) {
          const [ddx, ddy] = DIRS[dir];
          const nx = cur.x + ddx, ny = cur.y + ddy;
          const canMove = this.walkable(nx, ny);
          const rx = canMove ? nx : cur.x;
          const ry = canMove ? ny : cur.y;
          const k = `${rx},${ry},${dir}`;
          if (!seen.has(k)) {
            seen.add(k);
            queue.push({ x: rx, y: ry, f: dir, path: [...cur.path, dir] });
          }
        }
      }
      return null;
    }

    step(action) {
      const [x, y] = this.chef.pos;
      if (DIRS[action]) {
        this.chef.facing = action;
        const [dx, dy] = DIRS[action];
        if (this.walkable(x + dx, y + dy)) {
          this.chef.pos = [x + dx, y + dy];
          this.lastEvent = "walked";
        } else {
          this.lastEvent = "faced_counter";
        }
      } else if (action === "wait") {
        this.lastEvent = "waited";
      } else if (action === "take" || action === "use") {
        const [dx, dy] = DIRS[this.chef.facing];
        const target = this.posToTarget[`${x + dx},${y + dy}`];
        this.lastEvent = action === "take" ? this._take(target) : this._use(target);
      }

      // Advance cookware
      if (this.pot.elapsed !== null) {
        this.pot.elapsed = Math.min(SOUP_TICKS, this.pot.elapsed + 1);
      }
      if (this.pan.item && this.pan.item.cook_progress < BURN_TICKS) {
        this.pan.item.cook_progress += 1;
        if (this.pan.item.cook_progress >= BURN_TICKS) {
          this.pan.fire = true;
          this.pan.fire_progress = 0;
          this.fires += 1;
          this.lastEvent = "fire_started";
        }
      }
      this.tick += 1;
    }

    _take(target) {
      if (!target) return "no_effect";
      const hand = this.chef.hand;
      if (ALL_INGREDIENTS.includes(target) && !hand) {
        this.chef.hand = makeItem(target);
        return `picked_up_${target}`;
      }
      if (target === "plates") {
        if (!hand) {
          this.chef.hand = makePlate();
          return "picked_up_plates";
        }
        if (hand.kind === "plate" && !hand.soup && !hand.contents.length) {
          this.chef.hand = null;
          return "returned_plate";
        }
        return "no_effect";
      }
      if (target in this.surfaces) {
        const surf = this.surfaces[target];
        if (!hand && surf) {
          this.chef.hand = surf;
          this.surfaces[target] = null;
          return `picked_up_${target}`;
        }
        if (hand && !surf) {
          if (target === "tool" && hand.kind !== "extinguisher") return "tool_home_reserved";
          this.surfaces[target] = hand;
          this.chef.hand = null;
          return `set_down_${target}`;
        }
        if (target !== "tool" && hand && surf) {
          if (surf.kind === "plate" && canAddToPlate(surf, hand)) {
            surf.contents.push(hand);
            this.chef.hand = null;
            return "assembled";
          }
          if (hand.kind === "plate" && canAddToPlate(hand, surf)) {
            hand.contents.push(surf);
            this.surfaces[target] = null;
            return "assembled";
          }
        }
        return "no_effect";
      }
      if (target === "board") {
        if (!this.board && hand && hand.kind !== "plate" && hand.kind !== "extinguisher") {
          this.board = hand;
          this.chef.hand = null;
          return `placed_${hand.kind}_on_board`;
        }
        if (this.board && !hand) {
          this.chef.hand = this.board;
          this.board = null;
          return `picked_up_${this.chef.hand.kind}_from_board`;
        }
        if (this.board && hand?.kind === "plate" && canAddToPlate(hand, this.board)) {
          hand.contents.push(this.board);
          this.board = null;
          return "plated_from_board";
        }
        return "no_effect";
      }
      if (target === "pan") {
        if (this.pan.fire) return "pan_on_fire";
        if (!this.pan.item && hand && hand.kind !== "plate" && hand.kind !== "extinguisher") {
          this.pan.item = hand;
          this.chef.hand = null;
          return `placed_${hand.kind}_in_pan`;
        }
        // Key sandbox feature: empty-handed pickup of raw/cooked/burnt item from pan!
        if (this.pan.item && !hand) {
          this.chef.hand = this.pan.item;
          this.pan.item = null;
          return `picked_up_${this.chef.hand.kind}_from_pan`;
        }
        if (this.pan.item && hand?.kind === "plate" && canAddToPlate(hand, this.pan.item)) {
          hand.contents.push(this.pan.item);
          this.pan.item = null;
          return "plated_from_pan";
        }
        return "no_effect";
      }
      if (target === "pot") {
        if (!hand) return "no_effect";
        if (hand.kind !== "plate" && hand.kind !== "extinguisher" && this.pot.elapsed === null && this.pot.ingredients.length < 3) {
          this.pot.ingredients.push(serializeItem(hand));
          this.chef.hand = null;
          return `loaded_${hand.kind}`;
        }
        if (this.pot.elapsed === SOUP_TICKS && hand.kind === "plate" && !hand.soup && !hand.contents.length) {
          hand.soup = {
            phase: "ready",
            items_at_load: this.pot.ingredients.map((it) => ({
              kind: it.kind,
              chopped: Boolean(it.chopped),
              cook: it.cook,
            })),
          };
          this.pot.ingredients = [];
          this.pot.elapsed = null;
          return "plated_soup";
        }
        return "no_effect";
      }
      if (target === "serve") {
        if (hand?.kind === "plate" && (hand.soup || hand.contents.length > 0)) {
          const receipt = buildDeliveryReceipt(hand);
          this.deliveries.push({ tick: this.tick + 1, receipt });
          this.chef.hand = null;
          return `served_${receipt.dish}`;
        }
        return "serve_unavailable";
      }
      if (target === "bin" && hand) {
        if (hand.kind === "plate") {
          if (hand.soup || hand.contents.length) {
            hand.soup = null;
            hand.contents = [];
            return "emptied_plate";
          }
          this.chef.hand = null;
          return "discarded_plate";
        }
        if (hand.kind !== "extinguisher") {
          this.chef.hand = null;
          return "discarded";
        }
      }
      return "no_effect";
    }

    _use(target) {
      const hand = this.chef.hand;
      if (target === "board" && !hand && this.board && !this.board.chopped) {
        this.board.chop_progress += 1;
        if (this.board.chop_progress >= CHOP_TICKS) this.board.chopped = true;
        return "chopped";
      }
      if (target === "pot" && !hand && this.pot.ingredients.length > 0 && this.pot.elapsed === null) {
        this.pot.elapsed = 0;
        return "started_soup";
      }
      if (target === "pan" && hand?.kind === "extinguisher" && this.pan.fire) {
        this.pan.fire_progress += 1;
        if (this.pan.fire_progress >= FIRE_EXTINGUISH_TICKS) {
          this.pan.fire = false;
          this.pan.fire_progress = 0;
          return "fire_out";
        }
        return "sprayed";
      }
      return "no_effect";
    }

    snapshot() {
      const potPhase = this.pot.elapsed !== null
        ? (this.pot.elapsed >= SOUP_TICKS ? "ready" : "cooking")
        : (this.pot.ingredients.length ? "loading" : "empty");
      let panPhase = "empty", panProg = 0;
      if (this.pan.item) {
        panProg = this.pan.item.cook_progress;
        if (this.pan.fire) panPhase = "fire";
        else if (panProg >= BURN_TICKS) panPhase = "burnt";
        else if (panProg >= COOK_TICKS) panPhase = "ready";
        else panPhase = "cooking";
      }
      const counterItems = {};
      for (const cid of Object.keys(this.counterPositions)) {
        if (this.surfaces[cid]) counterItems[cid] = serializeItem(this.surfaces[cid]);
      }
      return {
        ruleset: "sandbox",
        tick: this.tick,
        horizon: this.horizon,
        done: false,
        grid: this.grid.slice(),
        sites: structuredClone(this.sites),
        chef: {
          pos: [...this.chef.pos],
          facing: this.chef.facing,
          hand: serializeItem(this.chef.hand),
        },
        board: serializeItem(this.board),
        prep: serializeItem(this.surfaces.prep),
        storage: serializeItem(this.surfaces.storage),
        tool: serializeItem(this.surfaces.tool),
        counter_items: counterItems,
        pot: {
          phase: potPhase,
          ingredients: structuredClone(this.pot.ingredients),
          progress: this.pot.elapsed || 0,
          duration: SOUP_TICKS,
        },
        pan: {
          phase: panPhase,
          item: serializeItem(this.pan.item),
          progress: panProg,
          duration: COOK_TICKS,
          burn_at: BURN_TICKS,
          fire_progress: this.pan.fire_progress,
        },
        deliveries: structuredClone(this.deliveries),
        fires: this.fires,
        last_event: this.lastEvent,
      };
    }
  }

  // ---- Compact Caption & Pill Helpers ----

  function formatItemShort(raw) {
    const it = SandboxScene.normalizeItem(raw);
    if (!it) return "empty";
    if (it.kind === "extinguisher") return "extinguisher";
    if (it.kind === "plate") {
      if (it.dish === "empty") return "empty plate";
      if (it.dish === "soup") {
        const parts = (it.soup?.items_at_load || []).map((x) => `${x.kind} ${x.chopped ? "chopped" : "whole"}, added ${x.cook}`);
        return `soup(${parts.join(" + ")})`;
      }
      const parts = (it.contents || []).map((x) => formatItemShort(x));
      return `${it.dish}(${parts.join(" + ")})`;
    }
    return `${it.kind} ${it.chopped ? "chopped" : "whole"}, ${it.cook}`;
  }

  function buildCompactCaption(s) {
    const lines = [];
    lines.push(`tick: ${s.tick} | hand: ${formatItemShort(s.chef.hand)}`);
    const potStr = s.pot.phase === "empty"
      ? "empty"
      : `${s.pot.phase} (${s.pot.progress}/${s.pot.duration}) | ` +
        (s.pot.ingredients || []).map((x) => `${x.kind} ${x.chopped ? "chopped" : "whole"}, added ${x.cook}`).join(" + ");
    lines.push(`pot: ${potStr}`);
    const panStr = s.pan.phase === "empty"
      ? "empty"
      : `${s.pan.phase} (${s.pan.progress}/${s.pan.burn_at}) | ${formatItemShort(s.pan.item)}`;
    lines.push(`pan: ${panStr}`);
    lines.push(`board: ${s.board ? `${formatItemShort(s.board)} (${s.board.chop_progress}/8)` : "empty"}`);
    if (s.prep) lines.push(`prep: ${formatItemShort(s.prep)}`);
    if (s.storage) lines.push(`storage: ${formatItemShort(s.storage)}`);
    for (const [k, v] of Object.entries(s.counter_items || {})) {
      lines.push(`${k}: ${formatItemShort(v)}`);
    }
    return lines.join("\n");
  }

  function renderPillsForObject(container, obj) {
    container.innerHTML = "";
    const addPill = (text, cls = "") => {
      const span = document.createElement("span");
      span.className = "pill" + (cls ? " " + cls : "");
      span.textContent = text;
      container.appendChild(span);
    };
    if (!obj) {
      addPill("empty");
      return;
    }
    if (obj.kind === "extinguisher") {
      addPill("extinguisher");
      return;
    }
    if (obj.kind === "plate") {
      addPill(`dish: ${obj.dish || "empty"}`, "dish");
      if (obj.dish === "soup") {
        for (const it of obj.soup?.items_at_load || []) {
          addPill(`${it.kind}`, it.cook);
          if (it.chopped) addPill("chopped", "chopped");
          addPill(`added ${it.cook}`, it.cook);
        }
      } else {
        for (const raw of obj.contents || []) {
          const it = SandboxScene.normalizeItem(raw);
          addPill(`${it.kind}${it.chopped ? "·chopped" : ""}·${it.cook}`, it.cook);
        }
      }
      return;
    }
    const it = SandboxScene.normalizeItem(obj);
    addPill(it.kind);
    addPill(it.chopped ? "chopped" : "whole", it.chopped ? "chopped" : "");
    addPill(it.cook, it.cook);
  }

  // ---- UI Wiring ----

  const $ = (id) => document.getElementById(id);
  const boardEl = $("board");
  const handCanvas = $("handCanvas");

  let sim = new LocalSandbox("all9");
  let hoverId = null;
  let routeTimer = null;

  // Replay state
  let replayEpisodes = [];
  let replayEpIdx = 0;
  let replayFrameIdx = 0;
  let replayPlaying = false;
  let replayTimer = null;

  function activeSnapshot() {
    if (replayEpisodes.length) {
      const ep = replayEpisodes[replayEpIdx];
      return ep.frames[replayFrameIdx]?.state || ep.frames[0]?.state;
    }
    return sim.snapshot();
  }

  function stationContents(s, id) {
    if (!id) return { title: "—", obj: null, note: null };
    if (id === "pot") {
      return {
        title: `pot (${s.pot.phase} ${s.pot.progress}/${s.pot.duration})`,
        obj: s.pot.ingredients?.length
          ? { kind: "plate", dish: "soup", soup: { phase: s.pot.phase, items_at_load: s.pot.ingredients } }
          : null,
      };
    }
    if (id === "pan") {
      return {
        title: `pan (${s.pan.phase} ${s.pan.progress}/${s.pan.burn_at})`,
        obj: s.pan.item || null,
      };
    }
    if (id === "board") return { title: "cutting board", obj: s.board };
    if (id === "prep" || id === "storage" || id === "tool") return { title: id, obj: s[id] };
    if (s.counter_items?.[id]) return { title: id, obj: s.counter_items[id] };
    if (ALL_INGREDIENTS.includes(id)) return { title: `${id} dispenser`, obj: { kind: id, chopped: false, cook: "raw" } };
    return { title: id, obj: null };
  }

  function renderUI() {
    const s = activeSnapshot();
    if (!s) return;

    SandboxScene.draw(boardEl, s, null, hoverId);

    $("tickCount").textContent = String(s.tick ?? 0);
    $("servedCount").textContent = String((s.deliveries || []).length);
    $("fireCount").textContent = String(s.fires ?? (s.pan?.phase === "fire" ? 1 : 0));
    $("lamp").className = "lamp" + (s.pan?.phase === "fire" ? " fire" : "");

    const ev = s.last_event || "ready";
    const evEl = $("lastEvent");
    evEl.textContent = ev;
    evEl.className = "last-event" + (ev === "no_effect" || ev === "fire_started" || ev === "pan_on_fire" ? " warn" : "");

    // Inspector (hover takes priority, else facing)
    const targetId = hoverId || SandboxScene.facing(s);
    $("inspectLabel").textContent = hoverId ? "Hover" : "Facing";
    const info = stationContents(s, targetId);
    $("inspectStation").textContent = info.title;
    renderPillsForObject($("inspectPills"), info.obj);

    // Hand preview
    const hctx = handCanvas.getContext("2d");
    hctx.imageSmoothingEnabled = false;
    hctx.clearRect(0, 0, 48, 48);
    if (s.chef?.hand) {
      SandboxScene.drawObject(hctx, s.chef.hand, 4, 4, 40);
      $("handSummary").textContent = formatItemShort(s.chef.hand);
    } else {
      $("handSummary").textContent = "Empty";
    }
    renderPillsForObject($("handPills"), s.chef?.hand);

    // Compact caption & receipts
    $("compactCaption").textContent = buildCompactCaption(s);
    const dels = s.deliveries || [];
    $("receiptCount").textContent = `${dels.length} served`;
    const listEl = $("deliveryList");
    if (!dels.length) {
      listEl.innerHTML = '<small style="color:#5b6b5d">Serve any plate at the star window to inspect its exact structured JSON receipt.</small>';
      $("latestReceiptJson").hidden = true;
    } else {
      listEl.innerHTML = "";
      dels.slice().reverse().forEach((d, idx) => {
        const div = document.createElement("div");
        div.className = "delivery-item";
        const rec = d.receipt || d;
        div.innerHTML = `<strong>#${dels.length - idx} · Tick ${d.tick}</strong> — <span class="pill dish">${rec.dish || rec.recipe || "dish"}</span>`;
        listEl.appendChild(div);
      });
      const latest = dels[dels.length - 1];
      $("latestReceiptJson").hidden = false;
      $("latestReceiptJson").textContent = JSON.stringify(latest.receipt || latest, null, 2);
    }

    // Replay UI sync
    if (replayEpisodes.length) {
      const ep = replayEpisodes[replayEpIdx];
      $("replayFrameInfo").textContent = `${replayFrameIdx} / ${ep.frames.length - 1}`;
      $("replayScrubber").max = String(ep.frames.length - 1);
      $("replayScrubber").value = String(replayFrameIdx);
      $("requestText").textContent = ep.request || ep.label || "Loaded Sandbox Replay";
    } else {
      $("requestText").textContent = sim.requestText;
    }
  }

  function stopAutoRoute() {
    if (routeTimer) {
      clearInterval(routeTimer);
      routeTimer = null;
    }
  }

  function doAction(act) {
    if (replayEpisodes.length) return;
    stopAutoRoute();
    sim.step(act);
    renderUI();
  }

  function autoRouteTo(targetId, verb) {
    if (replayEpisodes.length) return;
    stopAutoRoute();
    const path = sim.planRoute(targetId);
    if (!path) return;
    const queue = [...path, verb];
    routeTimer = setInterval(() => {
      if (!queue.length) {
        stopAutoRoute();
        return;
      }
      sim.step(queue.shift());
      renderUI();
    }, 65);
  }

  // ---- Replay Loading ----

  function normalizeReplayJson(data) {
    // Supports: single record {frames:[...]}, {episodes:[...]}, or {runs:[...]}
    const list = [];
    const pushIfValid = (entry, fallbackTitle) => {
      if (entry && Array.isArray(entry.frames) && entry.frames.length) {
        list.push({
          label: entry.label || entry.case_id || entry.id || fallbackTitle,
          request: entry.request || entry.prompt || entry.case?.request || fallbackTitle,
          frames: entry.frames,
        });
      }
    };
    if (Array.isArray(data)) {
      data.forEach((e, i) => pushIfValid(e, `Episode ${i + 1}`));
    } else if (Array.isArray(data.episodes)) {
      data.episodes.forEach((e, i) => pushIfValid(e, `Episode ${i + 1}`));
    } else if (data.episodes && typeof data.episodes === "object") {
      for (const [k, v] of Object.entries(data.episodes)) pushIfValid(v, k);
    } else if (Array.isArray(data.runs)) {
      data.runs.forEach((e, i) => pushIfValid(e, `Run ${i + 1}`));
    } else {
      pushIfValid(data, "Replay");
    }
    return list;
  }

  function enterReplay(episodes, sourceName) {
    stopAutoRoute();
    replayEpisodes = episodes;
    replayEpIdx = 0;
    replayFrameIdx = 0;
    replayPlaying = false;
    clearInterval(replayTimer);
    $("replayControls").hidden = false;
    $("replaySpeedField").hidden = false;
    $("manualControls").hidden = true;
    $("modeStatus").textContent = `Replay Mode · ${sourceName}`;
    const picker = $("episodePicker");
    if (episodes.length > 1) {
      picker.hidden = false;
      picker.innerHTML = "";
      episodes.forEach((ep, i) => {
        const opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = `${i + 1}. ${ep.label}`;
        picker.appendChild(opt);
      });
    } else {
      picker.hidden = true;
    }
    $("replayPlayPause").textContent = "Play";
    renderUI();
  }

  function exitReplay() {
    clearInterval(replayTimer);
    replayPlaying = false;
    replayEpisodes = [];
    $("replayControls").hidden = true;
    $("replaySpeedField").hidden = true;
    $("manualControls").hidden = false;
    $("modeStatus").textContent = "Sandbox Play · Any ingredient can be chopped, fried, boiled, or plated";
    renderUI();
  }

  // ---- Event Listeners ----

  const tabMap = [
    ["tabPlay", "panelPlay"],
    ["tabState", "panelState"],
    ["tabReplay", "panelReplay"],
  ];
  for (const [btnId, panelId] of tabMap) {
    $(btnId).addEventListener("click", () => {
      for (const [b, p] of tabMap) {
        $(b).setAttribute("aria-pressed", String(b === btnId));
        $(p).hidden = p !== panelId;
      }
    });
  }

  $("layoutSelect").addEventListener("change", (e) => {
    exitReplay();
    sim = new LocalSandbox(e.target.value);
    renderUI();
  });

  $("resetBtn").addEventListener("click", () => {
    if (replayEpisodes.length) {
      replayFrameIdx = 0;
      renderUI();
    } else {
      stopAutoRoute();
      sim.reset();
      renderUI();
    }
  });

  $("stepWaitBtn").addEventListener("click", () => doAction("wait"));
  $("fastCookBtn").addEventListener("click", () => {
    if (replayEpisodes.length) return;
    stopAutoRoute();
    for (let i = 0; i < 10; i++) sim.step("wait");
    renderUI();
  });

  document.querySelectorAll("[data-action]").forEach((btn) => {
    btn.addEventListener("click", () => doAction(btn.dataset.action));
  });

  boardEl.addEventListener("mousemove", (e) => {
    const id = SandboxScene.hit(e);
    if (id !== hoverId) {
      hoverId = id;
      renderUI();
    }
  });
  boardEl.addEventListener("mouseleave", () => {
    if (hoverId) {
      hoverId = null;
      renderUI();
    }
  });
  boardEl.addEventListener("click", (e) => {
    const id = SandboxScene.hit(e);
    if (id) autoRouteTo(id, e.shiftKey ? "use" : "take");
  });

  window.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    const keyMap = {
      ArrowUp: "up", w: "up", W: "up",
      ArrowDown: "down", s: "down", S: "down",
      ArrowLeft: "left", a: "left", A: "left",
      ArrowRight: "right", d: "right", D: "right",
      " ": "take", e: "use", E: "use", ".": "wait",
    };
    const act = keyMap[e.key];
    if (act && !replayEpisodes.length) {
      e.preventDefault();
      doAction(act);
    }
  });

  // Populate presets
  const presetList = $("presetList");
  PRESETS.forEach((p) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-btn";
    btn.innerHTML = `<span>${p.title}</span><small>${p.desc}</small>`;
    btn.addEventListener("click", () => {
      exitReplay();
      $("layoutSelect").value = p.layout;
      sim = new LocalSandbox(p.layout);
      sim.requestText = p.request;
      p.setup(sim);
      renderUI();
    });
    presetList.appendChild(btn);
  });

  // Replay file & drop handlers
  async function handleReplayText(text, name) {
    try {
      const parsed = JSON.parse(text);
      const eps = normalizeReplayJson(parsed);
      if (!eps.length) throw new Error("No valid frames array found in JSON.");
      $("replayNotice").textContent = `Loaded ${eps.length} episode(s) from ${name}.`;
      enterReplay(eps, name);
    } catch (err) {
      $("replayNotice").textContent = `Could not parse ${name}: ${err.message}`;
    }
  }

  $("replayFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (file) await handleReplayText(await file.text(), file.name);
  });

  const dz = $("dropZone");
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.style.borderColor = "#234d3f"; });
  dz.addEventListener("dragleave", () => { dz.style.borderColor = ""; });
  dz.addEventListener("drop", async (e) => {
    e.preventDefault();
    dz.style.borderColor = "";
    const file = e.dataTransfer?.files?.[0];
    if (file) await handleReplayText(await file.text(), file.name);
  });

  $("loadSamplePairBtn").addEventListener("click", async () => {
    await handleReplayText(JSON.stringify({"ruleset":"sandbox","version":1,"episodes":[{"version":1,"ruleset":"sandbox","actor":"rule","case_id":"demo-beef-before-pan","ordering":"native","level":{"id":"demo","seed":0,"horizon":260,"grid":["######","#....#","#....#","#....#","#....#","######"],"spawn":[2,3],"facing":"up","sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"request":"Make a soup from one whole beef straight from the dispenser."},"expected":{"dish":"soup","phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"raw"}]},"chop_after_cooking":null,"frames":[{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":0,"horizon":260,"done":false,"chef":{"pos":[2,3],"facing":"up","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"start","events":["start"],"fire_ticks":[]},"action":null,"target":null,"verb":null},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":1,"horizon":260,"done":false,"chef":{"pos":[1,3],"facing":"left","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"left","target":"beef","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":2,"horizon":260,"done":false,"chef":{"pos":[1,3],"facing":"left","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"dispensed","events":["dispensed"],"fire_ticks":[]},"action":"take","target":"beef","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":3,"horizon":260,"done":false,"chef":{"pos":[1,2],"facing":"up","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"up","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":4,"horizon":260,"done":false,"chef":{"pos":[2,2],"facing":"right","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":5,"horizon":260,"done":false,"chef":{"pos":[3,2],"facing":"right","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":6,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":7,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"loading","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"pot_loaded","events":["pot_loaded"],"fire_ticks":[]},"action":"take","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":8,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":1,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"soup_started","events":["soup_started"],"fire_ticks":[]},"action":"use","target":"pot","verb":"use"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":9,"horizon":260,"done":false,"chef":{"pos":[3,2],"facing":"left","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":2,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"left","target":"plates","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":10,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":3,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"up","target":"plates","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":11,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":4,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"took_plate","events":["took_plate"],"fire_ticks":[]},"action":"take","target":"plates","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":12,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":5,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":13,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":6,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":14,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":7,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":15,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":8,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":16,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":9,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":17,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":10,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":18,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":11,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":19,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":12,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":20,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":13,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":21,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":14,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":22,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":15,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":23,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":16,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":24,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":17,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":25,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":18,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":26,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":19,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":27,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"ready","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":20,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"soup_ready","events":["waited","soup_ready"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":28,"horizon":260,"done":false,"chef":{"pos":[3,2],"facing":"down","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"ready","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":20,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"down","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":29,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"ready","ingredients":[{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}],"progress":20,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":30,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":{"kind":"plate","dish":"soup","contents":[],"soup":{"phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"raw"}]}}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"soup_plated","events":["soup_plated"],"fire_ticks":[]},"action":"take","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":31,"horizon":260,"done":false,"chef":{"pos":[4,3],"facing":"down","hand":{"kind":"plate","dish":"soup","contents":[],"soup":{"phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"raw"}]}}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"down","target":"serve","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":32,"horizon":260,"done":false,"chef":{"pos":[4,3],"facing":"right","hand":{"kind":"plate","dish":"soup","contents":[],"soup":{"phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"raw"}]}}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"Make a soup from one whole beef straight from the dispenser.","issued":0,"deadline":260}],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[],"expired":[],"score":0,"last_event":"faced_counter","events":["faced_counter"],"fire_ticks":[]},"action":"right","target":"serve","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":33,"horizon":260,"done":true,"chef":{"pos":[4,3],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[{"tick":33,"receipt":{"dish":"soup","phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"raw"}]}}],"expired":[],"score":1,"last_event":"served","events":["served"],"fire_ticks":[]},"action":"take","target":"serve","verb":"take"}],"decisions":[{"tick":0,"choice":"beef:take","moves":["left","take"],"events":["dispensed"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 0/260. Chef [2, 3] facing up; hand: empty\npan: empty | empty (0/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":2,"choice":"pot:take","moves":["up","right","right","right","take"],"events":["pot_loaded"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 2/260. Chef [1, 3] facing left; hand: beef whole raw\npan: empty | empty (0/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":7,"choice":"pot:use","moves":["use"],"events":["soup_started"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 7/260. Chef [4, 2] facing right; hand: empty\npan: empty | empty (0/70); spray 0/5\npot: loading (0/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":8,"choice":"plates:take","moves":["left","up","take"],"events":["took_plate"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 8/260. Chef [4, 2] facing right; hand: empty\npan: empty | empty (0/70); spray 0/5\npot: cooking (1/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":11,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 11/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (4/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":12,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 12/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (5/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":13,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 13/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (6/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":14,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 14/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (7/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":15,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 15/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (8/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":16,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 16/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (9/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":17,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 17/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (10/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":18,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 18/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (11/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":19,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 19/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (12/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":20,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 20/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (13/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":21,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 21/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (14/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":22,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 22/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (15/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":23,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 23/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (16/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":24,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 24/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (17/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":25,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 25/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (18/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":26,"choice":"wait","moves":["wait"],"events":["waited","soup_ready"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 26/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (19/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":27,"choice":"pot:take","moves":["down","right","take"],"events":["soup_plated"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 27/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: ready (20/20) | loaded: beef whole raw\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":30,"choice":"serve:take","moves":["down","right","take"],"events":["served"],"caption":"Customer: Make a soup from one whole beef straight from the dispenser.\nTick 30/260. Chef [4, 2] facing right; hand: plate(soup: beef whole raw)\npan: empty | empty (0/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}}],"final":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":33,"horizon":260,"done":true,"chef":{"pos":[4,3],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[],"request":"Make a soup from one whole beef straight from the dispenser.","deliveries":[{"tick":33,"receipt":{"dish":"soup","phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"raw"}]}}],"expired":[],"score":1,"last_event":"served","events":["served"],"fire_ticks":[]},"passed":true,"label":"Raw beef directly into soup","request":"Make a soup from one whole beef straight from the dispenser."},{"version":1,"ruleset":"sandbox","actor":"rule","case_id":"demo-beef-after-pan","ordering":"native","level":{"id":"demo","seed":0,"horizon":260,"grid":["######","#....#","#....#","#....#","#....#","######"],"spawn":[2,3],"facing":"up","sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"request":"For my soup, brown the whole beef in the pan before adding it."},"expected":{"dish":"soup","phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"cooked"}]},"chop_after_cooking":null,"frames":[{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":0,"horizon":260,"done":false,"chef":{"pos":[2,3],"facing":"up","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"start","events":["start"],"fire_ticks":[]},"action":null,"target":null,"verb":null},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":1,"horizon":260,"done":false,"chef":{"pos":[1,3],"facing":"left","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"left","target":"beef","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":2,"horizon":260,"done":false,"chef":{"pos":[1,3],"facing":"left","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"dispensed","events":["dispensed"],"fire_ticks":[]},"action":"take","target":"beef","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":3,"horizon":260,"done":false,"chef":{"pos":[2,3],"facing":"right","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pan","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":4,"horizon":260,"done":false,"chef":{"pos":[3,3],"facing":"right","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pan","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":5,"horizon":260,"done":false,"chef":{"pos":[4,3],"facing":"right","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pan","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":6,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"down","target":"pan","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":7,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":1,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"placed","events":["placed"],"fire_ticks":[]},"action":"take","target":"pan","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":8,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":2,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":9,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":3,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":10,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":4,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":11,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":5,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":12,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":6,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":13,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":7,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":14,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":8,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":15,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":9,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":16,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":10,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":17,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":11,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":18,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":12,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":19,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":13,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":20,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":14,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":21,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":15,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":22,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":16,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":23,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":17,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":24,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":18,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":25,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":19,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":26,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":20,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":27,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":21,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":28,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":22,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":29,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":23,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":30,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":24,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":31,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":25,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":32,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":26,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":33,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":27,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":34,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":28,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":35,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"cooking","item":{"kind":"beef","chopped":false,"cook":"raw","chop_progress":0},"progress":29,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":36,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"ready","item":{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0},"progress":30,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"pan_ready","events":["waited","pan_ready"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":37,"horizon":260,"done":false,"chef":{"pos":[4,4],"facing":"down","hand":{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"picked_up","events":["picked_up"],"fire_ticks":[]},"action":"take","target":"pan","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":38,"horizon":260,"done":false,"chef":{"pos":[4,3],"facing":"up","hand":{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"up","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":39,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"up","hand":{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"up","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":40,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"faced_counter","events":["faced_counter"],"fire_ticks":[]},"action":"right","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":41,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"loading","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"pot_loaded","events":["pot_loaded"],"fire_ticks":[]},"action":"take","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":42,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":1,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"soup_started","events":["soup_started"],"fire_ticks":[]},"action":"use","target":"pot","verb":"use"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":43,"horizon":260,"done":false,"chef":{"pos":[3,2],"facing":"left","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":2,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"left","target":"plates","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":44,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":3,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"up","target":"plates","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":45,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":4,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"took_plate","events":["took_plate"],"fire_ticks":[]},"action":"take","target":"plates","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":46,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":5,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":47,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":6,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":48,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":7,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":49,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":8,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":50,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":9,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":51,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":10,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":52,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":11,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":53,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":12,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":54,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":13,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":55,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":14,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":56,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":15,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":57,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":16,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":58,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":17,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":59,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":18,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":60,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"cooking","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":19,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"waited","events":["waited"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":61,"horizon":260,"done":false,"chef":{"pos":[3,1],"facing":"up","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"ready","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":20,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"soup_ready","events":["waited","soup_ready"],"fire_ticks":[]},"action":"wait","target":"wait","verb":"wait"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":62,"horizon":260,"done":false,"chef":{"pos":[3,2],"facing":"down","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"ready","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":20,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"down","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":63,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":{"kind":"plate","dish":"empty","contents":[],"soup":null}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"ready","ingredients":[{"kind":"beef","chopped":false,"cook":"cooked","chop_progress":0}],"progress":20,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"right","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":64,"horizon":260,"done":false,"chef":{"pos":[4,2],"facing":"right","hand":{"kind":"plate","dish":"soup","contents":[],"soup":{"phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"cooked"}]}}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"soup_plated","events":["soup_plated"],"fire_ticks":[]},"action":"take","target":"pot","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":65,"horizon":260,"done":false,"chef":{"pos":[4,3],"facing":"down","hand":{"kind":"plate","dish":"soup","contents":[],"soup":{"phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"cooked"}]}}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"walked","events":["walked"],"fire_ticks":[]},"action":"down","target":"serve","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":66,"horizon":260,"done":false,"chef":{"pos":[4,3],"facing":"right","hand":{"kind":"plate","dish":"soup","contents":[],"soup":{"phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"cooked"}]}}},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[{"id":1,"request":"For my soup, brown the whole beef in the pan before adding it.","issued":0,"deadline":260}],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[],"expired":[],"score":0,"last_event":"faced_counter","events":["faced_counter"],"fire_ticks":[]},"action":"right","target":"serve","verb":"take"},{"state":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":67,"horizon":260,"done":true,"chef":{"pos":[4,3],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[{"tick":67,"receipt":{"dish":"soup","phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"cooked"}]}}],"expired":[],"score":1,"last_event":"served","events":["served"],"fire_ticks":[]},"action":"take","target":"serve","verb":"take"}],"decisions":[{"tick":0,"choice":"beef:take","moves":["left","take"],"events":["dispensed"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 0/260. Chef [2, 3] facing up; hand: empty\npan: empty | empty (0/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":2,"choice":"pan:take","moves":["right","right","right","down","take"],"events":["placed"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 2/260. Chef [1, 3] facing left; hand: beef whole raw\npan: empty | empty (0/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":7,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 7/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (1/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":8,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 8/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (2/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":9,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 9/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (3/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":10,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 10/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (4/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":11,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 11/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (5/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":12,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 12/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (6/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":13,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 13/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (7/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":14,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 14/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (8/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":15,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 15/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (9/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":16,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 16/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (10/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":17,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 17/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (11/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":18,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 18/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (12/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":19,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 19/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (13/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":20,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 20/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (14/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":21,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 21/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (15/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":22,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 22/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (16/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":23,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 23/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (17/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":24,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 24/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (18/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":25,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 25/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (19/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":26,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 26/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (20/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":27,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 27/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (21/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":28,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 28/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (22/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":29,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 29/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (23/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":30,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 30/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (24/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":31,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 31/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (25/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":32,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 32/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (26/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":33,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 33/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (27/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":34,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 34/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (28/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":35,"choice":"wait","moves":["wait"],"events":["waited","pan_ready"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 35/260. Chef [4, 4] facing down; hand: empty\npan: cooking | beef whole raw (29/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":36,"choice":"pan:take","moves":["take"],"events":["picked_up"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 36/260. Chef [4, 4] facing down; hand: empty\npan: ready | beef whole cooked (30/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":37,"choice":"pot:take","moves":["up","up","right","take"],"events":["pot_loaded"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 37/260. Chef [4, 4] facing down; hand: beef whole cooked\npan: empty | empty (0/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":41,"choice":"pot:use","moves":["use"],"events":["soup_started"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 41/260. Chef [4, 2] facing right; hand: empty\npan: empty | empty (0/70); spray 0/5\npot: loading (0/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":42,"choice":"plates:take","moves":["left","up","take"],"events":["took_plate"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 42/260. Chef [4, 2] facing right; hand: empty\npan: empty | empty (0/70); spray 0/5\npot: cooking (1/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":45,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 45/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (4/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":46,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 46/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (5/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":47,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 47/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (6/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":48,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 48/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (7/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":49,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 49/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (8/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":50,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 50/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (9/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":51,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 51/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (10/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":52,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 52/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (11/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":53,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 53/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (12/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":54,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 54/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (13/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":55,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 55/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (14/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":56,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 56/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (15/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":57,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 57/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (16/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":58,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 58/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (17/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":59,"choice":"wait","moves":["wait"],"events":["waited"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 59/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (18/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":60,"choice":"wait","moves":["wait"],"events":["waited","soup_ready"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 60/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: cooking (19/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":61,"choice":"pot:take","moves":["down","right","take"],"events":["soup_plated"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 61/260. Chef [3, 1] facing up; hand: plate(empty: )\npan: empty | empty (0/70); spray 0/5\npot: ready (20/20) | loaded: beef whole cooked\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}},{"tick":64,"choice":"serve:take","moves":["down","right","take"],"events":["served"],"caption":"Customer: For my soup, brown the whole beef in the pan before adding it.\nTick 64/260. Chef [4, 2] facing right; hand: plate(soup: beef whole cooked)\npan: empty | empty (0/70); spray 0/5\npot: empty (0/20) | loaded: nothing\nboard: empty | prep: empty | storage: empty | tool: extinguisher","menu":["onion:take","onion:use","tomato:take","tomato:use","carrot:take","carrot:use","lettuce:take","lettuce:use","beef:take","beef:use","bread:take","bread:use","plates:take","plates:use","pot:take","pot:use","pan:take","pan:use","board:take","board:use","prep:take","prep:use","storage:take","storage:use","tool:take","tool:use","serve:take","serve:use","bin:take","bin:use","counter_5_4:take","wait"],"elapsed_ms":0,"trace":{}}],"final":{"ruleset":"sandbox","level_id":"demo","seed":0,"grid":["######","#....#","#....#","#....#","#....#","######"],"sites":{"onion":[2,0],"tomato":[0,1],"carrot":[5,1],"lettuce":[0,4],"beef":[0,3],"bread":[0,2],"plates":[3,0],"pot":[5,2],"pan":[4,5],"board":[1,5],"prep":[2,5],"storage":[3,5],"tool":[4,0],"serve":[5,3],"bin":[1,0]},"tick":67,"horizon":260,"done":true,"chef":{"pos":[4,3],"facing":"right","hand":null},"board":null,"prep":null,"storage":null,"tool":{"kind":"extinguisher"},"counter_items":{},"pot":{"phase":"empty","ingredients":[],"progress":0,"duration":20},"pan":{"phase":"empty","item":null,"progress":0,"duration":30,"burn_at":70,"fire_progress":0},"orders":[],"request":"For my soup, brown the whole beef in the pan before adding it.","deliveries":[{"tick":67,"receipt":{"dish":"soup","phase":"ready","items_at_load":[{"kind":"beef","chopped":false,"cook":"cooked"}]}}],"expired":[],"score":1,"last_event":"served","events":["served"],"fire_ticks":[]},"passed":true,"label":"Pan-fried beef into soup","request":"For my soup, brown the whole beef in the pan before adding it."}]}), "beef_soup_pair.json");
  });

  $("episodePicker").addEventListener("change", (e) => {
    replayEpIdx = Number(e.target.value);
    replayFrameIdx = 0;
    renderUI();
  });

  $("replayScrubber").addEventListener("input", (e) => {
    replayFrameIdx = Number(e.target.value);
    renderUI();
  });

  $("replayPrev").addEventListener("click", () => {
    if (!replayEpisodes.length) return;
    replayFrameIdx = Math.max(0, replayFrameIdx - 1);
    renderUI();
  });

  $("replayNext").addEventListener("click", () => {
    if (!replayEpisodes.length) return;
    const max = replayEpisodes[replayEpIdx].frames.length - 1;
    replayFrameIdx = Math.min(max, replayFrameIdx + 1);
    renderUI();
  });

  $("replayPlayPause").addEventListener("click", () => {
    if (!replayEpisodes.length) return;
    replayPlaying = !replayPlaying;
    $("replayPlayPause").textContent = replayPlaying ? "Pause" : "Play";
    clearInterval(replayTimer);
    if (replayPlaying) {
      const ms = Number($("replaySpeed").value) || 130;
      replayTimer = setInterval(() => {
        const max = replayEpisodes[replayEpIdx].frames.length - 1;
        if (replayFrameIdx >= max) {
          replayPlaying = false;
          $("replayPlayPause").textContent = "Play";
          clearInterval(replayTimer);
          return;
        }
        replayFrameIdx += 1;
        renderUI();
      }, ms);
    }
  });

  $("exitReplayBtn").addEventListener("click", exitReplay);

  window.addEventListener("resize", () => renderUI());

  // Boot
  SandboxScene.loadManifest("assets/sandbox/manifest.json").then(() => {
    renderUI();
  });
})();
