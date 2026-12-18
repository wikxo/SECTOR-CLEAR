/* ==========================================================================
   SECTOR CLEAR — levels.js
   Fixed Speedrun Killhouse + Procedural Multi-Story BSP Building Generator,
   48px doorway clearance enforcement, room props, armor & enemy distribution
   ========================================================================== */
(function (root) {
  'use strict';

  const SC = (root.SectorClear = root.SectorClear || {});
  const WALL_T = 12;
  const DOOR_W = 46;
  const DOOR_CLEARANCE = 48;

  function createRng(seed) {
    let s = (seed >>> 0) || 1337;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function randInt(rng, min, max) {
    return min + Math.floor(rng() * (max - min + 1));
  }

  function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
  }

  function rectsOverlap(a, b, pad) {
    const p = pad || 0;
    return (
      a.x - p < b.x + b.w &&
      a.x + a.w + p > b.x &&
      a.y - p < b.y + b.h &&
      a.y + a.h + p > b.y
    );
  }

  function pointInRect(px, py, r, inset) {
    const m = inset || 0;
    return px >= r.x + m && px <= r.x + r.w - m && py >= r.y + m && py <= r.y + r.h - m;
  }

  function distPointToRect(px, py, r) {
    const cx = Math.max(r.x, Math.min(px, r.x + r.w));
    const cy = Math.max(r.y, Math.min(py, r.y + r.h));
    return Math.hypot(px - cx, py - cy);
  }

  /**
   * Floor difficulty tier definition for Sweep Mode HUD & Stairwell card.
   */
  function getFloorDifficulty(floorNum) {
    if (floorNum <= 2) {
      return { tier: 'LOW', pips: 1, color: '#6ba85a', scMult: floorNum === 1 ? 1.0 : 1.15, armorChance: 0, heavyCount: 0, reactionScale: 1.08 };
    }
    if (floorNum <= 4) {
      return { tier: 'MODERATE', pips: 2, color: '#c9a24b', scMult: floorNum === 3 ? 1.3 : 1.45, armorChance: 0.30, heavyCount: 0, reactionScale: 0.96 };
    }
    if (floorNum <= 6) {
      return { tier: 'ELEVATED', pips: 3, color: '#c9783e', scMult: floorNum === 5 ? 1.6 : 1.75, armorChance: 0.45, heavyCount: floorNum >= 6 ? 1 : 0, reactionScale: 0.86 };
    }
    if (floorNum <= 8) {
      return { tier: 'HIGH', pips: 4, color: '#b84444', scMult: floorNum === 7 ? 1.95 : 2.1, armorChance: 0.56, heavyCount: 2, reactionScale: 0.76 };
    }
    return { tier: 'EXTREME', pips: 5, color: '#d93838', scMult: 2.3 + Math.min(1.2, (floorNum - 9) * 0.15), armorChance: 0.68, heavyCount: 3, reactionScale: 0.68 };
  }

  /**
   * Given a list of sector rectangles + door openings on shared edges,
   * compiles clean solid wall rects (for 2.5D rendering & collision) AND
   * exact opaque wall segments (for 2D raycasting) with zero double-walls.
   */
  function buildWallsAndDoorsFromSectors(sectors, doorSpecs, boundsW, boundsH) {
    const walls = [];
    const doors = [];

    // Helper: add wall segment along a horizontal or vertical line with optional door gaps
    function sectorAtPoint(px, py) {
      for (let i = 0; i < sectors.length; i++) {
        const s = sectors[i];
        if (px >= s.x + 1 && px <= s.x + s.w - 1 && py >= s.y + 1 && py <= s.y + s.h - 1) {
          return s;
        }
      }
      return null;
    }

    function classifyWallPiece(orientation, fixedCoord, a, b) {
      const len = b - a;
      if (len < 16) return { material: 'concrete' };
      const samples = [a + Math.min(14, len * 0.25), (a + b) * 0.5, b - Math.min(14, len * 0.25)];
      for (let i = 0; i < samples.length; i++) {
        const p = samples[i];
        const s1 = orientation === 'H' ? sectorAtPoint(p, fixedCoord - 14) : sectorAtPoint(fixedCoord - 14, p);
        const s2 = orientation === 'H' ? sectorAtPoint(p, fixedCoord + 14) : sectorAtPoint(fixedCoord + 14, p);
        if (!s1 || !s2) return { material: 'concrete' };
        if (s1.archetype === 'STAIRWELL' || s2.archetype === 'STAIRWELL') {
          return { material: 'concrete' };
        }
        if (s1.archetype === 'VAULT' || s2.archetype === 'VAULT') {
          return { material: 'concrete' };
        }
      }
      return { material: 'drywall' };
    }

    function pushWallSpan(orientation, fixedCoord, a, b) {
      const halfT = WALL_T * 0.5;
      const cls = classifyWallPiece(orientation, fixedCoord, a, b);
      if (orientation === 'H') {
        walls.push({ x: a, y: fixedCoord - halfT, w: b - a, h: WALL_T, material: cls.material });
      } else {
        walls.push({ x: fixedCoord - halfT, y: a, w: WALL_T, h: b - a, material: cls.material });
      }
    }

    function addSegmentedWall(orientation, fixedCoord, start, end, gaps) {
      const sorted = (gaps || [])
        .map((g) => ({
          a: Math.max(start + 4, g.pos - g.width * 0.5),
          b: Math.min(end - 4, g.pos + g.width * 0.5),
        }))
        .filter((g) => g.b > g.a + 2)
        .sort((u, v) => u.a - v.a);

      let cursor = start;

      for (let i = 0; i < sorted.length; i++) {
        const g = sorted[i];
        if (g.a > cursor + 2) {
          pushWallSpan(orientation, fixedCoord, cursor, g.a);
        }
        cursor = Math.max(cursor, g.b);
      }

      if (end > cursor + 2) {
        pushWallSpan(orientation, fixedCoord, cursor, end);
      }
    }

    // Collect all unique sector edges (horizontal & vertical) and merge overlapping colinear segments
    const hMap = new Map();
    const vMap = new Map();

    function pushInterval(map, key, a, b) {
      const k = Math.round(key);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push([Math.round(a), Math.round(b)]);
    }

    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i];
      pushInterval(hMap, s.y, s.x, s.x + s.w);
      pushInterval(hMap, s.y + s.h, s.x, s.x + s.w);
      pushInterval(vMap, s.x, s.y, s.y + s.h);
      pushInterval(vMap, s.x + s.w, s.y, s.y + s.h);
    }

    function mergeIntervals(list) {
      list.sort((a, b) => a[0] - b[0]);
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const cur = list[i];
        if (!out.length || cur[0] > out[out.length - 1][1] + 1) {
          out.push([cur[0], cur[1]]);
        } else {
          out[out.length - 1][1] = Math.max(out[out.length - 1][1], cur[1]);
        }
      }
      return out;
    }

    // Build door objects & index gaps by orientation + fixedCoord
    let doorIdCounter = 1;
    const hGaps = new Map();
    const vGaps = new Map();

    for (let i = 0; i < doorSpecs.length; i++) {
      const ds = doorSpecs[i];
      const w = ds.width || DOOR_W;
      const key = Math.round(ds.orientation === 'H' ? ds.cy : ds.cx);
      const pos = ds.orientation === 'H' ? ds.cx : ds.cy;
      const gapMap = ds.orientation === 'H' ? hGaps : vGaps;
      if (!gapMap.has(key)) gapMap.set(key, []);
      gapMap.get(key).push({ pos, width: w });

      if (!ds.openArchway) {
        const isH = ds.orientation === 'H';
        const hingeX = isH ? ds.cx - w * 0.5 : ds.cx;
        const hingeY = isH ? ds.cy : ds.cy - w * 0.5;
        const baseAngle = isH ? 0 : Math.PI * 0.5;
        doors.push({
          id: 'door_' + doorIdCounter++,
          cx: ds.cx,
          cy: ds.cy,
          width: w,
          length: w - 2,
          orientation: ds.orientation,
          hingeX,
          hingeY,
          baseAngle,
          currentAngle: 0,
          targetAngle: 0,
          openProgress: 0,
          isOpen: false,
          breached: false,
          lockedStairwell: !!ds.lockedStairwell,
          breachOnly: !!ds.breachOnly,
          sectorA: ds.sectorA,
          sectorB: ds.sectorB,
          material: ds.material || (ds.lockedStairwell || ds.breachOnly ? 'steel' : 'wood'),
        });
      }
    }

    // Emit horizontal walls
    hMap.forEach((intervals, yCoord) => {
      const merged = mergeIntervals(intervals);
      const gapsAll = hGaps.get(yCoord) || [];
      for (let i = 0; i < merged.length; i++) {
        const [a, b] = merged[i];
        const segGaps = gapsAll.filter((g) => g.pos > a + 8 && g.pos < b - 8);
        addSegmentedWall('H', yCoord, a - WALL_T * 0.5, b + WALL_T * 0.5, segGaps);
      }
    });

    // Emit vertical walls
    vMap.forEach((intervals, xCoord) => {
      const merged = mergeIntervals(intervals);
      const gapsAll = vGaps.get(xCoord) || [];
      for (let i = 0; i < merged.length; i++) {
        const [a, b] = merged[i];
        const segGaps = gapsAll.filter((g) => g.pos > a + 8 && g.pos < b - 8);
        addSegmentedWall('V', xCoord, a - WALL_T * 0.5, b + WALL_T * 0.5, segGaps);
      }
    });

    // Build raycast wallSegments from wall rects (tagged with material & wallRef for penetration)
    const wallSegments = [];
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const x1 = w.x;
      const y1 = w.y;
      const x2 = w.x + w.w;
      const y2 = w.y + w.h;
      const mat = w.material || 'concrete';
      wallSegments.push({ x1, y1, x2, y2: y1, kind: 'wall', material: mat, wallRef: w });
      wallSegments.push({ x1: x2, y1, x2, y2, kind: 'wall', material: mat, wallRef: w });
      wallSegments.push({ x1: x2, y1: y2, x2: x1, y2, kind: 'wall', material: mat, wallRef: w });
      wallSegments.push({ x1, y1: y2, x2: x1, y2: y1, kind: 'wall', material: mat, wallRef: w });
    }

    // Add outer boundary safety segments
    wallSegments.push({ x1: 0, y1: 0, x2: boundsW, y2: 0, kind: 'wall', material: 'concrete' });
    wallSegments.push({ x1: boundsW, y1: 0, x2: boundsW, y2: boundsH, kind: 'wall', material: 'concrete' });
    wallSegments.push({ x1: boundsW, y1: boundsH, x2: 0, y2: boundsH, kind: 'wall', material: 'concrete' });
    wallSegments.push({ x1: 0, y1: boundsH, x2: 0, y2: 0, kind: 'wall', material: 'concrete' });

    return { walls, wallSegments, doors };
  }

  /**
   * Checks whether a candidate prop rectangle obeys the 48px Doorway Clearance Rule
   * and doesn't overlap existing props or walls.
   */
  function isPropPlacementClear(rect, sector, doorSpecs, existingProps) {
    const wallPad = 14;
    if (
      rect.x < sector.x + wallPad ||
      rect.y < sector.y + wallPad ||
      rect.x + rect.w > sector.x + sector.w - wallPad ||
      rect.y + rect.h > sector.y + sector.h - wallPad
    ) {
      return false;
    }

    // Strict 48px Doorway Clearance Rule on EVERY doorway
    for (let i = 0; i < doorSpecs.length; i++) {
      const d = doorSpecs[i];
      if (distPointToRect(d.cx, d.cy, rect) < DOOR_CLEARANCE) {
        return false;
      }
    }

    // Avoid overlapping existing collidable props
    for (let i = 0; i < existingProps.length; i++) {
      const p = existingProps[i];
      if (!p.solid) continue;
      if (rectsOverlap(rect, p, 12)) return false;
    }

    return true;
  }

  /**
   * Populates realistic indoor storytelling props per sector archetype while
   * strictly honoring the 48px doorway clearance rule.
   */
  function populateSectorProps(sectors, doorSpecs, rng, options) {
    const props = [];
    const crates = [];
    const opts = options || {};

    for (let i = 0; i < sectors.length; i++) {
      const sec = sectors[i];
      const cx = sec.x + sec.w * 0.5;
      const cy = sec.y + sec.h * 0.5;

      const tryAdd = (prop) => {
        if (!prop.solid) {
          // Non-solid visual props (papers, exit mats) still avoid doorway center overlap
          for (let d = 0; d < doorSpecs.length; d++) {
            if (distPointToRect(doorSpecs[d].cx, doorSpecs[d].cy, prop) < 20) return false;
          }
          props.push(prop);
          return true;
        }
        if (isPropPlacementClear(prop, sec, doorSpecs, props)) {
          props.push(prop);
          return true;
        }
        return false;
      };

      if (sec.archetype === 'LOBBY') {
        // Reception desk (try upper/side corners away from doors & spawn)
        const candidates = [
          { x: sec.x + 22, y: sec.y + 22, w: 66, h: 24 },
          { x: sec.x + sec.w - 88, y: sec.y + 22, w: 66, h: 24 },
          { x: sec.x + 22, y: sec.y + sec.h - 46, w: 66, h: 24 },
        ];
        for (const c of candidates) {
          if (tryAdd({ type: 'desk', x: c.x, y: c.y, w: c.w, h: c.h, solid: true, blocksLight: false, sectorId: sec.id })) {
            break;
          }
        }
        // Small corner planter
        tryAdd({
          type: 'planter',
          x: sec.x + sec.w - 36,
          y: sec.y + sec.h - 36,
          w: 20,
          h: 20,
          solid: true,
          blocksLight: false,
          sectorId: sec.id,
        });
        // Floor entry mat (non-solid)
        props.push({
          type: 'mat',
          x: cx - 22,
          y: cy - 12,
          w: 44,
          h: 24,
          solid: false,
          blocksLight: false,
          sectorId: sec.id,
        });
      } else if (sec.archetype === 'OFFICE') {
        // Walnut desk(s) with monitors + filing cabinet + scattered papers
        const deskW = 62;
        const deskH = 26;
        const deskCandidates = [
          { x: cx - deskW * 0.5, y: cy - deskH * 0.5 },
          { x: sec.x + 28, y: sec.y + 30 },
          { x: sec.x + sec.w - deskW - 28, y: sec.y + sec.h - deskH - 30 },
          { x: sec.x + sec.w - deskW - 28, y: sec.y + 30 },
        ];
        let placedDesks = 0;
        for (const dc of deskCandidates) {
          if (placedDesks >= 2) break;
          if (
            tryAdd({
              type: 'desk',
              x: Math.round(dc.x),
              y: Math.round(dc.y),
              w: deskW,
              h: deskH,
              solid: true,
              blocksLight: false,
              hasMonitor: true,
              sectorId: sec.id,
            })
          ) {
            placedDesks++;
            // Swivel chair tucked beside desk (non-blocking)
            props.push({
              type: 'chair',
              x: Math.round(dc.x + deskW * 0.5 - 8),
              y: Math.round(dc.y + deskH + 4),
              w: 16,
              h: 16,
              solid: false,
              blocksLight: false,
              sectorId: sec.id,
            });
          }
        }
        // Tall filing cabinet (blocks light!)
        const cabCandidates = [
          { x: sec.x + 18, y: sec.y + sec.h - 44, w: 22, h: 26 },
          { x: sec.x + sec.w - 40, y: sec.y + 18, w: 22, h: 26 },
        ];
        for (const cc of cabCandidates) {
          if (tryAdd({ type: 'cabinet', x: cc.x, y: cc.y, w: cc.w, h: cc.h, solid: true, blocksLight: true, sectorId: sec.id })) {
            break;
          }
        }
        // Scattered papers
        for (let p = 0; p < 3; p++) {
          const px = sec.x + 30 + rng() * Math.max(20, sec.w - 60);
          const py = sec.y + 30 + rng() * Math.max(20, sec.h - 60);
          props.push({ type: 'paper', x: px, y: py, w: 8, h: 10, angle: rng() * Math.PI, solid: false, blocksLight: false, sectorId: sec.id });
        }
      } else if (sec.archetype === 'STORAGE') {
        // Metal shelving racks (tall, light-blocking!) + cardboard crate clusters
        const horiz = sec.w >= sec.h;
        const shelfW = horiz ? Math.min(82, Math.floor(sec.w * 0.36)) : 22;
        const shelfH = horiz ? 22 : Math.min(82, Math.floor(sec.h * 0.36));

        const shelfPositions = horiz
          ? [
              { x: cx - shelfW * 0.5, y: cy - 34 },
              { x: cx - shelfW * 0.5, y: cy + 16 },
              { x: cx - shelfW * 0.5, y: cy - shelfH * 0.5 },
            ]
          : [
              { x: cx - 34, y: cy - shelfH * 0.5 },
              { x: cx + 16, y: cy - shelfH * 0.5 },
              { x: cx - shelfW * 0.5, y: cy - shelfH * 0.5 },
            ];

        let shelves = 0;
        for (const sp of shelfPositions) {
          if (shelves >= 2) break;
          if (
            tryAdd({
              type: 'shelf',
              x: Math.round(sp.x),
              y: Math.round(sp.y),
              w: shelfW,
              h: shelfH,
              solid: true,
              blocksLight: true,
              sectorId: sec.id,
            })
          ) {
            shelves++;
          }
        }

        // Cardboard crate cluster
        const crateSpots = [
          { x: sec.x + 22, y: sec.y + 22, w: 26, h: 24 },
          { x: sec.x + sec.w - 48, y: sec.y + sec.h - 46, w: 26, h: 24 },
        ];
        for (const cs of crateSpots) {
          if (tryAdd({ type: 'crate', x: cs.x, y: cs.y, w: cs.w, h: cs.h, solid: true, blocksLight: false, sectorId: sec.id })) {
            break;
          }
        }
      } else if (sec.archetype === 'BREAKROOM') {
        // Rectangular table + kitchenette counter + muted couch
        tryAdd({
          type: 'table',
          x: Math.round(cx - 28),
          y: Math.round(cy - 16),
          w: 56,
          h: 32,
          solid: true,
          blocksLight: false,
          sectorId: sec.id,
        });
        tryAdd({
          type: 'counter',
          x: sec.x + 18,
          y: sec.y + 18,
          w: Math.min(76, Math.floor(sec.w * 0.35)),
          h: 20,
          solid: true,
          blocksLight: false,
          sectorId: sec.id,
        });
        tryAdd({
          type: 'couch',
          x: sec.x + sec.w - 72,
          y: sec.y + sec.h - 42,
          w: 54,
          h: 24,
          solid: true,
          blocksLight: false,
          sectorId: sec.id,
        });
      } else if (sec.archetype === 'CORRIDOR') {
        // Wall-mounted electrical panels & tiny red fire extinguisher dots (non-blocking)
        props.push({
          type: 'panel',
          x: sec.x + 16,
          y: sec.y + 8,
          w: 18,
          h: 7,
          solid: false,
          blocksLight: false,
          sectorId: sec.id,
        });
        props.push({
          type: 'extinguisher',
          x: sec.x + sec.w - 22,
          y: sec.y + sec.h - 16,
          w: 8,
          h: 8,
          solid: false,
          blocksLight: false,
          sectorId: sec.id,
        });
        // Optional structural pillar only in very wide corridors away from all doors
        if (sec.w > 220 && sec.h > 130) {
          tryAdd({
            type: 'pillar',
            x: Math.round(cx - 12),
            y: Math.round(cy - 12),
            w: 24,
            h: 24,
            solid: true,
            blocksLight: true,
            sectorId: sec.id,
          });
        }
      } else if (sec.archetype === 'STAIRWELL') {
        // Concrete stair treads, handrail, bottom caution strip, and Workbench terminal
        const stairW = Math.min(82, Math.max(58, Math.floor(sec.w * 0.42)));
        const stairH = Math.min(72, Math.max(52, Math.floor(sec.h * 0.44)));
        const sx = Math.round(sec.x + sec.w - stairW - 18);
        const sy = Math.round(sec.y + (sec.h - stairH) * 0.5);
        props.push({
          type: 'stairs',
          x: sx,
          y: sy,
          w: stairW,
          h: stairH,
          solid: false,
          blocksLight: false,
          sectorId: sec.id,
        });
        sec.stairZone = { x: sx, y: sy, w: stairW, h: stairH };

        // Workbench terminal crate on landing (only in Sweep Mode)
        if (!opts.isSpeedrun) {
          const termCandidates = [
            { x: sec.x + 20, y: sec.y + 20, w: 30, h: 20 },
            { x: sec.x + 20, y: sec.y + sec.h - 40, w: 30, h: 20 },
          ];
          for (const tc of termCandidates) {
            if (isPropPlacementClear(tc, sec, doorSpecs, props)) {
              const term = {
                type: 'workbench',
                x: tc.x,
                y: tc.y,
                w: tc.w,
                h: tc.h,
                solid: true,
                blocksLight: false,
                sectorId: sec.id,
              };
              props.push(term);
              sec.workbenchTerminal = { x: tc.x + tc.w * 0.5, y: tc.y + tc.h * 0.5 };
              break;
            }
          }
          if (!sec.workbenchTerminal) {
            sec.workbenchTerminal = { x: sec.x + 34, y: sec.y + 30 };
          }
        }
      }

      // Optional Ammo/Med Restock Crate placement for Sweep Mode
      if (sec.hasAmmoCrate) {
        const spots = [
          { x: sec.x + 24, y: sec.y + sec.h - 44, w: 22, h: 16 },
          { x: sec.x + sec.w - 46, y: sec.y + 24, w: 22, h: 16 },
          { x: Math.round(cx - 11), y: Math.round(cy + 28), w: 22, h: 16 },
          { x: Math.round(cx - 11), y: Math.round(cy - 36), w: 22, h: 16 },
        ];
        for (const sp of spots) {
          if (isPropPlacementClear(sp, sec, doorSpecs, props)) {
            crates.push({
              id: 'crate_' + sec.id,
              x: sp.x + sp.w * 0.5,
              y: sp.y + sp.h * 0.5,
              rect: sp,
              used: false,
              sectorId: sec.id,
              bonusCredits: sec.isSecurityVault ? 85 : 0,
            });
            break;
          }
        }
      }
    }

    return { props, crates };
  }

  /**
   * Tests whether a circle (px, py, radius) is clear of all walls and solid props.
   */
  function isSpawnPointClear(px, py, radius, walls, props) {
    for (let i = 0; i < walls.length; i++) {
      if (distPointToRect(px, py, walls[i]) < radius + 2) return false;
    }
    for (let i = 0; i < props.length; i++) {
      if (!props[i].solid) continue;
      if (distPointToRect(px, py, props[i]) < radius + 2) return false;
    }
    return true;
  }

  /**
   * Builds the fixed hand-crafted Speedrun Killhouse:
   * 6 Room Sectors in an S-curve / loop, 10 static hostiles, 0 roamers, 3 no-shoot civilians.
   */
  function buildSpeedrunLevel() {
    const rng = createRng(90210);
    const W = 960;
    const H = 640;

    // 6 crisp sectors tiled seamlessly on exact shared boundaries
    const sectors = [
      { id: 'SR-S1', label: 'SR-S1 ENTRY AIRLOCK', archetype: 'LOBBY', isClosedRoom: false, x: 40, y: 40, w: 240, h: 260 },
      { id: 'SR-S2', label: 'SR-S2 BREACH HALL', archetype: 'CORRIDOR', isClosedRoom: false, x: 280, y: 40, w: 320, h: 150 },
      { id: 'SR-S3', label: 'SR-S3 OFFICE ALPHA', archetype: 'OFFICE', isClosedRoom: true, x: 600, y: 40, w: 320, h: 260 },
      { id: 'SR-S4', label: 'SR-S4 STORAGE CORNER', archetype: 'STORAGE', isClosedRoom: true, x: 280, y: 190, w: 320, h: 210 },
      { id: 'SR-S5', label: 'SR-S5 OFFICE BETA', archetype: 'OFFICE', isClosedRoom: true, x: 40, y: 300, w: 240, h: 300 },
      { id: 'SR-S6', label: 'SR-S6 EXIT AIRLOCK', archetype: 'STAIRWELL', isClosedRoom: true, x: 280, y: 400, w: 640, h: 200 },
    ];

    const doorSpecs = [
      { orientation: 'V', cx: 280, cy: 115, width: DOOR_W, sectorA: 'SR-S1', sectorB: 'SR-S2', material: 'wood' },
      { orientation: 'V', cx: 600, cy: 115, width: DOOR_W, sectorA: 'SR-S2', sectorB: 'SR-S3', material: 'wood' },
      { orientation: 'H', cx: 440, cy: 190, width: DOOR_W, sectorA: 'SR-S2', sectorB: 'SR-S4', material: 'wood' },
      { orientation: 'V', cx: 600, cy: 250, width: DOOR_W, sectorA: 'SR-S3', sectorB: 'SR-S4', material: 'wood' },
      { orientation: 'V', cx: 280, cy: 350, width: DOOR_W, sectorA: 'SR-S4', sectorB: 'SR-S5', material: 'wood' },
      { orientation: 'V', cx: 280, cy: 500, width: DOOR_W, sectorA: 'SR-S5', sectorB: 'SR-S6', material: 'steel' },
      { orientation: 'H', cx: 740, cy: 400, width: DOOR_W, sectorA: 'SR-S4', sectorB: 'SR-S6', material: 'wood' },
    ];

    const { walls, wallSegments, doors } = buildWallsAndDoorsFromSectors(sectors, doorSpecs, W, H);
    const { props, crates } = populateSectorProps(sectors, doorSpecs, rng, { isSpeedrun: true });

    // Place final exit threshold on far right of SR-S6
    const exitSec = sectors[5];
    const exitZone = exitSec.stairZone || { x: 820, y: 465, w: 78, h: 70 };

    // Deterministic 10 static hostiles (2 behind doors, 3 behind cover, 5 holding corner crossfires)
    const rawHostiles = [
      // Breach Hall (2)
      { x: 325, y: 115, angle: Math.PI, sectorId: 'SR-S2', role: 'door_guard' }, // behind S1->S2 door
      { x: 545, y: 78, angle: Math.PI * 0.85, sectorId: 'SR-S2', role: 'crossfire' },
      // Office Alpha (2)
      { x: 646, y: 115, angle: Math.PI, sectorId: 'SR-S3', role: 'door_guard' }, // behind S2->S3 door
      { x: 855, y: 235, angle: -Math.PI * 0.72, sectorId: 'SR-S3', role: 'crossfire' },
      // Storage Corner (2)
      { x: 410, y: 345, angle: -Math.PI * 0.5, sectorId: 'SR-S4', role: 'cover' },
      { x: 545, y: 335, angle: -Math.PI * 0.78, sectorId: 'SR-S4', role: 'cover' },
      // Office Beta (3)
      { x: 96, y: 356, angle: 0.12, sectorId: 'SR-S5', role: 'crossfire' },
      { x: 218, y: 545, angle: -Math.PI * 0.55, sectorId: 'SR-S5', role: 'cover' },
      { x: 98, y: 535, angle: -0.35, sectorId: 'SR-S5', role: 'crossfire' },
      // Exit Airlock (1)
      { x: 760, y: 515, angle: Math.PI, sectorId: 'SR-S6', role: 'crossfire' },
    ];

    const enemies = rawHostiles.map((h, idx) => {
      const pos = nudgeClear(h.x, h.y, 15, walls, props, sectors.find((s) => s.id === h.sectorId));
      return {
        id: 'sr_hostile_' + (idx + 1),
        x: pos.x,
        y: pos.y,
        angle: h.angle,
        baseAngle: h.angle,
        hp: 100,
        maxHp: 100,
        armor: 0,
        heavy: false,
        isRoamer: false,
        sectorId: h.sectorId,
        accent: idx % 3 === 0 ? '#6b3131' : idx % 3 === 1 ? '#3b4032' : '#232629',
        weapon: idx === 9 ? 'm4a1' : 'mp9s',
        state: 'IDLE',
        telegraphTimer: 0,
        fireCooldown: 0.25,
        burstLeft: 0,
        stunTimer: 0,
        alertTarget: null,
        waypoints: null,
        wpIndex: 0,
        alive: true,
        koTimer: 0,
        hitFlash: 0,
        wasStunned: false,
      };
    });

    // 3 No-Shoot Civilians placed near hostiles to punish sloppy spraying
    const rawCivs = [
      { x: 845, y: 95, angle: Math.PI * 0.75, sectorId: 'SR-S3', shirt: '#4e6273' },
      { x: 340, y: 265, angle: 0.4, sectorId: 'SR-S4', shirt: '#8c8273' },
      { x: 165, y: 455, angle: -0.6, sectorId: 'SR-S5', shirt: '#7d8084' },
    ];

    const civilians = rawCivs.map((c, idx) => {
      const pos = nudgeClear(c.x, c.y, 14, walls, props, sectors.find((s) => s.id === c.sectorId));
      return {
        id: 'sr_civ_' + (idx + 1),
        x: pos.x,
        y: pos.y,
        angle: c.angle,
        shirt: c.shirt,
        sectorId: c.sectorId,
        alive: true,
        hit: false,
        cowerPhase: idx * 1.4,
      };
    });

    // Spawn player in open Entry Airlock facing the first doorway
    const spawn = nudgeClear(140, 115, 16, walls, props, sectors[0]);

    return {
      mode: 'speedrun',
      floorNumber: 1,
      layoutName: 'KILLHOUSE S-CURVE',
      modifier: null,
      difficulty: { tier: 'SPEEDRUN', pips: 2, color: '#c9a24b', scMult: 1.0, armorChance: 0, heavyCount: 0, reactionScale: 0.92 },
      width: W,
      height: H,
      sectors,
      walls,
      wallSegments,
      doors,
      doorSpecs,
      props,
      crates,
      enemies,
      civilians,
      spawn: { x: spawn.x, y: spawn.y, angle: 0 },
      exitZone,
      stairwellSector: exitSec,
      stairwellUnlocked: true, // In Speedrun, exit is always reachable (missed hostiles add +2s penalty)
    };
  }

  /**
   * Nudges a coordinate inside its sector until clear of all walls and solid props.
   */
  function nudgeClear(x, y, radius, walls, props, sector) {
    if (isSpawnPointClear(x, y, radius, walls, props)) return { x, y };
    for (let ring = 10; ring <= 110; ring += 10) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const nx = x + Math.cos(ang) * ring;
        const ny = y + Math.sin(ang) * ring;
        if (sector && !pointInRect(nx, ny, sector, 22)) continue;
        if (isSpawnPointClear(nx, ny, radius, walls, props)) {
          return { x: Math.round(nx), y: Math.round(ny) };
        }
      }
    }
    if (sector) {
      return { x: Math.round(sector.x + sector.w * 0.5), y: Math.round(sector.y + sector.h * 0.5) };
    }
    return { x, y };
  }

  /**
   * BSP subdivides a wing rectangle along its longer axis while keeping every room
   * within [minRoom, maxRoom] dimensions.
   */
  function subdivideWing(rect, targetCount, rng, minW, minH) {
    const rooms = [{ x: rect.x, y: rect.y, w: rect.w, h: rect.h }];
    let guard = 0;
    while (rooms.length < targetCount && guard < 40) {
      guard++;
      // Pick largest splittable room
      let bestIdx = -1;
      let bestArea = 0;
      for (let i = 0; i < rooms.length; i++) {
        const r = rooms[i];
        const canH = r.w >= minW * 2;
        const canV = r.h >= minH * 2;
        if (!canH && !canV) continue;
        const area = r.w * r.h;
        if (area > bestArea) {
          bestArea = area;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      const r = rooms.splice(bestIdx, 1)[0];
      const canH = r.w >= minW * 2;
      const canV = r.h >= minH * 2;
      const splitVert = canH && (!canV || r.w >= r.h);

      if (splitVert) {
        const minSplit = minW;
        const maxSplit = r.w - minW;
        const split = Math.round((minSplit + rng() * (maxSplit - minSplit)) / 8) * 8;
        rooms.push({ x: r.x, y: r.y, w: split, h: r.h });
        rooms.push({ x: r.x + split, y: r.y, w: r.w - split, h: r.h });
      } else {
        const minSplit = minH;
        const maxSplit = r.h - minH;
        const split = Math.round((minSplit + rng() * (maxSplit - minSplit)) / 8) * 8;
        rooms.push({ x: r.x, y: r.y, w: r.w, h: split });
        rooms.push({ x: r.x, y: r.y + split, w: r.w, h: r.h - split });
      }
    }
    return rooms;
  }

  /**
   * Detects shared edge between two sector rectangles and returns doorway candidate if overlap >= 72px.
   */
  function findSharedEdge(a, b) {
    const tol = 2;
    // Vertical shared edge (a right == b left or vice versa)
    if (Math.abs(a.x + a.w - b.x) <= tol || Math.abs(b.x + b.w - a.x) <= tol) {
      const edgeX = Math.abs(a.x + a.w - b.x) <= tol ? a.x + a.w : a.x;
      const yMin = Math.max(a.y, b.y);
      const yMax = Math.min(a.y + a.h, b.y + b.h);
      if (yMax - yMin >= 74) {
        return { orientation: 'V', cx: edgeX, cy: Math.round((yMin + yMax) * 0.5), span: yMax - yMin };
      }
    }
    // Horizontal shared edge
    if (Math.abs(a.y + a.h - b.y) <= tol || Math.abs(b.y + b.h - a.y) <= tol) {
      const edgeY = Math.abs(a.y + a.h - b.y) <= tol ? a.y + a.h : a.y;
      const xMin = Math.max(a.x, b.x);
      const xMax = Math.min(a.x + a.w, b.x + b.w);
      if (xMax - xMin >= 74) {
        return { orientation: 'H', cx: Math.round((xMin + xMax) * 0.5), cy: edgeY, span: xMax - xMin };
      }
    }
    return null;
  }

  /**
   * Procedural Multi-Story Sweep Floor Generator (3-step architectural pipeline).
   */
  function buildSweepFloor(floorNumber, seedInput) {
    const floor = Math.max(1, Math.floor(floorNumber || 1));
    const seed = seedInput != null ? seedInput : ((floor * 7919 + Date.now()) >>> 0);
    const rng = createRng(seed);
    const diff = getFloorDifficulty(floor);

    // Floor size tier scaling per specification
    let footW, footH, targetSectors;
    if (floor <= 2) {
      footW = 832;
      footH = 576;
      targetSectors = floor === 1 ? 4 : 5;
    } else if (floor <= 5) {
      footW = 1088;
      footH = 768;
      targetSectors = floor <= 3 ? 6 : floor === 4 ? 7 : 8;
    } else {
      footW = 1344;
      footH = 960;
      targetSectors = Math.min(12, 9 + Math.floor((floor - 6) * 0.8));
    }

    const pad = 40;
    const W = footW + pad * 2;
    const H = footH + pad * 2;

    // Step 1: Pick Building Footprint Template
    const templatePool = floor === 1 ? ['CENTRAL CORRIDOR', 'L-WING'] : ['CENTRAL CORRIDOR', 'L-WING', 'RING / LOOP'];
    const layoutName = pick(rng, templatePool);

    // Floor Modifiers (random single tag on F3+)
    let modifier = null;
    if (floor >= 3) {
      modifier = pick(rng, ['BLACKOUT WING', 'LOCKED SECURITY', 'HIGH-ALERT']);
    }
    const modBonus =
      modifier === 'BLACKOUT WING' ? 0.3 : modifier === 'LOCKED SECURITY' ? 0.25 : modifier === 'HIGH-ALERT' ? 0.4 : 0;
    const finalDiff = Object.assign({}, diff, {
      scMult: Number((diff.scMult + modBonus).toFixed(2)),
    });

    // Step 2: Construct architectural wings + BSP subdivide rooms
    const rawSectors = [];
    const ox = pad;
    const oy = pad;

    if (layoutName === 'CENTRAL CORRIDOR') {
      const lobbyW = 160;
      const stairW = 168;
      const corrH = 112;
      const wingH = Math.floor((footH - corrH) / 2);
      const midW = footW - lobbyW - stairW;

      // Entry Lobby (left end)
      rawSectors.push({ archetype: 'LOBBY', isClosedRoom: false, x: ox, y: oy + wingH - 32, w: lobbyW, h: corrH + 64 });
      // Central Spine Corridor
      rawSectors.push({ archetype: 'CORRIDOR', isClosedRoom: false, x: ox + lobbyW, y: oy + wingH, w: midW, h: corrH });
      // Exit Stairwell (right end)
      rawSectors.push({ archetype: 'STAIRWELL', isClosedRoom: true, x: ox + lobbyW + midW, y: oy + wingH - 32, w: stairW, h: corrH + 64 });

      const roomBudget = Math.max(2, targetSectors - 2);
      const topRoomsN = Math.ceil(roomBudget / 2);
      const botRoomsN = Math.floor(roomBudget / 2);

      const topWing = subdivideWing({ x: ox + lobbyW, y: oy, w: midW, h: wingH }, topRoomsN, rng, 152, 152);
      const botWing = subdivideWing(
        { x: ox + lobbyW, y: oy + wingH + corrH, w: midW, h: footH - wingH - corrH },
        Math.max(1, botRoomsN),
        rng,
        152,
        152
      );

      topWing.concat(botWing).forEach((r) => {
        rawSectors.push({ archetype: null, isClosedRoom: true, x: r.x, y: r.y, w: r.w, h: r.h });
      });
    } else if (layoutName === 'L-WING') {
      const corrW = 112;
      const lobbyW = 176;
      const lobbyH = 176;

      // Corner Entry Lobby (bottom-left)
      rawSectors.push({ archetype: 'LOBBY', isClosedRoom: false, x: ox, y: oy + footH - lobbyH, w: lobbyW, h: lobbyH });
      // Vertical Hallway going up from Lobby
      const vHallH = footH - lobbyH;
      rawSectors.push({ archetype: 'CORRIDOR', isClosedRoom: false, x: ox, y: oy, w: corrW, h: vHallH });
      // Horizontal Hallway going right from Lobby
      const hHallW = footW - lobbyW - 176;
      rawSectors.push({ archetype: 'CORRIDOR', isClosedRoom: false, x: ox + lobbyW, y: oy + footH - corrW, w: hHallW, h: corrW });
      // Exit Stairwell at far right end of Horizontal Hallway
      rawSectors.push({
        archetype: 'STAIRWELL',
        isClosedRoom: true,
        x: ox + lobbyW + hHallW,
        y: oy + footH - lobbyH,
        w: 176,
        h: lobbyH,
      });

      // Upper-right main wing subdivided cleanly via BSP
      const roomBudget = Math.max(3, targetSectors - 2);
      const innerRect = { x: ox + corrW, y: oy, w: footW - corrW, h: footH - lobbyH };
      const rooms = subdivideWing(innerRect, roomBudget, rng, 160, 152);
      rooms.forEach((r) => {
        rawSectors.push({ archetype: null, isClosedRoom: true, x: r.x, y: r.y, w: r.w, h: r.h });
      });
    } else {
      // RING / LOOP (Commercial Floor): perimeter rooms + looping corridor around central core
      const perimW = 184;
      const corrT = 96;
      const innerX = ox + perimW;
      const innerY = oy + corrT;
      const innerW = footW - perimW * 2;
      const innerH = footH - corrT * 2;

      // Entry Lobby (left middle) & Exit Stairwell (right middle)
      rawSectors.push({ archetype: 'LOBBY', isClosedRoom: false, x: ox, y: oy + Math.floor(footH * 0.34), w: perimW, h: 176 });
      rawSectors.push({
        archetype: 'STAIRWELL',
        isClosedRoom: true,
        x: ox + footW - perimW,
        y: oy + Math.floor(footH * 0.34),
        w: perimW,
        h: 176,
      });

      // Top & Bottom Loop Corridors
      rawSectors.push({ archetype: 'CORRIDOR', isClosedRoom: false, x: innerX, y: oy, w: innerW, h: corrT });
      rawSectors.push({ archetype: 'CORRIDOR', isClosedRoom: false, x: innerX, y: oy + footH - corrT, w: innerW, h: corrT });

      // Central Core rooms (Storage / Office island)
      const coreCount = floor >= 6 ? 3 : 2;
      const coreRooms = subdivideWing({ x: innerX, y: innerY, w: innerW, h: innerH }, coreCount, rng, 156, 152);
      coreRooms.forEach((r) => {
        rawSectors.push({ archetype: null, isClosedRoom: true, x: r.x, y: r.y, w: r.w, h: r.h });
      });

      // Corner flank rooms on left & right above/below lobby & stairwell
      const topSideH = Math.floor(footH * 0.34);
      const botSideY = topSideH + 176;
      const botSideH = footH - botSideY;
      if (topSideH >= 144) {
        rawSectors.push({ archetype: null, isClosedRoom: true, x: ox, y: oy, w: perimW, h: topSideH });
        rawSectors.push({ archetype: null, isClosedRoom: true, x: ox + footW - perimW, y: oy, w: perimW, h: topSideH });
      }
      if (botSideH >= 144) {
        rawSectors.push({ archetype: null, isClosedRoom: true, x: ox, y: oy + botSideY, w: perimW, h: botSideH });
        rawSectors.push({ archetype: null, isClosedRoom: true, x: ox + footW - perimW, y: oy + botSideY, w: perimW, h: botSideH });
      }
    }

    // Assign archetypes & labeled IDs (F#-S1 LOBBY ... F#-STAIR)
    const roomArchetypes = ['OFFICE', 'STORAGE', 'BREAKROOM'];
    let sectorCounter = 1;
    const sectors = rawSectors.map((rs, idx) => {
      let arch = rs.archetype;
      if (!arch) {
        arch = roomArchetypes[(idx + floor) % roomArchetypes.length];
      }
      const isStair = arch === 'STAIRWELL';
      const id = isStair ? `F${floor}-STAIR` : `F${floor}-S${sectorCounter++}`;
      return {
        id,
        label: isStair ? `F${floor}-STAIR EXIT` : `${id} ${arch}`,
        archetype: arch,
        isClosedRoom: rs.isClosedRoom,
        x: Math.round(rs.x),
        y: Math.round(rs.y),
        w: Math.round(rs.w),
        h: Math.round(rs.h),
        cleared: arch === 'LOBBY' || arch === 'STAIRWELL',
        hasAmmoCrate: false,
        isSecurityVault: false,
      };
    });

    // Step 3: Spanning-tree door carving guaranteeing 100% reachability + 1-2 adjoining flank doors
    const adjacency = [];
    for (let i = 0; i < sectors.length; i++) {
      for (let j = i + 1; j < sectors.length; j++) {
        const edge = findSharedEdge(sectors[i], sectors[j]);
        if (edge) {
          adjacency.push({ i, j, edge });
        }
      }
    }

    // Prefer connecting Lobby/Corridors first (lower weight) so rooms open naturally onto hallways
    adjacency.sort((u, v) => {
      const score = (pair) => {
        const a = sectors[pair.i].archetype;
        const b = sectors[pair.j].archetype;
        if (a === 'CORRIDOR' || b === 'CORRIDOR') return 0;
        if (a === 'LOBBY' || b === 'LOBBY') return 1;
        return 2;
      };
      return score(u) - score(v) + (rng() - 0.5) * 0.25;
    });

    // Union-Find spanning tree
    const parent = sectors.map((_, idx) => idx);
    const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return false;
      parent[ra] = rb;
      return true;
    };

    const chosenPairs = [];
    const leftoverPairs = [];

    for (let k = 0; k < adjacency.length; k++) {
      const pair = adjacency[k];
      if (union(pair.i, pair.j)) {
        chosenPairs.push(pair);
      } else {
        leftoverPairs.push(pair);
      }
    }

    // Add 1-2 optional adjoining flank doors between neighboring rooms/corridors (avoiding stair/lobby shortcuts)
    let flankBudget = floor >= 3 ? 2 : 1;
    for (let k = 0; k < leftoverPairs.length && flankBudget > 0; k++) {
      const p = leftoverPairs[k];
      const a = sectors[p.i];
      const b = sectors[p.j];
      if (a.archetype === 'STAIRWELL' || b.archetype === 'STAIRWELL') continue;
      if (a.archetype === 'LOBBY' || b.archetype === 'LOBBY') continue;
      // Ensure not too close to an already chosen doorway
      const tooClose = chosenPairs.some(
        (cp) => Math.hypot(cp.edge.cx - p.edge.cx, cp.edge.cy - p.edge.cy) < 92
      );
      if (!tooClose) {
        chosenPairs.push(p);
        flankBudget--;
      }
    }

    // Pick a LOCKED SECURITY vault room if modifier active
    let vaultSectorId = null;
    if (modifier === 'LOCKED SECURITY') {
      const roomCands = sectors.filter((s) => s.isClosedRoom && s.archetype !== 'STAIRWELL');
      if (roomCands.length) {
        const vault = pick(rng, roomCands);
        vault.isSecurityVault = true;
        vault.hasAmmoCrate = true;
        vaultSectorId = vault.id;
      }
    }

    // Random ammo/med crate in a utility/storage/breakroom sector (tighter on higher floors)
    const crateChance = floor <= 2 ? 0.85 : floor <= 5 ? 0.65 : 0.45;
    if (rng() < crateChance) {
      const utilCands = sectors.filter(
        (s) => s.isClosedRoom && s.archetype !== 'STAIRWELL' && !s.hasAmmoCrate
      );
      if (utilCands.length) {
        pick(rng, utilCands).hasAmmoCrate = true;
      }
    }

    const doorSpecs = chosenPairs.map((p) => {
      const sa = sectors[p.i];
      const sb = sectors[p.j];
      const isStairDoor = sa.archetype === 'STAIRWELL' || sb.archetype === 'STAIRWELL';
      const isCorridorJoin = sa.archetype === 'CORRIDOR' && sb.archetype === 'CORRIDOR';
      const isVaultDoor =
        vaultSectorId !== null && (sa.id === vaultSectorId || sb.id === vaultSectorId);
      return {
        orientation: p.edge.orientation,
        cx: p.edge.cx,
        cy: p.edge.cy,
        width: DOOR_W,
        sectorA: sa.id,
        sectorB: sb.id,
        openArchway: isCorridorJoin,
        lockedStairwell: isStairDoor,
        breachOnly: isVaultDoor && !isStairDoor,
        material: isStairDoor || isVaultDoor ? 'steel' : 'wood',
      };
    });

    const { walls, wallSegments, doors } = buildWallsAndDoorsFromSectors(sectors, doorSpecs, W, H);
    const { props, crates } = populateSectorProps(sectors, doorSpecs, rng, { isSpeedrun: false });

    // Place Player Spawn in Entry Lobby facing the doorway exiting the lobby
    const lobby = sectors.find((s) => s.archetype === 'LOBBY') || sectors[0];
    const stairSec = sectors.find((s) => s.archetype === 'STAIRWELL') || sectors[sectors.length - 1];
    const lobbyDoor = doorSpecs.find((d) => d.sectorA === lobby.id || d.sectorB === lobby.id);
    const rawSpawnX = lobby.x + lobby.w * 0.5;
    const rawSpawnY = lobby.y + lobby.h * 0.5;
    const spawnPos = nudgeClear(rawSpawnX, rawSpawnY, 16, walls, props, lobby);
    const spawnAngle = lobbyDoor ? Math.atan2(lobbyDoor.cy - spawnPos.y, lobbyDoor.cx - spawnPos.x) : 0;

    // --- ENEMY & CIVILIAN DISTRIBUTION PER SPEC TABLE ---
    let staticRange, roamerRange, civRange;
    if (floor <= 2) {
      staticRange = [4, 6];
      roamerRange = [0, 1];
      civRange = [1, 2];
    } else if (floor <= 4) {
      staticRange = [7, 10];
      roamerRange = [1, 2];
      civRange = [2, 2];
    } else if (floor <= 6) {
      staticRange = [10, 13];
      roamerRange = [2, 3];
      civRange = [2, 3];
    } else if (floor <= 8) {
      staticRange = [13, 17];
      roamerRange = [3, 4];
      civRange = [3, 3];
    } else {
      staticRange = [16, 22];
      roamerRange = [4, 6];
      civRange = [3, 4];
    }

    const staticCount = randInt(rng, staticRange[0], staticRange[1]);
    const roamerCount =
      randInt(rng, roamerRange[0], roamerRange[1]) + (modifier === 'HIGH-ALERT' ? 1 : 0);
    const civCount = randInt(rng, civRange[0], civRange[1]);

    // EMPTY ROOM RULE: Designate at least 1 non-lobby closed room sector with 0 hostiles
    const closedNonLobby = sectors.filter((s) => s.isClosedRoom && s.archetype !== 'STAIRWELL');
    let emptyRoomId = null;
    if (closedNonLobby.length > 0) {
      const emptyCand =
        closedNonLobby.find((s) => s.archetype === 'BREAKROOM') ||
        closedNonLobby[Math.floor(rng() * closedNonLobby.length)];
      emptyRoomId = emptyCand.id;
      emptyCand.isEmptyTensionRoom = true;
    }

    const eligibleStaticSectors = sectors.filter(
      (s) =>
        s.archetype !== 'LOBBY' &&
        s.id !== emptyRoomId &&
        (s.archetype !== 'STAIRWELL' || floor >= 3)
    );

    const enemies = [];
    const doorwayLosCount = new Map(); // Doorway Safety Cap: max 1 hostile with direct LOS to exact same doorway frame
    let heavyRemaining = finalDiff.heavyCount;

    function createHostile(x, y, angle, sec, isRoamer, idx) {
      const isHeavy = !isRoamer && heavyRemaining > 0 && (sec.archetype === 'STORAGE' || sec.archetype === 'CORRIDOR');
      if (isHeavy) heavyRemaining--;
      const hasArmor = isHeavy || rng() < finalDiff.armorChance;
      const armorVal = isHeavy ? 2 : hasArmor ? 1 : 0;
      const maxHp = isHeavy ? 185 : hasArmor ? 125 : 100;
      const weapon = isHeavy ? 'm1014' : floor >= 5 && rng() < 0.45 ? 'm4a1' : 'mp9s';

      return {
        id: `f${floor}_hostile_${idx}`,
        x,
        y,
        angle,
        baseAngle: angle,
        hp: maxHp,
        maxHp,
        armor: armorVal,
        heavy: isHeavy,
        isRoamer,
        archetype: isHeavy ? 'heavy' : isRoamer ? 'roamer' : 'guard',
        sectorId: sec.id,
        accent: isHeavy ? '#1a1d21' : rng() < 0.33 ? '#6b3131' : rng() < 0.5 ? '#3b4032' : '#232629',
        weapon,
        state: isRoamer ? 'PATROL' : 'IDLE',
        telegraphTimer: 0,
        fireCooldown: 0.25 + rng() * 0.2,
        burstLeft: 0,
        stunTimer: 0,
        alertTarget: null,
        waypoints: null,
        wpIndex: 0,
        alive: true,
        koTimer: 0,
        hitFlash: 0,
        wasStunned: false,
      };
    }

    // Place Static Hostiles honoring sector caps and Doorway Safety Cap
    const perSectorCount = new Map();
    const sectorMax = (sec) => {
      if (sec.archetype === 'STAIRWELL') return floor >= 3 ? 1 : 0;
      if (sec.archetype === 'STORAGE') return 4;
      if (sec.archetype === 'OFFICE') return 3;
      if (sec.archetype === 'BREAKROOM') return 3;
      return 3;
    };

    let attempts = 0;
    while (enemies.length < staticCount && attempts < 260 && eligibleStaticSectors.length > 0) {
      attempts++;
      const sec = pick(rng, eligibleStaticSectors);
      const curCount = perSectorCount.get(sec.id) || 0;
      if (curCount >= sectorMax(sec) && attempts < 140) continue;

      const secDoors = doorSpecs.filter((d) => d.sectorA === sec.id || d.sectorB === sec.id);
      const cx = sec.x + 28 + rng() * Math.max(16, sec.w - 56);
      const cy = sec.y + 28 + rng() * Math.max(16, sec.h - 56);
      const pos = nudgeClear(cx, cy, 16, walls, props, sec);

      // Don't stack enemies on top of each other
      if (enemies.some((e) => Math.hypot(e.x - pos.x, e.y - pos.y) < 42)) continue;

      // Doorway Safety Cap: check if any doorway into this sector already has a direct-LOS guard
      let violatesCap = false;
      for (let d = 0; d < secDoors.length; d++) {
        const door = secDoors[d];
        const key = `${door.cx},${door.cy}`;
        const existingLos = doorwayLosCount.get(key) || 0;
        if (
          existingLos >= 1 &&
          SC.Lighting &&
          SC.Lighting.hasLineOfSight(pos.x, pos.y, door.cx, door.cy, wallSegments)
        ) {
          violatesCap = true;
          break;
        }
      }
      if (violatesCap && attempts < 180) continue;

      // Record LOS against doorways for this enemy
      for (let d = 0; d < secDoors.length; d++) {
        const door = secDoors[d];
        const key = `${door.cx},${door.cy}`;
        if (SC.Lighting && SC.Lighting.hasLineOfSight(pos.x, pos.y, door.cx, door.cy, wallSegments)) {
          doorwayLosCount.set(key, (doorwayLosCount.get(key) || 0) + 1);
        }
      }

      const watchDoor = secDoors.length ? pick(rng, secDoors) : { cx: sec.x + sec.w * 0.5, cy: sec.y + sec.h * 0.5 };
      const faceAng = Math.atan2(watchDoor.cy - pos.y, watchDoor.cx - pos.x);
      enemies.push(createHostile(pos.x, pos.y, faceAng, sec, false, enemies.length + 1));
      perSectorCount.set(sec.id, curCount + 1);
    }

    // Place Roamers in Corridors with multi-point patrol routes
    // Floor 2+ guarantees at least 1 corridor roamer so Flashlight Patrols appear reliably on deeper floors
    const effectiveRoamerCount = floor >= 2 ? Math.max(1, roamerCount) : roamerCount;
    const corridors = sectors.filter((s) => s.archetype === 'CORRIDOR');
    const createdRoamers = [];
    for (let r = 0; r < effectiveRoamerCount && corridors.length > 0; r++) {
      const cor = corridors[r % corridors.length];
      const rx = cor.x + 36 + rng() * Math.max(20, cor.w - 72);
      const ry = cor.y + 36 + rng() * Math.max(20, cor.h - 72);
      const pos = nudgeClear(rx, ry, 16, walls, props, cor);
      // Keep roamers safely away from entry lobby door on spawn
      if (Math.hypot(pos.x - spawnPos.x, pos.y - spawnPos.y) < 150) {
        pos.x = Math.min(cor.x + cor.w - 32, pos.x + 110);
      }
      const roamer = createHostile(pos.x, pos.y, rng() * Math.PI * 2, cor, true, enemies.length + 1);
      // Build 2-3 clear corridor patrol waypoints
      const wpA = nudgeClear(cor.x + 34, cor.y + cor.h * 0.5, 16, walls, props, cor);
      const wpB = nudgeClear(cor.x + cor.w - 34, cor.y + cor.h * 0.5, 16, walls, props, cor);
      const wpC = nudgeClear(cor.x + cor.w * 0.5, cor.y + 34, 16, walls, props, cor);
      roamer.waypoints = cor.w >= cor.h ? [wpA, wpB] : [wpC, nudgeClear(cor.x + cor.w * 0.5, cor.y + cor.h - 34, 16, walls, props, cor)];
      enemies.push(roamer);
      createdRoamers.push(roamer);
    }

    // --- DEEPER-FLOOR SPECIALIST ARCHETYPES ---
    // 1. Flashlight Patrols ("sweeper") on Floor 2+: beam telegraphs approach in the dark
    if (floor >= 2 && createdRoamers.length > 0) {
      const sweeperQuota = floor >= 6 ? Math.min(2, createdRoamers.length) : 1;
      for (let i = 0; i < sweeperQuota; i++) {
        const sw = createdRoamers[i];
        sw.archetype = 'sweeper';
        sw.beamRange = 255;
        sw.beamHalfFov = 0.42;
        sw.accent = '#7a6938';
        sw.weapon = floor >= 5 ? 'm4a1' : 'mp9s';
      }
    }

    // 2. Flankers ("flanker") on Floor 3+: glass-cannon SMG operators that rotate through adjacent unlocked doors on gunfire
    if (floor >= 3) {
      const flankerQuota = floor >= 7 ? 3 : floor >= 5 ? 2 : 1;
      const flankCands = enemies.filter((e) => {
        if (e.isRoamer || e.heavy || e.archetype !== 'guard') return false;
        const sec = sectors.find((s) => s.id === e.sectorId);
        return sec && sec.archetype !== 'STAIRWELL' && sec.archetype !== 'LOBBY';
      });
      for (let i = 0; i < flankerQuota && i < flankCands.length; i++) {
        const fl = flankCands[i];
        fl.archetype = 'flanker';
        fl.armor = 0;
        fl.hp = 95;
        fl.maxHp = 95;
        fl.weapon = 'mp9s';
        fl.accent = '#2c5364';
        fl.flankWaypoints = null;
        fl.flankWpIdx = 0;
        fl.flankDoorPause = 0;
        fl.flankCooldown = 0;
      }
    }

    // Place No-Shoot Civilians (weighted toward Breakrooms/Offices/Empty rooms)
    const civSectors = sectors.filter(
      (s) => s.archetype === 'BREAKROOM' || s.archetype === 'OFFICE' || s.archetype === 'STORAGE'
    );
    const civShirts = ['#4e6273', '#8c8273', '#7d8084'];
    const civilians = [];
    for (let c = 0; c < civCount && civSectors.length > 0; c++) {
      const sec = c === 0 && emptyRoomId ? sectors.find((s) => s.id === emptyRoomId) || pick(rng, civSectors) : pick(rng, civSectors);
      const cx = sec.x + 34 + rng() * Math.max(16, sec.w - 68);
      const cy = sec.y + 34 + rng() * Math.max(16, sec.h - 68);
      const pos = nudgeClear(cx, cy, 14, walls, props, sec);
      civilians.push({
        id: `f${floor}_civ_${c + 1}`,
        x: pos.x,
        y: pos.y,
        angle: rng() * Math.PI * 2,
        shirt: civShirts[c % civShirts.length],
        sectorId: sec.id,
        alive: true,
        hit: false,
        cowerPhase: rng() * Math.PI * 2,
      });
    }

    // 3. Hostage Standoffs ("standoff") on Floor 4+: captor uses a civilian as cover with slow hesitation & exposed headshot/flank counterplay
    if (floor >= 4) {
      const standoffQuota = floor >= 8 ? 2 : 1;
      const standoffCands = enemies.filter((e) => {
        if (e.isRoamer || e.heavy || e.archetype !== 'guard') return false;
        const sec = sectors.find((s) => s.id === e.sectorId);
        if (!sec) return false;
        return (
          (sec.archetype === 'OFFICE' || sec.archetype === 'BREAKROOM' || sec.archetype === 'STORAGE') &&
          sec.id !== emptyRoomId &&
          sec.w >= 140 &&
          sec.h >= 120
        );
      });
      const usedSecIds = new Set();
      let spawnedStandoffs = 0;
      for (let i = 0; i < standoffCands.length && spawnedStandoffs < standoffQuota; i++) {
        const cap = standoffCands[i];
        if (usedSecIds.has(cap.sectorId)) continue;
        const sec = sectors.find((s) => s.id === cap.sectorId);
        if (!sec) continue;
        // Center captor slightly away from walls so player has room to flank/lean around the standoff
        const pullX = cap.x * 0.7 + (sec.x + sec.w * 0.5) * 0.3;
        const pullY = cap.y * 0.7 + (sec.y + sec.h * 0.5) * 0.3;
        const safeCap = nudgeClear(pullX, pullY, 22, walls, props, sec);
        cap.x = safeCap.x;
        cap.y = safeCap.y;
        cap.archetype = 'standoff';
        cap.holdingHostage = true;
        cap.armor = 0;
        cap.hp = 95;
        cap.maxHp = 95;
        cap.weapon = 'usp45';
        cap.accent = '#8a3434';

        // Pair with a non-empty-room civilian if available, otherwise spawn a bound hostage
        let shieldCiv = civilians.find((c) => !c.isShieldHostage && c.sectorId !== emptyRoomId);
        if (!shieldCiv) {
          shieldCiv = {
            id: `f${floor}_civ_standoff_${spawnedStandoffs + 1}`,
            x: cap.x,
            y: cap.y,
            angle: cap.angle,
            shirt: civShirts[spawnedStandoffs % civShirts.length],
            sectorId: cap.sectorId,
            alive: true,
            hit: false,
            cowerPhase: rng() * Math.PI * 2,
          };
          civilians.push(shieldCiv);
        }
        const geom = SC.Tactics
          ? SC.Tactics.computeStandoffGeometry(cap)
          : { hostageX: cap.x + Math.cos(cap.angle) * 14, hostageY: cap.y + Math.sin(cap.angle) * 14 };
        shieldCiv.x = geom.hostageX;
        shieldCiv.y = geom.hostageY;
        shieldCiv.angle = cap.angle;
        shieldCiv.sectorId = cap.sectorId;
        shieldCiv.isShieldHostage = true;
        shieldCiv.captorId = cap.id;
        cap.hostageId = shieldCiv.id;

        usedSecIds.add(cap.sectorId);
        spawnedStandoffs++;
      }
    }

    return {
      mode: 'sweep',
      floorNumber: floor,
      layoutName,
      modifier,
      difficulty: finalDiff,
      width: W,
      height: H,
      sectors,
      walls,
      wallSegments,
      doors,
      doorSpecs,
      props,
      crates,
      enemies,
      civilians,
      spawn: { x: spawnPos.x, y: spawnPos.y, angle: spawnAngle },
      exitZone: stairSec.stairZone || { x: stairSec.x + 24, y: stairSec.y + 24, w: 68, h: 60 },
      stairwellSector: stairSec,
      stairwellUnlocked: enemies.length === 0,
      roamerCount: effectiveRoamerCount,
      emptyRoomId,
    };
  }

  SC.Levels = {
    WALL_T,
    DOOR_W,
    DOOR_CLEARANCE,
    getFloorDifficulty,
    buildSpeedrunLevel,
    buildSweepFloor,
    isSpawnPointClear,
    distPointToRect,
  };
})(typeof window !== 'undefined' ? window : globalThis);
