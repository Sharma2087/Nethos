// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { View } from 'vega';

// Read final Vega layout, including stacking, offsets and local scales. Never
// infer values from pixels or expose unencoded fields in a custom widget.
type Box = { left: number; top: number; width: number; height: number };
type Item = {
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  width?: number;
  height?: number;
  startAngle?: number;
  endAngle?: number;
  innerRadius?: number;
  outerRadius?: number;
  tooltip?: unknown;
  stroke?: string;
  fill?: string;
  orient?: string;
  ariaRoleDescription?: string;
  items?: Mark[];
  defined?: boolean;
  exit?: boolean;
};
type Mark = { role: string; marktype: string; items: Item[] };
type Axis = 'x' | 'y';
type Entry = [string, string];
export type Target = {
  plot: Box;
  x: number;
  y: number;
  bounds?: Box;
  axis?: Axis;
  arc?: Item;
  fields: Entry[];
  color?: string;
};

function entries(value: unknown): Entry[] {
  if (value == null || value === false || value === '') return [];
  if (typeof value !== 'object') return [['', String(value)]];
  return Object.entries(value)
    .filter(([, v]) => v != null && typeof v !== 'object')
    .map(([k, v]) => [k, String(v)]);
}

export function chartTargets(root: Mark) {
  const targets = new Map<string, Target>();
  function visit(mark: Mark, frame: Box) {
    if (mark.marktype === 'group') {
      if (mark.role !== 'frame' && mark.role !== 'scope') return;
      for (const group of mark.items) {
        const next = {
          left: frame.left + (group.x ?? 0),
          top: frame.top + (group.y ?? 0),
          width: group.width ?? frame.width,
          height: group.height ?? frame.height,
        };
        for (const child of group.items ?? []) visit(child, next);
      }
      return;
    }
    if (mark.role !== 'mark') return;
    const kind = mark.marktype;
    for (const item of mark.items) {
      if (item.exit || item.defined === false) continue;
      const fields = entries(item.tooltip);
      if (!fields.length) continue;
      const left = frame.left + (item.x ?? 0),
        top = frame.top + (item.y ?? 0);
      const target: Target = {
        plot: frame,
        x: left,
        y: top,
        fields,
        color: kind === 'line' ? item.stroke : (item.fill ?? item.stroke),
      };
      if (kind === 'arc') {
        target.arc = item;
        const a = ((item.startAngle ?? 0) + (item.endAngle ?? 0)) / 2;
        const r = ((item.innerRadius ?? 0) + (item.outerRadius ?? 0)) / 2;
        target.x += r * Math.sin(a);
        target.y -= r * Math.cos(a);
        if (!r || item.startAngle === item.endAngle) continue;
      } else if (kind === 'rect') {
        const width = item.width ?? 0,
          height = item.height ?? 0;
        target.bounds = { left, top, width, height };
        target.x += width / 2;
        target.y += height / 2;
        if (item.ariaRoleDescription === 'bar') {
          target.axis = item.x2 !== undefined && item.y2 === undefined ? 'y' : 'x';
        }
      } else if (kind === 'line' || kind === 'area' || kind === 'trail') {
        target.axis = item.orient === 'horizontal' ? 'y' : 'x';
      }
      if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) continue;
      // A bar, its trend line and its visible point can all represent one row.
      // Preserve the line's real anchor and the bar's full hit area together.
      const key = JSON.stringify([frame.left, frame.top, fields]);
      const prior = targets.get(key);
      const axis = prior?.axis ?? target.axis;
      if (
        prior &&
        axis &&
        Math.abs(prior[axis] - target[axis]) < 0.5 &&
        (prior.bounds || target.bounds || Math.hypot(prior.x - target.x, prior.y - target.y) < 0.5)
      ) {
        const anchor = target.bounds ? prior : target;
        targets.set(key, { ...anchor, axis, bounds: prior.bounds ?? target.bounds });
      } else targets.set(prior ? key + '-' + targets.size : key, target);
    }
  }
  visit(root, { left: 0, top: 0, width: 0, height: 0 });
  return [...targets.values()].sort(
    (a, b) =>
      a.plot.top - b.plot.top ||
      a.plot.left - b.plot.left ||
      (a.axis === 'y' && b.axis === 'y' ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y),
  );
}

function inside(box: Box, x: number, y: number) {
  return x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;
}

export function nearestTarget(targets: Target[], x: number, y: number) {
  let best: Target | undefined;
  let distance = Infinity,
    secondary = Infinity;
  for (const t of targets) {
    const dx = Math.abs(t.x - x),
      dy = Math.abs(t.y - y);
    if (t.arc) {
      const a = t.arc,
        rx = x - t.plot.left - (a.x ?? 0),
        ry = y - t.plot.top - (a.y ?? 0);
      const r = Math.hypot(rx, ry),
        tau = 2 * Math.PI;
      const lo = Math.min(a.startAngle!, a.endAngle!),
        hi = Math.max(a.startAngle!, a.endAngle!);
      const angle = (((Math.atan2(rx, -ry) - lo) % tau) + tau) % tau;
      if (r >= (a.innerRadius ?? 0) && r <= a.outerRadius! && angle <= hi - lo) return t;
      continue;
    }
    const onRect = t.bounds && inside(t.bounds, x, y);
    if (t.axis) {
      if (!inside(t.plot, x, y)) continue;
      const along = t.axis === 'x' ? dx : dy;
      const across = onRect ? 0 : t.axis === 'x' ? dy : dx;
      if (along < distance || (along === distance && across < secondary)) {
        best = t;
        distance = along;
        secondary = across;
      }
    } else if (onRect) return t;
    else if (!t.bounds) {
      const d = Math.hypot(dx, dy);
      if (d <= 14 && d < distance) {
        best = t;
        distance = d;
        secondary = 0;
      }
    }
  }
  return best;
}

const styles = `
.chart-inspectable{position:relative}
.chart-inspectable:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;border-radius:6px}
.chart-inspectable svg .role-mark{cursor:crosshair}
.chart-probe{pointer-events:none;position:absolute;overflow:hidden;z-index:3;--probe-color:var(--accent)}
.chart-probe[hidden],.chart-probe [hidden],.snapshot-sheet .chart-probe{display:none!important}
.chart-probe-line,.chart-probe-dot{position:absolute;background:var(--probe-color)}
.chart-probe-line{opacity:.73}
.chart-probe-dot{box-sizing:border-box;width:11px;height:11px;border:2px solid var(--panel,var(--surface));border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 0 0 1px var(--probe-color),0 0 0 5px color-mix(in srgb,var(--probe-color) 22%,transparent)}
.chart-probe-box{position:absolute;box-sizing:border-box;color:var(--ink);font:12px/1.4 system-ui,sans-serif;letter-spacing:normal;min-width:min(165px,93%);max-width:min(270px,94%);max-height:calc(100% - 10px);overflow:hidden;overflow-wrap:anywhere;padding:9px 12px;border:1px solid var(--line);border-radius:10px;background:linear-gradient(var(--overlay,var(--surface)) 0 100%),var(--bg,var(--surface));box-shadow:0 4px 16px #0002,0 1px 4px #0001}
.chart-probe-box>div{display:flex;gap:14px;justify-content:space-between;align-items:baseline}
.chart-probe-box>div+div{margin-top:4px}
.chart-probe-box span{color:var(--ink-2,var(--muted));font-size:11px}
.chart-probe-box b{font-weight:560;text-align:right;font-variant-numeric:tabular-nums}
.chart-probe-box>div:first-child{align-items:center;justify-content:flex-start;gap:7px;font-size:13px;padding:0 0 6px;border-bottom:1px solid var(--line)}
.chart-probe-box>div:first-child:before{content:'';flex:none;width:8px;height:8px;border-radius:50%;background:var(--probe-color)}
.chart-probe-box>div:first-child b{text-align:left}
.chart-probe-box>div:only-child{padding-bottom:0;border:none}
.chart-probe-box[data-pinned] >div:first-child:after{content:'Pinned';font-size:10px;color:var(--ink-2,var(--muted));margin-left:auto}
`;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** One local overlay per view. Kept outside the SVG so exports stay clean. */
export function inspectChart(host: HTMLElement, view: View) {
  const svg = host.querySelector('svg');
  const scene = svg?.querySelector<SVGGElement>(':scope > g');
  if (!svg || !scene) return;
  const doc = host.ownerDocument;
  if (!doc.getElementById('chart-probe-styles')) {
    const style = doc.createElement('style');
    style.id = 'chart-probe-styles';
    style.textContent = styles;
    doc.head.append(style);
  }
  const create = (cls: string, parent: HTMLElement) => {
    const el = doc.createElement('div');
    el.className = 'chart-probe' + cls;
    parent.append(el);
    return el;
  };
  const overlay = create('', host),
    line = create('-line', overlay),
    dot = create('-dot', overlay),
    box = create('-box', overlay);
  overlay.setAttribute('data-snapshot-omit', '');
  box.setAttribute('role', 'status');
  box.setAttribute('aria-atomic', 'true');
  host.classList.add('chart-inspectable');
  const prior = host.getAttribute('tabindex');
  const description = host.getAttribute('aria-description');
  host.tabIndex = 0;
  host.setAttribute(
    'aria-description',
    'Use the arrow keys to inspect values. Click or press Enter to pin. Escape dismisses.',
  );
  let cache: Target[] | undefined;
  let active: Target | undefined;
  let pinned = false;
  let keyboard = false;
  overlay.hidden = true;
  const targets = () => (cache ??= chartTargets((view.scenegraph() as unknown as { root: Mark }).root));
  function hide() {
    active = undefined;
    pinned = false;
    keyboard = false;
    overlay.hidden = true;
  }
  // Reactive Vega selections and dataset replacements can change the scene
  // without changing the host size. Index lazily on the next interaction.
  const changes = new MutationObserver(() => {
    cache = undefined;
    hide();
  });
  changes.observe(svg, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['d', 'transform', 'width', 'height', 'aria-label'],
  });
  function geometry() {
    const matrix = scene!.getScreenCTM();
    if (!matrix || !matrix.a || !matrix.d) return;
    const bounds = host.getBoundingClientRect();
    return { matrix, bounds };
  }
  function draw(t: Target) {
    const geo = geometry();
    if (!geo) return hide();
    const { matrix: m, bounds } = geo;
    const width = host.clientWidth,
      height = host.clientHeight;
    const ox = m.e - bounds.left,
      oy = m.f - bounds.top;
    const x = ox + m.a * t.x,
      y = oy + m.d * t.y;
    active = t;
    overlay.hidden = false;
    Object.assign(overlay.style, {
      width: width + 'px',
      height: height + 'px',
      left: host.scrollLeft + 'px',
      top: host.scrollTop + 'px',
    });
    const color = typeof t.color === 'string' && CSS.supports('color', t.color) ? t.color : 'var(--accent)';
    overlay.style.setProperty('--probe-color', color);
    line.hidden = !t.axis;
    const vertical = t.axis === 'x';
    Object.assign(line.style, {
      left: (vertical ? x : ox + m.a * t.plot.left) + 'px',
      top: (vertical ? oy + m.d * t.plot.top : y) + 'px',
      width: (vertical ? 1 : t.plot.width * m.a) + 'px',
      height: (vertical ? t.plot.height * m.d : 1) + 'px',
    });
    Object.assign(dot.style, { left: x + 'px', top: y + 'px' });
    box.toggleAttribute('data-pinned', pinned);
    box.replaceChildren();
    for (const [name, value] of t.fields) {
      const row = doc.createElement('div');
      const key = doc.createElement('span');
      key.textContent = name;
      const val = doc.createElement('b');
      val.textContent = value;
      if (name) row.append(key);
      row.append(val);
      box.append(row);
    }
    // Measure at a stable position so switching sides never shrinks the card.
    box.style.left = '0';
    box.style.top = '0';
    const w = box.offsetWidth,
      h = box.offsetHeight;
    box.style.left = clamp(x + 16 + w <= width - 5 ? x + 16 : x - 16 - w, 5, width - w - 5) + 'px';
    // Keep the axis labels readable even when hovering over a zero value.
    const plotTop = oy + m.d * t.plot.top;
    const top = Math.max(5, plotTop + 5);
    const bottom = Math.min(height, plotTop + m.d * t.plot.height) - h - 5;
    box.style.top = (bottom >= top ? clamp(y - h / 2, top, bottom) : clamp(y - h / 2, 5, height - h - 5)) + 'px';
  }
  function hit(e: MouseEvent) {
    const geo = geometry();
    if (!geo || !svg!.contains(e.target as Node)) return;
    const m = geo.matrix;
    return nearestTarget(targets(), (e.clientX - m.e) / m.a, (e.clientY - m.f) / m.d);
  }
  const controller = new AbortController();
  const opt = { signal: controller.signal };
  host.addEventListener(
    'pointermove',
    (e) => {
      if (pinned || e.pointerType === 'touch') return;
      keyboard = false;
      const next = hit(e);
      if (!next) hide();
      else if (next !== active) draw(next);
    },
    opt,
  );
  host.addEventListener(
    'pointerleave',
    () => {
      if (!pinned && !keyboard) hide();
    },
    opt,
  );
  host.addEventListener(
    'click',
    (e) => {
      const next = hit(e);
      if (!next || (pinned && next === active)) return hide();
      host.focus({ preventScroll: true });
      keyboard = false;
      pinned = true;
      draw(next);
    },
    opt,
  );
  host.addEventListener(
    'keydown',
    (e) => {
      if (e.target !== host || e.altKey || e.metaKey || e.ctrlKey) return;
      const list = targets();
      if (!list.length) return;
      const dir =
        e.key === 'ArrowRight' || e.key === 'ArrowDown'
          ? 1
          : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
            ? -1
            : 0;
      if (dir) {
        keyboard = true;
        const index = active ? list.indexOf(active) + dir : dir > 0 ? 0 : list.length - 1;
        draw(list[clamp(index, 0, list.length - 1)]);
      } else if (e.key === 'Escape' && active) hide();
      else if ((e.key === 'Enter' || e.key === ' ') && active) {
        pinned = !pinned;
        draw(active);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    },
    opt,
  );
  // Hover does not take keyboard focus. Allow dismissing the readout before
  // Escape closes an expanded widget, even when its toolbar still has focus.
  doc.addEventListener(
    'keydown',
    (e) => {
      if (
        active &&
        e.key === 'Escape' &&
        e.target !== host &&
        !e.defaultPrevented &&
        !e.isComposing &&
        (e.target === doc.body || host.closest('dialog')?.contains(e.target as Node))
      ) {
        hide();
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { ...opt, capture: true },
  );
  host.addEventListener('blur', hide, opt);
  host.addEventListener('scroll', hide, opt);
  return () => {
    controller.abort();
    changes.disconnect();
    overlay.remove();
    host.classList.remove('chart-inspectable');
    if (description === null) host.removeAttribute('aria-description');
    else host.setAttribute('aria-description', description);
    if (prior === null) host.removeAttribute('tabindex');
    else host.setAttribute('tabindex', prior);
  };
}
