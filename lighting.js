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
        segs.push({ x1, y1, x2, y2: y1, kind: 'prop' });
        segs.push({ x1: x2, y1, x2, y2, kind: 'prop' });
        segs.push({ x1: x2, y1: y2, x2: x1, y2, kind: 'prop' });
        segs.push({ x1, y1: y2, x2: x1, y2: y1, kind: 'prop' });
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
   */
  function getDoorLeafSegment(door) {
    const swingAngle = door.baseAngle + door.currentAngle;
    return {
      x1: door.hingeX,
      y1: door.hingeY,
      x2: door.hingeX + Math.cos(swingAngle) * door.length,
      y2: door.hingeY + Math.sin(swingAngle) * door.length,
      kind: 'door',
      doorRef: door,
    };
  }

  /**
   * Creates an offscreen compositing lighting renderer + dust mote pool.
   */
  class LightingRenderer {
    constructor() {
      this.worldCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      this.maskCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      this.worldCtx = this.worldCanvas ? this.worldCanvas.getContext('2d') : null;
      this.maskCtx = this.maskCanvas ? this.maskCanvas.getContext('2d') : null;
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
      if (!this.worldCanvas || !this.maskCanvas) return;
      if (this.width !== pxWidth || this.height !== pxHeight) {
        this.width = pxWidth;
        this.height = pxHeight;
        this.worldCanvas.width = pxWidth;
        this.worldCanvas.height = pxHeight;
        this.maskCanvas.width = pxWidth;
        this.maskCanvas.height = pxHeight;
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

        // Tight self-shoulder rim outside conePoly clip so operator silhouette stays crisp at beam base
        const selfHalo = mctx.createRadialGradient(
          lightState.bodyX,
          lightState.bodyY,
          4,
          lightState.bodyX,
          lightState.bodyY,
          42
        );
        selfHalo.addColorStop(0, `rgba(255, 244, 220, ${0.88 * capFlicker})`);
        selfHalo.addColorStop(0.55, `rgba(255, 240, 210, ${0.46 * capFlicker})`);
        selfHalo.addColorStop(1, 'rgba(255, 244, 220, 0)');
        mctx.fillStyle = selfHalo;
        mctx.beginPath();
        mctx.arc(lightState.bodyX, lightState.bodyY, 42, 0, TWO_PI);
        mctx.fill();
      } else if (lightState.bodyX != null) {
        // Flashlight OFF: barely perceptible 18px ultra-dim NV/outline cue around boots only
        const micro = mctx.createRadialGradient(
          lightState.bodyX,
          lightState.bodyY,
          2,
          lightState.bodyX,
          lightState.bodyY,
          24
        );
        micro.addColorStop(0, 'rgba(180, 190, 200, 0.14)');
        micro.addColorStop(1, 'rgba(0, 0, 0, 0)');
        mctx.fillStyle = micro;
        mctx.beginPath();
        mctx.arc(lightState.bodyX, lightState.bodyY, 24, 0, TWO_PI);
        mctx.fill();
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

      if (lightState.enemyCones && lightState.enemyCones.length) {
        for (let i = 0; i < lightState.enemyCones.length; i++) {
          const ec = lightState.enemyCones[i];
          if (!ec.poly || ec.poly.length < 3) continue;
          mctx.save();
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
     * Applies mask onto worldCanvas and draws result onto target main ctx.
     */
    compositeToMain(mainCtx) {
      if (!this.worldCtx || !this.maskCanvas) return;
      this.worldCtx.save();
      this.worldCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.worldCtx.globalCompositeOperation = 'destination-in';
      this.worldCtx.drawImage(this.maskCanvas, 0, 0);
      this.worldCtx.restore();

      mainCtx.save();
      mainCtx.setTransform(1, 0, 0, 1, 0, 0);
      mainCtx.drawImage(this.worldCanvas, 0, 0);
      mainCtx.restore();
    }
  }

  SC.Lighting = {
    normalizeAngle,
    raySegmentIntersect,
    castRay,
    hasLineOfSight,
    computeConePolygon,
    computeOmniPolygon,
    findBodyInsideClosedRoom,
    findSectorAtPoint,
    computeBounceCeiling,
    updateBounceAlpha,
    pointInPolygon,
    collectOpaqueSegments,
    getDoorLeafSegment,
    LightingRenderer,
  };
})(typeof window !== 'undefined' ? window : globalThis);
