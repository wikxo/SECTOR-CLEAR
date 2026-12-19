/* ==========================================================================
   SECTOR CLEAR — lighting.js
   Strict 2D raycasted flashlight visibility polygon, permanent Hardcore mask,
   interior closed-room light bounce (strictly body-centered, never Q/E peek),
   muzzle flashes, enemy flashes, laser raycasting, and drifting dust motes.
   ========================================================================== */
(function (root) {
  'use strict';

  const SC = (root.SectorClear = root.SectorClear || {});
  const TWO_PI = Math.PI * 2;

  function normalizeAngle(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a < -Math.PI) a += TWO_PI;
    return a;
  }

  /**
   * Ray vs segment intersection.
   * Ray: (ox, oy) + t * (dx, dy), t in [0, maxDist]
   * Segment: (ax, ay) -> (bx, by)
   * Returns t or null.
   */
  function raySegmentIntersect(ox, oy, dx, dy, ax, ay, bx, by, maxDist) {
    const sx = bx - ax;
    const sy = by - ay;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-8) return null;

    const qpx = ax - ox;
    const qpy = ay - oy;
    const t = (qpx * sy - qpy * sx) / denom;
    if (t < 0 || t > maxDist) return null;

    const u = (qpx * dy - qpy * dx) / denom;
    if (u < -1e-5 || u > 1 + 1e-5) return null;

    return t;
  }

  /**
   * Casts a single ray against opaque segments and returns closest hit.
   */
  function castRay(ox, oy, angle, maxDist, segments) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let bestT = maxDist;
    let hitSeg = null;

    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const t = raySegmentIntersect(ox, oy, dx, dy, s.x1, s.y1, s.x2, s.y2, bestT);
      if (t !== null && t < bestT) {
        bestT = t;
        hitSeg = s;
      }
    }

    return {
      x: ox + dx * bestT,
      y: oy + dy * bestT,
      dist: bestT,
      hit: hitSeg !== null,
      segment: hitSeg,
    };
  }

  /**
   * Checks unobstructed line-of-sight between two world points.
   */
  function hasLineOfSight(x1, y1, x2, y2, segments) {
    const vx = x2 - x1;
    const vy = y2 - y1;
    const dist = Math.hypot(vx, vy);
    if (dist < 1e-4) return true;
    const dx = vx / dist;
    const dy = vy / dist;
    const maxT = dist - 1.5;

    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const t = raySegmentIntersect(x1, y1, dx, dy, s.x1, s.y1, s.x2, s.y2, maxT);
      if (t !== null && t > 1.0 && t < maxT) {
        return false;
      }
    }
    return true;
  }

  /**
   * Builds a razor-sharp 2D raycasted visibility polygon inside a directional cone.
   * Returns array of points [{x, y}] starting at origin, fanning from -halfFov to +halfFov.
   */
  function computeConePolygon(ox, oy, aimAngle, halfFov, maxRange, segments) {
    const eps = 0.00018;
    const relAngles = [];
    const maxRangeSq = (maxRange + 48) * (maxRange + 48);

    // Cone boundary rays + smooth outer arc samples
    const arcSteps = 28;
    for (let i = 0; i <= arcSteps; i++) {
      relAngles.push(-halfFov + (i / arcSteps) * (halfFov * 2));
    }

    // Collect relevant segment endpoints inside the cone + epsilon offsets
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      // Quick bounding cull
      const d1x = s.x1 - ox;
      const d1y = s.y1 - oy;
      const d2x = s.x2 - ox;
      const d2y = s.y2 - oy;
      if (
        d1x * d1x + d1y * d1y > maxRangeSq &&
        d2x * d2x + d2y * d2y > maxRangeSq &&
        Math.abs((d1x + d2x) * 0.5) > maxRange + 80 &&
        Math.abs((d1y + d2y) * 0.5) > maxRange + 80
      ) {
        continue;
      }

      const a1 = normalizeAngle(Math.atan2(d1y, d1x) - aimAngle);
      if (a1 >= -halfFov && a1 <= halfFov) {
        relAngles.push(a1);
        if (a1 - eps >= -halfFov) relAngles.push(a1 - eps);
        if (a1 + eps <= halfFov) relAngles.push(a1 + eps);
      }

      const a2 = normalizeAngle(Math.atan2(d2y, d2x) - aimAngle);
      if (a2 >= -halfFov && a2 <= halfFov) {
        relAngles.push(a2);
        if (a2 - eps >= -halfFov) relAngles.push(a2 - eps);
        if (a2 + eps <= halfFov) relAngles.push(a2 + eps);
      }
    }

    relAngles.sort(function (a, b) {
      return a - b;
    });

    // Deduplicate near-identical angles
    const unique = [];
    for (let i = 0; i < relAngles.length; i++) {
      if (i === 0 || relAngles[i] - relAngles[i - 1] > 0.00005) {
        unique.push(relAngles[i]);
      }
    }

    const poly = [{ x: ox, y: oy }];
    for (let i = 0; i < unique.length; i++) {
      const worldAngle = aimAngle + unique[i];
      const hit = castRay(ox, oy, worldAngle, maxRange, segments);
      poly.push({ x: hit.x, y: hit.y });
    }
    return poly;
  }

  /**
   * Builds a 360-degree visibility polygon for short-lived muzzle flashes.
   */
  function computeOmniPolygon(ox, oy, radius, segments) {
    const steps = 36;
    const poly = [];
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * TWO_PI;
      const hit = castRay(ox, oy, a, radius, segments);
      poly.push({ x: hit.x, y: hit.y });
    }
    return poly;
  }

  /**
   * Builds an exact 360-degree line-of-sight visibility polygon from (ox, oy)
   * targeting every wall/door segment endpoint so closed doors and walls
   * seal visibility completely with razor-sharp doorway edges.
   */
  function computeVisibilityPolygon(ox, oy, maxRange, segments) {
    const angles = [];
    const baseSteps = 24;
    for (let i = 0; i < baseSteps; i++) {
      angles.push(-Math.PI + (i / baseSteps) * TWO_PI);
    }

    const eps = 0.00035;
    const maxRangeSq = (maxRange + 100) * (maxRange + 100);
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const d1x = s.x1 - ox;
      const d1y = s.y1 - oy;
      const d2x = s.x2 - ox;
      const d2y = s.y2 - oy;
      if (
        d1x * d1x + d1y * d1y > maxRangeSq &&
        d2x * d2x + d2y * d2y > maxRangeSq &&
        Math.abs((d1x + d2x) * 0.5) > maxRange + 100 &&
        Math.abs((d1y + d2y) * 0.5) > maxRange + 100
      ) {
        continue;
      }
      const a1 = Math.atan2(d1y, d1x);
      angles.push(normalizeAngle(a1 - eps), a1, normalizeAngle(a1 + eps));
      const a2 = Math.atan2(d2y, d2x);
      angles.push(normalizeAngle(a2 - eps), a2, normalizeAngle(a2 + eps));
    }

    angles.sort(function (a, b) {
      return a - b;
    });

    const unique = [];
    for (let i = 0; i < angles.length; i++) {
      if (i === 0 || angles[i] - angles[i - 1] > 0.00008) {
        unique.push(angles[i]);
      }
    }

    const poly = [];
    for (let i = 0; i < unique.length; i++) {
      const hit = castRay(ox, oy, unique[i], maxRange, segments);
      poly.push({ x: hit.x, y: hit.y });
    }
    return poly;
  }

  /**
   * CRITICAL HARDCORE INVARIANT:
   * Checks ONLY the player's ACTUAL body center (bodyX, bodyY) — NEVER leaned torso or muzzle.
   * Requires strictly >= insetPx (default 10px) inside a closed room sector's interior rect.
   * Hallways/corridors do not trigger room bounce.
   */
  function findBodyInsideClosedRoom(bodyX, bodyY, sectors, insetPx) {
    const inset = insetPx != null ? insetPx : 10;
    if (!sectors) return null;
    for (let i = 0; i < sectors.length; i++) {
      const sec = sectors[i];
      if (!sec.isClosedRoom) continue;
      if (
        bodyX >= sec.x + inset &&
        bodyX <= sec.x + sec.w - inset &&
        bodyY >= sec.y + inset &&
        bodyY <= sec.y + sec.h - inset
      ) {
        return sec;
      }
    }
    return null;
  }

  /**
   * Finds whichever sector (including hallways/lobbies) contains a point for HUD badges.
   */
  function findSectorAtPoint(x, y, sectors) {
    if (!sectors) return null;
    for (let i = 0; i < sectors.length; i++) {
      const sec = sectors[i];
      if (x >= sec.x && x <= sec.x + sec.w && y >= sec.y && y <= sec.y + sec.h) {
        return sec;
      }
    }
    return null;
  }

  /**
   * Computes current interior room bounce target ceiling based on settings,
   * High-Lumen Core attachment, and Blackout Wing modifier.
   */
  function computeBounceCeiling(settings, weaponStats, floorModifier) {
    const base = SC.Armory ? SC.Armory.getBounceBase(settings && settings.bounceIntensity) : 0.14;
    const attBonus = (weaponStats && weaponStats.bounceBonus) || 0;
    const modPenalty = floorModifier === 'BLACKOUT WING' ? 0.045 : 0;
    return Math.max(0.04, Math.min(0.30, base + attBonus - modPenalty));
  }

  /**
   * Updates smooth bounceAlpha lerp per frame.
   * Enforces: if insideRoom === null OR !flashlightOn => immediately lerps down to 0.
   */
  function updateBounceAlpha(currentAlpha, insideRoom, flashlightOn, ceiling, dt) {
    if (!insideRoom || !flashlightOn) {
      // Rapid decay back to 0 when leaving room or cutting light
      const next = currentAlpha - dt * 2.4;
      return next <= 0.001 ? 0 : next;
    }
    // Smooth ~0.25s rise to ceiling
    const rate = ceiling / 0.25;
    if (currentAlpha < ceiling) {
      return Math.min(ceiling, currentAlpha + rate * dt);
    }
    return Math.max(ceiling, currentAlpha - dt * 0.9);
  }

  /**
   * Point-in-polygon helper (used to check whether entities/prompts are illuminated).
   */
  function pointInPolygon(px, py, poly) {
    if (!poly || poly.length < 3) return false;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x;
      const yi = poly[i].y;
      const xj = poly[j].x;
      const yj = poly[j].y;
      const intersect =
        yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /**
   * Gathers active light-blocking segments from level static walls, tall props,
   * and current hinged door leaf positions.
   */
  function collectOpaqueSegments(level) {
    const segs = [];
    if (!level) return segs;

    // Static structural wall segments
    if (level.wallSegments) {
      for (let i = 0; i < level.wallSegments.length; i++) {
        segs.push(level.wallSegments[i]);
      }
    }

    // Tall light-blocking cover props (pillars, high shelving racks, filing cabinets)
    if (level.props) {
      for (let i = 0; i < level.props.length; i++) {
        const p = level.props[i];
        if (!p.blocksLight) continue;
        const x1 = p.x;
        const y1 = p.y;
        const x2 = p.x + p.w;
        const y2 = p.y + p.h;
        const pMat =
          p.type === 'pillar' || p.type === 'server_rack' || p.type === 'cabinet' || p.type === 'concrete'
            ? 'concrete'
            : 'wood';
        segs.push({ x1, y1, x2, y2: y1, kind: 'prop', material: pMat, propRef: p });
        segs.push({ x1: x2, y1, x2, y2, kind: 'prop', material: pMat, propRef: p });
        segs.push({ x1: x2, y1: y2, x2: x1, y2, kind: 'prop', material: pMat, propRef: p });
        segs.push({ x1, y1: y2, x2: x1, y2: y1, kind: 'prop', material: pMat, propRef: p });
      }
    }

    // Dynamic hinged door leaves (block light along their actual physical blade!)
    if (level.doors) {
      for (let i = 0; i < level.doors.length; i++) {
        const d = level.doors[i];
        if (d.breached && d.openProgress > 0.92) continue;
        const leaf = getDoorLeafSegment(d);
        segs.push(leaf);
      }
    }

    return segs;
  }

  /**
   * Computes current hinge-to-tip segment for a swinging door.
   * Extends slightly into doorframe jambs when closed so zero light rays leak through latch/hinge gaps.
   */
  function getDoorLeafSegment(door) {
    const swingAngle = door.baseAngle + door.currentAngle;
    const cos = Math.cos(swingAngle);
    const sin = Math.sin(swingAngle);
    const isClosed = Math.abs(door.currentAngle || 0) < 0.04;
    const padStart = isClosed ? 2.5 : 1.5;
    const len = isClosed ? Math.max(door.width || door.length, door.length + 2) + 2.5 : door.length;
    return {
      x1: door.hingeX - cos * padStart,
      y1: door.hingeY - sin * padStart,
      x2: door.hingeX + cos * len,
      y2: door.hingeY + sin * len,
      kind: 'door',
      material: door.material || 'wood',
      doorRef: door,
    };
  }

  /**
   * Clamps a desired endpoint (bx, by) along the segment from (ax, ay) against opaqueSegments
   * so the resulting point stays at least `margin` pixels on the origin's side of any wall or closed door.
   */
  function clampPointAlongSegment(ax, ay, bx, by, opaqueSegments, margin) {
    const dx = bx - ax;
    const dy = by - ay;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4 || !opaqueSegments || !opaqueSegments.length) {
      return { x: bx, y: by, blocked: false, dist };
    }
    const pad = margin != null ? margin : 3.5;
    const ang = Math.atan2(dy, dx);
    const hit = castRay(ax, ay, ang, dist + pad, opaqueSegments);
    if (hit.hit && hit.dist < dist + pad) {
      const safeDist = Math.max(0, hit.dist - pad);
      return {
        x: ax + (dx / dist) * safeDist,
        y: ay + (dy / dist) * safeDist,
        blocked: true,
        dist: safeDist,
      };
    }
    return { x: bx, y: by, blocked: false, dist };
  }

  /**
   * Computes a wall- and closed-door-safe lean torso & muzzle origin so poking your gun
   * or leaning directly into a closed door or wall can never push the light/bullet origin
   * to the far side of the obstacle.
   */
  function clampMuzzleOrigin(bodyX, bodyY, angle, leanOffsetX, leanOffsetY, muzzleLen, opaqueSegments) {
    const torsoClamp = clampPointAlongSegment(
      bodyX,
      bodyY,
      bodyX + leanOffsetX,
      bodyY + leanOffsetY,
      opaqueSegments,
      5.0
    );
    const torsoX = torsoClamp.x;
    const torsoY = torsoClamp.y;

    const desiredMuzzleX = torsoX + Math.cos(angle) * muzzleLen;
    const desiredMuzzleY = torsoY + Math.sin(angle) * muzzleLen;
    const muzzleClamp = clampPointAlongSegment(
      torsoX,
      torsoY,
      desiredMuzzleX,
      desiredMuzzleY,
      opaqueSegments,
      3.5
    );

    return {
      leanOffsetX: torsoX - bodyX,
      leanOffsetY: torsoY - bodyY,
      torsoX,
      torsoY,
      muzzleX: muzzleClamp.x,
      muzzleY: muzzleClamp.y,
      muzzleBlocked: muzzleClamp.blocked,
      effectiveMuzzleLen: muzzleClamp.dist,
    };
  }

  /**
   * Pure check: returns true if (px, py) is illuminated by a direct flash source
   * (active player flashlight cone polygon, raycast-clipped close-body halo,
   * OR an active muzzle flash polygon).
   * Dim ambient visibility and wide interior room bounce NEVER reveal enemies.
   */
  function isPointLitByDirectFlash(px, py, lightState) {
    if (!lightState) return false;
    if (lightState.flashlightOn && lightState.conePoly && lightState.conePoly.length >= 3) {
      if (pointInPolygon(px, py, lightState.conePoly)) {
        return true;
      }
    }
    if (lightState.selfHaloPoly && lightState.selfHaloPoly.length >= 3) {
      if (pointInPolygon(px, py, lightState.selfHaloPoly)) {
        return true;
      }
    }
    if (lightState.flashes && lightState.flashes.length) {
      for (let i = 0; i < lightState.flashes.length; i++) {
        const f = lightState.flashes[i];
        if (!f || f.alpha <= 0.01 || !f.poly || f.poly.length < 3) continue;
        const dx = px - f.x;
        const dy = py - f.y;
        if (dx * dx + dy * dy <= f.radius * f.radius && pointInPolygon(px, py, f.poly)) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Permanently marks any alive civilian/hostage as spotted once directly lit by
   * the player's flashlight cone or an active muzzle flash.
   * Returns the array of newly spotted civilians on this tick.
   */
  function markSpottedHostages(civilians, lightState) {
    const newlySpotted = [];
    if (!civilians || !civilians.length || !lightState) return newlySpotted;
    for (let i = 0; i < civilians.length; i++) {
      const c = civilians[i];
      if (!c || !c.alive || c.spotted) continue;
      if (
        isPointLitByDirectFlash(c.x, c.y, lightState) ||
        isPointLitByDirectFlash(c.x + 6, c.y, lightState) ||
        isPointLitByDirectFlash(c.x - 6, c.y, lightState) ||
        isPointLitByDirectFlash(c.x, c.y + 6, lightState) ||
        isPointLitByDirectFlash(c.x, c.y - 6, lightState)
      ) {
        c.spotted = true;
        newlySpotted.push(c);
      }
    }
    return newlySpotted;
  }

  /* ========================================================================
     ENEMY FLASH-EXIT AFTERGLOW PERSISTENCE
     Brief dim persistence (strictly <= 0.30s) when a hostile leaves a direct
     light source. Scales shorter with distance, significantly shorter for
     muzzle flashes and close-body halo, immediately hidden behind walls/doors,
     and substantially dimmer than spotted hostages (0.64 + floor glow).
     ======================================================================== */
  const ENEMY_LINGER_MAX_SEC = 0.3;
  const ENEMY_LINGER_PEAK_ALPHA = 0.24;

  function _pointOrOffsetsInPoly(px, py, poly) {
    if (!poly || poly.length < 3) return false;
    return (
      pointInPolygon(px, py, poly) ||
      pointInPolygon(px + 5, py, poly) ||
      pointInPolygon(px - 5, py, poly) ||
      pointInPolygon(px, py + 5, poly) ||
      pointInPolygon(px, py - 5, poly)
    );
  }

  function computeDirectLightPersistence(px, py, lightState) {
    let bestDuration = 0;
    let bestPeakAlpha = 0;
    let bestSource = null;

    if (!lightState) {
      return { lit: false, duration: 0, peakAlpha: 0, source: null };
    }

    // 1. Weapon flashlight cone: up to 0.30s close-up, scaling down to 0.08s at outer edge
    if (lightState.flashlightOn && _pointOrOffsetsInPoly(px, py, lightState.conePoly)) {
      const mx = lightState.muzzleX != null ? lightState.muzzleX : lightState.bodyX || 0;
      const my = lightState.muzzleY != null ? lightState.muzzleY : lightState.bodyY || 0;
      const range = Math.max(1, lightState.coneRange || 340);
      const dist = Math.hypot(px - mx, py - my);
      const norm = Math.max(0, Math.min(1, dist / range));
      const dur = Math.min(ENEMY_LINGER_MAX_SEC, Math.max(0.08, ENEMY_LINGER_MAX_SEC - norm * 0.22));
      const peak = ENEMY_LINGER_PEAK_ALPHA * (0.58 + 0.42 * (1 - norm));
      if (dur > bestDuration) {
        bestDuration = dur;
        bestPeakAlpha = peak;
        bestSource = 'flashlight';
      }
    }

    // 2. Muzzle flashes: significantly shorter retinal imprint (0.12s -> 0.04s)
    if (lightState.flashes && lightState.flashes.length) {
      for (let i = 0; i < lightState.flashes.length; i++) {
        const f = lightState.flashes[i];
        if (!f || f.alpha <= 0.01 || !f.poly || f.poly.length < 3) continue;
        const rad = Math.max(1, f.radius || 120);
        const dist = Math.hypot(px - f.x, py - f.y);
        if (dist <= rad + 5 && _pointOrOffsetsInPoly(px, py, f.poly)) {
          const norm = Math.max(0, Math.min(1, dist / rad));
          const dur = Math.min(0.12, Math.max(0.04, 0.12 - norm * 0.08));
          const peak = Math.min(ENEMY_LINGER_PEAK_ALPHA, 0.2 * (0.6 + 0.4 * (1 - norm)));
          if (dur > bestDuration) {
            bestDuration = dur;
            bestPeakAlpha = peak;
            bestSource = 'muzzleFlash';
          }
        }
      }
    }

    // 3. Close-body ambient halo: significantly shorter close-quarters linger (0.11s -> 0.05s)
    if (_pointOrOffsetsInPoly(px, py, lightState.selfHaloPoly)) {
      const bx = lightState.bodyX != null ? lightState.bodyX : 0;
      const by = lightState.bodyY != null ? lightState.bodyY : 0;
      const rad = Math.max(1, lightState.selfHaloRadius || 46);
      const dist = Math.hypot(px - bx, py - by);
      const norm = Math.max(0, Math.min(1, dist / rad));
      const dur = Math.min(0.11, Math.max(0.05, 0.11 - norm * 0.06));
      const peak = Math.min(ENEMY_LINGER_PEAK_ALPHA, 0.19 * (0.62 + 0.38 * (1 - norm)));
      if (dur > bestDuration) {
        bestDuration = dur;
        bestPeakAlpha = peak;
        bestSource = 'bodyHalo';
      }
    }

    return {
      lit: bestSource !== null,
      duration: Math.min(ENEMY_LINGER_MAX_SEC, bestDuration),
      peakAlpha: Math.min(ENEMY_LINGER_PEAK_ALPHA, bestPeakAlpha),
      source: bestSource,
    };
  }

  function updateEnemyLightLinger(enemies, lightState, opaqueSegments, dt) {
    if (!enemies || !enemies.length || !lightState) return;
    const stepDt = Math.max(0, dt || 0);
    const eyeX = lightState.eyeX != null ? lightState.eyeX : lightState.bodyX || 0;
    const eyeY = lightState.eyeY != null ? lightState.eyeY : lightState.bodyY || 0;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e || !e.alive) {
        if (e) {
          e.lingerTimer = 0;
          e.lingerDuration = 0;
          e.lingerPeakAlpha = 0;
          e.lingerDirectLit = false;
          e.lingerSource = null;
        }
        continue;
      }

      const info = computeDirectLightPersistence(e.x, e.y, lightState);
      if (info.lit) {
        e.lingerDirectLit = true;
        const curTimer = e.lingerTimer || 0;
        if (info.source === e.lingerSource || info.duration >= curTimer) {
          e.lingerDuration = info.duration;
          e.lingerTimer = info.duration;
          e.lingerPeakAlpha = info.peakAlpha;
          e.lingerSource = info.source;
        }
      } else {
        e.lingerDirectLit = false;
        if ((e.lingerTimer || 0) > 0) {
          // Immediately hide if a wall or closed door blocks line-of-sight
          const visible = !opaqueSegments || hasLineOfSight(eyeX, eyeY, e.x, e.y, opaqueSegments);
          if (!visible) {
            e.lingerTimer = 0;
            e.lingerDuration = 0;
            e.lingerPeakAlpha = 0;
            e.lingerSource = null;
          } else {
            e.lingerTimer = Math.max(0, e.lingerTimer - stepDt);
            if (e.lingerTimer <= 0) {
              e.lingerDuration = 0;
              e.lingerPeakAlpha = 0;
              e.lingerSource = null;
            }
          }
        }
      }
    }
  }

  function computeEnemyLingerAlpha(enemy) {
    if (!enemy || !enemy.alive || enemy.lingerDirectLit) return 0;
    if (!(enemy.lingerTimer > 0) || !(enemy.lingerDuration > 0)) return 0;
    const frac = Math.max(0, Math.min(1, enemy.lingerTimer / enemy.lingerDuration));
    const peak = Math.min(ENEMY_LINGER_PEAK_ALPHA, enemy.lingerPeakAlpha || ENEMY_LINGER_PEAK_ALPHA);
    return peak * Math.pow(frac, 1.35);
  }

  /**
   * Pure check: returns true iff a sector has zero living hostiles physically standing
   * inside its bounds (and no living hostiles assigned to it that aren't physically inside another sector).
   */
  function isSectorClearOfHostiles(sector, enemies, sectors) {
    if (!sector) return false;
    if (!enemies || !enemies.length) return true;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e || !e.alive) continue;
      const insideThis =
        e.x >= sector.x &&
        e.x <= sector.x + sector.w &&
        e.y >= sector.y &&
        e.y <= sector.y + sector.h;
      if (insideThis) return false;
      if (e.sectorId === sector.id) {
        // If enemy physically walked into another sector, don't count them as still occupying this old sector
        const actualSec = sectors ? findSectorAtPoint(e.x, e.y, sectors) : null;
        if (!actualSec || actualSec.id === sector.id) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Creates an offscreen compositing lighting renderer + dust mote pool.
   */
  class LightingRenderer {
    constructor() {
      this.worldCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      this.maskCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      this.entityMaskCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      this.worldCtx = this.worldCanvas ? this.worldCanvas.getContext('2d') : null;
      this.maskCtx = this.maskCanvas ? this.maskCanvas.getContext('2d') : null;
      this.entityMaskCtx = this.entityMaskCanvas ? this.entityMaskCanvas.getContext('2d') : null;
      this.width = 0;
      this.height = 0;
      this.motes = [];
      this._initMotes(75);
    }

    _initMotes(count) {
      this.motes = [];
      for (let i = 0; i < count; i++) {
        this.motes.push({
          x: Math.random() * 1400,
          y: Math.random() * 1000,
          vx: (Math.random() - 0.5) * 9,
          vy: (Math.random() - 0.5) * 9,
          r: 0.7 + Math.random() * 1.1,
          phase: Math.random() * TWO_PI,
        });
      }
    }

    updateMotes(dt, levelW, levelH) {
      const w = levelW || 1200;
      const h = levelH || 900;
      for (let i = 0; i < this.motes.length; i++) {
        const m = this.motes[i];
        m.phase += dt * 1.6;
        m.x += (m.vx + Math.sin(m.phase) * 3) * dt;
        m.y += (m.vy + Math.cos(m.phase * 0.8) * 3) * dt;
        if (m.x < 0) m.x += w;
        if (m.x > w) m.x -= w;
        if (m.y < 0) m.y += h;
        if (m.y > h) m.y -= h;
      }
    }

    ensureSize(pxWidth, pxHeight) {
      if (!this.worldCanvas || !this.maskCanvas || !this.entityMaskCanvas) return;
      if (this.width !== pxWidth || this.height !== pxHeight) {
        this.width = pxWidth;
        this.height = pxHeight;
        this.worldCanvas.width = pxWidth;
        this.worldCanvas.height = pxHeight;
        this.maskCanvas.width = pxWidth;
        this.maskCanvas.height = pxHeight;
        this.entityMaskCanvas.width = pxWidth;
        this.entityMaskCanvas.height = pxHeight;
      }
    }

    /**
     * Draws illumination mask onto this.maskCtx in world coordinates.
     * Mask Source A: Interior closed-room bounce (strictly clipped to room bounds)
     * Mask Source B: Direct raycasted flashlight cone (dual hotspot + spill)
     * Mask Source C: Muzzle flashes & enemy faint flashlights
     */
    renderMask(dpr, camera, lightState) {
      const mctx = this.maskCtx;
      if (!mctx) return;

      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.clearRect(0, 0, this.width, this.height);

      mctx.save();
      mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      camera.applyTransform(mctx);

      // --- Mask Source 0: Confirmed Cleared Rooms Overhead Lighting (Architecture Only) ---
      if (lightState.clearedSectors && lightState.clearedSectors.length) {
        for (let i = 0; i < lightState.clearedSectors.length; i++) {
          const sec = lightState.clearedSectors[i];
          const a = sec.clearLightAlpha || 0;
          if (a <= 0.004) continue;
          mctx.save();
          mctx.beginPath();
          mctx.rect(sec.x - 4, sec.y - 4, sec.w + 8, sec.h + 8);
          mctx.clip();

          const rcx = sec.x + sec.w * 0.5;
          const rcy = sec.y + sec.h * 0.5;
          const rRad = Math.hypot(sec.w, sec.h) * 0.68;
          const cg = mctx.createRadialGradient(rcx, rcy, 10, rcx, rcy, rRad);
          cg.addColorStop(0, `rgba(232, 240, 248, ${Math.min(0.72, a * 1.15)})`);
          cg.addColorStop(0.68, `rgba(218, 228, 238, ${a})`);
          cg.addColorStop(1, `rgba(196, 208, 222, ${a * 0.78})`);
          mctx.fillStyle = cg;
          mctx.fillRect(sec.x - 4, sec.y - 4, sec.w + 8, sec.h + 8);
          mctx.restore();
        }
      }

      // --- Mask Source 0B: Spotted Hostage Soft Local Floor Glow ---
      if (lightState.spottedHostages && lightState.spottedHostages.length) {
        for (let i = 0; i < lightState.spottedHostages.length; i++) {
          const h = lightState.spottedHostages[i];
          const hg = mctx.createRadialGradient(h.x, h.y, 4, h.x, h.y, 42);
          hg.addColorStop(0, 'rgba(182, 224, 248, 0.44)');
          hg.addColorStop(0.55, 'rgba(150, 204, 236, 0.22)');
          hg.addColorStop(1, 'rgba(120, 185, 225, 0)');
          mctx.fillStyle = hg;
          mctx.beginPath();
          mctx.arc(h.x, h.y, 42, 0, TWO_PI);
          mctx.fill();
        }
      }

      // --- Mask Source A: Interior Room Light Bounce (Closed Areas Only) ---
      if (lightState.insideRoom && lightState.bounceAlpha > 0.002 && lightState.flashlightOn) {
        const room = lightState.insideRoom;
        const alpha = lightState.bounceAlpha;

        mctx.save();
        // STRICT SPATIAL CLIPPING: strictly within currentRoom interior polygon
        mctx.beginPath();
        mctx.rect(room.x, room.y, room.w, room.h);
        mctx.clip();

        const cx = lightState.bodyX;
        const cy = lightState.bodyY;
        const maxRad = Math.hypot(room.w, room.h) * 0.85;
        const grad = mctx.createRadialGradient(cx, cy, 12, cx, cy, maxRad);
        grad.addColorStop(0, `rgba(255, 246, 224, ${Math.min(0.45, alpha * 1.45)})`);
        grad.addColorStop(0.55, `rgba(235, 226, 206, ${alpha})`);
        grad.addColorStop(1, `rgba(210, 202, 186, ${alpha * 0.55})`);
        mctx.fillStyle = grad;
        mctx.fillRect(room.x, room.y, room.w, room.h);

        // Cover shadows inside bounce behind large furniture/shelves/pillars
        if (lightState.roomCoverProps && lightState.roomCoverProps.length) {
          mctx.globalCompositeOperation = 'destination-out';
          for (let i = 0; i < lightState.roomCoverProps.length; i++) {
            const p = lightState.roomCoverProps[i];
            const pcx = p.x + p.w * 0.5;
            const pcy = p.y + p.h * 0.5;
            const ang = Math.atan2(pcy - cy, pcx - cx);
            const shLen = 46;
            const corners = [
              { x: p.x, y: p.y },
              { x: p.x + p.w, y: p.y },
              { x: p.x + p.w, y: p.y + p.h },
              { x: p.x, y: p.y + p.h },
            ];
            mctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
            for (let c = 0; c < 4; c++) {
              const a = corners[c];
              const b = corners[(c + 1) % 4];
              mctx.beginPath();
              mctx.moveTo(a.x, a.y);
              mctx.lineTo(b.x, b.y);
              mctx.lineTo(b.x + Math.cos(ang) * shLen, b.y + Math.sin(ang) * shLen);
              mctx.lineTo(a.x + Math.cos(ang) * shLen, a.y + Math.sin(ang) * shLen);
              mctx.closePath();
              mctx.fill();
            }
          }
          mctx.globalCompositeOperation = 'source-over';
        }

        // Open/breached doorway bounce drop-off attenuation
        if (lightState.openRoomDoors && lightState.openRoomDoors.length) {
          mctx.globalCompositeOperation = 'destination-out';
          for (let i = 0; i < lightState.openRoomDoors.length; i++) {
            const d = lightState.openRoomDoors[i];
            const dg = mctx.createRadialGradient(d.cx, d.cy, 4, d.cx, d.cy, 58);
            dg.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
            dg.addColorStop(1, 'rgba(0, 0, 0, 0)');
            mctx.fillStyle = dg;
            mctx.beginPath();
            mctx.arc(d.cx, d.cy, 58, 0, TWO_PI);
            mctx.fill();
          }
          mctx.globalCompositeOperation = 'source-over';
        }

        mctx.restore();
      }

      // --- Mask Source B: Direct Raycasted Flashlight Cone ---
      if (lightState.flashlightOn && lightState.conePoly && lightState.conePoly.length >= 3) {
        const ox = lightState.muzzleX;
        const oy = lightState.muzzleY;
        const range = lightState.coneRange;
        const capFlicker = lightState.capacitorPower != null ? lightState.capacitorPower : 1;

        mctx.save();
        mctx.beginPath();
        mctx.moveTo(lightState.conePoly[0].x, lightState.conePoly[0].y);
        for (let i = 1; i < lightState.conePoly.length; i++) {
          mctx.lineTo(lightState.conePoly[i].x, lightState.conePoly[i].y);
        }
        mctx.closePath();
        mctx.clip();

        // Spill gradient across entire raycasted cone
        const spill = mctx.createRadialGradient(ox, oy, 6, ox, oy, range);
        spill.addColorStop(0, `rgba(255, 245, 224, ${0.98 * capFlicker})`);
        spill.addColorStop(0.45, `rgba(255, 242, 214, ${0.86 * capFlicker})`);
        spill.addColorStop(0.78, `rgba(220, 206, 180, ${0.42 * capFlicker})`);
        spill.addColorStop(1, 'rgba(214, 198, 168, 0)');
        mctx.fillStyle = spill;
        mctx.fillRect(ox - range, oy - range, range * 2, range * 2);

        // Tighter bright hot-spot core down the center axis
        const hotDist = range * 0.58;
        const hx = ox + Math.cos(lightState.aimAngle) * hotDist * 0.42;
        const hy = oy + Math.sin(lightState.aimAngle) * hotDist * 0.42;
        const hot = mctx.createRadialGradient(hx, hy, 4, hx, hy, hotDist * 0.72);
        hot.addColorStop(0, `rgba(255, 250, 236, ${0.72 * capFlicker})`);
        hot.addColorStop(1, 'rgba(255, 242, 214, 0)');
        mctx.fillStyle = hot;
        mctx.beginPath();
        mctx.arc(hx, hy, hotDist * 0.72, 0, TWO_PI);
        mctx.fill();

        mctx.restore();

        // Tight self-shoulder rim clipped to walls/doors so operator silhouette stays crisp with zero wall/door bleed
        mctx.save();
        if (lightState.selfHaloPoly && lightState.selfHaloPoly.length >= 3) {
          mctx.beginPath();
          mctx.moveTo(lightState.selfHaloPoly[0].x, lightState.selfHaloPoly[0].y);
          for (let i = 1; i < lightState.selfHaloPoly.length; i++) {
            mctx.lineTo(lightState.selfHaloPoly[i].x, lightState.selfHaloPoly[i].y);
          }
          mctx.closePath();
          mctx.clip();
        }
        const haloR = lightState.selfHaloRadius || 44;
        const selfHalo = mctx.createRadialGradient(
          lightState.bodyX,
          lightState.bodyY,
          4,
          lightState.bodyX,
          lightState.bodyY,
          haloR
        );
        selfHalo.addColorStop(0, `rgba(255, 244, 220, ${0.9 * capFlicker})`);
        selfHalo.addColorStop(0.58, `rgba(255, 240, 210, ${0.48 * capFlicker})`);
        selfHalo.addColorStop(1, 'rgba(255, 244, 220, 0)');
        mctx.fillStyle = selfHalo;
        mctx.beginPath();
        mctx.arc(lightState.bodyX, lightState.bodyY, haloR, 0, TWO_PI);
        mctx.fill();
        mctx.restore();
      } else if (lightState.bodyX != null) {
        // Flashlight OFF: subtle raycast-clipped close-proximity outline cue around body only
        const microR = lightState.selfHaloRadius || 26;
        mctx.save();
        if (lightState.selfHaloPoly && lightState.selfHaloPoly.length >= 3) {
          mctx.beginPath();
          mctx.moveTo(lightState.selfHaloPoly[0].x, lightState.selfHaloPoly[0].y);
          for (let i = 1; i < lightState.selfHaloPoly.length; i++) {
            mctx.lineTo(lightState.selfHaloPoly[i].x, lightState.selfHaloPoly[i].y);
          }
          mctx.closePath();
          mctx.clip();
        }
        const micro = mctx.createRadialGradient(
          lightState.bodyX,
          lightState.bodyY,
          2,
          lightState.bodyX,
          lightState.bodyY,
          microR
        );
        micro.addColorStop(0, 'rgba(180, 190, 200, 0.16)');
        micro.addColorStop(1, 'rgba(0, 0, 0, 0)');
        mctx.fillStyle = micro;
        mctx.beginPath();
        mctx.arc(lightState.bodyX, lightState.bodyY, microR, 0, TWO_PI);
        mctx.fill();
        mctx.restore();
      }

      // --- Mask Source C: Muzzle Flashes & Enemy Faint Cones ---
      if (lightState.flashes && lightState.flashes.length) {
        for (let i = 0; i < lightState.flashes.length; i++) {
          const f = lightState.flashes[i];
          if (!f.poly || f.poly.length < 3) continue;
          mctx.save();
          mctx.beginPath();
          mctx.moveTo(f.poly[0].x, f.poly[0].y);
          for (let k = 1; k < f.poly.length; k++) {
            mctx.lineTo(f.poly[k].x, f.poly[k].y);
          }
          mctx.closePath();
          mctx.clip();

          const fg = mctx.createRadialGradient(f.x, f.y, 2, f.x, f.y, f.radius);
          fg.addColorStop(0, `rgba(255, 232, 180, ${f.alpha})`);
          fg.addColorStop(0.55, `rgba(255, 195, 110, ${f.alpha * 0.55})`);
          fg.addColorStop(1, 'rgba(255, 174, 66, 0)');
          mctx.fillStyle = fg;
          mctx.beginPath();
          mctx.arc(f.x, f.y, f.radius, 0, TWO_PI);
          mctx.fill();
          mctx.restore();
        }
      }

      if (lightState.enemyCones && lightState.enemyCones.length && lightState.playerLosPoly && lightState.playerLosPoly.length >= 3) {
        const losPoly = lightState.playerLosPoly;
        for (let i = 0; i < lightState.enemyCones.length; i++) {
          const ec = lightState.enemyCones[i];
          if (!ec.poly || ec.poly.length < 3) continue;
          mctx.save();
          // Strict LOS clip: enemy flashlight is completely invisible behind closed doors and walls
          mctx.beginPath();
          mctx.moveTo(losPoly[0].x, losPoly[0].y);
          for (let k = 1; k < losPoly.length; k++) {
            mctx.lineTo(losPoly[k].x, losPoly[k].y);
          }
          mctx.closePath();
          mctx.clip();

          mctx.beginPath();
          mctx.moveTo(ec.poly[0].x, ec.poly[0].y);
          for (let k = 1; k < ec.poly.length; k++) {
            mctx.lineTo(ec.poly[k].x, ec.poly[k].y);
          }
          mctx.closePath();
          mctx.clip();

          const eg = mctx.createRadialGradient(ec.x, ec.y, 4, ec.x, ec.y, ec.range);
          eg.addColorStop(0, 'rgba(235, 220, 190, 0.36)');
          eg.addColorStop(0.6, 'rgba(210, 196, 172, 0.18)');
          eg.addColorStop(1, 'rgba(200, 188, 168, 0)');
          mctx.fillStyle = eg;
          mctx.fillRect(ec.x - ec.range, ec.y - ec.range, ec.range * 2, ec.range * 2);
          mctx.restore();
        }
      }

      mctx.restore();
    }

    /**
     * Draws volumetric tungsten beam tint and drifting dust motes inside the cone polygon.
     */
    drawConeAtmosphere(ctx, lightState) {
      // Subtle cool-amber volumetric tint for enemy Flashlight Patrol cones — strictly clipped to player LOS (invisible behind closed doors/walls)
      if (lightState.enemyCones && lightState.enemyCones.length && lightState.playerLosPoly && lightState.playerLosPoly.length >= 3) {
        const losPoly = lightState.playerLosPoly;
        for (let i = 0; i < lightState.enemyCones.length; i++) {
          const ec = lightState.enemyCones[i];
          if (!ec || !ec.poly || ec.poly.length < 3) continue;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(losPoly[0].x, losPoly[0].y);
          for (let k = 1; k < losPoly.length; k++) {
            ctx.lineTo(losPoly[k].x, losPoly[k].y);
          }
          ctx.closePath();
          ctx.clip();

          ctx.beginPath();
          ctx.moveTo(ec.poly[0].x, ec.poly[0].y);
          for (let k = 1; k < ec.poly.length; k++) {
            ctx.lineTo(ec.poly[k].x, ec.poly[k].y);
          }
          ctx.closePath();
          ctx.clip();

          const eAir = ctx.createRadialGradient(ec.x, ec.y, 4, ec.x, ec.y, ec.range);
          eAir.addColorStop(0, 'rgba(255, 224, 176, 0.24)');
          eAir.addColorStop(0.55, 'rgba(228, 202, 162, 0.11)');
          eAir.addColorStop(1, 'rgba(200, 180, 150, 0)');
          ctx.fillStyle = eAir;
          ctx.fillRect(ec.x - ec.range, ec.y - ec.range, ec.range * 2, ec.range * 2);
          ctx.restore();
        }
      }

      if (!lightState.flashlightOn || !lightState.conePoly || lightState.conePoly.length < 3) return;
      const ox = lightState.muzzleX;
      const oy = lightState.muzzleY;
      const range = lightState.coneRange;
      const cap = lightState.capacitorPower != null ? lightState.capacitorPower : 1;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(lightState.conePoly[0].x, lightState.conePoly[0].y);
      for (let i = 1; i < lightState.conePoly.length; i++) {
        ctx.lineTo(lightState.conePoly[i].x, lightState.conePoly[i].y);
      }
      ctx.closePath();
      ctx.clip();

      // Warm tungsten air scatter inside the flashlight cone for punchy tactical readability
      const air = ctx.createRadialGradient(ox, oy, 4, ox, oy, range);
      air.addColorStop(0, `rgba(255, 242, 214, ${0.24 * cap})`);
      air.addColorStop(0.45, `rgba(242, 228, 198, ${0.13 * cap})`);
      air.addColorStop(1, 'rgba(214, 198, 168, 0)');
      ctx.fillStyle = air;
      ctx.fillRect(ox - range, oy - range, range * 2, range * 2);

      // Drifting ambient dust motes visible exclusively inside the direct lit polygon
      ctx.fillStyle = `rgba(246, 238, 218, ${0.34 * cap})`;
      for (let i = 0; i < this.motes.length; i++) {
        const m = this.motes[i];
        const dx = m.x - ox;
        const dy = m.y - oy;
        if (dx * dx + dy * dy > range * range) continue;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, TWO_PI);
        ctx.fill();
      }

      ctx.restore();
    }

    /**
     * Draws a strict direct-flash mask onto this.entityMaskCtx for enemies & civilians.
     * Contains ONLY the player's direct raycasted flashlight cone (when ON), the raycast-clipped
     * close-body halo around the player (so point-blank enemies stay lit without wall/door leak),
     * and active muzzle flashes — ZERO ambient visibility and ZERO wide room bounce.
     */
    renderDirectFlashMask(dpr, camera, lightState) {
      const mctx = this.entityMaskCtx;
      if (!mctx) return;

      mctx.setTransform(1, 0, 0, 1, 0, 0);
      mctx.clearRect(0, 0, this.width, this.height);

      mctx.save();
      mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      camera.applyTransform(mctx);

      const capFlicker = lightState.capacitorPower != null ? lightState.capacitorPower : 1;

      if (lightState.flashlightOn && lightState.conePoly && lightState.conePoly.length >= 3) {
        const ox = lightState.muzzleX;
        const oy = lightState.muzzleY;
        const range = lightState.coneRange;

        mctx.save();
        mctx.beginPath();
        mctx.moveTo(lightState.conePoly[0].x, lightState.conePoly[0].y);
        for (let i = 1; i < lightState.conePoly.length; i++) {
          mctx.lineTo(lightState.conePoly[i].x, lightState.conePoly[i].y);
        }
        mctx.closePath();
        mctx.clip();

        const spill = mctx.createRadialGradient(ox, oy, 6, ox, oy, range);
        spill.addColorStop(0, `rgba(255, 245, 224, ${0.98 * capFlicker})`);
        spill.addColorStop(0.55, `rgba(255, 242, 214, ${0.9 * capFlicker})`);
        spill.addColorStop(0.84, `rgba(220, 206, 180, ${0.48 * capFlicker})`);
        spill.addColorStop(1, 'rgba(214, 198, 168, 0)');
        mctx.fillStyle = spill;
        mctx.fillRect(ox - range, oy - range, range * 2, range * 2);
        mctx.restore();
      }

      // Close-body halo clipped strictly to raycasted selfHaloPoly so point-blank enemies
      // standing in the slightly lit area around the player body are visible, with zero wall/door bleed
      if (lightState.bodyX != null && lightState.selfHaloPoly && lightState.selfHaloPoly.length >= 3) {
        mctx.save();
        mctx.beginPath();
        mctx.moveTo(lightState.selfHaloPoly[0].x, lightState.selfHaloPoly[0].y);
        for (let i = 1; i < lightState.selfHaloPoly.length; i++) {
          mctx.lineTo(lightState.selfHaloPoly[i].x, lightState.selfHaloPoly[i].y);
        }
        mctx.closePath();
        mctx.clip();

        if (lightState.flashlightOn) {
          const haloR = lightState.selfHaloRadius || 44;
          const bodyHalo = mctx.createRadialGradient(
            lightState.bodyX,
            lightState.bodyY,
            4,
            lightState.bodyX,
            lightState.bodyY,
            haloR
          );
          bodyHalo.addColorStop(0, `rgba(255, 244, 220, ${0.94 * capFlicker})`);
          bodyHalo.addColorStop(0.65, `rgba(255, 240, 210, ${0.62 * capFlicker})`);
          bodyHalo.addColorStop(1, 'rgba(255, 244, 220, 0)');
          mctx.fillStyle = bodyHalo;
          mctx.beginPath();
          mctx.arc(lightState.bodyX, lightState.bodyY, haloR, 0, TWO_PI);
          mctx.fill();
        } else {
          const microR = lightState.selfHaloRadius || 26;
          const microHalo = mctx.createRadialGradient(
            lightState.bodyX,
            lightState.bodyY,
            2,
            lightState.bodyX,
            lightState.bodyY,
            microR
          );
          microHalo.addColorStop(0, 'rgba(195, 206, 218, 0.42)');
          microHalo.addColorStop(0.65, 'rgba(180, 192, 206, 0.22)');
          microHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
          mctx.fillStyle = microHalo;
          mctx.beginPath();
          mctx.arc(lightState.bodyX, lightState.bodyY, microR, 0, TWO_PI);
          mctx.fill();
        }
        mctx.restore();
      }

      if (lightState.flashes && lightState.flashes.length) {
        for (let i = 0; i < lightState.flashes.length; i++) {
          const f = lightState.flashes[i];
          if (!f.poly || f.poly.length < 3 || f.alpha <= 0.01) continue;
          mctx.save();
          mctx.beginPath();
          mctx.moveTo(f.poly[0].x, f.poly[0].y);
          for (let k = 1; k < f.poly.length; k++) {
            mctx.lineTo(f.poly[k].x, f.poly[k].y);
          }
          mctx.closePath();
          mctx.clip();

          const fg = mctx.createRadialGradient(f.x, f.y, 2, f.x, f.y, f.radius);
          fg.addColorStop(0, `rgba(255, 232, 180, ${f.alpha})`);
          fg.addColorStop(0.55, `rgba(255, 195, 110, ${f.alpha * 0.55})`);
          fg.addColorStop(1, 'rgba(255, 174, 66, 0)');
          mctx.fillStyle = fg;
          mctx.beginPath();
          mctx.arc(f.x, f.y, f.radius, 0, TWO_PI);
          mctx.fill();
          mctx.restore();
        }
      }

      mctx.restore();
    }

    /**
     * Applies mask onto worldCanvas and draws result onto target main ctx.
     */
    compositeToMain(mainCtx, customMaskCanvas) {
      const mask = customMaskCanvas || this.maskCanvas;
      if (!this.worldCtx || !mask) return;
      this.worldCtx.save();
      this.worldCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.worldCtx.globalCompositeOperation = 'destination-in';
      this.worldCtx.drawImage(mask, 0, 0);
      this.worldCtx.restore();

      mainCtx.save();
      mainCtx.setTransform(1, 0, 0, 1, 0, 0);
      mainCtx.drawImage(this.worldCanvas, 0, 0);
      mainCtx.restore();
    }
  }

  /* ========================================================================
     PURE STEALTH & PERCEPTION MODULE (SC.Stealth)
     Noise propagation, wall acoustic attenuation, room awareness, corpse
     discovery, and enemy laser-sight detection.
     ======================================================================== */
  function countSegmentBarriers(x1, y1, x2, y2, opaqueSegments) {
    if (!opaqueSegments || !opaqueSegments.length) return 0;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const totalDist = Math.hypot(dx, dy);
    if (totalDist < 1e-3) return 0;
    const rdx = dx / totalDist;
    const rdy = dy / totalDist;

    const hitDists = [];
    for (let i = 0; i < opaqueSegments.length; i++) {
      const s = opaqueSegments[i];
      const t = raySegmentIntersect(x1, y1, rdx, rdy, s.x1, s.y1, s.x2, s.y2);
      if (t !== null && t > 2 && t < totalDist - 2) {
        hitDists.push(t);
      }
    }
    if (!hitDists.length) return 0;
    hitDists.sort((a, b) => a - b);

    // Cluster front/back faces of a single thin wall (<= 18px) into 1 structural barrier
    let barriers = 1;
    let lastT = hitDists[0];
    for (let i = 1; i < hitDists.length; i++) {
      if (hitDists[i] - lastT > 18) {
        barriers++;
        lastT = hitDists[i];
      }
    }
    return barriers;
  }

  function computeEffectiveHearingRange(noiseLevel, barriers) {
    const base = Math.max(0, Number(noiseLevel) || 0) * 0.72;
    const b = Math.max(0, barriers || 0);
    const atten = b === 0 ? 1.0 : Math.max(0.32, Math.pow(0.68, b));
    return base * atten;
  }

  function propagateNoise(nx, ny, noiseLevel, isGunshot, enemies, opaqueSegments) {
    const alerted = [];
    if (!enemies || !enemies.length || noiseLevel <= 0) return alerted;

    const maxOpenRange = computeEffectiveHearingRange(noiseLevel, 0);
    const alertedRooms = new Set();

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e || !e.alive || e.state === 'STUNNED') continue;

      const dist = Math.hypot(e.x - nx, e.y - ny);
      if (dist > maxOpenRange) continue; // fast reject before barrier count

      const barriers = countSegmentBarriers(nx, ny, e.x, e.y, opaqueSegments);
      const effRange = computeEffectiveHearingRange(noiseLevel, barriers);
      if (dist > effRange) continue;

      const intensity = Math.max(0.25, Math.min(1, 1 - dist / Math.max(1, effRange)));
      const gain = isGunshot ? 0.55 + intensity * 0.45 : 0.35 + intensity * 0.35;
      e.awareness = Math.min(1.0, (e.awareness || 0) + gain);
      if (isGunshot) {
        e.minAwareness = Math.max(e.minAwareness || 0, 0.35);
      }

      if (e.state !== 'ENGAGE' && e.state !== 'TELEGRAPH') {
        e.state = 'ALERT';
        e.alertTarget = {
          x: nx,
          y: ny,
          timer: Math.max((e.alertTarget && e.alertTarget.timer) || 0, isGunshot ? 6.5 : 4.5),
          reason: isGunshot ? 'gunshot' : 'noise',
        };
      }
      alerted.push(e);
      if (e.sectorId) alertedRooms.add(e.sectorId);
    }

    // Teammates inside the same room as an alerted hostile raise awareness together
    if (alertedRooms.size > 0) {
      for (let i = 0; i < enemies.length; i++) {
        const other = enemies[i];
        if (!other || !other.alive || other.state === 'STUNNED') continue;
        if (!other.sectorId || !alertedRooms.has(other.sectorId)) continue;
        const floorAwareness = isGunshot ? 0.65 : 0.45;
        if ((other.awareness || 0) < floorAwareness) {
          other.awareness = floorAwareness;
        }
        if (isGunshot) {
          other.minAwareness = Math.max(other.minAwareness || 0, 0.35);
        }
        if (other.state !== 'ENGAGE' && other.state !== 'TELEGRAPH' && other.state !== 'ALERT') {
          other.state = 'ALERT';
          other.alertTarget = {
            x: nx,
            y: ny,
            timer: isGunshot ? 5.5 : 4.0,
            reason: 'room_alert',
          };
          alerted.push(other);
        }
      }
    }

    return alerted;
  }

  function canEnemySeePoint(enemy, px, py, maxRange, fovHalf, peripheralRange, opaqueSegments) {
    if (!enemy || !enemy.alive) return false;
    const dx = px - enemy.x;
    const dy = py - enemy.y;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRange) return false;
    const ang = Math.atan2(dy, dx);
    const diff = Math.abs(normalizeAngle(ang - enemy.angle));
    if (diff > fovHalf && dist > (peripheralRange || 60)) return false;
    return hasLineOfSight(enemy.x, enemy.y, px, py, opaqueSegments);
  }

  function checkCorpseVisibility(enemy, corpses, opaqueSegments) {
    if (!enemy || !enemy.alive || enemy.state === 'STUNNED' || !corpses || !corpses.length) {
      return null;
    }
    const awareness = enemy.awareness || 0;
    const viewRange = 290 * (1 + 0.25 * awareness);
    const fovHalf = 1.05 * (1 + 0.18 * awareness);
    const peripheral = 65 + 20 * awareness;

    for (let i = 0; i < corpses.length; i++) {
      const c = corpses[i];
      if (!c) continue;
      if (c.discoveredBy && c.discoveredBy.has(enemy.id)) continue;
      if (canEnemySeePoint(enemy, c.x, c.y, viewRange, fovHalf, peripheral, opaqueSegments)) {
        if (c.discoveredBy) c.discoveredBy.add(enemy.id);
        return c;
      }
    }
    return null;
  }

  function checkLaserVisibility(enemy, laserSeg, opaqueSegments) {
    if (!enemy || !enemy.alive || enemy.state === 'STUNNED' || !laserSeg) return null;
    const awareness = enemy.awareness || 0;
    const dotRange = 330 * (1 + 0.2 * awareness);
    const beamRange = 250 * (1 + 0.2 * awareness);
    const fovHalf = 1.08 * (1 + 0.16 * awareness);

    // 1. Check bright laser dot pulled back from impact wall so wall surface neither self-occludes front LOS nor leaks through thin doors/walls
    const bdx = laserSeg.x2 - laserSeg.x1;
    const bdy = laserSeg.y2 - laserSeg.y1;
    const bLen = Math.hypot(bdx, bdy);
    if (bLen < 4) return null;
    const ux = bdx / bLen;
    const uy = bdy / bLen;
    const pullBack = Math.min(3.5, bLen * 0.3);
    const effLen = Math.max(0.5, bLen - pullBack);
    const dotX = laserSeg.x1 + ux * effLen;
    const dotY = laserSeg.y1 + uy * effLen;

    if (canEnemySeePoint(enemy, dotX, dotY, dotRange, fovHalf, 75, opaqueSegments)) {
      return { x: dotX, y: dotY, kind: 'dot' };
    }

    // 2. Check closest point on pulled-back beam segment + evenly spaced samples along the laser beam
    const proj = Math.max(0, Math.min(effLen, (enemy.x - laserSeg.x1) * ux + (enemy.y - laserSeg.y1) * uy));
    const closestX = laserSeg.x1 + ux * proj;
    const closestY = laserSeg.y1 + uy * proj;
    if (canEnemySeePoint(enemy, closestX, closestY, beamRange, fovHalf, 58, opaqueSegments)) {
      return { x: closestX, y: closestY, kind: 'beam' };
    }

    const steps = 4;
    for (let s = 1; s < steps; s++) {
      const distAlong = effLen * (s / steps);
      const sx = laserSeg.x1 + ux * distAlong;
      const sy = laserSeg.y1 + uy * distAlong;
      if (canEnemySeePoint(enemy, sx, sy, beamRange, fovHalf, 55, opaqueSegments)) {
        return { x: sx, y: sy, kind: 'beam' };
      }
    }

    return null;
  }

  /* ========================================================================
     PURE BALLISTICS & MATERIAL PENETRATION ENGINE (SC.Ballistics)
     Supports wooden door & interior drywall wall-bangs,
     damage falloff per barrier, and impenetrable concrete/steel stops.
     ======================================================================== */
  const BALLISTIC_MATERIALS = {
    wood: { penCost: 0.68, dmgMult: 0.72 },
    drywall: { penCost: 1.05, dmgMult: 0.62 },
    steel: { penCost: 99, dmgMult: 0 },
    concrete: { penCost: 99, dmgMult: 0 },
  };

  function collectBallisticSegments(level, opaqueSegments) {
    return opaqueSegments ? opaqueSegments.slice() : collectOpaqueSegments(level);
  }

  function findRectExitDistance(px, py, dx, dy, rect, maxStep) {
    const x1 = rect.x;
    const y1 = rect.y;
    const x2 = rect.x + rect.w;
    const y2 = rect.y + rect.h;
    const edges = [
      { x1, y1, x2, y2: y1 },
      { x1: x2, y1, x2, y2 },
      { x1: x2, y1: y2, x2: x1, y2 },
      { x1, y1: y2, x2: x1, y2: y1 },
    ];
    let best = null;
    for (let i = 0; i < 4; i++) {
      const e = edges[i];
      const t = raySegmentIntersect(px, py, dx, dy, e.x1, e.y1, e.x2, e.y2);
      if (t !== null && t > 0.5 && t <= maxStep) {
        if (best === null || t < best) best = t;
      }
    }
    return best;
  }

  function tracePenetratingRay(ox, oy, angle, maxRange, baseDamage, penPower, ballisticSegments) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let curX = ox;
    let curY = oy;
    let remRange = Math.max(1, maxRange || 400);
    let curDmg = baseDamage || 0;
    let remPen = Math.max(0, penPower || 0);
    let penCount = 0;
    let traveled = 0;

    const segments = [];
    const maxSteps = 6;

    for (let step = 0; step < maxSteps && remRange > 2; step++) {
      const hit = castRay(curX, curY, angle, remRange, ballisticSegments);
      if (!hit.hit || !hit.segment) {
        const ex = curX + dx * remRange;
        const ey = curY + dy * remRange;
        segments.push({
          x1: curX,
          y1: curY,
          x2: ex,
          y2: ey,
          dist: remRange,
          totalDist: traveled + remRange,
          damage: curDmg,
          penetratedCount: penCount,
          impact: null,
          exitImpact: null,
        });
        break;
      }

      const seg = hit.segment;
      const mat = seg.material || (seg.kind === 'door' ? 'wood' : 'concrete');
      const spec = BALLISTIC_MATERIALS[mat] || BALLISTIC_MATERIALS.concrete;
      const canPenetrate = spec.dmgMult > 0 && remPen + 1e-6 >= spec.penCost;

      const entryImpact = {
        x: hit.x,
        y: hit.y,
        dist: traveled + hit.dist,
        material: mat,
        kind: seg.kind,
        penetrated: canPenetrate,
        phase: canPenetrate ? 'entry' : 'stop',
        doorRef: seg.doorRef || null,
        wallRef: seg.wallRef || null,
        propRef: seg.propRef || null,
      };

      let exitImpact = null;
      let nextX = hit.x;
      let nextY = hit.y;
      let advanceDist = hit.dist;

      if (canPenetrate) {
        const rectRef = seg.wallRef || seg.propRef;
        if (rectRef) {
          const probeX = hit.x + dx * 1.5;
          const probeY = hit.y + dy * 1.5;
          const exitT = findRectExitDistance(probeX, probeY, dx, dy, rectRef, 56);
          if (exitT === null) {
            // Grazing edge or very thick obstacle: stop cleanly
            entryImpact.penetrated = false;
            entryImpact.phase = 'stop';
            segments.push({
              x1: curX,
              y1: curY,
              x2: hit.x,
              y2: hit.y,
              dist: hit.dist,
              totalDist: traveled + hit.dist,
              damage: curDmg,
              penetratedCount: penCount,
              impact: entryImpact,
              exitImpact: null,
            });
            break;
          }
          const ex = probeX + dx * exitT;
          const ey = probeY + dy * exitT;
          exitImpact = {
            x: ex,
            y: ey,
            dist: traveled + hit.dist + 1.5 + exitT,
            material: mat,
            kind: seg.kind,
            penetrated: true,
            phase: 'exit',
            wallRef: seg.wallRef || null,
            propRef: seg.propRef || null,
          };
          nextX = ex + dx * 2.0;
          nextY = ey + dy * 2.0;
          advanceDist = hit.dist + 1.5 + exitT + 2.0;
        } else {
          // Thin wooden door leaf
          nextX = hit.x + dx * 2.5;
          nextY = hit.y + dy * 2.5;
          advanceDist = hit.dist + 2.5;
        }
      }

      segments.push({
        x1: curX,
        y1: curY,
        x2: hit.x,
        y2: hit.y,
        dist: hit.dist,
        totalDist: traveled + hit.dist,
        damage: curDmg,
        penetratedCount: penCount,
        impact: entryImpact,
        exitImpact,
      });

      if (!canPenetrate) break;

      remPen -= spec.penCost;
      curDmg *= spec.dmgMult;
      penCount++;
      curX = nextX;
      curY = nextY;
      traveled += advanceDist;
      remRange -= advanceDist;
    }

    return { segments };
  }

  /* ========================================================================
     PURE DEEPER-FLOOR TACTICAL ARCHETYPE ENGINE (SC.Tactics)
     - Flashlight Patrol (Sweeper) beam cone & detection
     - Flanker door-graph BFS rotation planner
     - Hostage Standoff geometry & balanced precision/flank ray hit resolver
     ======================================================================== */
  function _rayCircleT(ox, oy, dx, dy, cx, cy, r, maxDist) {
    const fx = ox - cx;
    const fy = oy - cy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    const disc = b * b - 4 * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const t1 = (-b - sq) * 0.5;
    if (t1 >= 0 && t1 <= maxDist) return t1;
    const t2 = (-b + sq) * 0.5;
    if (t2 >= 0 && t2 <= maxDist) return t2;
    return null;
  }

  function computeSweeperCone(sweeper, opaqueSegments) {
    if (!sweeper || !sweeper.alive || sweeper.archetype !== 'sweeper' || sweeper.state === 'STUNNED') {
      return null;
    }
    const range = sweeper.beamRange || 255;
    const halfFov = sweeper.beamHalfFov || 0.42;
    const origin = clampMuzzleOrigin(sweeper.x, sweeper.y, sweeper.angle, 0, 0, 16, opaqueSegments);
    const poly = computeConePolygon(origin.muzzleX, origin.muzzleY, sweeper.angle, halfFov, range, opaqueSegments);
    return {
      enemyId: sweeper.id,
      x: origin.muzzleX,
      y: origin.muzzleY,
      angle: sweeper.angle,
      range,
      halfFov,
      poly,
    };
  }

  function isPointInEnemyCone(px, py, enemyCone) {
    if (!enemyCone || !enemyCone.poly || enemyCone.poly.length < 3) return false;
    const dx = px - enemyCone.x;
    const dy = py - enemyCone.y;
    if (dx * dx + dy * dy > enemyCone.range * enemyCone.range) return false;
    return pointInPolygon(px, py, enemyCone.poly);
  }

  /**
   * Pure check: returns true iff at least part of an enemy flashlight cone is
   * visible from the player's eye position (not sealed behind closed doors/walls).
   */
  function isEnemyConeVisible(eyeX, eyeY, enemyCone, opaqueSegments) {
    if (!enemyCone || !enemyCone.poly || enemyCone.poly.length < 3) return false;
    if (!opaqueSegments || !opaqueSegments.length) return true;
    if (hasLineOfSight(eyeX, eyeY, enemyCone.x, enemyCone.y, opaqueSegments)) return true;
    const poly = enemyCone.poly;
    for (let i = 1; i < poly.length; i++) {
      const vx = poly[i].x;
      const vy = poly[i].y;
      // Check slightly inset from wall hitpoint + beam midpoint so wall endpoints don't self-occlude
      const midX = enemyCone.x + (vx - enemyCone.x) * 0.55;
      const midY = enemyCone.y + (vy - enemyCone.y) * 0.55;
      if (hasLineOfSight(eyeX, eyeY, midX, midY, opaqueSegments)) return true;
      const tipX = enemyCone.x + (vx - enemyCone.x) * 0.92;
      const tipY = enemyCone.y + (vy - enemyCone.y) * 0.92;
      if (hasLineOfSight(eyeX, eyeY, tipX, tipY, opaqueSegments)) return true;
    }
    return false;
  }

  function planFlankPath(enemy, targetX, targetY, level, playerAimAngle) {
    if (!enemy || !level || !level.sectors || !level.doors) return [];
    const startSec =
      findSectorAtPoint(enemy.x, enemy.y, level.sectors) ||
      level.sectors.find((s) => s.id === enemy.sectorId);
    const goalSec = findSectorAtPoint(targetX, targetY, level.sectors);
    if (!startSec || !goalSec) return [];
    if (startSec.id === goalSec.id) {
      return [{ x: targetX, y: targetY, door: null, sectorId: goalSec.id }];
    }

    const secById = new Map();
    for (let i = 0; i < level.sectors.length; i++) {
      secById.set(level.sectors[i].id, level.sectors[i]);
    }

    // Build adjacency list using unlocked, breachable/normal interior doors (skipping Lobby/Stairwell)
    const adj = new Map();
    for (let i = 0; i < level.doors.length; i++) {
      const d = level.doors[i];
      if (!d || d.lockedStairwell || d.breachOnly) continue;
      const sa = secById.get(d.sectorA);
      const sb = secById.get(d.sectorB);
      if (!sa || !sb) continue;
      if (sa.archetype === 'STAIRWELL' || sb.archetype === 'STAIRWELL') continue;
      if (sa.archetype === 'LOBBY' || sb.archetype === 'LOBBY') continue;
      if (!adj.has(d.sectorA)) adj.set(d.sectorA, []);
      if (!adj.has(d.sectorB)) adj.set(d.sectorB, []);
      adj.get(d.sectorA).push({ nextId: d.sectorB, door: d });
      adj.get(d.sectorB).push({ nextId: d.sectorA, door: d });
    }

    // Bounded BFS (max 4 hops) collecting candidate routes to goalSec so flankers can pick a side door
    const queue = [{ secId: startSec.id, path: [], visited: new Set([startSec.id]) }];
    const routes = [];
    while (queue.length && routes.length < 6) {
      const node = queue.shift();
      if (node.path.length >= 4) continue;
      const edges = adj.get(node.secId) || [];
      for (let i = 0; i < edges.length; i++) {
        const edge = edges[i];
        if (node.visited.has(edge.nextId)) continue;
        const nextPath = node.path.concat([{ fromId: node.secId, toId: edge.nextId, door: edge.door }]);
        if (edge.nextId === goalSec.id) {
          routes.push(nextPath);
        } else {
          const nextVis = new Set(node.visited);
          nextVis.add(edge.nextId);
          queue.push({ secId: edge.nextId, path: nextPath, visited: nextVis });
        }
      }
    }

    if (!routes.length) return [];

    // Score candidate routes: prefer fewer doors, but strongly prefer entering from outside the player's aim cone!
    let bestRoute = routes[0];
    let bestScore = -1e9;
    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      const lastDoor = r[r.length - 1].door;
      let score = -r.length * 1.4;
      if (playerAimAngle != null) {
        const angFromPlayer = Math.atan2(lastDoor.cy - targetY, lastDoor.cx - targetX);
        const diff = Math.abs(normalizeAngle(angFromPlayer - playerAimAngle));
        // Higher score when door is to player's side/rear (diff near PI)
        score += diff * 1.6;
      }
      if (score > bestScore) {
        bestScore = score;
        bestRoute = r;
      }
    }

    // Compile physical waypoints: approach side -> through doorway -> exit side -> target room flank point
    const waypoints = [];
    for (let i = 0; i < bestRoute.length; i++) {
      const step = bestRoute[i];
      const d = step.door;
      const fromSec = secById.get(step.fromId);
      const toSec = secById.get(step.toId);
      if (!fromSec || !toSec) continue;

      const fromCx = fromSec.x + fromSec.w * 0.5;
      const fromCy = fromSec.y + fromSec.h * 0.5;
      const toCx = toSec.x + toSec.w * 0.5;
      const toCy = toSec.y + toSec.h * 0.5;

      let nx = 0;
      let ny = 0;
      if (d.orientation === 'H') {
        ny = toCy >= fromCy ? 1 : -1;
      } else {
        nx = toCx >= fromCx ? 1 : -1;
      }

      waypoints.push({
        x: d.cx - nx * 26,
        y: d.cy - ny * 26,
        door: d,
        sectorId: step.fromId,
        isDoorApproach: true,
      });
      waypoints.push({
        x: d.cx + nx * 30,
        y: d.cy + ny * 30,
        door: d,
        sectorId: step.toId,
        isDoorExit: true,
      });
    }

    waypoints.push({ x: targetX, y: targetY, door: null, sectorId: goalSec.id });
    return waypoints;
  }

  function computeStandoffGeometry(captor) {
    const ang = captor.angle || 0;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const perpX = -sin;
    const perpY = cos;
    return {
      hostageX: captor.x + cos * 14 - perpX * 2.5,
      hostageY: captor.y + sin * 14 - perpY * 2.5,
      exposedHeadX: captor.x + cos * 3 + perpX * 10.0,
      exposedHeadY: captor.y + sin * 3 + perpY * 10.0,
      exposedHeadRadius: 9.0,
    };
  }

  function resolveStandoffRayHit(ox, oy, dx, dy, maxDist, captor, hostage) {
    if (!captor || !captor.alive) return null;
    const geom = computeStandoffGeometry(captor);
    const hx = hostage ? hostage.x : geom.hostageX;
    const hy = hostage ? hostage.y : geom.hostageY;

    const tBody = _rayCircleT(ox, oy, dx, dy, captor.x, captor.y, 13.5, maxDist);
    const tHead = _rayCircleT(ox, oy, dx, dy, geom.exposedHeadX, geom.exposedHeadY, geom.exposedHeadRadius, maxDist);
    const tHostage =
      hostage && hostage.alive ? _rayCircleT(ox, oy, dx, dy, hx, hy, 11.5, maxDist) : null;

    const tCaptor = tHead !== null && (tBody === null || tHead < tBody) ? tHead : tBody;

    if (tCaptor === null && tHostage === null) return null;

    // 1. Rear / side flank shot: hits captor cleanly before reaching hostage
    if (tCaptor !== null && (tHostage === null || tCaptor < tHostage - 1)) {
      const hitHead = tHead !== null;
      return { kind: 'enemy', t: tCaptor, isHeadshot: hitHead };
    }

    // 2. Frontal precision headshot: ray threads cleanly onto captor's exposed peeked head without plowing through hostage's center
    if (tHead !== null && tHostage !== null) {
      const headPerp = Math.abs((geom.exposedHeadX - ox) * dy - (geom.exposedHeadY - oy) * dx);
      const hostagePerp = Math.abs((hx - ox) * dy - (hy - oy) * dx);
      if (headPerp <= 8.0 && hostagePerp >= 5.5) {
        return { kind: 'enemy', t: tHead, isHeadshot: true };
      }
    }

    // 3. Sloppy frontal center-mass shot hits the human shield
    if (tHostage !== null) {
      return { kind: 'civilian', t: tHostage, isHeadshot: false };
    }

    return null;
  }

  /* ========================================================================
     PURE WAR THUNDER-STYLE KILL CAM ENGINE (SC.KillCam)
     - Records incoming enemy hits with exact multi-segment ballistic paths
     - Evaluates 3-phase camera pan (killer lock -> bullet flight -> impact/overview)
     ======================================================================== */
  const KILLCAM_DURATION_SEC = 4.0;
  const KILLCAM_MAX_RECENT_HITS = 8;
  const KILLCAM_RECENT_WINDOW_SEC = 15.0;

  function _easeInOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  function _easeOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return 1 - Math.pow(1 - x, 3);
  }

  function formatArchetypeLabel(archetype, heavy) {
    if (archetype === 'sweeper') return 'FLASHLIGHT PATROL';
    if (archetype === 'flanker') return 'FLANKER';
    if (archetype === 'standoff') return 'HOSTAGE TAKER';
    if (archetype === 'roamer') return 'CORRIDOR PATROL';
    if (heavy) return 'HEAVY HOSTILE';
    return 'HOSTILE';
  }

  function formatWeaponLabel(weaponId) {
    if (weaponId === 'm4a1') return 'M4A1';
    if (weaponId === 'mp9s') return 'MP9';
    if (weaponId === 'm1014') return 'M1014';
    if (weaponId === 'usp45') return 'USP .45';
    if (weaponId === 'p90') return 'P90';
    return String(weaponId || 'RIFLE').toUpperCase();
  }

  function createHitHistory() {
    return [];
  }

  function _computeSegmentsLength(segments) {
    if (!segments || !segments.length) return 0;
    let total = 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      total += Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    }
    return total;
  }

  function recordIncomingHit(history, hit) {
    if (!Array.isArray(history) || !hit) return history || [];
    const ts = hit.timestamp != null ? hit.timestamp : 0;
    const segs = Array.isArray(hit.segments) && hit.segments.length
      ? hit.segments.map((s) => ({
          x1: s.x1,
          y1: s.y1,
          x2: s.x2,
          y2: s.y2,
          penetrated: !!s.penetrated,
          material: s.material || null,
          entryX: s.entryX != null ? s.entryX : null,
          entryY: s.entryY != null ? s.entryY : null,
          exitX: s.exitX != null ? s.exitX : null,
          exitY: s.exitY != null ? s.exitY : null,
        }))
      : [
          {
            x1: hit.shooterX,
            y1: hit.shooterY,
            x2: hit.impactX,
            y2: hit.impactY,
            penetrated: false,
            material: null,
            entryX: null,
            entryY: null,
            exitX: null,
            exitY: null,
          },
        ];

    const record = {
      shooterId: hit.shooterId || 'unknown',
      shooterArchetype: hit.shooterArchetype || 'guard',
      shooterHeavy: !!hit.shooterHeavy,
      shooterWeapon: hit.shooterWeapon || 'mp9s',
      shooterX: hit.shooterX,
      shooterY: hit.shooterY,
      impactX: hit.impactX,
      impactY: hit.impactY,
      damage: Math.round(hit.damage || 0),
      isFatal: !!hit.isFatal,
      penetratedMaterials: Array.isArray(hit.penetratedMaterials) ? hit.penetratedMaterials.slice() : [],
      segments: segs,
      totalLength: _computeSegmentsLength(segs),
      timestamp: ts,
    };

    history.push(record);
    // Prune stale hits outside the recent window while capping buffer size
    const cutoff = ts - KILLCAM_RECENT_WINDOW_SEC;
    while (history.length > 0 && history[0].timestamp < cutoff) {
      history.shift();
    }
    while (history.length > KILLCAM_MAX_RECENT_HITS + 1) {
      history.shift();
    }
    return history;
  }

  function selectRecentHitsForReplay(history, fatalTimestamp) {
    if (!Array.isArray(history) || !history.length) return [];
    const cutoff = (fatalTimestamp != null ? fatalTimestamp : 0) - KILLCAM_RECENT_WINDOW_SEC;
    const out = [];
    for (let i = 0; i < history.length; i++) {
      const h = history[i];
      if (!h || h.isFatal) continue;
      if (h.timestamp >= cutoff) out.push(h);
    }
    return out.slice(-KILLCAM_MAX_RECENT_HITS);
  }

  function samplePolylineAtProgress(segments, progress) {
    if (!segments || !segments.length) {
      return { tipX: 0, tipY: 0, partialSegments: [], penetrationNodes: [] };
    }
    const clamped = Math.max(0, Math.min(1, progress));
    const totalLen = _computeSegmentsLength(segments);
    if (totalLen <= 0.0001) {
      const s0 = segments[0];
      return {
        tipX: s0.x1,
        tipY: s0.y1,
        partialSegments: [],
        penetrationNodes: [],
      };
    }

    const targetDist = totalLen * clamped;
    let accum = 0;
    const partialSegments = [];
    const penetrationNodes = [];
    let tipX = segments[0].x1;
    let tipY = segments[0].y1;

    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const segLen = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
      if (segLen <= 0.0001) continue;

      if (i > 0 && s.penetrated && accum <= targetDist) {
        penetrationNodes.push({
          x: s.entryX != null ? s.entryX : s.x1,
          y: s.entryY != null ? s.entryY : s.y1,
          material: s.material || 'drywall',
        });
      }

      if (accum + segLen <= targetDist) {
        partialSegments.push({ x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, penetrated: !!s.penetrated });
        accum += segLen;
        tipX = s.x2;
        tipY = s.y2;
      } else {
        const frac = Math.max(0, Math.min(1, (targetDist - accum) / segLen));
        tipX = s.x1 + (s.x2 - s.x1) * frac;
        tipY = s.y1 + (s.y2 - s.y1) * frac;
        if (frac > 0.001) {
          partialSegments.push({ x1: s.x1, y1: s.y1, x2: tipX, y2: tipY, penetrated: !!s.penetrated });
        }
        break;
      }
    }

    return { tipX, tipY, partialSegments, penetrationNodes };
  }

  function buildKillCamState(fatalShot, history, meta) {
    const info = meta || {};
    const recentHits = selectRecentHitsForReplay(history, fatalShot ? fatalShot.timestamp : 0);
    const assisterSet = new Set();
    for (let i = 0; i < recentHits.length; i++) {
      const sid = recentHits[i].shooterId;
      if (sid && (!fatalShot || sid !== fatalShot.shooterId)) {
        assisterSet.add(sid);
      }
    }

    const levelW = info.levelWidth || 1200;
    const levelH = info.levelHeight || 900;
    const viewW = info.viewW || 1280;
    const viewH = info.viewH || 720;
    // Zoom that frames the entire floor cleanly with room for top/bottom kill cam letterbox strips
    const fitW = (viewW - 90) / Math.max(320, levelW);
    const fitH = (viewH - 140) / Math.max(240, levelH);
    const overviewZoom = Math.max(0.58, Math.min(0.95, Math.min(fitW, fitH)));

    return {
      active: true,
      elapsed: 0,
      duration: KILLCAM_DURATION_SEC,
      mode: info.mode || 'sweep',
      floorNumber: info.floorNumber || 1,
      fatalShot,
      recentHits,
      assisterIds: Array.from(assisterSet),
      levelCenterX: levelW * 0.5,
      levelCenterY: levelH * 0.5,
      overviewZoom,
      impactSoundPlayed: false,
      flightSoundPlayed: false,
    };
  }

  function evaluateKillCamFrame(kc, elapsed) {
    if (!kc || !kc.fatalShot) return null;
    const t = Math.max(0, elapsed != null ? elapsed : kc.elapsed || 0);
    const dur = kc.duration || KILLCAM_DURATION_SEC;
    const fs = kc.fatalShot;

    const lockEnd = 0.65;
    const flightEnd = 2.25;

    const killerX = fs.shooterX;
    const killerY = fs.shooterY;
    const victimX = fs.impactX;
    const victimY = fs.impactY;

    let phase = 'LOCK_ON';
    let projectileProgress = 0;
    let cameraX = killerX;
    let cameraY = killerY;
    let cameraZoom = 1.24;
    let recentHitsAlpha = 0;
    let impactPulse = 0;

    if (t < lockEnd) {
      phase = 'LOCK_ON';
      const f = _easeOutCubic(t / lockEnd);
      projectileProgress = 0;
      cameraX = killerX;
      cameraY = killerY;
      cameraZoom = 1.15 + 0.11 * f;
      recentHitsAlpha = f * 0.68;
      impactPulse = 0;
    } else if (t < flightEnd) {
      phase = 'FLIGHT';
      const f = _easeInOutCubic((t - lockEnd) / (flightEnd - lockEnd));
      projectileProgress = f;
      const sample = samplePolylineAtProgress(fs.segments, f);
      cameraX = sample.tipX;
      cameraY = sample.tipY;
      cameraZoom = 1.26 - 0.16 * f;
      recentHitsAlpha = 0.68;
      impactPulse = 0;
    } else {
      phase = 'IMPACT';
      const post = Math.max(0, Math.min(1, (t - flightEnd) / Math.max(0.01, dur - flightEnd)));
      const settle = _easeOutCubic(Math.min(1, post * 1.45));
      projectileProgress = 1;
      // Blend from victim impact toward whole-floor overview centered between floor center & engagement midpoint
      const engageX = (killerX + victimX) * 0.5;
      const engageY = (killerY + victimY) * 0.5;
      const targetX = engageX * 0.45 + (kc.levelCenterX || engageX) * 0.55;
      const targetY = engageY * 0.45 + (kc.levelCenterY || engageY) * 0.55;
      cameraX = victimX + (targetX - victimX) * settle;
      cameraY = victimY + (targetY - victimY) * settle;
      cameraZoom = 1.10 + ((kc.overviewZoom || 0.78) - 1.10) * settle;
      recentHitsAlpha = 0.76;
      impactPulse = Math.max(0, 1 - (t - flightEnd) / 0.85);
    }

    const sampled = samplePolylineAtProgress(fs.segments, projectileProgress);

    return {
      phase,
      progress: Math.max(0, Math.min(1, t / dur)),
      projectileProgress,
      tipX: sampled.tipX,
      tipY: sampled.tipY,
      partialSegments: sampled.partialSegments,
      penetrationNodes: sampled.penetrationNodes,
      cameraX,
      cameraY,
      cameraZoom,
      recentHitsAlpha,
      impactPulse,
      done: t >= dur,
    };
  }

  SC.KillCam = {
    DURATION_SEC: KILLCAM_DURATION_SEC,
    MAX_RECENT_HITS: KILLCAM_MAX_RECENT_HITS,
    RECENT_WINDOW_SEC: KILLCAM_RECENT_WINDOW_SEC,
    formatArchetypeLabel,
    formatWeaponLabel,
    createHitHistory,
    recordIncomingHit,
    selectRecentHitsForReplay,
    samplePolylineAtProgress,
    buildKillCamState,
    evaluateKillCamFrame,
  };

  SC.Tactics = {
    computeSweeperCone,
    isPointInEnemyCone,
    isEnemyConeVisible,
    planFlankPath,
    computeStandoffGeometry,
    resolveStandoffRayHit,
  };

  SC.Ballistics = {
    MATERIALS: BALLISTIC_MATERIALS,
    collectBallisticSegments,
    tracePenetratingRay,
  };

  SC.Stealth = {
    countSegmentBarriers,
    computeEffectiveHearingRange,
    propagateNoise,
    canEnemySeePoint,
    checkCorpseVisibility,
    checkLaserVisibility,
  };

  SC.Lighting = {
    normalizeAngle,
    raySegmentIntersect,
    castRay,
    hasLineOfSight,
    computeConePolygon,
    computeOmniPolygon,
    computeVisibilityPolygon,
    findBodyInsideClosedRoom,
    findSectorAtPoint,
    computeBounceCeiling,
    updateBounceAlpha,
    pointInPolygon,
    isPointLitByDirectFlash,
    markSpottedHostages,
    ENEMY_LINGER_MAX_SEC,
    ENEMY_LINGER_PEAK_ALPHA,
    computeDirectLightPersistence,
    updateEnemyLightLinger,
    computeEnemyLingerAlpha,
    isSectorClearOfHostiles,
    clampPointAlongSegment,
    clampMuzzleOrigin,
    collectOpaqueSegments,
    getDoorLeafSegment,
    LightingRenderer,
  };
})(typeof window !== 'undefined' ? window : globalThis);
