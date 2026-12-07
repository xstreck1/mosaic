"use strict";

// Pure pixel processing shared by the browser worker and Node tests.
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MosaicRasterizer = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const PALETTE = ["#DA0D0B", "#F82A5A", "#FB93A2", "#F94F0A", "#FB9A13",
    "#E7CB40", "#A03518", "#EAB27D", "#1CB56D", "#81D342", "#2BAEC6", "#1B469A",
    "#1B82CB", "#291849", "#73349A", "#866ABE", "#000000", "#7C8080", "#FFFFFF", "#3D3D3F"];
  const NAMES = ["Red", "Hot pink", "Light pink", "Orange", "Golden yellow", "Yellow", "Brown", "Peach",
    "Green", "Lime", "Turquoise", "Royal blue", "Sky blue", "Deep purple", "Violet", "Lavender",
    "Black", "Gray", "White", "Black & white mix (flat approximation)"];
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const hex = color => "#" + color.map(v => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
  const clamp = v => Math.max(0, Math.min(255, Math.round(v)));

  function hsl(hue, saturation, lightness) {
    const a = saturation * Math.min(lightness, 1 - lightness);
    return hex([0, 8, 4].map(offset => {
      const k = (offset + hue / 30) % 12;
      return 255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    }));
  }
  const PRESETS = {
    image: { label: "From image", max: 64 },
    vibrant: { label: "Vibrant", max: 20, colors: PALETTE, names: NAMES },
    pastel: { label: "Pastel", max: 24, colors: ["#000000", "#FFFFFF", "#AAA8AC",
      ...[0, 30, 60, 120, 180, 240, 300].flatMap(hue => [.72, .82, .9].map(lightness => hsl(hue, .55, lightness)))] },
    neon: { label: "Neon", max: 16, colors: ["#000000", "#FFFFFF", "#303030", "#BFBFBF",
      ...Array.from({ length: 12 }, (_, i) => hsl(i * 30, 1, .55))] },
    grayscale: { label: "Grayscale", max: 16, colors: Array.from({ length: 16 }, (_, i) => {
      // Even CIE Lab lightness steps, rather than equal sRGB byte steps.
      const l = i * 100 / 15, y = l > 8 ? ((l + 16) / 116) ** 3 : l / (24389 / 27);
      const value = clamp(255 * (y <= .0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - .055));
      return hex([value, value, value]);
    }) },
    rainbow: { label: "Rainbow", max: 24, colors: ["#000000", "#808080", "#FFFFFF",
      ...[0, 30, 60, 120, 180, 240, 285].flatMap(hue => [.35, .5, .7].map(lightness => hsl(hue, 1, lightness)))] },
    // Colodore's default VIC-II model: https://www.pepto.de/projects/colorvic/
    commodore64: { label: "Commodore 64", max: 16,
      colors: ["#000000", "#FFFFFF", "#813338", "#75CEC8", "#8E3C97", "#56AC4D", "#2E2C9B", "#EDF171",
        "#8E5029", "#553800", "#C46C71", "#4A4A4A", "#7B7B7B", "#A9FF9F", "#706DEB", "#B2B2B2"],
      names: ["Black", "White", "Red", "Cyan", "Purple", "Green", "Blue", "Yellow", "Orange", "Brown",
        "Light red", "Dark gray", "Gray", "Light green", "Light blue", "Light gray"] }
  };

  function number(value, name, min, max, integer = false) {
    if (value === null || value === "" || typeof value === "boolean") throw new Error(`${name} must be a number.`);
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
      throw new Error(`${name} must be ${integer ? "a whole number " : ""}between ${min} and ${max}.`);
    }
    return n;
  }

  function lab(color) {
    const [r, g, b] = color.map(v => { const c = v / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
    const xyz = [(r * .4124564 + g * .3575761 + b * .1804375) / .95047,
      r * .2126729 + g * .7151522 + b * .072175,
      (r * .0193339 + g * .119192 + b * .9503041) / 1.08883];
    const [x, y, z] = xyz.map(v => v > 216 / 24389 ? Math.cbrt(v) : (24389 / 27 * v + 16) / 116);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  function hueColor(color) {
    const [r, g, b] = color, max = Math.max(...color), min = Math.min(...color), chroma = max - min;
    let hue = 0;
    if (chroma) {
      hue = max === r ? (g - b) / chroma : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
      hue = (hue * 60 + 360) % 360;
    }
    return { hue, saturation: max ? chroma / max : 0, chroma, lightness: lab(color)[0] };
  }
  const hueDistance = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

  function referenceMatcher(palette, grayscale = false) {
    const entries = palette.map(color => hueColor(rgb(color)));
    const neutrals = entries.map((entry, i) => entry.chroma <= 10 || entry.saturation < .08 ? i : -1).filter(i => i >= 0);
    const colored = entries.map((_, i) => i).filter(i => !neutrals.includes(i));
    return color => {
      const value = hueColor(color);
      const neutral = value.chroma <= 10 || value.saturation < .08;
      let best = 0, distance = Infinity;
      if (grayscale || !colored.length || neutral && neutrals.length) {
        for (const i of grayscale || !neutrals.length ? entries.map((_, i) => i) : neutrals) {
          const delta = (entries[i].lightness - value.lightness) ** 2;
          if (delta < distance) { distance = delta; best = i; }
        }
        return best;
      }
      const hues = colored.map(i => hueDistance(entries[i].hue, value.hue));
      const nearestHue = Math.min(...hues);
      // First restrict candidates to nearby hues. Tone and saturation then select
      // a shade within that family; gray cannot replace a visibly colored sample.
      for (let i = 0; i < hues.length; i++) {
        if (hues[i] > nearestHue + 12) continue;
        const entry = entries[colored[i]];
        const delta = .25 * hues[i] ** 2 + (entry.lightness - value.lightness) ** 2
          + .25 * ((entry.saturation - value.saturation) * 100) ** 2;
        if (delta < distance) { distance = delta; best = colored[i]; }
      }
      return best;
    };
  }

  function fixedPalette(samples, preset, limit) {
    const full = preset.colors, matcher = referenceMatcher(full, preset === PRESETS.grayscale);
    const assignments = samples.map(matcher);
    if (limit === full.length) return { palette: full.slice(), cells: assignments,
      names: preset.names?.slice() || [] };
    const weights = Array(full.length).fill(0); assignments.forEach(i => weights[i]++);
    const entries = full.map(color => hueColor(rgb(color)));
    const cost = (a, b) => {
      const lightness = (a.lightness - b.lightness) ** 2;
      const neutralA = a.chroma <= 10 || a.saturation < .08, neutralB = b.chroma <= 10 || b.saturation < .08;
      if (preset === PRESETS.grayscale || neutralA && neutralB) return lightness;
      if (neutralA !== neutralB) return lightness + 20000;
      return lightness + 2 * hueDistance(a.hue, b.hue) ** 2 + 2500 * (a.saturation - b.saturation) ** 2;
    };
    const white = full.indexOf("#FFFFFF"), selected = [];
    if (preset === PRESETS.rainbow) {
      // A reduced Rainbow must still span red through purple, even when the
      // source contains little or no purple. Nine slots hold all seven hues
      // at their vivid middle tone plus black and white; extra slots add shades.
      selected.push(0, white);
      const hues = Math.min(7, limit - 2);
      for (let i = 0; i < hues; i++) {
        const family = hues === 1 ? 0 : Math.round(i * 6 / (hues - 1));
        selected.push(4 + family * 3);
      }
    } else {
      // Keep white backgrounds, then select colors by source-weighted coverage.
      if (white >= 0 && samples.some(color => color.every(v => v === 255))) selected.push(white);
      if (!selected.length) selected.push(weights.indexOf(Math.max(...weights)));
    }
    const distances = entries.map(entry => Math.min(...selected.map(i => cost(entry, entries[i]))));
    while (selected.length < limit) {
      let best = -1, improvement = -Infinity;
      entries.forEach((entry, i) => {
        if (selected.includes(i)) return;
        const gain = entries.reduce((sum, source, j) => sum + weights[j] * Math.max(0, distances[j] - cost(source, entry)), 0);
        if (gain > improvement) { best = i; improvement = gain; }
      });
      selected.push(best);
      entries.forEach((entry, i) => { distances[i] = Math.min(distances[i], cost(entry, entries[best])); });
    }
    selected.sort((a, b) => a - b);
    const palette = selected.map(i => full[i]), match = referenceMatcher(palette, preset === PRESETS.grayscale);
    return { palette, cells: samples.map(match), names: preset.names ? selected.map(i => preset.names[i]) : [] };
  }

  function adjustmentsFor(options) {
    return Object.fromEntries(["vibrance", "brightness", "contrast"].map(name => [name, number(options[name] ?? 0, name, -100, 100)]));
  }

  function colorAdjuster(adjustments) {
    const vibrance = adjustments.vibrance / 100, gain = 1 + adjustments.brightness / 100, spread = 1 + adjustments.contrast / 100;
    const tonal = Array.from({ length: 256 }, (_, v) => clamp((v * gain - 128) * spread + 128));
    return (r, g, b) => {
      if (vibrance) {
        const max = Math.max(r, g, b), min = Math.min(r, g, b), saturation = max ? (max - min) / max : 0;
        const factor = 1 + vibrance * (1 - saturation);
        r = clamp(max + (r - max) * factor); g = clamp(max + (g - max) * factor); b = clamp(max + (b - max) * factor);
      }
      return (tonal[r] << 16) | (tonal[g] << 8) | tonal[b];
    };
  }

  function adjustPixels(data, options = {}, inPlace = false) {
    const output = inPlace ? data : new Uint8ClampedArray(data), adjust = colorAdjuster(adjustmentsFor(options));
    for (let i = 0; i < output.length; i += 4) {
      if (!output[i + 3]) continue;
      const color = adjust(output[i], output[i + 1], output[i + 2]);
      output[i] = color >> 16; output[i + 1] = (color >> 8) & 255; output[i + 2] = color & 255;
    }
    return output;
  }

  function imageSettings(width, height, options = {}) {
    number(width, "Image width", 1, 25000000, true); number(height, "Image height", 1, 25000000, true);
    if (width * height > 25000000) throw new Error("The image must be no larger than 25 megapixels.");
    const grid_shape = options.shape ?? "square", transparency = options.transparency ?? true;
    if (!["square", "hexagon", "circle"].includes(grid_shape)) throw new Error("Choose a valid grid shape.");
    const size = number(options.grid ?? (grid_shape === "circle" ? 8 : grid_shape === "square" ? 29 : 21), "Grid size", grid_shape === "circle" ? 1 : 5, grid_shape === "circle" ? 32 : 64, true);
    const mode = options.palette === "studio" ? "vibrant" : options.palette ?? "vibrant", fit = options.fit ?? "cover", mirror = options.mirror ?? false;
    if (typeof mirror !== "boolean") throw new Error("Choose a valid mirror setting.");
    if (typeof transparency !== "boolean") throw new Error("Choose a valid transparency setting.");
    if (!Object.hasOwn(PRESETS, mode) || !["cover", "contain"].includes(fit)) throw new Error("Choose a valid palette and framing mode.");
    const color_count = number(options.colors ?? Math.min(20, PRESETS[mode].max), "Color limit", 2, PRESETS[mode].max, true);
    const [left, top, right, bottom] = cropBounds(width, height, options.crop);
    const layout = gridLayout(size, grid_shape, options.gridRows);
    return { ...layout, grid_size: size, grid_rows: options.gridRows == null ? null : layout.rows, grid_shape, palette_mode: mode, color_count, fit_mode: fit, mirror, transparency, adjustments: adjustmentsFor(options),
      source_size: [width, height], crop_size: [right - left, bottom - top],
      crop: options.crop == null ? null : [left / width, top / height, right / width, bottom / height] };
  }

  function gridLayout(size, shape = "square", rowCount = null) {
    if (shape === "circle") {
      const rings = number(size, "Circle rings", 1, 32, true);
      if (rowCount != null) throw new Error("Circle rings use linked dimensions.");
      return { columns: 2 * rings + 1, rows: 2 * rings + 1, cell_count: 1 + 3 * rings * (rings + 1) };
    }
    const rows = rowCount == null ? shape === "hexagon" ? Math.round(size * 2 / Math.sqrt(3)) : size :
      number(rowCount, "Grid rows", 5, shape === "hexagon" ? 74 : 64, true);
    return { columns: size, rows };
  }

  function defaultPrintDimensions(grid) {
    const cellCm = 0.5;
    if (grid.grid_shape === "circle") {
      const diameter = 2 * cellCircle(grid, 0).rx;
      const side = Number((cellCm / diameter).toFixed(6));
      return { width: side, height: side };
    }
    if (grid.grid_shape === "hexagon") {
      return { width: (grid.columns + .5) * cellCm, height: (1 + .75 * (grid.rows - 1)) * cellCm };
    }
    return { width: grid.columns * cellCm, height: grid.rows * cellCm };
  }

  function linkedPrintDimensions(grid, width, height, anchor = "width") {
    const shape = grid.grid_shape;
    if (!["square", "hexagon", "circle"].includes(shape)) throw new Error("Choose a valid grid shape.");
    const columns = number(grid.columns, "Grid columns", shape === "circle" ? 3 : 5, shape === "circle" ? 65 : 64, true);
    const rows = number(grid.rows, "Grid rows", shape === "circle" ? 3 : 5, shape === "circle" ? 65 : shape === "hexagon" ? 74 : 64, true);
    width = number(width, "Print width", 1, 50);
    height = number(height, "Print height", 1, 50);
    if (!["width", "height"].includes(anchor)) throw new Error("Choose a valid print dimension anchor.");
    const size = defaultPrintDimensions({ grid_shape: shape, columns, rows });
    const ratio = size.width / size.height;
    const targetHeight = anchor === "height" ? height : width / ratio;
    const boundedHeight = Math.max(Math.max(1, 1 / ratio), Math.min(Math.min(50, 50 / ratio), targetHeight));
    // Round both from the continuous dimensions, so rounding the dependent
    // dimension does not change the value the user just entered.
    return { width: Math.round(boundedHeight * ratio * 10) / 10, height: Math.round(boundedHeight * 10) / 10 };
  }

  // Normalized geometry is shared by sampling, preview, pointer picking and exports.
  // Fit complete hexagons inside the rectangle, leaving a scalloped transparent border.
  // Staggered rows reflect with edits.
  function circleMetrics(grid) {
    const rings = (grid.columns - 1) / 2;
    // The outer ring has the widest spacing. Equal-size dots touch there and
    // slightly overlap on inner rings; fit the full outside diameter inside.
    const radius = rings * Math.sin(Math.PI / (6 * rings));
    return { rings, radius, span: 2 * (rings + radius) };
  }

  function cellCircle(grid, index) {
    const { radius, span } = circleMetrics(grid);
    const ring = index === 0 ? 0 : Math.ceil((Math.sqrt(1 + 4 * index / 3) - 1) / 2);
    const start = ring ? 1 + 3 * (ring - 1) * ring : 0, slot = index - start;
    const angle = ring ? slot * Math.PI / (3 * ring) - Math.PI / 2 : 0;
    return { x: .5 + ring * Math.cos(angle) / span, y: .5 + ring * Math.sin(angle) / span,
      rx: radius / span, ry: radius / span, ring, slot };
  }

  function cellMirrorIndex(grid, index) {
    if (grid.grid_shape !== "circle") return Math.floor(index / grid.columns) * grid.columns + grid.columns - 1 - index % grid.columns;
    const { ring, slot } = cellCircle(grid, index);
    return ring ? 1 + 3 * (ring - 1) * ring + (6 * ring - slot) % (6 * ring) : 0;
  }

  function cellNeighbors(grid, index) {
    if (grid.grid_shape === "circle") {
      const point = cellCircle(grid, index), { rings, span } = circleMetrics(grid), neighbors = new Set();
      for (let ring = Math.max(0, point.ring - 1); ring <= Math.min(rings, point.ring + 1); ring++) {
        const count = ring ? 6 * ring : 1, start = ring ? 1 + 3 * (ring - 1) * ring : 0;
        const nearest = point.ring ? Math.round(point.slot * count / (6 * point.ring)) : 0;
        const slots = point.ring ? [-1, 0, 1].map(offset => (nearest + offset + count) % count) : Array.from({ length: count }, (_, i) => i);
        for (const slot of slots) {
          const next = start + slot, other = cellCircle(grid, next);
          if (next !== index && Math.hypot((other.x - point.x) * span, (other.y - point.y) * span) <= 1.25) neighbors.add(next);
        }
      }
      return [...neighbors];
    }
    const col = index % grid.columns, row = Math.floor(index / grid.columns);
    const points = [[col - 1, row], [col + 1, row], [col, row - 1], [col, row + 1]];
    if (grid.grid_shape === "hexagon") {
      const shift = Boolean(row % 2) !== Boolean(grid.mirror) ? 1 : -1;
      points.push([col + shift, row - 1], [col + shift, row + 1]);
    }
    return points.filter(([x, y]) => x >= 0 && x < grid.columns && y >= 0 && y < grid.rows).map(([x, y]) => y * grid.columns + x);
  }

  function cellPolygon(grid, index) {
    const col = index % grid.columns, row = Math.floor(index / grid.columns);
    if (grid.grid_shape !== "hexagon") return [[col, row], [col + 1, row], [col + 1, row + 1], [col, row + 1]]
      .map(([x, y]) => [x / grid.columns, y / grid.rows]);
    const offset = (row % 2 ? .25 : -.25) * (grid.mirror ? -1 : 1);
    const cx = col + .75 + offset, cy = row * .75 + .5, width = grid.columns + .5, height = (grid.rows - 1) * .75 + 1;
    return [[0, -.5], [.5, -.25], [.5, .25], [0, .5], [-.5, .25], [-.5, -.25]]
      .map(([x, y]) => [(cx + x) / width, (cy + y) / height]);
  }

  function clipPolygon(points, axis, boundary, greater) {
    const output = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const insideA = greater ? a[axis] >= boundary : a[axis] <= boundary;
      const insideB = greater ? b[axis] >= boundary : b[axis] <= boundary;
      if (insideA) output.push(a);
      if (insideA !== insideB) {
        const t = (boundary - a[axis]) / (b[axis] - a[axis]);
        output.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
    }
    return output;
  }

  function clippedCell(grid, index) {
    let points = cellPolygon(grid, index);
    for (const [axis, boundary, greater] of [[0, 0, true], [0, 1, false], [1, 0, true], [1, 1, false]])
      points = clipPolygon(points, axis, boundary, greater);
    return points;
  }

  function polygonArea(points) {
    let area = 0;
    points.forEach((a, i) => { const b = points[(i + 1) % points.length]; area += a[0] * b[1] - b[0] * a[1]; });
    return Math.abs(area) / 2;
  }

  function cellAtPoint(grid, x, y) {
    if (x < 0 || y < 0 || x >= 1 || y >= 1) return null;
    if (grid.grid_shape === "circle") {
      const { rings, span } = circleMetrics(grid), dx = (x - .5) * span, dy = (y - .5) * span;
      const nearRing = Math.round(Math.hypot(dx, dy));
      const angle = (Math.atan2(dy, dx) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
      let picked = null;
      for (let ring = Math.max(0, nearRing - 1); ring <= Math.min(rings, nearRing + 1); ring++) {
        const count = ring ? 6 * ring : 1, start = ring ? 1 + 3 * (ring - 1) * ring : 0;
        const nearest = ring ? Math.round(angle * 3 * ring / Math.PI) : 0;
        for (const offset of [-1, 0, 1]) {
          const index = start + (nearest + offset + count) % count, circle = cellCircle(grid, index);
          if (((x - circle.x) / circle.rx) ** 2 + ((y - circle.y) / circle.ry) ** 2 <= 1 + 1e-12)
            picked = Math.max(picked ?? -1, index);
        }
      }
      return picked;
    }
    if (grid.grid_shape !== "hexagon") return Math.floor(y * grid.rows) * grid.columns + Math.floor(x * grid.columns);
    const nearRow = Math.round((y * ((grid.rows - 1) * .75 + 1) - .5) / .75);
    for (let row = Math.max(0, nearRow - 1); row <= Math.min(grid.rows - 1, nearRow + 1); row++) {
      const offset = (row % 2 ? .25 : -.25) * (grid.mirror ? -1 : 1);
      const nearCol = Math.round(x * (grid.columns + .5) - .75 - offset);
      for (let col = Math.max(0, nearCol - 1); col <= Math.min(grid.columns - 1, nearCol + 1); col++) {
        const index = row * grid.columns + col, points = cellPolygon(grid, index);
        if (points.every((a, i) => { const b = points[(i + 1) % points.length]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= -1e-12; })) return index;
      }
    }
    return null;
  }

  // Exact pixel coverage for a scanline band whose polygon edges are linear.
  function bandArea(l0, l1, r0, r1, x0, x1, height) {
    if (Math.max(l0, l1) <= x0 && Math.min(r0, r1) >= x1) return (x1 - x0) * height;
    const splits = [0, 1];
    for (const [a, b] of [[l0, l1], [r0, r1]]) if (a !== b)
      for (const x of [x0, x1]) { const t = (x - a) / (b - a); if (t > 0 && t < 1) splits.push(t); }
    splits.sort((a, b) => a - b);
    let area = 0;
    for (let i = 1; i < splits.length; i++) {
      const t = (splits[i] + splits[i - 1]) / 2;
      area += Math.max(0, Math.min(x1, r0 + (r1 - r0) * t) - Math.max(x0, l0 + (l1 - l0) * t)) * (splits[i] - splits[i - 1]) * height;
    }
    return area;
  }

  function hexSamples(data, width, bounds, side, originX, originY, settings, adjust) {
    const [left, top, right, bottom] = bounds;
    const dx = side / (settings.columns + .5), dy = side / ((settings.rows - 1) * .75 + 1), samples = [];
    const grid = { ...settings, mirror: false };
    for (let index = 0; index < grid.columns * grid.rows; index++) {
      const points = cellPolygon(grid, index), cx = originX + points[0][0] * side, cy = originY + (points[0][1] * side + dy / 2);
      const area = polygonArea(clippedCell(grid, index)) * side * side;
      let red = 0, green = 0, blue = 0, opacity = 0;
      const halfWidth = y => dx * Math.min(.5, Math.max(0, 1 - 2 * Math.abs((y - cy) / dy)));
      for (let y = Math.max(top, Math.floor(cy - dy / 2), Math.floor(originY)); y < Math.min(bottom, Math.ceil(cy + dy / 2), Math.ceil(originY + side)); y++) {
        const y0 = Math.max(y, cy - dy / 2, originY), y1 = Math.min(y + 1, cy + dy / 2, originY + side);
        if (y1 <= y0) continue;
        const bands = [y0, ...[cy - dy / 4, cy + dy / 4].filter(v => v > y0 && v < y1), y1];
        for (let b = 1; b < bands.length; b++) {
          const a = bands[b - 1], z = bands[b], h0 = halfWidth(a), h1 = halfWidth(z);
          const l0 = cx - h0, l1 = cx - h1, r0 = cx + h0, r1 = cx + h1;
          for (let x = Math.max(left, Math.floor(Math.min(l0, l1)), Math.floor(originX)); x < Math.min(right, Math.ceil(Math.max(r0, r1)), Math.ceil(originX + side)); x++) {
            const weight = bandArea(l0, l1, r0, r1, Math.max(x, originX), Math.min(x + 1, originX + side), z - a) * data[(y * width + x) * 4 + 3] / 255;
            if (!weight) continue;
            const i = (y * width + x) * 4, color = adjust(data[i], data[i + 1], data[i + 2]);
            red += (color >> 16) * weight; green += ((color >> 8) & 255) * weight; blue += (color & 255) * weight; opacity += weight;
          }
        }
      }
      samples.push(sampleColor(red, green, blue, opacity, area, settings.transparency));
    }
    return samples;
  }

  function sampleColor(red, green, blue, opacity, area, transparency) {
    if (!transparency) return [red, green, blue].map(v => clamp(v / area + 255 * (1 - opacity / area))).concat(255);
    // Tiles are solid or clear: majority foreground coverage keeps a full tile.
    return opacity ? [red, green, blue].map(v => clamp(v / opacity)).concat(opacity / area >= .5 - 1e-12 ? 255 : 0) : [255, 255, 255, 0];
  }

  function circleSamples(data, width, bounds, side, originX, originY, settings, adjust) {
    const [left, top, right, bottom] = bounds, samples = [];
    // Integrate each circular dot separately. Vertical midpoint bands and exact
    // horizontal overlap keep bounding-box corners out of the average.
    for (let index = 0; index < settings.cell_count; index++) {
      const circle = cellCircle(settings, index), cx = originX + circle.x * side, cy = originY + circle.y * side;
      const radius = circle.rx * side, bands = Math.max(8, Math.ceil(radius * 4));
      const step = 2 * radius / bands;
      let area = 0, opacity = 0, red = 0, green = 0, blue = 0;
      for (let band = 0; band < bands; band++) {
        const y = cy - radius + (band + .5) * step, py = Math.floor(y);
        const half = Math.sqrt(Math.max(0, radius * radius - (y - cy) ** 2));
        area += half * 2 * step;
        if (py < top || py >= bottom) continue;
        for (let x = Math.max(left, Math.floor(cx - half)); x < Math.min(right, Math.ceil(cx + half)); x++) {
          const i = (py * width + x) * 4, alpha = data[i + 3] / 255;
          if (!alpha) continue;
          const weight = (Math.min(x + 1, cx + half) - Math.max(x, cx - half)) * step * alpha;
          const color = adjust(data[i], data[i + 1], data[i + 2]);
          red += (color >> 16) * weight; green += ((color >> 8) & 255) * weight; blue += (color & 255) * weight; opacity += weight;
        }
      }
      samples.push(sampleColor(red, green, blue, opacity, area, settings.transparency));
    }
    return samples;
  }

  function cropBounds(width, height, crop) {
    if (crop == null) return [0, 0, width, height];
    if (!Array.isArray(crop) || crop.length !== 4) throw new Error("Choose a valid crop rectangle.");
    const c = crop.map(v => number(v, "Crop coordinate", -1, 2));
    if (c[0] >= c[2] || c[1] >= c[3]) throw new Error("Choose a crop with positive width and height.");
    const left = Math.round(c[0] * width), top = Math.round(c[1] * height);
    return [left, top, Math.max(left + 1, Math.round(c[2] * width)), Math.max(top + 1, Math.round(c[3] * height))];
  }

  function adaptivePalette(samples, limit) {
    const histogram = new Map();
    for (const color of samples) {
      const key = color.join(","), entry = histogram.get(key);
      if (entry) entry.count++;
      else histogram.set(key, { color, count: 1 });
    }
    function box(entries) {
      const ranges = [0, 1, 2].map(c => Math.max(...entries.map(e => e.color[c])) - Math.min(...entries.map(e => e.color[c])));
      const axis = ranges.indexOf(Math.max(...ranges)), count = entries.reduce((sum, e) => sum + e.count, 0);
      return { entries, axis, count, score: ranges[axis] * count };
    }
    const boxes = [box([...histogram.values()])];
    while (boxes.length < limit) {
      let index = -1;
      boxes.forEach((b, i) => { if (b.entries.length > 1 && (index < 0 || b.score > boxes[index].score)) index = i; });
      if (index < 0) break;
      const current = boxes[index], entries = current.entries.slice().sort((a, b) => a.color[current.axis] - b.color[current.axis]);
      let split = 0, count = 0;
      while (split < entries.length - 1 && count < current.count / 2) count += entries[split++].count;
      boxes.splice(index, 1, box(entries.slice(0, split)), box(entries.slice(split)));
    }
    const palette = [], mapping = new Map();
    boxes.forEach((b, i) => {
      const color = hex([0, 1, 2].map(c => b.entries.reduce((sum, e) => sum + e.color[c] * e.count, 0) / b.count));
      let index = palette.indexOf(color);
      if (index < 0) { index = palette.length; palette.push(color); }
      b.entries.forEach(e => mapping.set(e.color.join(","), index));
    });
    const cells = samples.map(color => mapping.get(color.join(",")));
    return { palette, cells };
  }

  function rasterizePixels(data, width, height, options = {}) {
    const settings = imageSettings(width, height, options);
    if (!data || data.length !== width * height * 4) throw new Error("Invalid image pixels.");
    const { columns, rows, palette_mode: mode, color_count: limit, fit_mode: fit, mirror, adjustments } = settings;
    const bounds = cropBounds(width, height, options.crop), [left, top, right, bottom] = bounds;
    const clipped = [Math.max(0, left), Math.max(0, top), Math.min(width, right), Math.min(height, bottom)];
    const cw = right - left, ch = bottom - top, side = fit === "cover" ? Math.min(cw, ch) : Math.max(cw, ch);
    // Average premultiplied colors and coverage independently; hidden RGB does
    // not tint the foreground. Outside a contained image has zero coverage.
    const originX = left + (cw - side) / 2, originY = top + (ch - side) / 2, cellWidth = side / columns, cellHeight = side / rows;
    const adjust = colorAdjuster(adjustments);
    const samples = settings.grid_shape === "hexagon" ? hexSamples(data, width, clipped, side, originX, originY, settings, adjust) :
      settings.grid_shape === "circle" ? circleSamples(data, width, clipped, side, originX, originY, settings, adjust) : [];
    for (let row = 0; settings.grid_shape === "square" && row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const x0 = originX + col * cellWidth, x1 = x0 + cellWidth, y0 = originY + row * cellHeight, y1 = y0 + cellHeight;
        const area = cellWidth * cellHeight;
        let red = 0, green = 0, blue = 0, opacity = 0;
        for (let y = Math.max(clipped[1], Math.floor(y0)); y < Math.min(clipped[3], Math.ceil(y1)); y++) {
          const wy = Math.min(y + 1, y1) - Math.max(y, y0);
          for (let x = Math.max(clipped[0], Math.floor(x0)); x < Math.min(clipped[2], Math.ceil(x1)); x++) {
            const i = (y * width + x) * 4, alpha = data[i + 3] / 255;
            if (!alpha) continue;
            const color = adjust(data[i], data[i + 1], data[i + 2]);
            const weight = (Math.min(x + 1, x1) - Math.max(x, x0)) * wy * alpha;
            red += (color >> 16) * weight; green += ((color >> 8) & 255) * weight; blue += (color & 255) * weight; opacity += weight;
          }
        }
        samples.push(sampleColor(red, green, blue, opacity, area, settings.transparency));
      }
    }
    const visible = samples.filter(color => color[3]).map(color => color.slice(0, 3));
    let palette = ["#FFFFFF"], mapped = [], names = [];
    if (visible.length && mode === "image") ({ palette, cells: mapped } = adaptivePalette(visible, limit));
    else if (visible.length) ({ palette, cells: mapped, names } = fixedPalette(visible, PRESETS[mode], limit));
    let cursor = 0, cells = samples.map(color => color[3] ? mapped[cursor++] : 0), alphas = samples.map(color => color[3]);
    if (mirror) {
      const mirrored = values => values.map((_, i) => values[cellMirrorIndex(settings, i)]);
      cells = mirrored(cells); alphas = mirrored(alphas);
    }
    const counts = Array(palette.length).fill(0); cells.forEach((color, i) => { if (alphas[i]) counts[color]++; });
    return { ...settings, cells, alphas, palette, counts,
      palette_names: names,
      grid_color: darkest(palette),
      used_colors: new Set(cells.filter((_, i) => alphas[i]).map(i => palette[i])).size };
  }

  function darkest(palette) { return palette.reduce((best, color) => lab(rgb(color))[0] < lab(rgb(best))[0] ? color : best); }

  function validateExport(payload) {
    if (!payload || typeof payload !== "object") throw new Error("Invalid export data.");
    const grid_shape = payload.grid_shape ?? "square", mirror = payload.mirror ?? false;
    if (!["square", "hexagon", "circle"].includes(grid_shape) || typeof mirror !== "boolean") throw new Error("Invalid grid shape or mirror setting.");
    const circle = grid_shape === "circle";
    const columns = number(payload.columns, "Columns", circle ? 3 : 5, circle ? 65 : grid_shape === "hexagon" ? 65 : 64, true);
    const rows = number(payload.rows, "Rows", circle ? 3 : 5, circle ? 65 : grid_shape === "hexagon" ? 75 : 64, true);
    if (circle && (columns !== rows || columns % 2 !== 1)) throw new Error("Invalid circle ring layout.");
    const cell_count = circle ? 1 + 3 * (columns - 1) / 2 * ((columns - 1) / 2 + 1) : columns * rows;
    const defaults = defaultPrintDimensions({ grid_shape, columns, rows });
    const width_cm = number(payload.width_cm ?? defaults.width, "Width", 1, 50);
    const height_cm = number(payload.height_cm ?? defaults.height, "Height", 1, 50);
    if (!Array.isArray(payload.palette) || payload.palette.length < 1 || payload.palette.length > 64 || payload.palette.some(c => typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c))) throw new Error("Choose a valid palette with 1 to 64 colors.");
    if (!Array.isArray(payload.cells) || payload.cells.length !== cell_count || payload.cells.some(i => !Number.isInteger(i) || i < 0 || i >= payload.palette.length)) throw new Error("Invalid mosaic cells.");
    if (payload.alphas !== undefined && (!Array.isArray(payload.alphas) || payload.alphas.length !== payload.cells.length ||
      payload.alphas.some(alpha => alpha !== 0 && alpha !== 255))) throw new Error("Tile opacity must be solid or clear.");
    if (payload.show_grid !== undefined && typeof payload.show_grid !== "boolean") throw new Error("Invalid grid option.");
    if (payload.transparency !== undefined && typeof payload.transparency !== "boolean") throw new Error("Invalid transparency setting.");
    return { ...payload, columns, rows, grid_shape, mirror, width_cm, height_cm, transparency: payload.transparency ?? true, show_grid: payload.show_grid ?? false };
  }

  function exportSVG(payload) {
    const p = validateExport(payload), { columns, rows, width_cm, height_cm, cells, palette } = p;
    const alphaAt = i => p.alphas?.[i] ?? 255;
    if (p.grid_shape === "circle") {
      const background = p.transparency ? "" : '<rect width="1" height="1" fill="#FFFFFF"/>';
      const dots = cells.map((cell, i) => {
        if (!alphaAt(i)) return "";
        const { x, y, rx } = cellCircle(p, i);
        return `<circle cx="${x}" cy="${y}" r="${rx}" fill="${palette[cell]}"${p.show_grid ? ` stroke="${darkest(palette)}" stroke-width="${.025 / columns}"` : ""}/>`;
      }).join("");
      return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width_cm}cm" height="${height_cm}cm" viewBox="0 0 1 1" preserveAspectRatio="none"><title>Mosaic — ${cells.length} dots, ${width_cm} × ${height_cm} cm</title>${background}${dots}</svg>`;
    }
    if (p.grid_shape === "hexagon") {
      const polygons = cells.map((cell, i) => alphaAt(i) ? `<polygon points="${cellPolygon(p, i).map(point => point.map(v => +v.toFixed(9)).join(",")).join(" ")}" fill="${palette[cell]}" stroke="${palette[cell]}" stroke-width="${.0125 / columns}" stroke-linejoin="round"/>` : "").join("");
      const lines = p.show_grid ? cells.map((_, i) => alphaAt(i) ? `<polygon points="${cellPolygon(p, i).map(point => point.map(v => +v.toFixed(9)).join(",")).join(" ")}"/>` : "").join("") : "";
      return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width_cm}cm" height="${height_cm}cm" viewBox="0 0 1 1" preserveAspectRatio="none" overflow="hidden"><title>Mosaic — ${cells.length} hexagons, ${width_cm} × ${height_cm} cm</title>${polygons}${lines ? `<g fill="none" stroke="${darkest(palette)}" stroke-width="${.025 / columns}">${lines}</g>` : ""}</svg>`;
    }
    let svg = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width_cm}cm" height="${height_cm}cm" viewBox="0 0 ${columns} ${rows}" preserveAspectRatio="none" shape-rendering="crispEdges">`;
    svg += `<title>Mosaic — ${columns} × ${rows} squares, ${width_cm} × ${height_cm} cm</title>`;
    cells.forEach((cell, i) => { if (alphaAt(i)) svg += `<rect x="${i % columns}" y="${Math.floor(i / columns)}" width="1" height="1" fill="${palette[cell]}"/>`; });
    if (p.show_grid) {
      if (p.alphas?.some(alpha => alpha === 0)) {
        cells.forEach((_, i) => { if (alphaAt(i)) svg += `<rect x="${i % columns}" y="${Math.floor(i / columns)}" width="1" height="1" fill="none" stroke="${darkest(palette)}" stroke-width="0.025"/>`; });
        return svg + "</svg>";
      }
      const commands = [];
      for (let x = 1; x < columns; x++) commands.push(`M ${x} 0 V ${rows}`);
      for (let y = 1; y < rows; y++) commands.push(`M 0 ${y} H ${columns}`);
      svg += `<path d="${commands.join(" ")}" fill="none" stroke="${darkest(palette)}" stroke-width="0.025"/>`;
    }
    return svg + "</svg>";
  }

  function pdfNumber(value) {
    // PDF numbers cannot use exponential notation.
    return value.toFixed(8).replace(/\.?0+$/, "");
  }

  function pdfCellPath(p, i) {
    if (p.grid_shape === "square") return `${i % p.columns} ${Math.floor(i / p.columns)} 1 1 re`;
    const point = (x, y) => `${pdfNumber(x)} ${pdfNumber(y)}`;
    if (p.grid_shape === "hexagon") {
      return cellPolygon(p, i).map(([x, y], j) => `${point(x, y)} ${j ? "l" : "m"}`).join("\n") + "\nh";
    }
    // Four cubic Bezier arcs, sharing the dot geometry used by preview and SVG.
    const { x, y, rx, ry } = cellCircle(p, i);
    const dx = rx * 0.5522847498, dy = ry * 0.5522847498;
    return [
      `${point(x + rx, y)} m`,
      `${point(x + rx, y + dy)} ${point(x + dx, y + ry)} ${point(x, y + ry)} c`,
      `${point(x - dx, y + ry)} ${point(x - rx, y + dy)} ${point(x - rx, y)} c`,
      `${point(x - rx, y - dy)} ${point(x - dx, y - ry)} ${point(x, y - ry)} c`,
      `${point(x + dx, y - ry)} ${point(x + rx, y - dy)} ${point(x + rx, y)} c h`
    ].join("\n");
  }

  function exportPDF(payload) {
    const p = validateExport(payload);
    const width = p.width_cm * 72 / 2.54, height = p.height_cm * 72 / 2.54;
    const square = p.grid_shape === "square";
    const unitsX = square ? p.columns : 1, unitsY = square ? p.rows : 1;
    const colors = p.palette.map(color => rgb(color).map(channel => pdfNumber(channel / 255)).join(" "));
    const commands = [`${pdfNumber(width / unitsX)} 0 0 -${pdfNumber(height / unitsY)} 0 ${pdfNumber(height)} cm`];
    if (p.grid_shape === "circle" && !p.transparency) commands.push("1 g 0 0 1 1 re f");
    const paths = p.cells.map((_, i) => p.alphas?.[i] === 0 ? "" : pdfCellPath(p, i));
    const gridWidth = square ? .025 : .025 / p.columns;
    const outline = p.show_grid ? colors[p.palette.indexOf(darkest(p.palette))] : null;
    if (p.grid_shape === "hexagon") commands.push(`1 j ${pdfNumber(.0125 / p.columns)} w`);
    if (p.grid_shape === "circle" && p.show_grid) commands.push(`${outline} RG ${pdfNumber(gridWidth)} w`);
    paths.forEach((path, i) => {
      if (!path) return;
      const color = colors[p.cells[i]];
      commands.push(`${color} rg`);
      if (p.grid_shape === "hexagon") commands.push(`${color} RG`, path, "B");
      else commands.push(path, p.grid_shape === "circle" && p.show_grid ? "B" : "f");
    });
    if (p.show_grid && p.grid_shape !== "circle") {
      commands.push(`${outline} RG ${pdfNumber(gridWidth)} w`);
      if (square && !paths.includes("")) {
        for (let x = 1; x < p.columns; x++) commands.push(`${x} 0 m ${x} ${p.rows} l S`);
        for (let y = 1; y < p.rows; y++) commands.push(`0 ${y} m ${p.columns} ${y} l S`);
      } else {
        for (const path of paths) if (path) commands.push(path, "S");
      }
    }

    // All PDF syntax and drawing commands here are ASCII, so lengths are byte offsets.
    const stream = commands.join("\n") + "\n";
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNumber(width)} ${pdfNumber(height)}] /Resources << >> /Contents 4 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`
    ];
    let pdf = "%PDF-1.4\n";
    const offsets = ["0000000000 65535 f \n"];
    objects.forEach((object, i) => {
      offsets.push(`${String(pdf.length).padStart(10, "0")} 00000 n \n`);
      pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xref = pdf.length;
    return pdf + `xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  }

  function pngDimensions(payload) {
    const p = validateExport(payload);
    return [Math.round(p.width_cm / 2.54 * 300), Math.round(p.height_cm / 2.54 * 300)];
  }

  function paintExport(canvas, payload) {
    const p = validateExport(payload), [width, height] = pngDimensions(p);
    canvas.width = width; canvas.height = height;
    return paintMosaic(canvas, p);
  }

  function paintMosaic(canvas, p) {
    const width = canvas.width, height = canvas.height;
    const ctx = canvas.getContext("2d");
    const alphaAt = i => p.alphas?.[i] ?? 255, hasClearTiles = p.alphas?.some(alpha => alpha === 0);
    if (hasClearTiles || p.grid_shape !== "square") ctx.clearRect(0, 0, width, height);
    if (p.grid_shape === "circle") {
      ctx.globalAlpha = 1;
      if (p.transparency === false) { ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, width, height); }
      ctx.lineWidth = Math.max(.5, Math.min(width / p.columns, height / p.rows) * .025);
      p.cells.forEach((cell, i) => {
        if (!alphaAt(i)) return;
        const { x, y, rx, ry } = cellCircle(p, i);
        ctx.beginPath(); ctx.ellipse(x * width, y * height, rx * width, ry * height, 0, 0, Math.PI * 2);
        ctx.fillStyle = p.palette[cell]; ctx.fill();
        if (p.show_grid) { ctx.strokeStyle = darkest(p.palette); ctx.stroke(); }
      });
      return canvas;
    }
    if (p.grid_shape === "hexagon") {
      const path = points => {
        ctx.beginPath();
        points.forEach(([x, y], i) => i ? ctx.lineTo(x * width, y * height) : ctx.moveTo(x * width, y * height));
        ctx.closePath();
      };
      // A hairline of each tile's own color prevents antialiasing seams.
      ctx.lineWidth = .7; ctx.lineJoin = "round";
      p.cells.forEach((cell, i) => {
        if (!alphaAt(i)) return;
        ctx.globalAlpha = 1;
        path(cellPolygon(p, i)); ctx.fillStyle = p.palette[cell]; ctx.strokeStyle = p.palette[cell]; ctx.fill();
        ctx.stroke();
      });
      if (p.show_grid) {
        ctx.strokeStyle = darkest(p.palette);
        ctx.lineWidth = Math.max(.5, Math.min(width / (p.columns + .5), height / ((p.rows - 1) * .75 + 1)) * .025);
        p.cells.forEach((_, i) => { if (alphaAt(i)) { ctx.globalAlpha = 1; path(cellPolygon(p, i)); ctx.stroke(); } });
      }
      ctx.globalAlpha = 1;
      return canvas;
    }
    p.cells.forEach((cell, i) => {
      if (!alphaAt(i)) return;
      ctx.globalAlpha = 1;
      const x = i % p.columns, y = Math.floor(i / p.columns), left = Math.round(x * width / p.columns), top = Math.round(y * height / p.rows);
      ctx.fillStyle = p.palette[cell];
      ctx.fillRect(left, top, Math.round((x + 1) * width / p.columns) - left, Math.round((y + 1) * height / p.rows) - top);
    });
    ctx.globalAlpha = 1;
    if (p.show_grid) {
      ctx.fillStyle = darkest(p.palette);
      const stroke = Math.max(1, Math.round(Math.min(width / p.columns, height / p.rows) * .025));
      if (hasClearTiles) {
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = stroke;
        p.cells.forEach((_, i) => {
          if (!alphaAt(i)) return;
          ctx.globalAlpha = 1;
          const x = i % p.columns, y = Math.floor(i / p.columns), left = Math.round(x * width / p.columns), top = Math.round(y * height / p.rows);
          ctx.strokeRect(left + stroke / 2, top + stroke / 2, Math.max(0, Math.round((x + 1) * width / p.columns) - left - stroke), Math.max(0, Math.round((y + 1) * height / p.rows) - top - stroke));
        });
        ctx.globalAlpha = 1;
        return canvas;
      }
      for (let x = 1; x < p.columns; x++) ctx.fillRect(Math.round(x * width / p.columns) - Math.floor(stroke / 2), 0, stroke, height);
      for (let y = 1; y < p.rows; y++) ctx.fillRect(0, Math.round(y * height / p.rows) - Math.floor(stroke / 2), width, stroke);
    }
    return canvas;
  }

  return { PALETTE, NAMES, PRESETS, lab, cropBounds, imageSettings, gridLayout, defaultPrintDimensions, linkedPrintDimensions, cellCircle, cellMirrorIndex, cellNeighbors, cellPolygon, clippedCell, cellAtPoint, adjustPixels, rasterizePixels, validateExport, exportSVG, exportPDF, pngDimensions, paintExport, paintMosaic };
});
