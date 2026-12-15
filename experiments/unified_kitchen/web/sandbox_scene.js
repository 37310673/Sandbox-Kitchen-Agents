"use strict";
/**
 * SandboxScene — Pixel-art Canvas renderer for Sandbox Kitchen.
 *
 * Visual language matches web/scene.js (48x48 source tile, amber wooden counters,
 * steel stove/prep inserts, crisp nearest-neighbor pixel sprites, steam & flame cues),
 * extended via web/assets/sandbox/manifest.json to render:
 *   - All 9 ingredients (6 classic + spinach, chicken, fish)
 *   - Orthogonal states: chopped (false|true) x cook (raw|cooked|burnt)
 *   - Any item on board, in pan, in pot, on counters, or in chef hand
 *   - Unified layered plates: soup (broth tint + tagged garnishes), burger (bun cook + stacked fillings),
 *     salad & arbitrary 1-3 item plates.
 */
window.SandboxScene = (() => {
  const TILE = 48;
  const dirs = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  const sheetPieces = [
    "chef_down", "chef_left", "chef_up", "chef_right", "carrot", "lettuce", "beef", "bread",
    "cooked_beef", "burnt_beef", "chopped_lettuce", "chopped_carrot", "beef_burger", "lettuce_burger",
    "combo_burger", "beef_lettuce", "board", "pan", "tool", "bin", "fire", "plate", "lettuce_stock", "beef_stock",
    "bread_stock", "plates_stock", "delivery"
  ];
  const ink = "#252835";

  let manifest = null;
  let manifestPromise = null;
  const rawImages = new Map();
  const cookedCache = new Map();
  const garnishCache = new Map();
  let boardCanvas, terrain, geom, previous, walk, lastDraw, animTimer, pending = false;

  const FALLBACK_MANIFEST = {
    version: 1, tile_size: 32, outline_color: "#000000", crate_bg: "#502b06",
    ingredients: {
      onion: { category: "vegetable", whole: "../FreshOnion.png", chopped: "../ChoppedOnion.png", station: "../oc-onions.png", broth_color: "#bdab65" },
      tomato: { category: "vegetable", whole: "../FreshTomato.png", chopped: "../ChoppedTomato.png", station: "../oc-tomatoes.png", broth_color: "#a85c48" },
      carrot: { category: "vegetable", whole: "../FreshCarrot.png", chopped: "../ChoppedCarrot.png", station: "../FreshCarrot.png", broth_color: "#ce9146" },
      lettuce: { category: "vegetable", whole: "../FreshLettuce.png", chopped: "../ChoppedLettuce.png", station: "../LettuceStation.png", broth_color: "#8ea852" },
      beef: { category: "meat", whole: "../Beef.png", chopped: "ChoppedBeef.png", station: "../BeefStation.png", cooked_whole_override: "../FriedBeef.png", burnt_whole_override: "../OvercookedBeef.png", broth_color: "#8f533b" },
      bread: { category: "bread", whole: "../Bread.png", chopped: "ChoppedBread.png", station: "../BreadStation.png", bun_top: "BunTop.png", bun_bottom: "BunBottom.png", broth_color: "#c9a66b" },
      spinach: { category: "vegetable", whole: "FreshSpinach.png", chopped: "ChoppedSpinach.png", station: "SpinachStation.png", broth_color: "#2f7a49" },
      chicken: { category: "meat", whole: "FreshChicken.png", chopped: "ChoppedChicken.png", station: "ChickenStation.png", broth_color: "#c9a265" },
      fish: { category: "meat", whole: "FreshFish.png", chopped: "ChoppedFish.png", station: "FishStation.png", broth_color: "#6d99b5" },
    },
    cook_overlays: {
      raw: { blend_rgb: null, blend_alpha: 0, stripe_period: 0, badge: null },
      cooked: { blend_rgb: [196, 114, 40], blend_alpha: 0.5, stripe_period: 5, stripe_offset: 2, stripe_scale: [0.56, 0.50, 0.44], badge: "CookedBadge.png" },
      burnt: { desaturate_base: 28, desaturate_lum_scale: 0.19, warm_offset: [8, 3, 0], stripe_period: 5, stripe_offset: 2, stripe_scale: [0.55, 0.55, 0.55], badge: "BurntBadge.png" },
    },
    soup_broth: { unheated: "#47546a", burnt_tint: "#3d3530", default_hot: "#b89f64" },
    plate_layouts: {
      base_plate: "../Plate.png", soup_bowl: "../oc-soup-dish.png",
      portions: { "1": { scale: 0.58, spots: [[0.21, 0.18]] }, "2": { scale: 0.46, spots: [[0.09, 0.24], [0.46, 0.28]] }, "3": { scale: 0.43, spots: [[0.10, 0.30], [0.48, 0.32], [0.29, 0.08]] } },
      burger: { bun_bottom: { x: 0.12, y: 0.65, w: 0.76, h: 0.19 }, filling_start_y: 0.56, filling_step_y: 0.12, filling_scale: 0.42, bun_top_offset_y: 0.25, bun_top: { x: 0.12, w: 0.76, h: 0.28 } },
      soup_garnish: { "1": { scale: 0.38, spots: [[0.31, 0.28]] }, "2": { scale: 0.30, spots: [[0.20, 0.30], [0.50, 0.32]] }, "3": { scale: 0.27, spots: [[0.18, 0.36], [0.53, 0.36], [0.36, 0.18]] } },
    },
    parity_samples: [
      { id: "raw_spinach", label: "Raw Spinach", item: { kind: "spinach", chopped: false, cook: "raw" } },
      { id: "cooked_chopped_chicken", label: "Cooked Chopped Chicken", item: { kind: "chicken", chopped: true, cook: "cooked" } },
      { id: "burnt_fish", label: "Burnt Whole Fish", item: { kind: "fish", chopped: false, cook: "burnt" } },
      { id: "crouton_salad", label: "Crouton Salad", plate: { kind: "plate", dish: "salad", contents: [{ kind: "bread", chopped: true, cook: "raw" }, { kind: "lettuce", chopped: true, cook: "raw" }] } },
    ],
  };

  function loadManifest(url = "assets/sandbox/manifest.json") {
    if (manifestPromise) return manifestPromise;
    manifestPromise = Promise.resolve({"version": 1, "tile_size": 32, "outline_color": "#000000", "crate_bg": "#502b06", "ingredients": {"onion": {"category": "vegetable", "whole": "../FreshOnion.png", "chopped": "../ChoppedOnion.png", "station": "../oc-onions.png", "broth_color": "#bdab65"}, "tomato": {"category": "vegetable", "whole": "../FreshTomato.png", "chopped": "../ChoppedTomato.png", "station": "../oc-tomatoes.png", "broth_color": "#a85c48"}, "carrot": {"category": "vegetable", "whole": "../FreshCarrot.png", "chopped": "../ChoppedCarrot.png", "station": "../FreshCarrot.png", "broth_color": "#ce9146"}, "lettuce": {"category": "vegetable", "whole": "../FreshLettuce.png", "chopped": "../ChoppedLettuce.png", "station": "../LettuceStation.png", "broth_color": "#8ea852"}, "beef": {"category": "meat", "whole": "../Beef.png", "chopped": "ChoppedBeef.png", "station": "../BeefStation.png", "cooked_whole_override": "../FriedBeef.png", "burnt_whole_override": "../OvercookedBeef.png", "broth_color": "#8f533b"}, "bread": {"category": "bread", "whole": "../Bread.png", "chopped": "ChoppedBread.png", "station": "../BreadStation.png", "bun_top": "BunTop.png", "bun_bottom": "BunBottom.png", "broth_color": "#c9a66b"}, "spinach": {"category": "vegetable", "whole": "FreshSpinach.png", "chopped": "ChoppedSpinach.png", "station": "SpinachStation.png", "broth_color": "#2f7a49"}, "chicken": {"category": "meat", "whole": "FreshChicken.png", "chopped": "ChoppedChicken.png", "station": "ChickenStation.png", "broth_color": "#c9a265"}, "fish": {"category": "meat", "whole": "FreshFish.png", "chopped": "ChoppedFish.png", "station": "FishStation.png", "broth_color": "#6d99b5"}}, "cook_overlays": {"raw": {"blend_rgb": null, "blend_alpha": 0.0, "stripe_period": 0, "badge": null}, "cooked": {"blend_rgb": [196, 114, 40], "blend_alpha": 0.5, "stripe_period": 5, "stripe_offset": 2, "stripe_scale": [0.56, 0.5, 0.44], "badge": "CookedBadge.png"}, "burnt": {"desaturate_base": 28, "desaturate_lum_scale": 0.19, "warm_offset": [8, 3, 0], "stripe_period": 5, "stripe_offset": 2, "stripe_scale": [0.55, 0.55, 0.55], "badge": "BurntBadge.png"}}, "soup_broth": {"unheated": "#47546a", "burnt_tint": "#3d3530", "default_hot": "#b89f64"}, "plate_layouts": {"base_plate": "../Plate.png", "soup_bowl": "../oc-soup-dish.png", "portions": {"1": {"scale": 0.58, "spots": [[0.21, 0.18]]}, "2": {"scale": 0.46, "spots": [[0.09, 0.24], [0.46, 0.28]]}, "3": {"scale": 0.43, "spots": [[0.1, 0.3], [0.48, 0.32], [0.29, 0.08]]}}, "burger": {"bun_bottom": {"x": 0.12, "y": 0.65, "w": 0.76, "h": 0.19}, "filling_start_y": 0.56, "filling_step_y": 0.12, "filling_scale": 0.42, "bun_top_offset_y": 0.25, "bun_top": {"x": 0.12, "w": 0.76, "h": 0.28}}, "soup_garnish": {"1": {"scale": 0.38, "spots": [[0.31, 0.28]]}, "2": {"scale": 0.3, "spots": [[0.2, 0.3], [0.5, 0.32]]}, "3": {"scale": 0.27, "spots": [[0.18, 0.36], [0.53, 0.36], [0.36, 0.18]]}}}, "parity_samples": [{"id": "raw_spinach", "label": "Raw Spinach", "item": {"kind": "spinach", "chopped": false, "cook": "raw"}}, {"id": "cooked_chopped_chicken", "label": "Cooked Chopped Chicken", "item": {"kind": "chicken", "chopped": true, "cook": "cooked"}}, {"id": "burnt_fish", "label": "Burnt Whole Fish", "item": {"kind": "fish", "chopped": false, "cook": "burnt"}}, {"id": "crouton_salad", "label": "Crouton Salad", "plate": {"kind": "plate", "dish": "salad", "contents": [{"kind": "bread", "chopped": true, "cook": "raw"}, {"kind": "lettuce", "chopped": true, "cook": "raw"}]}}]})
      .then((data) => {
        manifest = data;
        terrain = null;
        redraw();
        return data;
      });
    return manifestPromise;
  }

  function resolveAssetUrl(relPath) {
    if (relPath.startsWith("assets/")) return relPath;
    if (relPath.startsWith("../")) return "assets/" + relPath.slice(3);
    return "assets/sandbox/" + relPath;
  }

  function loadImg(url) {
    if (!rawImages.has(url)) {
      const img = new Image();
      rawImages.set(url, img);
      img.onload = () => {
        terrain = null;
        cookedCache.clear();
        garnishCache.clear();
        redraw();
      };
      img.src = url;
    }
    const img = rawImages.get(url);
    return img.complete && img.naturalWidth ? img : null;
  }

  function assetByName(name) {
    return loadImg("assets/" + name + ".png");
  }

  function redraw() {
    if (pending || document.hidden || !lastDraw) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      draw(...lastDraw);
    });
  }

  function rect(g, x, y, w, h, color) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
  }

  function hexToRgb(hex) {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  function sheetSprite(g, name, x, y, size) {
    x = Math.round(x);
    y = Math.round(y);
    size = Math.round(size);
    const idx = sheetPieces.indexOf(name);
    if (idx >= 0) {
      const sheet = assetByName("dpt-counter-sprites");
      if (sheet) g.drawImage(sheet, (idx % 8) * 32, Math.floor(idx / 8) * 32, 32, 32, x, y, size, size);
      return true;
    }
    return false;
  }

  function drawCenteredImg(g, img, x, y, w, h) {
    const scale = Math.min(w / img.width, h / img.height);
    const dw = Math.max(1, Math.round(img.width * scale));
    const dh = Math.max(1, Math.round(img.height * scale));
    g.drawImage(img, Math.round(x + (w - dw) / 2), Math.round(y + (h - dh) / 2), dw, dh);
  }

  /**
   * Apply the exact deterministic cook recolor defined in manifest.json
   * so Canvas and Python PIL produce visually identical cooked/burnt sprites.
   */
  function getStyledCanvas(img, cook, cacheKey, targetSize = 32) {
    const key = `${cacheKey}|${cook}|${targetSize}`;
    if (cookedCache.has(key)) return cookedCache.get(key);

    const w = targetSize || img.width;
    const h = targetSize ? Math.round((img.height / img.width) * targetSize) || targetSize : img.height;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    if (targetSize && img.width === img.height) {
      ctx.drawImage(img, 0, 0, w, h);
    } else if (targetSize) {
      c.height = targetSize;
      drawCenteredImg(ctx, img, 0, 0, targetSize, targetSize);
    } else {
      ctx.drawImage(img, 0, 0);
    }

    if (cook !== "raw" && manifest?.cook_overlays?.[cook]) {
      const ov = manifest.cook_overlays[cook];
      try {
        const idata = ctx.getImageData(0, 0, c.width, c.height);
        const d = idata.data;
        const period = ov.stripe_period || 5;
        const offset = ov.stripe_offset ?? 2;
        const [sr, sg, sb] = ov.stripe_scale || [0.56, 0.50, 0.44];

        for (let py = 0; py < c.height; py++) {
          const stripe = period > 0 && (py % period === offset);
          for (let px = 0; px < c.width; px++) {
            const i = (py * c.width + px) * 4;
            const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
            if (a < 128 || (r < 32 && g < 32 && b < 32)) continue;
            let nr, ng, nb;
            if (cook === "cooked") {
              const [tr, tg, tb] = ov.blend_rgb || [196, 114, 40];
              const al = ov.blend_alpha ?? 0.5;
              nr = Math.floor(r * (1 - al) + tr * al);
              ng = Math.floor(g * (1 - al) + tg * al);
              nb = Math.floor(b * (1 - al) + tb * al);
            } else {
              const lum = 0.299 * r + 0.587 * g + 0.114 * b;
              const base = Math.floor((ov.desaturate_base ?? 28) + lum * (ov.desaturate_lum_scale ?? 0.19));
              const [wr, wg, wb] = ov.warm_offset || [8, 3, 0];
              nr = base + wr;
              ng = base + wg;
              nb = base + wb;
            }
            if (stripe) {
              nr = Math.floor(nr * sr);
              ng = Math.floor(ng * sg);
              nb = Math.floor(nb * sb);
            }
            d[i] = Math.min(255, nr);
            d[i + 1] = Math.min(255, ng);
            d[i + 2] = Math.min(255, nb);
          }
        }
        ctx.putImageData(idata, 0, 0);
      } catch (_tainted) {
        // Offline file:// fallback when canvas readback is blocked by browser CORS
        ctx.save();
        ctx.globalCompositeOperation = "source-atop";
        ctx.fillStyle = cook === "cooked" ? "rgba(196,114,40,0.48)" : "rgba(32,26,22,0.78)";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = cook === "cooked" ? "rgba(78,38,5,0.48)" : "rgba(15,12,10,0.55)";
        for (let py = 2; py < c.height; py += 5) ctx.fillRect(0, py, c.width, 1);
        ctx.restore();
      }
    }

    cookedCache.set(key, c);
    return c;
  }

  function normalizeItem(obj) {
    if (!obj) return null;
    if (obj.kind === "plate" || obj.kind === "extinguisher") return obj;
    // Support both SandboxItem ({kind, chopped, cook}) and legacy ({kind, state})
    const chopped = typeof obj.chopped === "boolean" ? obj.chopped : obj.state === "chopped";
    let cook = obj.cook || "raw";
    if (!obj.cook && (obj.state === "cooked" || obj.state === "burnt")) cook = obj.state;
    return {
      kind: obj.kind,
      chopped,
      cook,
      chop_progress: obj.chop_progress ?? obj.progress ?? (chopped ? 8 : 0),
    };
  }

  function drawFoodItem(g, rawObj, x, y, size, showBadge = true) {
    const item = normalizeItem(rawObj);
    if (!item || !manifest) return;
    const spec = manifest.ingredients[item.kind];
    if (!spec) {
      // Graceful fallback tile for unknown future ingredients
      rect(g, Math.round(x), Math.round(y), Math.round(size), Math.round(size), "#9d805b");
      return;
    }

    let relPath = item.chopped ? spec.chopped : spec.whole;
    let needsRecolor = item.cook !== "raw";
    if (!item.chopped && item.cook === "cooked" && spec.cooked_whole_override) {
      relPath = spec.cooked_whole_override;
      needsRecolor = false;
    } else if (!item.chopped && item.cook === "burnt" && spec.burnt_whole_override) {
      relPath = spec.burnt_whole_override;
      needsRecolor = false;
    }

    const img = loadImg(resolveAssetUrl(relPath));
    if (!img) return;

    const styled = getStyledCanvas(img, needsRecolor ? item.cook : "raw", relPath, 32);
    g.drawImage(styled, Math.round(x), Math.round(y), Math.round(size), Math.round(size));

    if (showBadge && size >= 20 && (item.cook === "cooked" || item.cook === "burnt")) {
      const badgeRel = manifest.cook_overlays?.[item.cook]?.badge;
      if (badgeRel) {
        const badge = loadImg(resolveAssetUrl(badgeRel));
        if (badge) {
          const bsize = Math.max(7, Math.round(size * 0.30));
          g.drawImage(badge, Math.round(x + size - bsize), Math.round(y + size - bsize), bsize, bsize);
        }
      }
    }
  }

  function brothColorFor(items, hot) {
    if (!manifest) return "#bdab65";
    if (!hot) return manifest.soup_broth.unheated;
    if (!items || !items.length) return manifest.soup_broth.default_hot;
    let r = 0, gr = 0, b = 0, n = 0;
    for (const raw of items) {
      const it = normalizeItem(raw);
      const hex = manifest.ingredients[it?.kind]?.broth_color || manifest.soup_broth.default_hot;
      const [cr, cg, cb] = hexToRgb(hex);
      r += cr; gr += cg; b += cb; n++;
    }
    r = Math.round(r / n); gr = Math.round(gr / n); b = Math.round(b / n);
    if (items.some((it) => normalizeItem(it)?.cook === "burnt")) {
      r = Math.round(r * 0.45);
      gr = Math.round(gr * 0.42);
      b = Math.round(b * 0.40);
    }
    return `rgb(${r},${gr},${b})`;
  }

  function drawPlate(g, plateObj, x, y, size) {
    if (!manifest) return;
    const baseImg = loadImg(resolveAssetUrl(manifest.plate_layouts.base_plate));
    if (baseImg) g.drawImage(baseImg, Math.round(x), Math.round(y), Math.round(size), Math.round(size));

    const dish = plateObj.dish;
    if (dish === "soup") {
      const bowlImg = loadImg(resolveAssetUrl(manifest.plate_layouts.soup_bowl));
      if (bowlImg) g.drawImage(bowlImg, Math.round(x), Math.round(y), Math.round(size), Math.round(size));
      const items = plateObj.soup?.items_at_load || [];
      if (items.length) {
        g.save();
        g.fillStyle = brothColorFor(items, true);
        g.beginPath();
        g.ellipse(x + size * 0.5, y + size * 0.52, size * 0.27, size * 0.26, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();

        const key = String(Math.min(3, items.length));
        const layout = manifest.plate_layouts.soup_garnish[key];
        const gsize = Math.max(9, Math.round(size * layout.scale));
        items.slice(0, 3).forEach((it, idx) => {
          const [rx, ry] = layout.spots[idx];
          drawFoodItem(g, it, x + size * rx, y + size * ry, gsize, false);
        });
      }
      return;
    }

    const contents = (plateObj.contents || []).map(normalizeItem).filter(Boolean);
    if (!contents.length) return;

    if (dish === "burger") {
      const bun = contents.find((it) => it.kind === "bread" && !it.chopped) || { kind: "bread", chopped: false, cook: "raw" };
      const fillings = contents.filter((it) => it !== bun);
      const breadSpec = manifest.ingredients.bread;
      const topImg = loadImg(resolveAssetUrl(breadSpec.bun_top));
      const botImg = loadImg(resolveAssetUrl(breadSpec.bun_bottom));
      const cfg = manifest.plate_layouts.burger;
      const bw = Math.round(size * cfg.bun_bottom.w);
      const bx = Math.round(x + size * cfg.bun_bottom.x);

      if (botImg) {
        const styledBot = getStyledCanvas(botImg, bun.cook, breadSpec.bun_bottom, 0);
        g.drawImage(styledBot, bx, Math.round(y + size * cfg.bun_bottom.y), bw, Math.round(size * cfg.bun_bottom.h));
      }

      const fsize = Math.round(size * cfg.filling_scale);
      let yCur = y + size * cfg.filling_start_y;
      fillings.slice(0, 3).forEach((it, idx) => {
        const offsetX = fillings.length > 1 ? (idx % 2 === 0 ? -size * 0.07 : size * 0.07) : 0;
        drawFoodItem(g, it, x + (size - fsize) / 2 + offsetX, yCur - fsize / 2, fsize, false);
        yCur -= size * cfg.filling_step_y;
      });

      if (topImg) {
        const styledTop = getStyledCanvas(topImg, bun.cook, breadSpec.bun_top, 0);
        const ty = Math.max(y + 2, Math.round(yCur - size * cfg.bun_top_offset_y));
        g.drawImage(styledTop, bx, ty, bw, Math.round(size * cfg.bun_top.h));
      }
      return;
    }

    // Salad or general plate (1-3 items)
    const key = String(Math.min(3, contents.length));
    const layout = manifest.plate_layouts.portions[key];
    const psize = Math.max(10, Math.round(size * layout.scale));
    contents.slice(0, 3).forEach((it, idx) => {
      const [rx, ry] = layout.spots[idx];
      drawFoodItem(g, it, x + size * rx, y + size * ry, psize, size >= 32);
    });
  }

  function drawObject(g, item, x, y, size) {
    if (!item) return;
    if (item.kind === "plate") {
      drawPlate(g, item, x, y, size);
    } else if (item.kind === "extinguisher") {
      sheetSprite(g, "tool", x, y, size);
    } else {
      drawFoodItem(g, item, x, y, size, true);
    }
  }

  // ---- Kitchen tile & station rendering (continuous with web/scene.js) ----

  function locationId(s, x, y) {
    if (s.obstacles?.some(([col, row]) => x === col && y === row)) return null;
    const site = Object.entries(s.sites).find(([, pos]) => pos[0] === x && pos[1] === y);
    if (site) return site[0];
    if (s.grid[y]?.[x] !== "#") return null;
    return Object.values(dirs).some(([dx, dy]) => s.grid[y + dy]?.[x + dx] === ".")
      ? `counter_${x}_${y}`
      : null;
  }

  function floor(g, x, y, odd) {
    const img = assetByName("oc-floor");
    if (img) g.drawImage(img, x, y, TILE, TILE);
    else rect(g, x, y, TILE, TILE, "#c7b299");
    if (odd) rect(g, x, y, TILE, TILE, "#fff0be27");
    rect(g, x, y, TILE, 1, "#a6947d");
    rect(g, x, y, 1, TILE, "#b19c83");
    rect(g, x + 1, y + 1, TILE - 2, 1, "#e5d4af");
    rect(g, x + 1, y + 1, 1, TILE - 2, "#e0cdae");
  }

  function counter(g, x, y, id) {
    const img = assetByName("oc-counter");
    if (img) g.drawImage(img, x, y, TILE, TILE);
    else rect(g, x, y, TILE, TILE, "#996600");
    if (!id) {
      rect(g, x, y, 48, 47, "#5d5145");
      rect(g, x + 1, y + 1, 46, 42, "#76695a");
      rect(g, x + 2, y + 2, 44, 2, "#908272");
      rect(g, x + 3, y + 4, 2, 36, "#827464");
      return;
    }
    rect(g, x + 1, y + 1, 46, 39, "#b48a4e");
    rect(g, x + 2, y + 2, 44, 2, "#d6ad6a");
    rect(g, x + 2, y + 4, 2, 34, "#c99e61");
    rect(g, x + 4, y + 38, 42, 2, "#9d733f");
    rect(g, x, y + 41, 48, 6, "#895b35");
    rect(g, x + 1, y + 41, 46, 1, "#c19456");
    rect(g, x, y + 47, 48, 1, "#624432");
    rect(g, x + 47, y, 1, 46, "#84613d");
  }

  function insertBox(g, x, y, w, h) {
    rect(g, x, y, w, h, "#494957");
    rect(g, x + 2, y + 2, w - 4, h - 4, "#a0a4a1");
    rect(g, x + 3, y + 3, w - 6, 2, "#cfd3c0");
    rect(g, x + 3, y + h - 4, w - 6, 2, "#777c7e");
  }

  function dispenser(g, id) {
    if (id === "plates") {
      const img = assetByName("oc-dishes");
      if (img) g.drawImage(img, 4, 3, 39, 39);
      return;
    }
    if (id === "onion" || id === "tomato") {
      const img = assetByName(id === "onion" ? "oc-onions" : "oc-tomatoes");
      if (img) g.drawImage(img, 4, 3, 39, 39);
      return;
    }
    if (id === "carrot") {
      rect(g, 4, 3, 39, 39, "#996600");
      for (const [cx, cy] of [[7, 5], [22, 9], [7, 22]]) sheetSprite(g, "carrot", cx, cy, 17);
      return;
    }
    if (["lettuce", "beef", "bread"].includes(id)) {
      sheetSprite(g, id + "_stock", 4, 3, 39);
      return;
    }
    // New sandbox ingredients (spinach, chicken, fish) from manifest
    const spec = manifest?.ingredients?.[id];
    if (spec?.station) {
      const img = loadImg(resolveAssetUrl(spec.station));
      if (img) g.drawImage(img, 4, 3, 39, 39);
    }
  }

  function staticStation(g, id) {
    if (!id || id.startsWith("counter_") || id === "storage") return;
    if (id === "plates" || manifest?.ingredients?.[id]) {
      dispenser(g, id);
    } else if (id === "prep") {
      insertBox(g, 5, 6, 38, 31);
      rect(g, 8, 10, 31, 21, "#b2b8aa");
      rect(g, 10, 14, 3, 12, "#c1c7b5");
      rect(g, 35, 14, 2, 12, "#98a092");
    } else if (id === "serve") {
      const img = assetByName("oc-serve");
      if (img) g.drawImage(img, 3, 3, 41, 41);
      rect(g, 5, 4, 37, 3, "#cdd1c3");
      rect(g, 5, 6, 2, 32, "#bfc2b6");
      sheetSprite(g, "delivery", 7, 7, 32);
    } else if (id === "pot" || id === "pan") {
      insertBox(g, 2, 2, 44, 41);
      rect(g, 7, 6, 34, 29, "#575960");
      rect(g, 9, 9, 30, 24, "#34383f");
      rect(g, 7, 36, 34, 3, "#747a7b");
    } else if (id === "tool") {
      rect(g, 11, 5, 25, 34, "#875c41");
      rect(g, 13, 7, 21, 30, "#a77d56");
      rect(g, 16, 12, 15, 3, "#5e5550");
      rect(g, 16, 28, 15, 3, "#5e5550");
    } else {
      sheetSprite(g, id, 5, 2, 38);
    }
  }

  function terrainFor(s) {
    const key = JSON.stringify([s.grid, s.sites, s.obstacles, Boolean(manifest)]);
    if (terrain?.key === key) return terrain;
    const canvas = document.createElement("canvas");
    canvas.width = s.grid[0].length * TILE;
    canvas.height = s.grid.length * TILE;
    const g = canvas.getContext("2d");
    g.imageSmoothingEnabled = false;
    const cells = [];
    s.grid.forEach((row, y) =>
      Array.from(row).forEach((tile, x) => {
        if (s.obstacles?.some(([col, r]) => col === x && r === y)) {
          const px = x * TILE, py = y * TILE;
          floor(g, px, py, (x + y) % 2);
          rect(g, px + 4, py + 36, 40, 6, "#746755");
          rect(g, px + 5, py + 5, 38, 36, "#4c5552");
          rect(g, px + 7, py + 6, 34, 29, "#9ca5a0");
          rect(g, px + 9, py + 8, 30, 23, "#788580");
          rect(g, px + 9, py + 32, 30, 4, "#58635f");
          return;
        }
        if (tile === ".") {
          floor(g, x * TILE, y * TILE, (x + y) % 2);
          return;
        }
        const id = locationId(s, x, y);
        counter(g, x * TILE, y * TILE, id);
        if (id) {
          cells.push({ id, x, y });
          g.save();
          g.translate(x * TILE, y * TILE);
          staticStation(g, id);
          g.restore();
        }
      })
    );
    terrain = { key, canvas, cells };
    return terrain;
  }

  function meter(g, fraction, color) {
    const px = Math.round(Math.min(1, Math.max(0, fraction)) * 37);
    rect(g, 3, 39, 42, 8, ink);
    rect(g, 5, 41, 38, 4, "#414656");
    if (px) {
      rect(g, 5, 41, px, 4, color);
      rect(g, 5, 41, px, 1, "#f5f4c99c");
    }
    for (const mx of [14, 24, 33]) rect(g, mx, 41, 1, 4, "#27293e52");
  }

  function steam(g, cycle) {
    for (let i = 0; i < 2; i++) {
      const n = (cycle + 3 * i) % 8;
      const sx = 13 + i * 16 + (n < 4 ? 1 : -1);
      const sy = 8 - n;
      rect(g, sx, sy, 2, 3, "#fff3d1");
      rect(g, sx + 2, sy - 2, 2, 2, "#fff3d1bb");
    }
  }

  function heat(g, cycle) {
    for (let j = 0; j < 3; j++) {
      const hx = 12 + j * 10;
      const hh = 3 + ((cycle + j) % 3);
      rect(g, hx, 37 - hh, 4, hh, "#de6235");
      rect(g, hx + 1, 37 - hh, 2, hh - 1, "#ffce5e");
    }
  }

  function drawSoupPot(g, p, cycle) {
    const pot = assetByName("souppot");
    rect(g, 12, 28, 24, 7, "#363848");
    rect(g, 16, 35, 16, 2, "#303240");
    if (pot) g.drawImage(pot, 1, 4, 98, 77, 1, 3, 46, 34);
    rect(g, 2, 17, 3, 3, "#8a624e");
    rect(g, 43, 17, 3, 3, "#8a624e");
    if (p && p.phase !== "empty") {
      const list = p.ingredients || [];
      const hot = p.phase === "cooking" || p.phase === "ready";
      const broth = brothColorFor(list, hot);
      rect(g, 15, 8, 18, 24, broth);
      rect(g, 11, 11, 26, 18, broth);
      rect(g, 9, 14, 30, 12, broth);
      if (hot) {
        rect(g, 15 + (cycle % 4), 27, 3, 1, "#f7dda0");
        rect(g, 24 + (cycle % 3), 10, 2, 2, "#ffe6af");
      }
      const positions = [[], [[16, 11]], [[10, 11], [24, 15]], [[9, 15], [18, 7], [26, 17]]][Math.min(3, list.length)];
      const iconSize = list.length === 1 ? 16 : 13;
      list.slice(0, 3).forEach((it, idx) => {
        const [ix, iy] = positions[idx];
        drawFoodItem(g, it, ix, iy, iconSize, false);
      });
      if (p.phase === "cooking") {
        heat(g, cycle);
        steam(g, cycle);
        meter(g, p.progress / p.duration, "#f8c352");
      } else if (p.phase === "ready") {
        steam(g, cycle);
        meter(g, 1, "#72de91");
      }
    }
  }

  function drawPan(g, p, cycle) {
    if (p && ["cooking", "ready", "fire"].includes(p.phase)) heat(g, cycle);
    g.save();
    g.translate(24, 20);
    g.rotate(0.48);
    sheetSprite(g, "pan", -18, -18, 36);
    g.restore();
    if (!p || p.phase === "empty") return;

    // Sandbox pan can hold ANY ingredient! Fallback to legacy beef if p.item omitted.
    const item = p.item || {
      kind: "beef",
      chopped: false,
      cook: p.phase === "cooking" ? "raw" : p.phase === "ready" ? "cooked" : "burnt",
    };
    drawFoodItem(g, item, 13, 10, 22, false);

    if (p.phase === "fire") {
      const delta = (cycle % 3) - 1;
      sheetSprite(g, "fire", 7 + delta, 1 - delta, 35);
      meter(g, (p.fire_progress || 0) / 5, "#6bd4ed");
    } else if (p.phase === "cooking") {
      steam(g, cycle);
      meter(g, p.progress / p.duration, "#f8c352");
    } else if (p.phase === "ready") {
      const left = (p.burn_at - p.progress) / (p.burn_at - p.duration);
      steam(g, cycle);
      meter(g, left, left > 0.5 ? "#72de91" : left > 0.22 ? "#f6b54e" : "#f56b43");
    } else {
      meter(g, 1, "#a27364");
    }
  }

  function drawStation(g, s, id, cycle) {
    if (id === "pot") {
      drawSoupPot(g, s.pot, cycle);
    } else if (id === "pan") {
      drawPan(g, s.pan, cycle);
    } else if (id === "board" && s.board) {
      const bItem = normalizeItem(s.board);
      drawObject(g, bItem, 10, 6, 28);
      meter(g, (bItem.chop_progress || 0) / 8, bItem.chopped ? "#72de91" : "#9dd34e");
    } else if (id === "tool") {
      if (s.tool) sheetSprite(g, "tool", 6, 2, 37);
    } else if (id === "prep" || id === "storage") {
      drawObject(g, s[id], 6, 2, 36);
    } else {
      drawObject(g, s.counter_items?.[id], 6, 2, 36);
    }
  }

  function focusBrackets(g, color = "#fff7a2") {
    for (const [fx, fy, dx, dy] of [[1, 1, 1, 1], [46, 1, -1, 1], [1, 46, 1, -1], [46, 46, -1, -1]]) {
      rect(g, dx > 0 ? fx : fx - 7, dy > 0 ? fy : fy - 2, 8, 3, ink);
      rect(g, dx > 0 ? fx : fx - 2, dy > 0 ? fy : fy - 7, 3, 8, ink);
      rect(g, dx > 0 ? fx : fx - 5, fy, 6, 1, color);
      rect(g, fx, dy > 0 ? fy : fy - 5, 1, 6, color);
    }
  }

  function facing(s) {
    const [dx, dy] = dirs[s.chef.facing] || dirs.down;
    const [x, y] = s.chef.pos;
    return locationId(s, x + dx, y + dy);
  }

  function draw(canvas, s, goal = null, hoverId = null) {
    lastDraw = [canvas, s, goal, hoverId];
    clearTimeout(animTimer);
    if (!manifest) {
      loadManifest();
      return;
    }
    const now = performance.now();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const current = terrainFor(s);
    const w = canvas.clientWidth || 650;
    const cols = s.grid[0].length, rows = s.grid.length;
    const h = Math.round(Math.max(250, Math.min(520, (w * rows) / cols * 0.94 + 12)));
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    canvas.style.height = h + "px";
    const z = Math.floor(Math.min((w - 16) / cols, (h - 16) / rows) * dpr) / dpr;
    const left = Math.round((w - z * cols) / 2);
    const top = Math.round((h - z * rows) / 2);
    geom = { canvas, left, top, z, s };

    if (!boardCanvas || boardCanvas.width !== current.canvas.width || boardCanvas.height !== current.canvas.height) {
      boardCanvas = document.createElement("canvas");
      boardCanvas.width = current.canvas.width;
      boardCanvas.height = current.canvas.height;
    }
    const [cx, cy] = s.chef.pos;
    if (previous?.state !== s) {
      walk = null;
      if (previous?.key === current.key && s.tick === previous.tick + 1 && Math.abs(cx - previous.x) + Math.abs(cy - previous.y) === 1) {
        walk = { x: previous.x, y: previous.y, start: now };
      }
      previous = { state: s, key: current.key, tick: s.tick, x: cx, y: cy };
    }
    const g = boardCanvas.getContext("2d");
    g.imageSmoothingEnabled = false;
    g.drawImage(current.canvas, 0, 0);

    const target = goal || facing(s);
    const cycle = still ? 1 : Math.floor(now / 165) % 24;
    for (const { id, x: col, y: row } of current.cells) {
      g.save();
      g.translate(col * TILE, row * TILE);
      drawStation(g, s, id, cycle);
      if (id === target) focusBrackets(g, "#fff7a2");
      else if (id === hoverId) focusBrackets(g, "#9ee6ff");
      g.restore();
    }

    const frac = walk && !still ? Math.min(1, (now - walk.start) / 105) : 1;
    const px = Math.round((cx + (walk ? walk.x - cx : 0) * (1 - frac)) * TILE);
    const py = Math.round((cy + (walk ? walk.y - cy : 0) * (1 - frac)) * TILE);
    rect(g, px + 14, py + 40, 20, 3, "#796d61");
    rect(g, px + 10, py + 38, 28, 3, "#8f8171");
    sheetSprite(g, "chef_" + s.chef.facing, px + 2, py + 1, 43);
    if (s.chef.hand) {
      const hx = s.chef.facing === "left" ? px - 2 : px + 25;
      drawObject(g, s.chef.hand, hx, py + 18, 25);
    }

    const out = canvas.getContext("2d");
    out.setTransform(dpr, 0, 0, dpr, 0, 0);
    out.imageSmoothingEnabled = false;
    rect(out, 0, 0, w, h, "#34404a");
    for (let sy = 0; sy < h; sy += 12) rect(out, 0, sy, w, 1, "#384650");
    rect(out, left - 3, top - 3, z * cols + 6, z * rows + 7, "#1b252d");
    rect(out, left - 1, top - 1, z * cols + 2, z * rows + 2, "#a4a797");
    out.drawImage(boardCanvas, left, top, z * cols, z * rows);

    const hot = ["cooking", "ready", "fire"].includes(s.pan?.phase) || ["cooking", "ready"].includes(s.pot?.phase);
    if (!still && !s.done && !document.hidden) {
      if (frac < 1) redraw();
      else if (hot) animTimer = setTimeout(redraw, 165);
    }
  }

  function cellAt(event) {
    if (!geom) return null;
    const { canvas, left, top, z, s } = geom;
    const r = canvas.getBoundingClientRect();
    const x = Math.floor((event.clientX - r.left - left) / z);
    const y = Math.floor((event.clientY - r.top - top) / z);
    return y >= 0 && y < s.grid.length && x >= 0 && x < s.grid[y].length ? [x, y] : null;
  }

  function hit(event) {
    const cell = cellAt(event);
    return cell ? locationId(geom.s, ...cell) : null;
  }

  function getManifest() {
    return manifest;
  }

  document.addEventListener("visibilitychange", redraw);
  return {
    loadManifest,
    getManifest,
    draw,
    drawFoodItem,
    drawPlate,
    drawObject,
    hit,
    cellAt,
    facing,
    normalizeItem,
  };
})();
