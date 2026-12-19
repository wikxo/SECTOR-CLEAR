(function (global) {
  'use strict';

  const SC = (global.SectorClear = global.SectorClear || {});

  /* ==========================================================================
     DAILY TOWER — DETERMINISTIC SEEDED 5-STORY CHALLENGE
     ========================================================================== */
  const TOWER_FLOORS = 5;

  const CODENAME_ADJ = [
    'IRON', 'ASHEN', 'SLATE', 'COLD', 'BLACK', 'GREY', 'HOLLOW', 'STILL',
    'SILENT', 'GLASS', 'COPPER', 'NIGHT', 'PALE', 'SHARP', 'DRIFT', 'STONE',
  ];

  const CODENAME_NOUN = [
    'VEIL', 'WIRE', 'BREACH', 'KEY', 'CORRIDOR', 'VAULT', 'LATCH', 'FRAME',
    'SPIRE', 'WELL', 'SHUTTER', 'BEAM', 'WATCH', 'STAIR', 'LOCK', 'GRID',
  ];

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /**
   * Returns a stable YYYY-MM-DD key from a Date, timestamp, or existing YYYY-MM-DD string.
   */
  function getDateKey(dateInput) {
    if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
      return dateInput.trim();
    }
    const d = dateInput instanceof Date ? dateInput : dateInput != null ? new Date(dateInput) : new Date();
    if (Number.isNaN(d.getTime())) {
      const now = new Date();
      return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    }
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  /**
   * Deterministic FNV-1a + Murmur-style avalanche hash for (dateKey, floorNumber).
   * Identical dateKey + floorNumber always yields the exact same uint32 seed.
   */
  function hashDailySeed(dateKey, floorNumber) {
    const key = getDateKey(dateKey);
    const fl = Math.max(0, Math.floor(Number(floorNumber) || 0));
    const str = `SECTOR-CLEAR-DAILY|${key}|F${fl}`;
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    // Avalanche mix
    h ^= h >>> 16;
    h = Math.imul(h, 2246822507) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 3266489909) >>> 0;
    h ^= h >>> 16;
    return (h >>> 0) || 1;
  }

  function getDailyCodename(dateKey) {
    const key = getDateKey(dateKey);
    const seed = hashDailySeed(key, 0);
    const adj = CODENAME_ADJ[seed % CODENAME_ADJ.length];
    const noun = CODENAME_NOUN[(seed >>> 8) % CODENAME_NOUN.length];
    const code = (seed & 0xffffff).toString(16).toUpperCase().padStart(6, '0');
    return {
      dateKey: key,
      codename: `OP ${adj} ${noun}`,
      seedCode: code,
      seed,
    };
  }

  /**
   * Builds a deterministic Daily Tower floor using the same architectural pipeline as Sweep Mode.
   */
  function buildDailyFloor(dateKey, floorNumber) {
    const key = getDateKey(dateKey);
    const fl = Math.max(1, Math.min(TOWER_FLOORS, Math.floor(Number(floorNumber) || 1)));
    const seed = hashDailySeed(key, fl);
    const level = SC.Levels.buildSweepFloor(fl, seed);
    level.isDaily = true;
    level.dailyDateKey = key;
    level.dailySeed = seed;
    level.dailyTotalFloors = TOWER_FLOORS;
    return level;
  }

  /**
   * Precomputes the full 5-story Daily Tower architectural manifest for the briefing screen.
   */
  function buildDailyTowerManifest(dateKey, floorCount) {
    const key = getDateKey(dateKey);
    const count = Math.max(1, Math.min(TOWER_FLOORS, Math.floor(Number(floorCount) || TOWER_FLOORS)));
    const info = getDailyCodename(key);
    const floors = [];

    for (let f = 1; f <= count; f++) {
      const lvl = buildDailyFloor(key, f);
      const specialists = [];
      if (lvl.enemies.some((e) => e.archetype === 'sweeper')) specialists.push('SWEEPER');
      if (lvl.enemies.some((e) => e.archetype === 'flanker')) specialists.push('FLANKER');
      if (lvl.enemies.some((e) => e.archetype === 'standoff')) specialists.push('STANDOFF');
      floors.push({
        floorNumber: f,
        seed: lvl.dailySeed,
        layoutName: lvl.layoutName,
        modifier: lvl.modifier || null,
        sectorCount: lvl.sectors.length,
        enemyCount: lvl.enemies.length,
        civCount: lvl.civilians.length,
        tier: lvl.difficulty.tier,
        color: lvl.difficulty.color,
        pips: lvl.difficulty.pips,
        scMult: lvl.difficulty.scMult,
        specialists,
      });
    }

    return {
      dateKey: key,
      codename: info.codename,
      seedCode: info.seedCode,
      totalFloors: count,
      floors,
    };
  }

  const RATING_ORDER = { S: 5, A: 4, B: 3, C: 2, D: 1 };

  /**
   * Records a finished Daily Tower attempt into save.daily.records[dateKey].
   * Returns { record, isFirstClear, isNewBest }.
   */
  function recordDailyAttempt(save, dateKey, summary) {
    const key = getDateKey(dateKey);
    if (!save.daily || typeof save.daily !== 'object') {
      save.daily = { records: {}, lastDateKey: null };
    }
    if (!save.daily.records || typeof save.daily.records !== 'object') {
      save.daily.records = {};
    }

    const prev = save.daily.records[key] || {
      dateKey: key,
      attempts: 0,
      completed: false,
      bestFloors: 0,
      bestTime: null,
      bestRating: null,
      bestSc: 0,
      weapon: null,
    };

    const floorsCleared = Math.max(0, Math.floor(Number(summary.floorsCleared) || 0));
    const completed = !!summary.completed;
    const totalTime = Number((Number(summary.totalTime) || 0).toFixed(2));
    const rating = summary.rating || 'C';
    const netSc = Math.floor(Number(summary.netSc) || 0);
    const weapon = summary.weapon || 'MP9-S';

    const wasCompleted = !!prev.completed;
    const isFirstClear = completed && !wasCompleted;

    prev.attempts += 1;

    let isNewBest = false;
    if (completed && !wasCompleted) {
      isNewBest = true;
    } else if (completed && wasCompleted) {
      if (prev.bestTime === null || totalTime < prev.bestTime) {
        isNewBest = true;
      }
    } else if (!wasCompleted && floorsCleared > prev.bestFloors) {
      isNewBest = true;
    } else if (!wasCompleted && floorsCleared === prev.bestFloors && prev.attempts === 1) {
      isNewBest = true;
    }

    if (completed) {
      prev.completed = true;
      prev.bestFloors = TOWER_FLOORS;
      if (!wasCompleted || prev.bestTime === null || totalTime < prev.bestTime) {
        prev.bestTime = totalTime;
        prev.weapon = weapon;
      }
    } else if (!prev.completed && floorsCleared >= prev.bestFloors) {
      if (floorsCleared > prev.bestFloors || prev.bestTime === null || totalTime < prev.bestTime) {
        prev.bestFloors = floorsCleared;
        prev.bestTime = totalTime;
        prev.weapon = weapon;
      }
    }

    if (!prev.bestRating || (RATING_ORDER[rating] || 0) > (RATING_ORDER[prev.bestRating] || 0)) {
      prev.bestRating = rating;
    }
    if (netSc > prev.bestSc) {
      prev.bestSc = netSc;
    }
    if (!prev.weapon) prev.weapon = weapon;

    save.daily.records[key] = prev;
    save.daily.lastDateKey = key;

    // Keep only the most recent 21 daily records so localStorage stays compact
    const keys = Object.keys(save.daily.records).sort();
    while (keys.length > 21) {
      const oldest = keys.shift();
      delete save.daily.records[oldest];
    }

    return { record: prev, isFirstClear, isNewBest };
  }

  /* ==========================================================================
     TACTICAL AFTER-ACTION BLUEPRINT — RECORDING, GRADING & RENDERING
     ========================================================================== */
  function createFloorRecord(level, meta) {
    const m = meta || {};
    const floorNumber = m.floorNumber != null ? m.floorNumber : level.floorNumber || 1;
    const isSpeedrun = m.mode === 'speedrun' || level.mode === 'speedrun';
    return {
      floorNumber,
      label: isSpeedrun ? 'KILLHOUSE' : `F${floorNumber}`,
      title: isSpeedrun ? 'KILLHOUSE' : `FLOOR ${pad2(floorNumber)}`,
      mode: m.mode || level.mode || 'sweep',
      isDaily: !!(m.isDaily || level.isDaily),
      dailyDateKey: m.dailyDateKey || level.dailyDateKey || null,
      layoutName: level.layoutName || (isSpeedrun ? 'FIXED KILLHOUSE' : 'SECTOR FLOOR'),
      modifier: level.modifier || null,
      width: level.width,
      height: level.height,
      spawn: level.spawn ? { x: Math.round(level.spawn.x), y: Math.round(level.spawn.y) } : { x: 60, y: 60 },
      exitZone: level.exitZone
        ? {
            x: Math.round(level.exitZone.x),
            y: Math.round(level.exitZone.y),
            w: Math.round(level.exitZone.w),
            h: Math.round(level.exitZone.h),
          }
        : null,
      sectors: (level.sectors || []).map((s) => ({
        id: s.id,
        archetype: s.archetype,
        x: Math.round(s.x),
        y: Math.round(s.y),
        w: Math.round(s.w),
        h: Math.round(s.h),
        cleared: !!s.cleared,
      })),
      walls: (level.walls || []).map((w) => ({
        x: Math.round(w.x),
        y: Math.round(w.y),
        w: Math.round(w.w),
        h: Math.round(w.h),
        material: w.material || 'concrete',
      })),
      doors: (level.doors || []).map((d) => ({
        id: d.id,
        cx: Math.round(d.cx),
        cy: Math.round(d.cy),
        width: d.width || 48,
        orientation: d.orientation,
        isOpen: !!d.isOpen,
        breached: !!d.breached,
        lockedStairwell: !!d.lockedStairwell,
        breachOnly: !!d.breachOnly,
      })),
      totalEnemies: (level.enemies || []).length,
      totalCivilians: (level.civilians || []).length,
      path: [],
      events: [],
      duration: 0,
      shotsFired: 0,
      shotsHit: 0,
      kills: 0,
      headshots: 0,
      breaches: 0,
      civHits: 0,
      cleared: false,
      kia: false,
    };
  }

  function samplePathPoint(rec, x, y, t, force) {
    if (!rec || !Array.isArray(rec.path)) return false;
    const rx = Math.round(x);
    const ry = Math.round(y);
    const rt = Number(Math.max(0, Number(t) || 0).toFixed(2));
    const len = rec.path.length;
    if (len === 0 || force) {
      if (len > 0 && rec.path[len - 1].x === rx && rec.path[len - 1].y === ry && !force) return false;
      rec.path.push({ x: rx, y: ry, t: rt });
      return true;
    }
    const last = rec.path[len - 1];
    const dist = Math.hypot(rx - last.x, ry - last.y);
    const dt = rt - last.t;
    if (dist >= 14 || (dt >= 0.5 && dist >= 4)) {
      rec.path.push({ x: rx, y: ry, t: rt });
      return true;
    }
    return false;
  }

  function recordEvent(rec, evt) {
    if (!rec || !Array.isArray(rec.events) || !evt) return null;
    const entry = {
      type: evt.type || 'event',
      x: Math.round(evt.x || 0),
      y: Math.round(evt.y || 0),
      t: Number(Math.max(0, Number(evt.t) || 0).toFixed(2)),
    };
    if (evt.px != null && evt.py != null) {
      entry.px = Math.round(evt.px);
      entry.py = Math.round(evt.py);
    }
    if (evt.sx != null && evt.sy != null) {
      entry.sx = Math.round(evt.sx);
      entry.sy = Math.round(evt.sy);
    }
    if (evt.headshot) entry.headshot = true;
    if (evt.viaWallBang) entry.viaWallBang = true;
    if (evt.archetype) entry.archetype = evt.archetype;
    if (evt.weapon) entry.weapon = evt.weapon;
    if (evt.fatal) entry.fatal = true;
    rec.events.push(entry);

    if (entry.type === 'kill') {
      rec.kills += 1;
      if (entry.headshot) rec.headshots += 1;
    } else if (entry.type === 'breach') {
      rec.breaches += 1;
    } else if (entry.type === 'civ_hit') {
      rec.civHits += 1;
    } else if (entry.type === 'kia') {
      rec.kia = true;
    }
    return entry;
  }

  function finalizeFloorRecord(rec, level, opts) {
    if (!rec) return rec;
    const o = opts || {};
    if (o.duration != null) {
      rec.duration = Number(Math.max(0, Number(o.duration) || 0).toFixed(2));
    }
    if (o.playerX != null && o.playerY != null) {
      samplePathPoint(rec, o.playerX, o.playerY, rec.duration, true);
    }
    if (level && Array.isArray(level.sectors)) {
      const secMap = new Map(level.sectors.map((s) => [s.id, s]));
      for (const s of rec.sectors) {
        const live = secMap.get(s.id);
        if (live) s.cleared = !!live.cleared;
      }
    }
    if (level && Array.isArray(level.doors)) {
      const doorMap = new Map(level.doors.map((d) => [d.id, d]));
      for (const d of rec.doors) {
        const live = doorMap.get(d.id);
        if (live) {
          d.isOpen = !!live.isOpen;
          d.breached = !!live.breached;
        }
      }
    }
    if (level && Array.isArray(level.enemies)) {
      const remaining = level.enemies.filter((e) => e.alive).length;
      rec.cleared = remaining === 0;
    }
    if (o.kia) rec.kia = true;
    return rec;
  }

  function filterRecordByTime(rec, maxTime) {
    if (!rec) return { path: [], events: [] };
    const limit = maxTime == null ? Infinity : Number(maxTime);
    const path = [];
    for (let i = 0; i < rec.path.length; i++) {
      const pt = rec.path[i];
      if (pt.t <= limit) {
        path.push(pt);
      } else {
        // Interpolate the leading tip between previous and next sample for smooth scrubbing
        if (i > 0 && limit > rec.path[i - 1].t) {
          const prev = rec.path[i - 1];
          const span = Math.max(0.001, pt.t - prev.t);
          const u = Math.max(0, Math.min(1, (limit - prev.t) / span));
          path.push({
            x: prev.x + (pt.x - prev.x) * u,
            y: prev.y + (pt.y - prev.y) * u,
            t: limit,
          });
        }
        break;
      }
    }
    const events = rec.events.filter((ev) => ev.t <= limit);
    return { path, events };
  }

  /**
   * Computes an aspect-preserving world -> blueprint canvas fit transform.
   */
  function computeBlueprintTransform(rec, canvasW, canvasH, pad) {
    const p = pad != null ? pad : 26;
    const footerH = 26;
    const availW = Math.max(40, canvasW - p * 2);
    const availH = Math.max(40, canvasH - p * 2 - footerH);
    const worldW = Math.max(1, (rec && rec.width) || 900);
    const worldH = Math.max(1, (rec && rec.height) || 640);
    const scale = Math.min(availW / worldW, availH / worldH);
    const drawW = worldW * scale;
    const drawH = worldH * scale;
    const offsetX = Math.round((canvasW - drawW) * 0.5);
    const offsetY = Math.round((canvasH - footerH - drawH) * 0.5);
    return { scale, offsetX, offsetY, drawW, drawH };
  }

  /**
   * Computes a transparent tactical debrief rating (S / A / B / C / D) from real run metrics.
   */
  function computeTacticalRating(summary) {
    const s = summary || {};
    const shotsFired = Math.max(0, Number(s.shotsFired) || 0);
    const shotsHit = Math.max(0, Number(s.shotsHit) || 0);
    const accuracy = shotsFired > 0 ? Math.min(1, shotsHit / shotsFired) : 1;
    const kills = Math.max(0, Number(s.kills) || 0);
    const headshots = Math.max(0, Number(s.headshots) || 0);
    const hsRatio = kills > 0 ? Math.min(1, headshots / kills) : 0;
    const civHits = Math.max(0, Number(s.civHits) || 0);
    const outcome = s.outcome || 'kia'; // 'daily_clear' | 'extracted' | 'speedrun' | 'kia' | 'compromised'
    const floorsCleared = Math.max(0, Number(s.floorsCleared) || 0);
    const missedHostiles = Math.max(0, Number(s.missedHostiles) || 0);

    let score = 48;
    // Outcome base
    if (outcome === 'daily_clear') score += 28;
    else if (outcome === 'speedrun') score += missedHostiles === 0 ? 26 : Math.max(4, 22 - missedHostiles * 7);
    else if (outcome === 'extracted') score += Math.min(24, 10 + floorsCleared * 4);
    else if (outcome === 'kia') score += Math.min(14, floorsCleared * 4);
    else if (outcome === 'compromised') score -= 24;

    // Precision & tactical execution
    score += Math.round(accuracy * 22);
    score += Math.round(hsRatio * 10);
    score += Math.min(6, (Number(s.cleanBreaches) || 0) * 2);

    // Hard penalty for civilian harm
    score -= civHits * 25;
    score = Math.max(0, Math.min(100, Math.round(score)));

    let grade = 'D';
    let label = 'COMPROMISED';
    let color = '#d93838';
    if (civHits === 0 && score >= 88) {
      grade = 'S';
      label = 'TEXTBOOK';
      color = '#c9a24b';
    } else if (score >= 76) {
      grade = 'A';
      label = 'SHARP';
      color = '#6ba85a';
    } else if (score >= 60) {
      grade = 'B';
      label = 'SOLID';
      color = '#8a9a6b';
    } else if (score >= 42) {
      grade = 'C';
      label = 'ROUGH';
      color = '#c9844b';
    }

    return {
      grade,
      label,
      color,
      score,
      accuracyPct: Math.round(accuracy * 100),
      headshotPct: Math.round(hsRatio * 100),
    };
  }

  /**
   * Renders an architectural tactical After-Action Blueprint onto a 2D canvas.
   */
  function renderBlueprint(ctx, rec, options) {
    if (!ctx) return;
    const opts = options || {};
    const W = opts.width || ctx.canvas.width;
    const H = opts.height || ctx.canvas.height;
    const dpr = opts.dpr || 1;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Blueprint dark slate paper background
    ctx.fillStyle = '#081018';
    ctx.fillRect(0, 0, W, H);

    // Subtle 24px engineering grid
    ctx.strokeStyle = 'rgba(116, 152, 188, 0.075)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = 24; gx < W; gx += 24) {
      ctx.moveTo(gx + 0.5, 0);
      ctx.lineTo(gx + 0.5, H);
    }
    for (let gy = 24; gy < H; gy += 24) {
      ctx.moveTo(0, gy + 0.5);
      ctx.lineTo(W, gy + 0.5);
    }
    ctx.stroke();

    if (!rec) {
      ctx.fillStyle = '#64768a';
      ctx.font = '600 12px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('NO BLUEPRINT DATA RECORDED', W * 0.5, H * 0.5);
      ctx.restore();
      return;
    }

    const tf = computeBlueprintTransform(rec, W, H, 28);
    const tx = (wx) => tf.offsetX + wx * tf.scale;
    const ty = (wy) => tf.offsetY + wy * tf.scale;

    const showPath = opts.showPath !== false;
    const showShots = opts.showShots !== false;
    const showEvents = opts.showEvents !== false;
    const maxTime = opts.maxTime != null ? opts.maxTime : null;
    const filtered = maxTime != null ? filterRecordByTime(rec, maxTime) : { path: rec.path, events: rec.events };

    // 2. Sector floor fills & blueprint room identifiers
    for (const sec of rec.sectors) {
      const sx = tx(sec.x);
      const sy = ty(sec.y);
      const sw = sec.w * tf.scale;
      const sh = sec.h * tf.scale;

      if (sec.archetype === 'STAIRWELL') {
        ctx.fillStyle = 'rgba(201, 162, 75, 0.10)';
      } else if (sec.archetype === 'LOBBY') {
        ctx.fillStyle = 'rgba(138, 154, 107, 0.09)';
      } else if (sec.cleared) {
        ctx.fillStyle = 'rgba(107, 168, 90, 0.11)';
      } else {
        ctx.fillStyle = 'rgba(120, 155, 195, 0.055)';
      }
      ctx.fillRect(sx, sy, sw, sh);

      ctx.strokeStyle = 'rgba(125, 160, 195, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);

      // Room label
      if (sw >= 36 && sh >= 26) {
        ctx.fillStyle = sec.archetype === 'STAIRWELL'
          ? 'rgba(201, 162, 75, 0.72)'
          : sec.cleared
          ? 'rgba(146, 196, 134, 0.58)'
          : 'rgba(148, 175, 204, 0.48)';
        ctx.font = '600 9px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tag = sec.archetype === 'STAIRWELL' ? 'EXIT' : sec.archetype === 'LOBBY' ? 'ENTRY' : sec.id;
        ctx.fillText(tag, sx + sw * 0.5, sy + sh * 0.5);
      }
    }

    // 3. Structural walls (concrete vs drywall)
    for (const w of rec.walls) {
      ctx.fillStyle = w.material === 'drywall' ? '#3d5268' : '#6c859e';
      ctx.fillRect(
        tx(w.x),
        ty(w.y),
        Math.max(1.5, w.w * tf.scale),
        Math.max(1.5, w.h * tf.scale)
      );
    }

    // 4. Doors (closed, opened, breached, stairwell)
    for (const d of rec.doors) {
      const dx = tx(d.cx);
      const dy = ty(d.cy);
      const half = Math.max(4, d.width * 0.5 * tf.scale);
      ctx.save();
      ctx.strokeStyle = d.breached
        ? '#5ec2d6'
        : d.lockedStairwell
        ? '#c9a24b'
        : d.isOpen
        ? 'rgba(148, 175, 204, 0.45)'
        : '#a6bdd4';
      ctx.lineWidth = d.breached ? 2 : 1.5;
      if (d.isOpen) ctx.setLineDash([3, 2]);
      ctx.beginPath();
      if (d.orientation === 'V') {
        ctx.moveTo(dx, dy - half);
        ctx.lineTo(dx, dy + half);
      } else {
        ctx.moveTo(dx - half, dy);
        ctx.lineTo(dx + half, dy);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 5. Shot Vectors Layer (Kill shots + Fatal incoming line)
    if (showShots) {
      for (const ev of filtered.events) {
        if (ev.type === 'kill' && ev.px != null && ev.py != null) {
          ctx.save();
          ctx.strokeStyle = ev.headshot ? 'rgba(201, 162, 75, 0.72)' : 'rgba(138, 154, 107, 0.55)';
          ctx.lineWidth = ev.headshot ? 1.5 : 1.1;
          if (ev.viaWallBang) ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(tx(ev.px), ty(ev.py));
          ctx.lineTo(tx(ev.x), ty(ev.y));
          ctx.stroke();
          ctx.restore();
        } else if ((ev.type === 'kia' || ev.type === 'damage') && ev.sx != null && ev.sy != null) {
          ctx.save();
          ctx.strokeStyle = ev.type === 'kia' ? 'rgba(239, 68, 68, 0.92)' : 'rgba(217, 152, 56, 0.52)';
          ctx.lineWidth = ev.type === 'kia' ? 2 : 1.1;
          if (ev.type !== 'kia') ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(tx(ev.sx), ty(ev.sy));
          ctx.lineTo(tx(ev.x), ty(ev.y));
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 6. Player Tactical Route Polyline
    if (showPath && filtered.path.length > 0) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (filtered.path.length > 1) {
        // Soft blueprint glow underlay
        ctx.strokeStyle = 'rgba(138, 154, 107, 0.24)';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(tx(filtered.path[0].x), ty(filtered.path[0].y));
        for (let i = 1; i < filtered.path.length; i++) {
          ctx.lineTo(tx(filtered.path[i].x), ty(filtered.path[i].y));
        }
        ctx.stroke();

        // Crisp tactical dashed track
        ctx.strokeStyle = '#c9d9a4';
        ctx.lineWidth = 1.65;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(tx(filtered.path[0].x), ty(filtered.path[0].y));
        for (let i = 1; i < filtered.path.length; i++) {
          ctx.lineTo(tx(filtered.path[i].x), ty(filtered.path[i].y));
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Periodic direction chevrons along the path
        let accum = 0;
        for (let i = 1; i < filtered.path.length; i++) {
          const ax = tx(filtered.path[i - 1].x);
          const ay = ty(filtered.path[i - 1].y);
          const bx = tx(filtered.path[i].x);
          const by = ty(filtered.path[i].y);
          const segLen = Math.hypot(bx - ax, by - ay);
          accum += segLen;
          if (accum >= 68 && segLen > 2) {
            accum = 0;
            const ang = Math.atan2(by - ay, bx - ax);
            const mx = (ax + bx) * 0.5;
            const my = (ay + by) * 0.5;
            ctx.strokeStyle = '#e5f0cb';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(mx - Math.cos(ang - 0.6) * 5, my - Math.sin(ang - 0.6) * 5);
            ctx.lineTo(mx, my);
            ctx.lineTo(mx - Math.cos(ang + 0.6) * 5, my - Math.sin(ang + 0.6) * 5);
            ctx.stroke();
          }
        }
      }

      // Start marker
      const startPt = filtered.path[0];
      ctx.fillStyle = '#8a9a6b';
      ctx.strokeStyle = '#081018';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(tx(startPt.x), ty(startPt.y), 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Current end / scrub head marker
      const endPt = filtered.path[filtered.path.length - 1];
      ctx.fillStyle = rec.kia && maxTime == null ? '#ef4444' : '#f0f4f8';
      ctx.beginPath();
      ctx.arc(tx(endPt.x), ty(endPt.y), 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 7. Tactical Event Markers (Breaches, Kills, Headshots, Civ Hits, KIA)
    if (showEvents) {
      for (const ev of filtered.events) {
        const ex = tx(ev.x);
        const ey = ty(ev.y);
        ctx.save();
        if (ev.type === 'breach') {
          ctx.strokeStyle = '#5ec2d6';
          ctx.fillStyle = 'rgba(94, 194, 214, 0.25)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(ex, ey - 5);
          ctx.lineTo(ex + 5, ey);
          ctx.lineTo(ex, ey + 5);
          ctx.lineTo(ex - 5, ey);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (ev.type === 'kill') {
          ctx.strokeStyle = ev.headshot ? '#e6bc5a' : '#8fd17a';
          ctx.lineWidth = ev.headshot ? 2 : 1.5;
          const r = ev.headshot ? 4.5 : 3.5;
          ctx.beginPath();
          ctx.moveTo(ex - r, ey - r);
          ctx.lineTo(ex + r, ey + r);
          ctx.moveTo(ex + r, ey - r);
          ctx.lineTo(ex - r, ey + r);
          ctx.stroke();
          if (ev.headshot) {
            ctx.beginPath();
            ctx.arc(ex, ey, 6.5, 0, Math.PI * 2);
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        } else if (ev.type === 'civ_hit') {
          ctx.strokeStyle = '#ef4444';
          ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(ex, ey - 5.5);
          ctx.lineTo(ex + 5, ey + 4.5);
          ctx.lineTo(ex - 5, ey + 4.5);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (ev.type === 'kia') {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(ex, ey, 7.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(ex - 4, ey - 4);
          ctx.lineTo(ex + 4, ey + 4);
          ctx.moveTo(ex + 4, ey - 4);
          ctx.lineTo(ex - 4, ey + 4);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 8. Blueprint architectural footer strip inside canvas
    ctx.fillStyle = 'rgba(6, 11, 18, 0.88)';
    ctx.fillRect(0, H - 24, W, 24);
    ctx.strokeStyle = 'rgba(116, 152, 188, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, H - 24.5);
    ctx.lineTo(W, H - 24.5);
    ctx.stroke();

    const acc = rec.shotsFired > 0 ? Math.round((rec.shotsHit / rec.shotsFired) * 100) : 100;
    const modTag = rec.modifier ? ` · ${rec.modifier}` : '';
    const leftStamp = `${rec.title} · ${rec.layoutName}${modTag}`;
    const rightStamp = `${rec.kills}/${rec.totalEnemies} KILLS · ${acc}% ACC · ${rec.duration.toFixed(1)}S`;

    ctx.font = '600 10px ui-monospace, Consolas, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#8fa6bd';
    ctx.textAlign = 'left';
    ctx.fillText(leftStamp, 10, H - 12);
    ctx.fillStyle = '#c6d6e6';
    ctx.textAlign = 'right';
    ctx.fillText(rightStamp, W - 10, H - 12);

    ctx.restore();
  }

  SC.Daily = {
    TOWER_FLOORS,
    getDateKey,
    hashDailySeed,
    getDailyCodename,
    buildDailyFloor,
    buildDailyTowerManifest,
    recordDailyAttempt,
  };

  SC.AAR = {
    createFloorRecord,
    samplePathPoint,
    recordEvent,
    finalizeFloorRecord,
    filterRecordByTime,
    computeBlueprintTransform,
    computeTacticalRating,
    renderBlueprint,
  };
})(typeof window !== 'undefined' ? window : globalThis);
