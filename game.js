/* ==========================================================================
   SECTOR CLEAR — game.js
   Core state machine, physics, sliding collision, operator lean/reload/breach,
   enemy AI state machine, Speedrun + Ghost Replay, Sweep + Stairwell Ascent,
   live Title backdrop, live Workbench range canvas, 6-pass render pipeline
   ========================================================================== */
(function (root) {
  'use strict';

  const SC = (root.SectorClear = root.SectorClear || {});
  const TWO_PI = Math.PI * 2;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function damp(a, b, lambda, dt) {
    return lerp(a, b, 1 - Math.exp(-lambda * dt));
  }

  function lerpAngle(a, b, t) {
    let diff = SC.Lighting.normalizeAngle(b - a);
    return a + diff * t;
  }

  function formatTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    return s.toFixed(2) + 's';
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /**
   * Solid Circle-vs-AABB sliding collision resolution.
   */
  function resolveCircleRect(ent, radius, rect) {
    const cx = clamp(ent.x, rect.x, rect.x + rect.w);
    const cy = clamp(ent.y, rect.y, rect.y + rect.h);
    const dx = ent.x - cx;
    const dy = ent.y - cy;
    const distSq = dx * dx + dy * dy;
    if (distSq >= radius * radius) return false;

    const dist = Math.sqrt(distSq);
    if (dist > 1e-4) {
      const push = radius - dist;
      ent.x += (dx / dist) * push;
      ent.y += (dy / dist) * push;
    } else {
      // Deep overlap fallback: push out along nearest edge
      const left = Math.abs(ent.x - rect.x);
      const right = Math.abs(rect.x + rect.w - ent.x);
      const top = Math.abs(ent.y - rect.y);
      const bot = Math.abs(rect.y + rect.h - ent.y);
      const m = Math.min(left, right, top, bot);
      if (m === left) ent.x = rect.x - radius;
      else if (m === right) ent.x = rect.x + rect.w + radius;
      else if (m === top) ent.y = rect.y - radius;
      else ent.y = rect.y + rect.h + radius;
    }
    return true;
  }

  /**
   * Solid Circle-vs-Segment collision (used for closed / swinging hinged doors).
   */
  function resolveCircleSegment(ent, radius, x1, y1, x2, y2) {
    const vx = x2 - x1;
    const vy = y2 - y1;
    const lenSq = vx * vx + vy * vy;
    if (lenSq < 1e-4) return false;
    const t = clamp(((ent.x - x1) * vx + (ent.y - y1) * vy) / lenSq, 0, 1);
    const px = x1 + vx * t;
    const py = y1 + vy * t;
    const dx = ent.x - px;
    const dy = ent.y - py;
    const distSq = dx * dx + dy * dy;
    const minD = radius + 4;
    if (distSq >= minD * minD) return false;
    const dist = Math.sqrt(distSq);
    if (dist > 1e-4) {
      const push = minD - dist;
      ent.x += (dx / dist) * push;
      ent.y += (dy / dist) * push;
    }
    return true;
  }

  /**
   * Ray vs Circle intersection (for snappy hitscan ballistics & laser dots).
   */
  function rayCircleIntersect(ox, oy, dx, dy, cx, cy, radius, maxDist) {
    const fx = ox - cx;
    const fy = oy - cy;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - radius * radius;
    let disc = b * b - 4 * c;
    if (disc < 0) return null;
    disc = Math.sqrt(disc);
    const t1 = (-b - disc) * 0.5;
    if (t1 >= 0 && t1 <= maxDist) return t1;
    const t2 = (-b + disc) * 0.5;
    if (t2 >= 0 && t2 <= maxDist) return t2;
    return null;
  }

  /**
   * Draws procedural top-down tactical operator OR hostile OR civilian sprite.
   */
  function drawTacticalOperator(ctx, opts) {
    const {
      x,
      y,
      angle,
      leanOffsetX,
      leanOffsetY,
      stridePhase,
      recoilOffset,
      weaponId,
      loadout,
      isPlayer,
      torsoColor,
      helmetColor,
      accentColor,
      heavy,
      hitFlash,
      stunSway,
      telegraph,
      awareness,
      archetype,
      holdingHostage,
    } = opts;

    const scale = heavy ? 1.18 : 1.0;

    // 1. Contact Shadow & 2. Planted Boots (Stay anchored at actual body x, y during Q/E lean!)
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    // Contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    ctx.beginPath();
    ctx.ellipse(-1, 1, 13, 14, 0, 0, TWO_PI);
    ctx.fill();

    // Alternating boots driven by stride distance
    const stride = Math.sin(stridePhase || 0) * 4.5;
    ctx.fillStyle = '#14171b';
    ctx.fillRect(stride - 2, -8.5, 7.5, 4.2);
    ctx.fillRect(-stride - 2, 4.3, 7.5, 4.2);
    ctx.restore();

    // 3–6. Upper Body, Plate Carrier, Forearms, Dynamic Weapon & Helmet (Shifts laterally on Q/E lean!)
    ctx.save();
    ctx.translate(x + (leanOffsetX || 0), y + (leanOffsetY || 0));
    ctx.rotate(angle + (stunSway || 0));
    ctx.scale(scale, scale);

    // Torso / Plate Carrier (~28-30px shoulder span)
    ctx.fillStyle = hitFlash > 0 ? '#e5e7eb' : torsoColor || '#3f4a3c';
    ctx.beginPath();
    ctx.roundRect(-8, -13.5, 16, 27, 6);
    ctx.fill();
    ctx.strokeStyle = '#181c20';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Shoulder pads
    ctx.fillStyle = '#252a30';
    ctx.fillRect(-6, -13.5, 10, 4.2);
    ctx.fillRect(-6, 9.3, 10, 4.2);

    // Subtle chest plate webbing + magazine pouches
    ctx.fillStyle = 'rgba(20, 23, 26, 0.45)';
    ctx.fillRect(1, -8, 5, 16);
    ctx.fillStyle = accentColor || '#2f372d';
    ctx.fillRect(2, -7, 3.5, 4);
    ctx.fillRect(2, -2, 3.5, 4);
    ctx.fillRect(2, 3, 3.5, 4);

    // Tiny radio antenna nub on left rear shoulder (player)
    if (isPlayer) {
      ctx.strokeStyle = '#1a1e22';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-6, -10);
      ctx.lineTo(-12, -13);
      ctx.stroke();
    }

    // Articulated Forearms gripping the actual weapon silhouette
    const kick = recoilOffset || 0;
    const wId = weaponId || 'mp9s';
    const ld = loadout || { light: 'stock_bulb', muzzle: 'flash_hider', optic: 'iron_sights', mag: 'std_mag' };

    ctx.strokeStyle = '#2c3238';
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    if (wId === 'usp45') {
      // Two-handed extended pistol grip
      ctx.beginPath();
      ctx.moveTo(4, -9);
      ctx.lineTo(13 - kick, -1.5);
      ctx.moveTo(4, 9);
      ctx.lineTo(13 - kick, 1.5);
      ctx.stroke();
    } else {
      // Carbine / SMG / Shotgun support & trigger arms
      ctx.beginPath();
      ctx.moveTo(3, -10);
      ctx.lineTo(15 - kick, -2.2);
      ctx.moveTo(3, 9.5);
      ctx.lineTo(10 - kick, 2.5);
      ctx.stroke();
    }

    // Gloved hands
    ctx.fillStyle = '#1c1f24';
    ctx.beginPath();
    ctx.arc(wId === 'usp45' ? 13 - kick : 15 - kick, wId === 'usp45' ? 0 : -1.8, 2.5, 0, TWO_PI);
    ctx.arc(wId === 'usp45' ? 11 - kick : 9.5 - kick, 2.2, 2.3, 0, TWO_PI);
    ctx.fill();

    // Dynamic Weapon Silhouette + Visual Attachments
    ctx.save();
    ctx.translate(-kick, 0);

    if (wId === 'mp9s') {
      // Compact SMG body + short barrel/foregrip
      ctx.fillStyle = '#1b1f24';
      ctx.fillRect(6, -2.4, 13, 4.8);
      ctx.fillStyle = '#2e343b';
      ctx.fillRect(8, -1.6, 8, 3.2);
      ctx.fillStyle = '#121519';
      ctx.fillRect(19, -1.2, 4, 2.4);
    } else if (wId === 'usp45') {
      // Compact pistol slide
      ctx.fillStyle = '#23282f';
      ctx.fillRect(10, -1.8, 10, 3.6);
      ctx.fillStyle = '#39404a';
      ctx.fillRect(12, -1.1, 6, 2.2);
    } else if (wId === 'm1014') {
      // Chunky shotgun receiver + wider barrel/tube
      ctx.fillStyle = '#191d22';
      ctx.fillRect(2, -2.8, 16, 5.6);
      ctx.fillStyle = '#333a42';
      ctx.fillRect(18, -2.1, 9, 4.2);
      ctx.fillStyle = '#23272c';
      ctx.fillRect(-3, -2.0, 5, 4.0);
    } else if (wId === 'mk18') {
      // Sleek SBR with thicker quad rail profile
      ctx.fillStyle = '#1c2026';
      ctx.fillRect(1, -2.4, 14, 4.8);
      ctx.fillStyle = '#3a342c'; // subtle flat-dark-earth rail accent
      ctx.fillRect(14, -2.2, 10, 4.4);
      ctx.fillStyle = '#15181d';
      ctx.fillRect(24, -1.1, 3.5, 2.2);
    } else {
      // M4A1 CQB standard carbine
      ctx.fillStyle = '#181c21';
      ctx.fillRect(1, -2.2, 14, 4.4);
      ctx.fillStyle = '#2e343c';
      ctx.fillRect(14, -1.9, 10, 3.8);
      ctx.fillStyle = '#14171c';
      ctx.fillRect(24, -1.0, 4, 2.0);
    }

    // Visual Muzzle Attachment
    const barrelTip = wId === 'usp45' ? 20 : wId === 'mp9s' ? 23 : 27;
    if (ld.muzzle === 'suppressor') {
      ctx.fillStyle = '#14171a';
      ctx.fillRect(barrelTip, -2.0, 8.5, 4.0);
      ctx.strokeStyle = '#343b44';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(barrelTip, -2.0, 8.5, 4.0);
    } else if (ld.muzzle === 'compensator') {
      ctx.fillStyle = '#434b54';
      ctx.fillRect(barrelTip, -1.9, 4.2, 3.8);
      ctx.fillStyle = '#111418';
      ctx.fillRect(barrelTip + 1.2, -1.9, 1.2, 3.8);
    }

    // Visual Light Module bezel (brightened on player & Flashlight Patrol sweepers)
    const lampW = ld.light === 'flood_lens' ? 3.2 : ld.light === 'tight_beam' ? 4.8 : 3.6;
    ctx.fillStyle = '#4a525c';
    ctx.fillRect(barrelTip - 5, 1.8, lampW, 2.2);
    ctx.fillStyle = archetype === 'sweeper' ? '#ffe4ad' : '#fff2d6';
    ctx.fillRect(barrelTip - 5 + lampW - 0.8, 2.1, archetype === 'sweeper' ? 1.5 : 1.0, 1.6);

    // Visual Optic housing
    if (ld.optic === 'red_dot') {
      ctx.fillStyle = '#252b32';
      ctx.fillRect(9, -2.2, 4.5, 4.4);
      ctx.fillStyle = '#b84444';
      ctx.fillRect(10.5, -0.7, 1.5, 1.4);
    } else if (ld.optic === 'green_laser' || ld.optic === 'ir_laser') {
      ctx.fillStyle = '#2d333a';
      ctx.fillRect(barrelTip - 6, -3.7, 4.2, 1.9);
      ctx.fillStyle = ld.optic === 'green_laser' ? '#3aff7a' : '#ff3b30';
      ctx.fillRect(barrelTip - 2.2, -3.2, 1.0, 1.0);
    }

    ctx.restore();

    // Hostage Standoff grip arm reaching forward onto hostage shoulder
    if (holdingHostage) {
      ctx.strokeStyle = torsoColor || '#262b31';
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(2, -7.5);
      ctx.lineTo(12, -5.0);
      ctx.stroke();
      ctx.fillStyle = '#1c1f24';
      ctx.beginPath();
      ctx.arc(13, -4.8, 2.3, 0, TWO_PI);
      ctx.fill();
    }

    // 5. High-Cut Helmet & Comms / Bandana (offset +3, +8.5 on standoff captors to expose right temple for clean headshot)
    const headOx = holdingHostage ? 3 : 0;
    const headOy = holdingHostage ? 10.0 : 0;
    ctx.save();
    ctx.translate(headOx, headOy);
    ctx.fillStyle = hitFlash > 0 ? '#ffffff' : helmetColor || '#262b31';
    ctx.beginPath();
    ctx.arc(0, 0, 7.6, 0, TWO_PI);
    ctx.fill();
    ctx.strokeStyle = '#121519';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Side ear-pro cup nubs
    ctx.fillStyle = archetype === 'flanker' ? '#2c5364' : '#181c21';
    ctx.fillRect(-2.5, -9.2, 5, 2.2);
    ctx.fillRect(-2.5, 7.0, 5, 2.2);

    // Front NVG mount bracket (player) or archetype accent stripe (hostile)
    if (isPlayer) {
      ctx.fillStyle = '#3c434c';
      ctx.fillRect(5.2, -2.4, 3.0, 4.8);
    } else if (accentColor && accentColor !== '#232629') {
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = archetype === 'standoff' || archetype === 'sweeper' ? 2.5 : 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 6.2, -1.2, 1.2);
      ctx.stroke();
    }

    // Subtle dull crescent highlight on top-front so facing direction reads immediately
    ctx.strokeStyle = 'rgba(225, 232, 240, 0.28)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, 5.2, -0.85, 0.85);
    ctx.stroke();
    ctx.restore();

    // Hostile telegraph shoulder glint (amber/crimson standoff warning at peeked temple)
    if (telegraph > 0) {
      ctx.fillStyle = holdingHostage
        ? `rgba(245, 166, 56, ${0.52 + Math.sin(telegraph * 18) * 0.34})`
        : `rgba(255, 86, 64, ${0.45 + Math.sin(telegraph * 28) * 0.35})`;
      ctx.beginPath();
      ctx.arc(holdingHostage ? barrelTip : barrelTip + 2, holdingHostage ? 6 : 0, 3.2, 0, TWO_PI);
      ctx.fill();
    }

    ctx.restore();

    // Subtle diegetic awareness indicator drawn on illuminated hostiles ONLY (stays hidden in dark!)
    if (!isPlayer && awareness >= 0.35) {
      const high = awareness >= 0.65;
      ctx.save();
      ctx.translate(x, y - (heavy ? 18 : 15));
      ctx.font = '700 10px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = high ? 'rgba(235, 82, 70, 0.92)' : 'rgba(225, 178, 72, 0.88)';
      ctx.fillText(high ? '!' : '?', 0, 0);
      ctx.restore();
    }
  }

  /**
   * Draws a persistent fallen hostile corpse lying flat on the floor with
   * darkened tactical vest, splayed limbs, blood pool, and dropped weapon.
   */
  function drawCorpse(ctx, c) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.angle);

    // Subtle dark crimson pool beneath body
    ctx.fillStyle = 'rgba(72, 16, 18, 0.52)';
    ctx.beginPath();
    ctx.ellipse(-2, 1, c.heavy ? 17 : 14, c.heavy ? 11 : 9, 0.25, 0, TWO_PI);
    ctx.fill();

    // Splayed legs & boots
    ctx.strokeStyle = '#1b1e23';
    ctx.lineWidth = c.heavy ? 5.2 : 4.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, -3);
    ctx.lineTo(-16, -6.5);
    ctx.moveTo(-4, 3);
    ctx.lineTo(-15, 5.5);
    ctx.stroke();

    // Splayed arms
    ctx.strokeStyle = '#20242a';
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.moveTo(4, -7);
    ctx.lineTo(12, -11);
    ctx.moveTo(4, 7);
    ctx.lineTo(10, 12);
    ctx.stroke();

    // Fallen torso / plate carrier
    ctx.fillStyle = c.heavy ? '#181b20' : c.armor > 0 ? '#24282e' : '#1d2024';
    ctx.beginPath();
    ctx.roundRect(-7, -9, 15, 18, 4);
    ctx.fill();
    ctx.strokeStyle = '#101216';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Helmet / head resting slightly offset
    ctx.fillStyle = c.heavy ? '#14171b' : '#22262b';
    ctx.beginPath();
    ctx.arc(10, 0.5, c.heavy ? 6.6 : 5.8, 0, TWO_PI);
    ctx.fill();
    if (c.accent && c.accent !== '#232629') {
      ctx.strokeStyle = c.accent;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(10, 0.5, 5.2, -1.1, 1.1);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Dropped weapon lying beside corpse
    ctx.save();
    ctx.translate(6, 13);
    ctx.rotate(0.45);
    ctx.fillStyle = '#14171a';
    ctx.fillRect(-8, -1.5, c.weaponId === 'm1014' || c.weaponId === 'm4a1' ? 18 : 13, 3);
    ctx.restore();

    ctx.restore();
  }

  /**
   * Draws a No-Shoot Civilian with clearly visible raised empty hands so
   * instant target ID works in a split-second beam sweep.
   */
  function drawCivilian(ctx, civ, time) {
    ctx.save();
    ctx.translate(civ.x, civ.y);
    ctx.rotate(civ.angle + Math.sin(time * 2.4 + civ.cowerPhase) * 0.08);

    // Contact shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.ellipse(0, 1, 11, 12, 0, 0, TWO_PI);
    ctx.fill();

    // Desaturated denim / beige / soft grey civilian jacket
    ctx.fillStyle = civ.hit ? '#7a3030' : civ.shirt;
    ctx.beginPath();
    ctx.roundRect(-6.5, -11.5, 13, 23, 5);
    ctx.fill();
    ctx.strokeStyle = '#1e2227';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Clearly visible raised empty arms & open pale hands out in front/sides
    const trembleSpd = civ.isShieldHostage ? 10.5 : 4.2;
    const sway = Math.sin(time * trembleSpd + civ.cowerPhase) * (civ.isShieldHostage ? 1.4 : 1.1);
    ctx.strokeStyle = civ.shirt;
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(2, -9.5);
    ctx.lineTo(civ.isShieldHostage ? 9.5 : 11, (civ.isShieldHostage ? -9.5 : -11) + sway);
    ctx.moveTo(2, 9.5);
    ctx.lineTo(civ.isShieldHostage ? 9.5 : 11, (civ.isShieldHostage ? 9.5 : 11) - sway);
    ctx.stroke();

    // Open empty hands (unmistakable pale skin tone, no rifle silhouette)
    ctx.fillStyle = '#d4b59c';
    ctx.beginPath();
    ctx.arc(civ.isShieldHostage ? 10.8 : 12.5, (civ.isShieldHostage ? -9.8 : -11.5) + sway, 3.1, 0, TWO_PI);
    ctx.arc(civ.isShieldHostage ? 10.8 : 12.5, (civ.isShieldHostage ? 9.8 : 11.5) - sway, 3.1, 0, TWO_PI);
    ctx.fill();

    // Head (hair/skin, no tactical helmet)
    ctx.fillStyle = '#38302a';
    ctx.beginPath();
    ctx.arc(0, 0, 6.2, 0, TWO_PI);
    ctx.fill();
    ctx.fillStyle = '#c8a88e';
    ctx.beginPath();
    ctx.arc(2.5, 0, 3.8, -1.1, 1.1);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Draws realistic storytelling room props.
   */
  function drawProps(ctx, level, time) {
    if (!level || !level.props) return;

    // AO shadows under solid props first
    for (let i = 0; i < level.props.length; i++) {
      const p = level.props[i];
      if (!p.solid) continue;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.fillRect(p.x + 4, p.y + 4, p.w + 2, p.h + 2);
    }

    for (let i = 0; i < level.props.length; i++) {
      const p = level.props[i];
      if (p.type === 'desk') {
        ctx.fillStyle = '#3b2f26';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeStyle = '#231b15';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
        ctx.fillStyle = 'rgba(130, 102, 76, 0.18)';
        ctx.fillRect(p.x + 2, p.y + 2, p.w - 4, 3);
        if (p.hasMonitor) {
          ctx.fillStyle = '#1b1f24';
          ctx.fillRect(p.x + p.w * 0.5 - 10, p.y + 5, 20, 6);
          ctx.fillStyle = '#3e4d59';
          ctx.fillRect(p.x + p.w * 0.5 - 8, p.y + 6, 16, 2.5);
          // Tiny keyboard
          ctx.fillStyle = '#272c33';
          ctx.fillRect(p.x + p.w * 0.5 - 8, p.y + 15, 16, 4.5);
        }
      } else if (p.type === 'chair') {
        ctx.fillStyle = '#22262c';
        ctx.beginPath();
        ctx.arc(p.x + p.w * 0.5, p.y + p.h * 0.5, 7, 0, TWO_PI);
        ctx.fill();
        ctx.strokeStyle = '#3a4049';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(p.x + p.w * 0.5, p.y + p.h * 0.5, 7, 0.3, Math.PI - 0.3);
        ctx.stroke();
      } else if (p.type === 'cabinet') {
        ctx.fillStyle = '#555c63';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeStyle = '#22262b';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
        ctx.fillStyle = '#6c757e';
        ctx.fillRect(p.x + 3, p.y + 3, p.w - 6, p.h - 6);
        ctx.fillStyle = '#262b30';
        ctx.fillRect(p.x + p.w * 0.5 - 3, p.y + p.h - 5, 6, 2);
      } else if (p.type === 'paper') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle || 0);
        ctx.fillStyle = '#b9bcc0';
        ctx.fillRect(-4, -5, 8, 10);
        ctx.fillStyle = '#7f868d';
        ctx.fillRect(-2.5, -2.5, 5, 1);
        ctx.fillRect(-2.5, 0.5, 4, 1);
        ctx.restore();
      } else if (p.type === 'shelf') {
        ctx.fillStyle = '#4b5259';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeStyle = '#1e2226';
        ctx.lineWidth = 1.3;
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
        // Boxes stacked on shelving rack
        ctx.fillStyle = '#665643';
        ctx.fillRect(p.x + 4, p.y + 3, Math.max(8, p.w * 0.32), Math.max(8, p.h - 6));
        ctx.fillStyle = '#534739';
        ctx.fillRect(p.x + p.w * 0.48, p.y + 4, Math.max(8, p.w * 0.38), Math.max(8, p.h - 8));
      } else if (p.type === 'crate') {
        ctx.fillStyle = '#62523f';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeStyle = '#2d251b';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
        ctx.strokeStyle = 'rgba(30, 24, 18, 0.45)';
        ctx.beginPath();
        ctx.moveTo(p.x + 2, p.y + 2);
        ctx.lineTo(p.x + p.w - 2, p.y + p.h - 2);
        ctx.stroke();
      } else if (p.type === 'table') {
        ctx.fillStyle = '#47392e';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeStyle = '#221b16';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
      } else if (p.type === 'counter') {
        ctx.fillStyle = '#585d60';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#363b40';
        ctx.fillRect(p.x + 8, p.y + 4, 18, p.h - 8);
        ctx.strokeStyle = '#1f2327';
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
      } else if (p.type === 'couch') {
        ctx.fillStyle = '#3c4149';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#2d3138';
        ctx.fillRect(p.x, p.y + p.h - 6, p.w, 6);
        ctx.strokeStyle = '#1b1e23';
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
      } else if (p.type === 'planter') {
        ctx.fillStyle = '#4a433d';
        ctx.beginPath();
        ctx.arc(p.x + p.w * 0.5, p.y + p.h * 0.5, 9.5, 0, TWO_PI);
        ctx.fill();
        ctx.fillStyle = '#364633';
        ctx.beginPath();
        ctx.arc(p.x + p.w * 0.5, p.y + p.h * 0.5, 6.5, 0, TWO_PI);
        ctx.fill();
      } else if (p.type === 'mat') {
        ctx.fillStyle = '#272a2f';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeStyle = '#3a3f46';
        ctx.strokeRect(p.x + 2, p.y + 2, p.w - 4, p.h - 4);
      } else if (p.type === 'panel') {
        ctx.fillStyle = '#4d545b';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#c9a24b';
        ctx.fillRect(p.x + 3, p.y + 2, 3, 2);
      } else if (p.type === 'extinguisher') {
        ctx.fillStyle = '#99322c';
        ctx.beginPath();
        ctx.arc(p.x + 4, p.y + 4, 3.6, 0, TWO_PI);
        ctx.fill();
      } else if (p.type === 'pillar') {
        ctx.fillStyle = '#1f2328';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.fillStyle = '#5d646b';
        ctx.fillRect(p.x + 3, p.y + 3, p.w - 6, p.h - 6);
      } else if (p.type === 'stairs') {
        // Concrete stair treads with step shading + steel handrail + bottom caution strip
        ctx.fillStyle = '#34393e';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        const steps = 6;
        const stepW = p.w / steps;
        for (let s = 0; s < steps; s++) {
          const shade = 52 + s * 6;
          ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 8})`;
          ctx.fillRect(p.x + s * stepW, p.y, stepW - 1, p.h);
          ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
          ctx.fillRect(p.x + (s + 1) * stepW - 1.5, p.y, 1.5, p.h);
        }
        // Bottom hazard caution strip on entry lip
        ctx.fillStyle = SC.Textures.patterns.hazard || '#9a8438';
        ctx.fillRect(p.x - 6, p.y, 6, p.h);
        // Steel handrail bar
        ctx.fillStyle = '#6f7882';
        ctx.fillRect(p.x, p.y + 3, p.w, 3);
        ctx.fillRect(p.x, p.y + p.h - 6, p.w, 3);
        // Subtle exit arrow
        ctx.strokeStyle = level.stairwellUnlocked ? '#6ba85a' : '#b83232';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        const midY = p.y + p.h * 0.5;
        ctx.moveTo(p.x + 12, midY);
        ctx.lineTo(p.x + p.w - 14, midY);
        ctx.lineTo(p.x + p.w - 22, midY - 6);
        ctx.moveTo(p.x + p.w - 14, midY);
        ctx.lineTo(p.x + p.w - 22, midY + 6);
        ctx.stroke();
      } else if (p.type === 'workbench') {
        // Subtle landing Workbench terminal crate
        ctx.fillStyle = '#2d333a';
        ctx.fillRect(p.x, p.y, p.w, p.h);
        ctx.strokeStyle = '#555c63';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
        ctx.fillStyle = '#8a9a6b';
        ctx.fillRect(p.x + 4, p.y + 4, 12, 7);
        ctx.fillStyle = '#c9a24b';
        ctx.fillRect(p.x + 20, p.y + 6, 5, 3);
      }
    }

    // Draw Ammo/Med Restock Crates
    if (level.crates) {
      for (let i = 0; i < level.crates.length; i++) {
        const c = level.crates[i];
        const r = c.rect;
        ctx.fillStyle = c.used ? '#2a2e33' : '#3a4635';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.strokeStyle = c.used ? '#1b1e22' : '#8a9a6b';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
        if (!c.used) {
          ctx.fillStyle = '#c9a24b';
          ctx.fillRect(r.x + 4, r.y + 5, 5, 6);
          ctx.fillStyle = '#d4d8dc';
          ctx.fillRect(r.x + 13, r.y + 6, 5, 2);
          ctx.fillRect(r.x + 14.5, r.y + 4.5, 2, 5);
        }
      }
    }

    // Status LED dot beside stairwell door
    if (level.doors) {
      for (let i = 0; i < level.doors.length; i++) {
        const d = level.doors[i];
        if (!d.lockedStairwell && !d.breachOnly) continue;
        const ledColor = d.lockedStairwell
          ? level.stairwellUnlocked
            ? '#6ba85a'
            : '#b83232'
          : d.breached
          ? '#6ba85a'
          : '#d49b3a';
        const pulse = 0.72 + Math.sin(time * 4) * 0.25;
        ctx.fillStyle = ledColor;
        ctx.globalAlpha = pulse;
        ctx.beginPath();
        ctx.arc(d.hingeX - 4, d.hingeY - 4, 3.2, 0, TWO_PI);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  /**
   * Draws 2.5D extruded walls (#1f2328 outer rim + #5d646b top bevel + floor AO).
   */
  function drawWallAO(ctx, walls) {
    if (!walls) return;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      ctx.fillRect(w.x - 5, w.y - 5, w.w + 10, w.h + 10);
    }
  }

  function drawWalls25D(ctx, walls) {
    if (!walls) return;
    // Outer structural base: reinforced concrete (dark steel slate) vs interior drywall (warm gypsum)
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const isDrywall = w.material === 'drywall';
      ctx.fillStyle = isDrywall ? '#2c2b29' : '#1b1f25';
      ctx.fillRect(w.x, w.y, w.w, w.h);
    }
    // Inset top cap bevel (distinct light plaster tone on shootable drywall vs dark masonry concrete)
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      if (w.w > 4 && w.h > 4) {
        const isDrywall = w.material === 'drywall';
        ctx.fillStyle = isDrywall ? '#7c766c' : '#4a525c';
        ctx.fillRect(w.x + 2, w.y + 2, w.w - 4, w.h - 4);
        // Subtle drywall panel seam ticks every 36px so shootable partitions are visually readable
        if (isDrywall) {
          ctx.fillStyle = 'rgba(26, 24, 22, 0.34)';
          if (w.w >= w.h) {
            for (let sx = w.x + 28; sx < w.x + w.w - 12; sx += 36) {
              ctx.fillRect(sx, w.y + 2, 1.2, w.h - 4);
            }
          } else {
            for (let sy = w.y + 28; sy < w.y + w.h - 12; sy += 36) {
              ctx.fillRect(w.x + 2, sy, w.w - 4, 1.2);
            }
          }
        }
      }
    }
    // Crisp top-left edge catch light
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      ctx.fillStyle = w.material === 'drywall' ? 'rgba(226, 218, 204, 0.22)' : 'rgba(170, 184, 198, 0.14)';
      ctx.fillRect(w.x + 2, w.y + 2, Math.max(0, w.w - 4), 1.5);
    }
  }

  function drawDoors(ctx, doors) {
    if (!doors) return;
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      const seg = SC.Lighting.getDoorLeafSegment(d);
      const ang = d.baseAngle + d.currentAngle;

      ctx.save();
      ctx.translate(d.hingeX, d.hingeY);
      ctx.rotate(ang);

      // Door shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.fillRect(0, -2, d.length, 8);

      // Door leaf (walnut wood vs brushed steel)
      ctx.fillStyle = d.material === 'steel' ? '#555c63' : '#4a382b';
      ctx.fillRect(0, -3.5, d.length, 7);
      ctx.strokeStyle = '#1a1e22';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, -3, d.length - 1, 6);

      // Door handle hardware
      ctx.fillStyle = '#9aa3ad';
      ctx.fillRect(d.length - 8, -4.5, 4, 2);
      ctx.fillRect(d.length - 8, 2.5, 4, 2);
      ctx.restore();

      // Hinge pin dot
      ctx.fillStyle = '#202429';
      ctx.beginPath();
      ctx.arc(seg.x1, seg.y1, 3, 0, TWO_PI);
      ctx.fill();
    }
  }

  /* ========================================================================
     MAIN GAME ENGINE CLASS
     ======================================================================== */
  class SectorClearGame {
    constructor() {
      this.canvas = document.getElementById('game-canvas');
      this.ctx = this.canvas.getContext('2d');
      this.lighting = new SC.Lighting.LightingRenderer();
      this.save = SC.Armory.loadSave();
      SC.Audio.setVolume(this.save.settings.volume);

      this.state = 'title'; // 'title' | 'playing' | 'paused' | 'transition' | 'gameover'
      this.activeModal = null; // null | 'speedrun' | 'workbench' | 'settings'
      this.workbenchReturnTo = 'title'; // 'title' | 'playing' | 'gameover'
      this.settingsReturnTo = 'title'; // 'title' | 'paused'

      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.viewW = window.innerWidth || 1280;
      this.viewH = window.innerHeight || 720;

      // Input state
      this.keys = new Set();
      this.mouseScreen = { x: this.viewW * 0.65, y: this.viewH * 0.5 };
      this.mouseWorld = { x: 200, y: 200 };
      this.mouseDown = false;
      this.mouseJustPressed = false;
      this.leanDir = 0; // -1 left, 0 center, +1 right
      this.leanAmount = 0; // smoothed -1..1
      this.interactHoldTime = 0;
      this.interactHandledThisHold = false;
      this.interactHolding = false;

      // Camera
      this.camera = {
        x: 320,
        y: 240,
        zoom: 1.0,
        shakeTrauma: 0,
        shakeX: 0,
        shakeY: 0,
        applyTransform: (ctx) => {
          ctx.translate(this.viewW * 0.5 + this.camera.shakeX, this.viewH * 0.5 + this.camera.shakeY);
          ctx.scale(this.camera.zoom, this.camera.zoom);
          ctx.translate(-this.camera.x, -this.camera.y);
        },
      };

      // Mode & Session state
      this.mode = 'sweep'; // 'sweep' | 'speedrun'
      this.speedrunDivision = 'standard'; // 'standard' | 'open'
      this.ghostEnabled = true;

      this.level = null;
      this.decals = SC.Textures.createDecalSystem(300);
      this.player = null;
      this.weaponStats = null;

      // Active pools & FX
      this.tracers = [];
      this.particles = [];
      this.flashes = [];
      this.hitMarkerTimer = 0;
      this.hitMarkerKind = 'normal';
      this.hitstopTimer = 0;
      this.toastTimer = 0;
      this.elapsedTime = 0;

      // Speedrun tracking
      this.srStarted = false;
      this.srTimer = 0;
      this.srShotsFired = 0;
      this.srShotsHit = 0;
      this.srCivHits = 0;
      this.srVisitedSectors = new Set();
      this.srCurrentSplits = [];
      this.srLastSplitDelta = null;
      this.srGhostRecord = [];
      this.srGhostSampleAcc = 0;

      // Sweep run tracking
      this.sweepRun = null;

      // Stairwell transition state (~2.2s sequence)
      this.transition = null;
      this.corpses = [];
      this.noiseRings = [];
      this._corpseSeq = 0;
      this._stealthToastCd = 0;

      // War Thunder-style Kill Cam state & incoming hit recorder
      this.incomingHitHistory = SC.KillCam ? SC.KillCam.createHitHistory() : [];
      this.killCam = null;

      // Tactical After-Action Blueprint & Daily Tower state
      this.aarFloors = [];
      this.aarActiveFloor = null;
      this.aarFloorElapsed = 0;
      this.aarSelectedIdx = 0;
      this.aarLayers = { path: true, shots: true, events: true };
      this.aarReplay = { playing: false, t: 1.0 };
      this.dailyManifest = null;

      // Title backdrop mini-scene
      this.titleScene = null;
      this.titleTime = 0;

      // Workbench UI & Live Preview Range
      this.wbSelectedWeapon = this.save.equippedWeapon || 'mp9s';
      this.wbHoverPreview = null;
      this.wbPreviewCanvas = document.getElementById('wb-preview-canvas');
      this.wbPreviewCtx = this.wbPreviewCanvas ? this.wbPreviewCanvas.getContext('2d') : null;
      this.wbConcretePattern = null;
      this.wbPreviewDirty = true;
      this.wbPreviewMouse = { x: 240, y: 110 };
      this.wbPreviewRecoil = 0;
      this.wbPreviewFlash = 0;
      this.wbPreviewTracers = [];
      this.wbPreviewCasings = [];
      this.wbPreviewTargetFlash = 0;

      this._cacheDom();
      SC.Textures.init(this.ctx);
      this._buildTitleScene();
      this._bindEvents();
      this._handleResize();
      this._syncSettingsUI();
      this._updateTitleCareerLine();

      // Check ?autostart=1 support
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        const m = params.get('mode');
        if (m === 'speedrun') {
          this.startSpeedrun('standard');
        } else if (m === 'daily') {
          this.startDailyTower();
        } else {
          this.startSweep();
        }
      } else {
        this._setState('title');
      }

      this._lastFrameTs = performance.now();
      requestAnimationFrame((ts) => this._loop(ts));
    }

    _cacheDom() {
      this.dom = {
        hud: document.getElementById('hud'),
        hudSector: document.getElementById('hud-sector-badge'),
        hudToast: document.getElementById('hud-toast'),
        hudModeReadout: document.getElementById('hud-mode-readout'),
        hudSubReadout: document.getElementById('hud-sub-readout'),
        hudSplitDelta: document.getElementById('hud-split-delta'),
        hudBottomRight: document.getElementById('hud-bottom-right'),
        hudWeaponTag: document.getElementById('hud-weapon-tag'),
        hudAmmoCur: document.getElementById('hud-ammo-cur'),
        hudAmmoRes: document.getElementById('hud-ammo-res'),
        hudLightLabel: document.getElementById('hud-light-label'),
        hudCapFill: document.getElementById('hud-cap-fill'),
        hudHpLabel: document.getElementById('hud-hp-label'),
        hudHpFill: document.getElementById('hud-hp-fill'),
        hudHpGhost: document.getElementById('hud-hp-ghost'),
        hudLandingBar: document.getElementById('hud-landing-bar'),
        iconMuteWaves: document.getElementById('icon-mute-waves'),

        screenTitle: document.getElementById('screen-title'),
        screenSpeedrun: document.getElementById('screen-speedrun'),
        screenDaily: document.getElementById('screen-daily'),
        screenWorkbench: document.getElementById('screen-workbench'),
        screenSettings: document.getElementById('screen-settings'),
        screenPause: document.getElementById('screen-pause'),
        screenDebrief: document.getElementById('screen-debrief'),
        screenTransition: document.getElementById('screen-transition'),
        screenKillCam: document.getElementById('screen-killcam'),
        killCamKillerLine: document.getElementById('killcam-killer-line'),
        killCamMetaLine: document.getElementById('killcam-meta-line'),
        killCamProgressFill: document.getElementById('killcam-progress-fill'),
        btnKillCamSkip: document.getElementById('btn-killcam-skip'),

        titleCareerLine: document.getElementById('title-career-line'),
        btnTitleDailyHint: document.getElementById('btn-title-daily-hint'),

        // Speedrun submenu
        btnDivStandard: document.getElementById('btn-div-standard'),
        btnDivOpen: document.getElementById('btn-div-open'),
        btnGhostToggle: document.getElementById('btn-ghost-toggle'),
        srPbTime: document.getElementById('sr-pb-time'),
        srLoadoutName: document.getElementById('sr-loadout-name'),
        srLeaderboardBody: document.getElementById('sr-leaderboard-body'),

        // Daily Tower submenu
        dailyMetaLine: document.getElementById('daily-meta-line'),
        dailySeedDisplay: document.getElementById('daily-seed-display'),
        dailyBestFloors: document.getElementById('daily-best-floors'),
        dailyBestTime: document.getElementById('daily-best-time'),
        dailyBonusState: document.getElementById('daily-bonus-state'),
        dailyManifestBody: document.getElementById('daily-manifest-body'),
        dailyAttemptsLine: document.getElementById('daily-attempts-line'),

        // Workbench
        wbCreditsDisplay: document.getElementById('wb-credits-display'),
        wbWeaponRail: document.getElementById('wb-weapon-rail'),
        wbSelectedName: document.getElementById('wb-selected-name'),
        wbSelectedDesc: document.getElementById('wb-selected-desc'),
        btnWbPrimaryAction: document.getElementById('btn-wb-primary-action'),
        wbAttachmentSlots: document.getElementById('wb-attachment-slots'),
        wbUpgradeGrid: document.getElementById('wb-upgrade-grid'),
        wbStatBars: document.getElementById('wb-stat-bars'),
        wbItemNote: document.getElementById('wb-item-note'),

        // Transition card
        transFloorLine: document.getElementById('trans-floor-line'),
        transLayoutLine: document.getElementById('trans-layout-line'),
        transPips: document.getElementById('trans-pips'),
        transTierLabel: document.getElementById('trans-tier-label'),
        transPreviewLine: document.getElementById('trans-preview-line'),
        transSkipHint: document.getElementById('trans-skip-hint'),

        // Pause & Debrief + Tactical After-Action Blueprint
        btnPauseRestart: document.getElementById('btn-pause-restart'),
        debriefTitle: document.getElementById('debrief-title'),
        debriefSubtitle: document.getElementById('debrief-subtitle'),
        debriefRating: document.getElementById('debrief-rating'),
        debriefBadge: document.getElementById('debrief-badge'),
        debriefMetrics: document.getElementById('debrief-metrics'),
        debriefSplits: document.getElementById('debrief-splits'),
        debriefFloorTabs: document.getElementById('debrief-floor-tabs'),
        debriefBlueprintCanvas: document.getElementById('debrief-blueprint-canvas'),
        btnAarPath: document.getElementById('btn-aar-path'),
        btnAarShots: document.getElementById('btn-aar-shots'),
        btnAarEvents: document.getElementById('btn-aar-events'),
        btnAarPlay: document.getElementById('btn-aar-play'),
        aarTimelineSlider: document.getElementById('aar-timeline-slider'),
        aarTimeReadout: document.getElementById('aar-time-readout'),
        btnDebriefMenu: document.getElementById('btn-debrief-menu'),
        btnDebriefWb: document.getElementById('btn-debrief-wb'),
        btnDebriefRetry: document.getElementById('btn-debrief-retry'),
      };
    }

    _buildTitleScene() {
      // Realistic concrete doorway scene for idle breathing operator backdrop
      const sectors = [
        { id: 'T1', archetype: 'STORAGE', isClosedRoom: false, x: 40, y: 40, w: 280, h: 320 },
        { id: 'T2', archetype: 'OFFICE', isClosedRoom: false, x: 320, y: 40, w: 380, h: 320 },
      ];
      const walls = [
        { x: 34, y: 34, w: 672, h: 12 },
        { x: 34, y: 354, w: 672, h: 12 },
        { x: 34, y: 34, w: 12, h: 332 },
        { x: 694, y: 34, w: 12, h: 332 },
        // Concrete doorway partition with 56px opening
        { x: 314, y: 34, w: 12, h: 138 },
        { x: 314, y: 228, w: 12, h: 138 },
      ];
      const wallSegments = [];
      for (const w of walls) {
        wallSegments.push({ x1: w.x, y1: w.y, x2: w.x + w.w, y2: w.y });
        wallSegments.push({ x1: w.x + w.w, y1: w.y, x2: w.x + w.w, y2: w.y + w.h });
        wallSegments.push({ x1: w.x + w.w, y1: w.y + w.h, x2: w.x, y2: w.y + w.h });
        wallSegments.push({ x1: w.x, y1: w.y + w.h, x2: w.x, y2: w.y });
      }
      const props = [
        { type: 'desk', x: 410, y: 118, w: 72, h: 28, solid: true, blocksLight: false, hasMonitor: true },
        { type: 'chair', x: 438, y: 152, w: 16, h: 16, solid: false, blocksLight: false },
        { type: 'cabinet', x: 545, y: 88, w: 24, h: 28, solid: true, blocksLight: true },
        { type: 'shelf', x: 430, y: 256, w: 86, h: 22, solid: true, blocksLight: true },
        { type: 'crate', x: 218, y: 266, w: 28, h: 24, solid: true, blocksLight: false },
        { type: 'paper', x: 382, y: 196, w: 8, h: 10, angle: 0.4, solid: false, blocksLight: false },
        { type: 'paper', x: 486, y: 214, w: 8, h: 10, angle: -0.7, solid: false, blocksLight: false },
      ];
      this.titleScene = {
        sectors,
        walls,
        wallSegments,
        doors: [],
        props,
        crates: [],
        operator: { x: 274, y: 200 },
      };
    }

    _setState(next) {
      this.state = next;
      document.body.dataset.state = next === 'transition' ? 'playing' : next;
      if (next !== 'playing') {
        this.keys.clear();
        this.mouseDown = false;
        this.interactHolding = false;
      }

      this.dom.screenTitle.classList.toggle('hidden', next !== 'title' || this.activeModal !== null);
      this.dom.screenPause.classList.toggle('hidden', next !== 'paused' || this.activeModal !== null);
      this.dom.screenDebrief.classList.toggle('hidden', next !== 'gameover' || this.activeModal !== null);
      this.dom.hud.classList.toggle('hidden', next !== 'playing');
      if (this.dom.screenKillCam) {
        this.dom.screenKillCam.classList.toggle('hidden', next !== 'killcam');
      }

      if (this.dom.btnPauseRestart) {
        this.dom.btnPauseRestart.classList.toggle('hidden', this.mode === 'sweep');
      }

      if (next === 'title') {
        this._updateTitleCareerLine();
      }
    }

    _openModal(name, returnTo) {
      this.activeModal = name;
      document.body.dataset.modal = 'open';
      this.keys.clear();
      this.mouseDown = false;

      this.dom.screenTitle.classList.add('hidden');
      this.dom.screenPause.classList.add('hidden');
      this.dom.screenDebrief.classList.add('hidden');
      this.dom.screenSpeedrun.classList.toggle('hidden', name !== 'speedrun');
      if (this.dom.screenDaily) this.dom.screenDaily.classList.toggle('hidden', name !== 'daily');
      this.dom.screenWorkbench.classList.toggle('hidden', name !== 'workbench');
      this.dom.screenSettings.classList.toggle('hidden', name !== 'settings');

      if (name === 'speedrun') {
        this._renderSpeedrunMenu();
      } else if (name === 'daily') {
        this._renderDailyMenu();
      } else if (name === 'workbench') {
        this.workbenchReturnTo = returnTo || 'title';
        this.wbSelectedWeapon = this.save.equippedWeapon || 'mp9s';
        this.wbHoverPreview = null;
        this._renderWorkbench();
      } else if (name === 'settings') {
        this.settingsReturnTo = returnTo || 'title';
        this._syncSettingsUI();
      }
    }

    _closeModal() {
      const closed = this.activeModal;
      this.activeModal = null;
      delete document.body.dataset.modal;
      this.dom.screenSpeedrun.classList.add('hidden');
      if (this.dom.screenDaily) this.dom.screenDaily.classList.add('hidden');
      this.dom.screenWorkbench.classList.add('hidden');
      this.dom.screenSettings.classList.add('hidden');

      if (closed === 'workbench' && this.workbenchReturnTo === 'playing') {
        this._refreshActiveWeaponAfterWorkbench();
        this._setState('playing');
      } else if (closed === 'workbench' && this.workbenchReturnTo === 'gameover') {
        this._setState('gameover');
        this._renderDebriefBlueprint();
      } else if (closed === 'workbench' && this.workbenchReturnTo === 'daily') {
        this._openModal('daily', 'title');
      } else if (closed === 'settings' && this.settingsReturnTo === 'paused') {
        this._setState('paused');
      } else {
        this._setState(this.state);
      }
    }

    _updateTitleCareerLine() {
      const wName = (SC.Armory.WEAPONS[this.save.equippedWeapon] || SC.Armory.WEAPONS.mp9s).name;
      const todayKey = SC.Daily ? SC.Daily.getDateKey() : null;
      const dailyRec =
        todayKey && this.save.daily && this.save.daily.records ? this.save.daily.records[todayKey] : null;
      if (this.dom.btnTitleDailyHint && SC.Daily && todayKey) {
        const info = SC.Daily.getDailyCodename(todayKey);
        if (dailyRec && dailyRec.completed) {
          this.dom.btnTitleDailyHint.textContent = `${info.codename} · CLEARED (${dailyRec.bestRating || 'A'})`;
        } else {
          this.dom.btnTitleDailyHint.textContent = `${info.codename} · 5 FLOORS`;
        }
      }
      const dailySummary = dailyRec && dailyRec.completed ? `DAILY: CLEARED` : `DAILY: ${dailyRec ? dailyRec.bestFloors : 0}/5`;
      this.dom.titleCareerLine.innerHTML =
        `<span>CREDITS: ${this.save.credits} SC</span>` +
        `<span aria-hidden="true">·</span>` +
        `<span>BEST FLOOR: F${this.save.sweepStats.bestStory || 0}</span>` +
        `<span aria-hidden="true">·</span>` +
        `<span>${dailySummary}</span>` +
        `<span aria-hidden="true">·</span>` +
        `<span>EQUIPPED: ${wName}</span>`;
    }

    _bindEvents() {
      window.addEventListener('resize', () => this._handleResize());

      // Focus-loss input hygiene (never auto-pause on blur!)
      window.addEventListener('blur', () => {
        this.keys.clear();
        this.mouseDown = false;
        this.interactHolding = false;
      });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          this.keys.clear();
          this.mouseDown = false;
          this.interactHolding = false;
        }
      });

      // Unlock Web Audio on first gesture
      const unlockAudio = () => SC.Audio.unlock();
      window.addEventListener('pointerdown', unlockAudio, { passive: true });
      window.addEventListener('keydown', unlockAudio, { passive: true });

      // Title buttons
      document.getElementById('btn-title-sweep').addEventListener('click', (e) => {
        e.currentTarget.blur();
        SC.Audio.playUiClick(true);
        this.startSweep();
      });
      const btnTitleDaily = document.getElementById('btn-title-daily');
      if (btnTitleDaily) {
        btnTitleDaily.addEventListener('click', () => {
          SC.Audio.playUiClick(false);
          this._openModal('daily', 'title');
        });
      }
      document.getElementById('btn-title-speedrun').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._openModal('speedrun', 'title');
      });
      document.getElementById('btn-title-workbench').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._openModal('workbench', 'title');
      });
      document.getElementById('btn-title-settings').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._openModal('settings', 'title');
      });

      // Daily Tower Sub-Menu
      const btnDailyBack = document.getElementById('btn-daily-back');
      if (btnDailyBack) {
        btnDailyBack.addEventListener('click', () => {
          SC.Audio.playUiClick(false);
          this._closeModal();
        });
      }
      const btnDailyWb = document.getElementById('btn-daily-wb');
      if (btnDailyWb) {
        btnDailyWb.addEventListener('click', () => {
          SC.Audio.playUiClick(false);
          this._openModal('workbench', 'daily');
        });
      }
      const btnDailyStart = document.getElementById('btn-daily-start');
      if (btnDailyStart) {
        btnDailyStart.addEventListener('click', (e) => {
          e.currentTarget.blur();
          SC.Audio.playUiClick(true);
          this._closeModal();
          this.startDailyTower();
        });
      }

      // Speedrun Sub-Menu
      this.dom.btnDivStandard.addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this.speedrunDivision = 'standard';
        this._renderSpeedrunMenu();
      });
      this.dom.btnDivOpen.addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this.speedrunDivision = 'open';
        this._renderSpeedrunMenu();
      });
      this.dom.btnGhostToggle.addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this.ghostEnabled = !this.ghostEnabled;
        this._renderSpeedrunMenu();
      });
      document.getElementById('btn-sr-back').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._closeModal();
      });
      document.getElementById('btn-sr-start').addEventListener('click', (e) => {
        e.currentTarget.blur();
        SC.Audio.playUiClick(true);
        this._closeModal();
        this.startSpeedrun(this.speedrunDivision);
      });

      // Workbench Close & Live Preview Canvas Interaction
      document.getElementById('btn-wb-close').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._closeModal();
      });
      if (this.wbPreviewCanvas) {
        this.wbPreviewCanvas.addEventListener('mousemove', (e) => {
          const rect = this.wbPreviewCanvas.getBoundingClientRect();
          this.wbPreviewMouse.x = ((e.clientX - rect.left) / rect.width) * this.wbPreviewCanvas.width;
          this.wbPreviewMouse.y = ((e.clientY - rect.top) / rect.height) * this.wbPreviewCanvas.height;
          this.wbPreviewDirty = true;
        });
        this.wbPreviewCanvas.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          SC.Audio.unlock();
          this.wbPreviewDirty = true;
          this._fireWorkbenchPreviewShot();
        });
      }

      // Settings controls (all 9 live settings — strictly NO Shadow Persistence toggle)
      document.querySelectorAll('#screen-settings .seg-group').forEach((group) => {
        const key = group.dataset.setting;
        group.querySelectorAll('.seg-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            SC.Audio.playUiClick(false);
            this.save.settings[key] = btn.dataset.val;
            SC.Armory.writeSave(this.save);
            this._syncSettingsUI();
            this._applyLiveSettings();
          });
        });
      });

      const volSlider = document.getElementById('slider-volume');
      const shakeSlider = document.getElementById('slider-shake');
      volSlider.addEventListener('input', () => {
        const v = Number(volSlider.value) / 100;
        this.save.settings.volume = v;
        document.getElementById('val-volume').textContent = Math.round(v * 100) + '%';
        SC.Audio.setVolume(v);
        SC.Armory.writeSave(this.save);
      });
      shakeSlider.addEventListener('input', () => {
        const v = Number(shakeSlider.value) / 100;
        this.save.settings.screenShake = v;
        document.getElementById('val-shake').textContent = Math.round(v * 100) + '%';
        SC.Armory.writeSave(this.save);
      });
      document.getElementById('btn-settings-close').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._closeModal();
      });

      // Pause Modal buttons
      document.getElementById('btn-pause-resume').addEventListener('click', (e) => {
        e.currentTarget.blur();
        SC.Audio.playUiClick(false);
        this._setState('playing');
      });
      document.getElementById('btn-pause-settings').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._openModal('settings', 'paused');
      });
      document.getElementById('btn-pause-restart').addEventListener('click', (e) => {
        e.currentTarget.blur();
        if (this.mode !== 'speedrun') return;
        SC.Audio.playUiClick(true);
        this.startSpeedrun(this.speedrunDivision);
      });
      document.getElementById('btn-pause-menu').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this._setState('title');
      });

      // HUD Utility & Landing buttons
      document.getElementById('btn-hud-mute').addEventListener('click', (e) => {
        e.currentTarget.blur();
        SC.Audio.setMuted(!SC.Audio.muted);
        this.dom.iconMuteWaves.style.opacity = SC.Audio.muted ? '0.2' : '1';
      });
      document.getElementById('btn-hud-pause').addEventListener('click', (e) => {
        e.currentTarget.blur();
        if (this.state === 'playing') this._setState('paused');
      });
      document.getElementById('btn-landing-wb').addEventListener('click', (e) => {
        e.currentTarget.blur();
        if (this.state === 'playing' && this.mode === 'sweep') {
          SC.Audio.playUiClick(false);
          this._openModal('workbench', 'playing');
        }
      });
      document.getElementById('btn-landing-extract').addEventListener('click', (e) => {
        e.currentTarget.blur();
        if (this.state === 'playing' && this.mode === 'sweep' && this.level && this.level.stairwellUnlocked) {
          SC.Audio.playUiClick(true);
          this._finishSweepRun('extracted');
        }
      });

      // Debrief Modal & Tactical After-Action Blueprint buttons
      document.getElementById('btn-debrief-menu').addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this.aarReplay.playing = false;
        this._setState('title');
      });
      this.dom.btnDebriefWb.addEventListener('click', () => {
        SC.Audio.playUiClick(false);
        this.aarReplay.playing = false;
        this._openModal('workbench', 'gameover');
      });
      document.getElementById('btn-debrief-retry').addEventListener('click', (e) => {
        e.currentTarget.blur();
        SC.Audio.playUiClick(true);
        this.aarReplay.playing = false;
        if (this.mode === 'speedrun') {
          this.startSpeedrun(this.speedrunDivision);
        } else if (this.mode === 'sweep') {
          if (this.sweepRun && this.sweepRun.isDaily) {
            this.startDailyTower(this.sweepRun.dailyDateKey);
          } else {
            this.startSweep();
          }
        }
      });

      const bindAarToggle = (btn, key) => {
        if (!btn) return;
        btn.addEventListener('click', () => {
          SC.Audio.playUiClick(false);
          this.aarLayers[key] = !this.aarLayers[key];
          btn.classList.toggle('active', this.aarLayers[key]);
          this._renderDebriefBlueprint();
        });
      };
      bindAarToggle(this.dom.btnAarPath, 'path');
      bindAarToggle(this.dom.btnAarShots, 'shots');
      bindAarToggle(this.dom.btnAarEvents, 'events');

      if (this.dom.btnAarPlay) {
        this.dom.btnAarPlay.addEventListener('click', () => {
          SC.Audio.playUiClick(false);
          if (this.aarReplay.playing) {
            this.aarReplay.playing = false;
          } else {
            if (this.aarReplay.t >= 0.99) this.aarReplay.t = 0;
            this.aarReplay.playing = true;
          }
          this._syncAarPlayButton();
          this._renderDebriefBlueprint();
        });
      }
      if (this.dom.aarTimelineSlider) {
        this.dom.aarTimelineSlider.addEventListener('input', () => {
          this.aarReplay.playing = false;
          this.aarReplay.t = clamp(Number(this.dom.aarTimelineSlider.value) / 1000, 0, 1);
          this._syncAarPlayButton();
          this._renderDebriefBlueprint();
        });
      }

      // Transition card click-to-skip after 0.6s
      this.dom.screenTransition.addEventListener('click', () => {
        if (this.state === 'transition' && this.transition && this.transition.elapsed >= 0.6) {
          this._finishStairwellTransition();
        }
      });

      // Kill Cam skip button
      if (this.dom.btnKillCamSkip) {
        this.dom.btnKillCamSkip.addEventListener('click', () => {
          if (this.state === 'killcam') {
            SC.Audio.playUiClick(false);
            this._finishKillCam();
          }
        });
      }

      // Keyboard Controls on window
      window.addEventListener('keydown', (e) => this._onKeyDown(e));
      window.addEventListener('keyup', (e) => this._onKeyUp(e));

      // Mouse Aim, Fire & Right-Click Light Toggle on Canvas
      this.canvas.addEventListener('mousemove', (e) => {
        const rect = this.canvas.getBoundingClientRect();
        this.mouseScreen.x = e.clientX - rect.left;
        this.mouseScreen.y = e.clientY - rect.top;
      });
      this.canvas.addEventListener('mousedown', (e) => {
        if (this.state === 'transition' && this.transition && this.transition.elapsed >= 0.6) {
          this._finishStairwellTransition();
          return;
        }
        if (this.state !== 'playing' || this.activeModal) return;
        if (e.button === 0) {
          this.mouseDown = true;
          this.mouseJustPressed = true;
        } else if (e.button === 2) {
          this._toggleFlashlight();
        }
      });
      window.addEventListener('mouseup', (e) => {
        if (e.button === 0) this.mouseDown = false;
      });
      this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    _onKeyDown(e) {
      const code = e.code;

      // Title screen Enter/Space handshake
      if (this.state === 'title' && !this.activeModal) {
        if (code === 'Enter' || code === 'Space') {
          e.preventDefault();
          SC.Audio.playUiClick(true);
          this.startSweep();
          return;
        }
      }

      // Skip Kill Cam anytime with Space, Enter, or Escape
      if (this.state === 'killcam') {
        if (code === 'Space' || code === 'Enter' || code === 'Escape') {
          e.preventDefault();
          SC.Audio.playUiClick(false);
          this._finishKillCam();
        }
        return;
      }

      // Skip stairwell transition after 0.6s
      if (this.state === 'transition' && this.transition) {
        if ((code === 'Space' || code === 'Tab' || code === 'Enter') && this.transition.elapsed >= 0.6) {
          e.preventDefault();
          this._finishStairwellTransition();
        }
        return;
      }

      // Close modal with Escape
      if (this.activeModal && code === 'Escape') {
        e.preventDefault();
        this._closeModal();
        return;
      }

      // Pause / Resume with Esc or P
      if ((code === 'Escape' || code === 'KeyP') && !this.activeModal) {
        if (this.state === 'playing') {
          e.preventDefault();
          this._setState('paused');
          return;
        }
        if (this.state === 'paused') {
          e.preventDefault();
          this._setState('playing');
          return;
        }
      }

      if (this.state !== 'playing' || this.activeModal) return;

      // Instant zero-loading restart in Speedrun Mode (Space / Tab)
      if (this.mode === 'speedrun' && (code === 'Space' || code === 'Tab')) {
        e.preventDefault();
        this.startSpeedrun(this.speedrunDivision);
        return;
      }

      // Prevent browser scroll/tab focus hijack during play
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(code)) {
        e.preventDefault();
      }

      const wasDown = this.keys.has(code);
      this.keys.add(code);

      if (!wasDown) {
        if (code === 'KeyG') {
          this._toggleFlashlight();
        } else if (code === 'KeyR') {
          this._startReload();
        } else if (code === 'KeyT') {
          this._performMagCheck();
        } else if (code === 'KeyM') {
          SC.Audio.setMuted(!SC.Audio.muted);
          this.dom.iconMuteWaves.style.opacity = SC.Audio.muted ? '0.2' : '1';
        } else if (code === 'KeyQ') {
          if (this.save.settings.leanMode === 'toggle') {
            this.leanDir = this.leanDir === -1 ? 0 : -1;
          }
        } else if (code === 'KeyE') {
          if (this.save.settings.leanMode === 'toggle') {
            this.leanDir = this.leanDir === 1 ? 0 : 1;
          }
        } else if (code === 'KeyF') {
          // Shift+F triggers instant breach; otherwise track hold vs tap
          if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) {
            this._triggerInteract(true);
            this.interactHandledThisHold = true;
          } else {
            this.interactHolding = true;
            this.interactHoldTime = 0;
            this.interactHandledThisHold = false;
          }
        } else if (code === 'KeyX') {
          if (this.mode === 'sweep' && this._isPlayerOnUnlockedLanding()) {
            this._finishSweepRun('extracted');
          }
        }
      }
    }

    _onKeyUp(e) {
      const code = e.code;
      this.keys.delete(code);

      if (code === 'KeyF' && this.interactHolding) {
        if (!this.interactHandledThisHold && this.state === 'playing' && !this.activeModal) {
          this._triggerInteract(false);
        }
        this.interactHolding = false;
        this.interactHoldTime = 0;
        this.interactHandledThisHold = false;
      }
    }

    _handleResize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.viewW = window.innerWidth || 1280;
      this.viewH = window.innerHeight || 720;
      this.canvas.width = Math.floor(this.viewW * this.dpr);
      this.canvas.height = Math.floor(this.viewH * this.dpr);
      this.lighting.ensureSize(this.canvas.width, this.canvas.height);
    }

    _screenToWorld(sx, sy) {
      return {
        x: (sx - this.viewW * 0.5 - this.camera.shakeX) / this.camera.zoom + this.camera.x,
        y: (sy - this.viewH * 0.5 - this.camera.shakeY) / this.camera.zoom + this.camera.y,
      };
    }

    _syncSettingsUI() {
      const s = this.save.settings;
      document.querySelectorAll('#screen-settings .seg-group').forEach((group) => {
        const key = group.dataset.setting;
        const val = s[key];
        group.querySelectorAll('.seg-btn').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.val === val);
        });
      });
      document.getElementById('slider-volume').value = String(Math.round(s.volume * 100));
      document.getElementById('val-volume').textContent = Math.round(s.volume * 100) + '%';
      document.getElementById('slider-shake').value = String(Math.round(s.screenShake * 100));
      document.getElementById('val-shake').textContent = Math.round(s.screenShake * 100) + '%';
    }

    _applyLiveSettings() {
      if (this.player) {
        const isStd = this.mode === 'speedrun' && this.speedrunDivision === 'standard';
        const wId = isStd ? 'mp9s' : this.save.equippedWeapon;
        this.weaponStats = SC.Armory.computeWeaponStats(
          wId,
          this.save.weaponLoadouts[wId],
          this.save.weaponUpgrades[wId],
          this.save.settings,
          { standardIssue: isStd }
        );
        this.dom.hudBottomRight.classList.toggle('hidden', this.save.settings.hudMode === 'diegetic');
      }
    }

    _refreshActiveWeaponAfterWorkbench() {
      if (!this.player) return;
      const wId = this.save.equippedWeapon;
      this.weaponStats = SC.Armory.computeWeaponStats(
        wId,
        this.save.weaponLoadouts[wId],
        this.save.weaponUpgrades[wId],
        this.save.settings,
        { standardIssue: false }
      );
      this.player.ammo = this.weaponStats.magSize;
      this.player.reserve = this.weaponStats.magSize * this.weaponStats.reserveMags;
      this.player.reloading = false;
      this.player.reloadTimer = 0;
    }

    /* ======================================================================
       SPEEDRUN SUB-MENU & WORKBENCH UI RENDERING
       ====================================================================== */
    _renderSpeedrunMenu() {
      const div = this.speedrunDivision;
      this.dom.btnDivStandard.classList.toggle('active', div === 'standard');
      this.dom.btnDivOpen.classList.toggle('active', div === 'open');
      this.dom.btnGhostToggle.textContent = 'PB GHOST: ' + (this.ghostEnabled ? 'ON' : 'OFF');

      const record = this.save.speedrun[div];
      this.dom.srPbTime.textContent = record.bestTime != null ? formatTime(record.bestTime) : '--.--s';
      if (div === 'standard') {
        const sup = this.save.settings.standardSuppression === 'suppressed' ? 'SUPPRESSED' : 'UNSUPPRESSED';
        this.dom.srLoadoutName.textContent = `MP9-S STOCK (${sup})`;
      } else {
        const wName = (SC.Armory.WEAPONS[this.save.equippedWeapon] || SC.Armory.WEAPONS.mp9s).name;
        this.dom.srLoadoutName.textContent = `${wName} (WORKBENCH)`;
      }

      const tbody = this.dom.srLeaderboardBody;
      tbody.innerHTML = '';
      if (!record.leaderboard || !record.leaderboard.length) {
        const tr = document.createElement('tr');
        tr.innerHTML = '<td colspan="6" class="leaderboard-empty">NO RECORDED RUNS YET — COMPLETE THE KILLHOUSE TO SET A PERSONAL BEST</td>';
        tbody.appendChild(tr);
      } else {
        record.leaderboard.slice(0, 10).forEach((entry, idx) => {
          const tr = document.createElement('tr');
          tr.innerHTML =
            `<td>${idx + 1}</td>` +
            `<td style="color:#edf2e4;font-weight:700">${formatTime(entry.finalTime)}</td>` +
            `<td>${formatTime(entry.rawTime)}</td>` +
            `<td style="color:${entry.penalty > 0 ? '#b84444' : '#6ba85a'}">+${entry.penalty.toFixed(2)}s</td>` +
            `<td>${entry.accuracy}%</td>` +
            `<td>${entry.weapon}</td>`;
          tbody.appendChild(tr);
        });
      }
    }

    _renderDailyMenu() {
      if (!SC.Daily || !this.dom.screenDaily) return;
      const dateKey = SC.Daily.getDateKey();
      if (!this.dailyManifest || this.dailyManifest.dateKey !== dateKey) {
        this.dailyManifest = SC.Daily.buildDailyTowerManifest(dateKey, SC.Daily.TOWER_FLOORS);
      }
      const m = this.dailyManifest;
      const rec = this.save.daily && this.save.daily.records ? this.save.daily.records[dateKey] : null;
      const wName = (SC.Armory.WEAPONS[this.save.equippedWeapon] || SC.Armory.WEAPONS.mp9s).name;

      this.dom.dailyMetaLine.textContent = `${m.dateKey} · ${m.codename} · 5-STORY FIXED SEED`;
      this.dom.dailySeedDisplay.textContent = `SEED ${m.seedCode}`;

      const bestFloors = rec ? rec.bestFloors : 0;
      const completed = !!(rec && rec.completed);
      this.dom.dailyBestFloors.textContent = completed ? `5 / 5 CLEARED` : `${bestFloors} / 5 FLOORS`;
      this.dom.dailyBestFloors.style.color = completed ? '#6ba85a' : '#e5e7eb';

      if (rec && rec.bestTime != null) {
        const mins = Math.floor(rec.bestTime / 60);
        const secs = (rec.bestTime % 60).toFixed(1).padStart(4, '0');
        const tStr = mins > 0 ? `${mins}:${secs}` : `${rec.bestTime.toFixed(1)}s`;
        this.dom.dailyBestTime.textContent = `${tStr} · GRADE ${rec.bestRating || 'B'}`;
      } else {
        this.dom.dailyBestTime.textContent = '--:-- · --';
      }

      if (completed) {
        this.dom.dailyBonusState.textContent = 'CLAIMED (+60 SC REPEAT)';
        this.dom.dailyBonusState.style.color = '#8a9a6b';
      } else {
        this.dom.dailyBonusState.textContent = '+150 SC FIRST CLEAR';
        this.dom.dailyBonusState.style.color = '#c9a24b';
      }

      const tbody = this.dom.dailyManifestBody;
      tbody.innerHTML = '';
      for (const fl of m.floors) {
        const tr = document.createElement('tr');
        const specStr = fl.specialists.length ? fl.specialists.join(' · ') : 'STANDARD';
        const modStr = fl.modifier || 'NONE';
        tr.innerHTML =
          `<td style="font-weight:700;color:#edf2e4">F${fl.floorNumber}</td>` +
          `<td>${fl.layoutName}</td>` +
          `<td style="color:${fl.color};font-weight:700">${fl.tier}</td>` +
          `<td style="color:${fl.modifier ? '#c9a24b' : '#646e78'}">${modStr}</td>` +
          `<td style="color:#939ca6">${fl.enemyCount} HOSTILES · ${specStr}</td>`;
        tbody.appendChild(tr);
      }

      const attempts = rec ? rec.attempts : 0;
      this.dom.dailyAttemptsLine.textContent =
        `${attempts} ${attempts === 1 ? 'ATTEMPT' : 'ATTEMPTS'} TODAY · EQUIPPED: ${wName}`;
    }

    _getWorkbenchComputedStats(previewOverride) {
      const wId = this.wbSelectedWeapon;
      const baseLoadout = Object.assign({}, this.save.weaponLoadouts[wId] || SC.Armory.defaultWeaponLoadout());
      const baseUpgrades = Object.assign({}, this.save.weaponUpgrades[wId] || SC.Armory.defaultWeaponUpgrades());
      if (previewOverride) {
        if (previewOverride.slot) baseLoadout[previewOverride.slot] = previewOverride.attId;
        if (previewOverride.upgradeKey) {
          baseUpgrades[previewOverride.upgradeKey] = Math.min(5, (baseUpgrades[previewOverride.upgradeKey] || 1) + 1);
        }
      }
      return SC.Armory.computeWeaponStats(wId, baseLoadout, baseUpgrades, this.save.settings, { standardIssue: false });
    }

    _renderWorkbench() {
      const save = this.save;
      const wId = this.wbSelectedWeapon;
      const weapon = SC.Armory.WEAPONS[wId];
      const owned = save.ownedWeapons.includes(wId);
      const equipped = save.equippedWeapon === wId;

      this.dom.wbCreditsDisplay.textContent = `${save.credits} SC`;
      this.dom.wbSelectedName.textContent = `${weapon.name} · ${weapon.role.toUpperCase()}`;
      this.dom.wbSelectedDesc.textContent = weapon.description;

      // Weapon Selector Rail
      this.dom.wbWeaponRail.innerHTML = '';
      for (const id of SC.Armory.WEAPON_ORDER) {
        const w = SC.Armory.WEAPONS[id];
        const isOwned = save.ownedWeapons.includes(id);
        const isEq = save.equippedWeapon === id;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wb-weapon-btn' + (id === wId ? ' selected' : '');
        const stateLabel = isEq ? 'EQUIPPED' : isOwned ? 'OWNED' : `${w.cost} SC`;
        const stateCls = isEq ? 'equipped' : isOwned ? 'owned' : '';
        btn.innerHTML =
          `<div class="wb-weapon-top"><span class="wb-weapon-name">${w.name}</span><span class="wb-weapon-state ${stateCls} tabular">${stateLabel}</span></div>` +
          `<span class="wb-weapon-role">${w.role}</span>`;
        btn.addEventListener('click', () => {
          SC.Audio.playUiClick(false);
          this.wbSelectedWeapon = id;
          this.wbHoverPreview = null;
          this._renderWorkbench();
        });
        this.dom.wbWeaponRail.appendChild(btn);
      }

      // Primary Buy / Equip Weapon button
      const pBtn = this.dom.btnWbPrimaryAction;
      if (equipped) {
        pBtn.textContent = 'EQUIPPED';
        pBtn.disabled = true;
        pBtn.className = 'btn btn-primary btn-compact';
      } else if (owned) {
        pBtn.textContent = 'EQUIP WEAPON';
        pBtn.disabled = false;
        pBtn.className = 'btn btn-primary btn-compact';
        pBtn.onclick = () => {
          SC.Audio.playUiClick(true);
          save.equippedWeapon = wId;
          SC.Armory.writeSave(save);
          this._renderWorkbench();
        };
      } else {
        const canAfford = save.credits >= weapon.cost;
        pBtn.textContent = `PURCHASE (${weapon.cost} SC)`;
        pBtn.disabled = !canAfford;
        pBtn.className = 'btn btn-amber btn-compact';
        pBtn.onclick = () => {
          if (save.credits < weapon.cost) return;
          SC.Audio.playUiClick(true);
          save.credits -= weapon.cost;
          save.ownedWeapons.push(wId);
          save.equippedWeapon = wId;
          SC.Armory.writeSave(save);
          this._renderWorkbench();
        };
      }

      // Attachment Slot Pickers
      const curLoadout = save.weaponLoadouts[wId] || SC.Armory.defaultWeaponLoadout();
      this.dom.wbAttachmentSlots.innerHTML = '';
      for (const slot of SC.Armory.ATTACHMENT_SLOTS) {
        const box = document.createElement('div');
        box.className = 'wb-slot-box';
        box.innerHTML = `<div class="wb-section-label">${slot.label}</div>`;
        const list = document.createElement('div');
        list.className = 'wb-att-list';

        for (const attId of slot.items) {
          const att = SC.Armory.ATTACHMENTS[attId];
          const isAttOwned = save.ownedAttachments.includes(attId);
          const isActive = curLoadout[slot.key] === attId;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'wb-att-btn' + (isActive ? ' active' : '');
          btn.disabled = !owned;
          const priceText = isActive ? 'ACTIVE' : isAttOwned ? 'OWNED' : `${att.cost} SC`;
          const priceCls = isActive ? 'active' : isAttOwned ? 'owned' : '';
          btn.innerHTML = `<span>${att.name}</span><span class="wb-att-price ${priceCls} tabular">${priceText}</span>`;

          btn.addEventListener('mouseenter', () => {
            this.wbHoverPreview = { slot: slot.key, attId, desc: att.desc };
            this._renderWorkbenchStats();
          });
          btn.addEventListener('mouseleave', () => {
            this.wbHoverPreview = null;
            this._renderWorkbenchStats();
          });
          btn.addEventListener('click', () => {
            if (!owned) return;
            if (!isAttOwned) {
              if (save.credits < att.cost) {
                SC.Audio.playDryFire();
                return;
              }
              save.credits -= att.cost;
              save.ownedAttachments.push(attId);
            }
            SC.Audio.playUiClick(true);
            save.weaponLoadouts[wId][slot.key] = attId;
            SC.Armory.writeSave(save);
            this.wbHoverPreview = null;
            this._renderWorkbench();
          });
          list.appendChild(btn);
        }
        box.appendChild(list);
        this.dom.wbAttachmentSlots.appendChild(box);
      }

      // Lv 1-5 Incremental Upgrade Tracks
      const curUp = save.weaponUpgrades[wId] || SC.Armory.defaultWeaponUpgrades();
      this.dom.wbUpgradeGrid.innerHTML = '';
      for (const track of SC.Armory.UPGRADE_TRACKS) {
        const lv = curUp[track.key] || 1;
        const isMax = lv >= 5;
        const nextCost = isMax ? 0 : track.costs[lv];
        const canBuy = owned && !isMax && save.credits >= nextCost;

        const row = document.createElement('div');
        row.className = 'wb-up-row';

        let pipsHtml = '';
        for (let p = 1; p <= 5; p++) {
          pipsHtml += `<span class="wb-pip${p <= lv ? ' filled' : ''}"></span>`;
        }

        row.innerHTML =
          `<div class="wb-up-top"><span class="wb-up-name">${track.label} LV ${lv}</span><div class="wb-up-pips">${pipsHtml}</div></div>` +
          `<div class="wb-up-bottom"><span class="wb-up-desc">${track.desc}</span></div>`;

        const uBtn = document.createElement('button');
        uBtn.type = 'button';
        uBtn.className = 'btn btn-compact' + (canBuy ? ' btn-amber' : '');
        uBtn.disabled = !canBuy;
        uBtn.textContent = isMax ? 'MAXED' : `UPGRADE · ${nextCost} SC`;
        uBtn.addEventListener('mouseenter', () => {
          if (!isMax) {
            this.wbHoverPreview = { upgradeKey: track.key, desc: `${track.label} LV ${lv} -> ${lv + 1}: ${track.desc}` };
            this._renderWorkbenchStats();
          }
        });
        uBtn.addEventListener('mouseleave', () => {
          this.wbHoverPreview = null;
          this._renderWorkbenchStats();
        });
        uBtn.addEventListener('click', () => {
          if (!canBuy) return;
          SC.Audio.playUiClick(true);
          save.credits -= nextCost;
          save.weaponUpgrades[wId][track.key] = lv + 1;
          SC.Armory.writeSave(save);
          this.wbHoverPreview = null;
          this._renderWorkbench();
        });
        row.querySelector('.wb-up-bottom').appendChild(uBtn);
        this.dom.wbUpgradeGrid.appendChild(row);
      }

      this._renderWorkbenchStats();
      this.wbPreviewDirty = true;
    }

    _renderWorkbenchStats() {
      this.wbPreviewDirty = true;
      const base = this._getWorkbenchComputedStats(null);
      const preview = this.wbHoverPreview ? this._getWorkbenchComputedStats(this.wbHoverPreview) : base;

      const rows = [
        { key: 'damage', label: 'DAMAGE', val: Math.round(base.damage * base.pellets) + (base.pellets > 1 ? ` (${base.pellets}x)` : '') },
        { key: 'fireRate', label: 'FIRE RATE', val: base.fireRate.toFixed(1) + '/s' },
        { key: 'magSize', label: 'MAG SIZE', val: String(base.magSize) },
        { key: 'reloadSpeed', label: 'RELOAD SPEED', val: base.tacReload.toFixed(2) + 's' },
        { key: 'control', label: 'RECOIL / SPREAD', val: Math.round(base.bars.control) + '%' },
        { key: 'stealth', label: 'NOISE CONTROL', val: base.suppressed ? 'SUPPRESSED' : Math.round(base.noise) + 'm' },
      ];

      this.dom.wbStatBars.innerHTML = '';
      for (const r of rows) {
        const bv = base.bars[r.key];
        const pv = preview.bars[r.key];
        const diff = pv - bv;
        const deltaHtml =
          diff > 0
            ? `<span class="wb-delta-pos">+${diff}</span>`
            : diff < 0
            ? `<span class="wb-delta-neg">${diff}</span>`
            : '';

        const barExtra =
          diff > 0
            ? `<div class="wb-bar-delta-pos" style="left:${bv}%;width:${diff}%"></div>`
            : diff < 0
            ? `<div class="wb-bar-delta-neg" style="left:${pv}%;width:${-diff}%"></div>`
            : '';

        const el = document.createElement('div');
        el.className = 'wb-stat-row';
        el.innerHTML =
          `<div class="wb-stat-top"><span class="wb-stat-label">${r.label}</span><span class="wb-stat-val tabular">${r.val}${deltaHtml}</span></div>` +
          `<div class="wb-bar-track"><div class="wb-bar-fill" style="width:${Math.min(bv, pv)}%"></div>${barExtra}</div>`;
        this.dom.wbStatBars.appendChild(el);
      }

      this.dom.wbItemNote.textContent =
        (this.wbHoverPreview && this.wbHoverPreview.desc) ||
        'Hover attachments or upgrades for live ballistic delta preview. Click range box to test fire.';
    }

    _fireWorkbenchPreviewShot() {
      const stats = this._getWorkbenchComputedStats(this.wbHoverPreview);
      const opX = 76;
      const opY = 110;
      const angle = Math.atan2(this.wbPreviewMouse.y - opY, this.wbPreviewMouse.x - opX);
      const muzzleX = opX + Math.cos(angle) * stats.muzzleLen;
      const muzzleY = opY + Math.sin(angle) * stats.muzzleLen;

      SC.Audio.playWeaponShot(stats.weaponId, stats.suppressed, true, 0.85);
      this.wbPreviewRecoil = Math.min(7, stats.recoilKick * 1.4);
      this.wbPreviewFlash = 0.085;

      // Mini range geometry: cover wall at x=165..177, y=126..188 + silhouette target at (262, 108)
      const segs = [
        { x1: 165, y1: 126, x2: 177, y2: 126 },
        { x1: 177, y1: 126, x2: 177, y2: 188 },
        { x1: 177, y1: 188, x2: 165, y2: 188 },
        { x1: 165, y1: 188, x2: 165, y2: 126 },
        { x1: 0, y1: 0, x2: 320, y2: 0 },
        { x1: 320, y1: 0, x2: 320, y2: 220 },
        { x1: 320, y1: 220, x2: 0, y2: 220 },
        { x1: 0, y1: 220, x2: 0, y2: 0 },
      ];

      for (let p = 0; p < stats.pellets; p++) {
        const shotAng = angle + (Math.random() - 0.5) * stats.spread;
        const hit = SC.Lighting.castRay(muzzleX, muzzleY, shotAng, 310, segs);
        const dx = Math.cos(shotAng);
        const dy = Math.sin(shotAng);
        const tTarget = rayCircleIntersect(muzzleX, muzzleY, dx, dy, 262, 108, 15, hit.dist);
        const endX = tTarget != null ? muzzleX + dx * tTarget : hit.x;
        const endY = tTarget != null ? muzzleY + dy * tTarget : hit.y;
        if (tTarget != null) {
          this.wbPreviewTargetFlash = 0.14;
          SC.Audio.playHitMarker('normal');
        }
        this.wbPreviewTracers.push({ x1: muzzleX, y1: muzzleY, x2: endX, y2: endY, life: 0.09 });
      }

      // Eject brass casing
      const ejectAng = angle + Math.PI * 0.5 + (Math.random() - 0.5) * 0.5;
      this.wbPreviewCasings.push({
        x: opX + Math.cos(angle) * 8,
        y: opY + Math.sin(angle) * 8,
        vx: Math.cos(ejectAng) * (35 + Math.random() * 25),
        vy: Math.sin(ejectAng) * (35 + Math.random() * 25),
        angle: Math.random() * TWO_PI,
        life: 1.8,
        isShell: stats.weaponId === 'm1014',
      });
    }

    _renderWorkbenchPreview(dt) {
      if (this.activeModal !== 'workbench' || !this.wbPreviewCtx) return;
      const hasActiveFx =
        this.wbPreviewRecoil > 0.02 ||
        this.wbPreviewFlash > 0 ||
        this.wbPreviewTargetFlash > 0 ||
        this.wbPreviewTracers.length > 0 ||
        this.wbPreviewCasings.length > 0;
      if (!this.wbPreviewDirty && !hasActiveFx) return;
      this.wbPreviewDirty = false;

      const ctx = this.wbPreviewCtx;
      const W = this.wbPreviewCanvas.width;
      const H = this.wbPreviewCanvas.height;
      const stats = this._getWorkbenchComputedStats(this.wbHoverPreview);

      this.wbPreviewRecoil = damp(this.wbPreviewRecoil, 0, 18, dt);
      this.wbPreviewFlash = Math.max(0, this.wbPreviewFlash - dt);
      this.wbPreviewTargetFlash = Math.max(0, this.wbPreviewTargetFlash - dt);

      const opX = 76;
      const opY = 110;
      const angle = Math.atan2(this.wbPreviewMouse.y - opY, this.wbPreviewMouse.x - opX);
      const muzzleX = opX + Math.cos(angle) * stats.muzzleLen;
      const muzzleY = opY + Math.sin(angle) * stats.muzzleLen;

      const coverWall = { x: 165, y: 126, w: 12, h: 62 };
      const segs = [
        { x1: 165, y1: 126, x2: 177, y2: 126 },
        { x1: 177, y1: 126, x2: 177, y2: 188 },
        { x1: 177, y1: 188, x2: 165, y2: 188 },
        { x1: 165, y1: 188, x2: 165, y2: 126 },
        { x1: 0, y1: 0, x2: W, y2: 0 },
        { x1: W, y1: 0, x2: W, y2: H },
        { x1: W, y1: H, x2: 0, y2: H },
        { x1: 0, y1: H, x2: 0, y2: 0 },
      ];
      const coneRange = Math.min(285, stats.coneRange * 0.65);
      const poly = SC.Lighting.computeConePolygon(muzzleX, muzzleY, angle, stats.coneHalfAngle, coneRange, segs);

      // Pitch-black background
      ctx.fillStyle = '#050608';
      ctx.fillRect(0, 0, W, H);

      // Draw concrete strip, cover wall, and silhouette strictly clipped inside raycasted cone
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.clip();

      if (!this.wbConcretePattern) {
        this.wbConcretePattern = SC.Textures.getPatternForContext(ctx, 'concrete');
      }
      ctx.fillStyle = this.wbConcretePattern;
      ctx.fillRect(0, 0, W, H);

      // Range floor yard lines
      ctx.strokeStyle = 'rgba(20, 23, 27, 0.35)';
      ctx.lineWidth = 1;
      for (let rx = 120; rx < W; rx += 56) {
        ctx.beginPath();
        ctx.moveTo(rx, 24);
        ctx.lineTo(rx, H - 24);
        ctx.stroke();
      }

      // Silhouette target
      ctx.save();
      ctx.translate(262, 108);
      ctx.fillStyle = this.wbPreviewTargetFlash > 0 ? '#d49b3a' : '#232629';
      ctx.beginPath();
      ctx.roundRect(-8, -14, 16, 28, 5);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, 7, 0, TWO_PI);
      ctx.fill();
      ctx.strokeStyle = '#6b3131';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, TWO_PI);
      ctx.stroke();
      ctx.restore();

      // Cover wall inside light
      ctx.fillStyle = '#1f2328';
      ctx.fillRect(coverWall.x, coverWall.y, coverWall.w, coverWall.h);
      ctx.fillStyle = '#5d646b';
      ctx.fillRect(coverWall.x + 2, coverWall.y + 2, coverWall.w - 4, coverWall.h - 4);

      // Beam falloff shading
      const g = ctx.createRadialGradient(muzzleX, muzzleY, 6, muzzleX, muzzleY, coneRange);
      g.addColorStop(0, 'rgba(255, 242, 214, 0.16)');
      g.addColorStop(0.65, 'rgba(5, 6, 8, 0.25)');
      g.addColorStop(1, 'rgba(5, 6, 8, 0.96)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();

      // Operator silhouette (visible in pitch-black preview)
      drawTacticalOperator(ctx, {
        x: opX,
        y: opY,
        angle,
        recoilOffset: this.wbPreviewRecoil,
        weaponId: stats.weaponId,
        loadout: stats.loadout,
        isPlayer: true,
        torsoColor: '#434f3f',
        helmetColor: '#2a3037',
      });

      // Diegetic Laser preview if Green / IR Laser equipped/hovered
      if (stats.laserColor) {
        const hit = SC.Lighting.castRay(muzzleX, muzzleY, angle, coneRange, segs);
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        const tT = rayCircleIntersect(muzzleX, muzzleY, dx, dy, 262, 108, 13, hit.dist);
        const lx = tT != null ? muzzleX + dx * tT : hit.x;
        const ly = tT != null ? muzzleY + dy * tT : hit.y;
        ctx.strokeStyle = stats.laserColor;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(muzzleX, muzzleY);
        ctx.lineTo(lx, ly);
        ctx.stroke();
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = stats.laserColor;
        ctx.beginPath();
        ctx.arc(lx, ly, 2.3, 0, TWO_PI);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      // Preview muzzle flash
      if (this.wbPreviewFlash > 0) {
        const fr = 16 * stats.flashScale;
        const fg = ctx.createRadialGradient(muzzleX, muzzleY, 1, muzzleX, muzzleY, fr);
        fg.addColorStop(0, '#fffae0');
        fg.addColorStop(0.5, 'rgba(255, 174, 66, 0.7)');
        fg.addColorStop(1, 'rgba(255, 174, 66, 0)');
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(muzzleX, muzzleY, fr, 0, TWO_PI);
        ctx.fill();
      }

      // Preview tracers
      for (let i = this.wbPreviewTracers.length - 1; i >= 0; i--) {
        const tr = this.wbPreviewTracers[i];
        tr.life -= dt;
        if (tr.life <= 0) {
          this.wbPreviewTracers.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = `rgba(255, 240, 190, ${tr.life / 0.09})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(tr.x1, tr.y1);
        ctx.lineTo(tr.x2, tr.y2);
        ctx.stroke();
      }

      // Preview ejected casings
      for (let i = this.wbPreviewCasings.length - 1; i >= 0; i--) {
        const c = this.wbPreviewCasings[i];
        c.life -= dt;
        if (c.life <= 0) {
          this.wbPreviewCasings.splice(i, 1);
          continue;
        }
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.vx *= 0.9;
        c.vy *= 0.9;
        c.angle += dt * 6;
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(c.angle);
        ctx.fillStyle = c.isShell ? '#9b312d' : '#c6a654';
        ctx.fillRect(-2, -0.8, 4, 1.6);
        ctx.restore();
      }
    }

    /* ======================================================================
       MODE LAUNCHERS (SPEEDRUN & SWEEP)
       ====================================================================== */
    startSpeedrun(division) {
      this.mode = 'speedrun';
      this.speedrunDivision = division || 'standard';
      const isStd = this.speedrunDivision === 'standard';
      const wId = isStd ? 'mp9s' : this.save.equippedWeapon;

      this.weaponStats = SC.Armory.computeWeaponStats(
        wId,
        this.save.weaponLoadouts[wId],
        this.save.weaponUpgrades[wId],
        this.save.settings,
        { standardIssue: isStd }
      );

      this.level = SC.Levels.buildSpeedrunLevel();
      this._initPlayerForLevel(100);
      this.decals = SC.Textures.createDecalSystem(300);
      this.tracers = [];
      this.particles = [];
      this.flashes = [];
      this.corpses = [];
      this.noiseRings = [];
      this._stealthToastCd = 0;
      this.incomingHitHistory = SC.KillCam ? SC.KillCam.createHitHistory() : [];
      this.killCam = null;
      this.camera.zoom = 1.0;
      this.transition = null;
      this.dom.screenTransition.classList.remove('visible');

      this.srStarted = false;
      this.srTimer = 0;
      this.srShotsFired = 0;
      this.srShotsHit = 0;
      this.srCivHits = 0;
      this.srVisitedSectors = new Set(['SR-S1']);
      this.srCurrentSplits = [];
      this.srLastSplitDelta = null;
      this.srGhostRecord = [];
      this.srGhostSampleAcc = 0;

      this._resetAarRun();
      this._beginAarFloor(this.level, { mode: 'speedrun', floorNumber: 1 });

      this.activeModal = null;
      delete document.body.dataset.modal;
      this.dom.screenSpeedrun.classList.add('hidden');
      if (this.dom.screenDaily) this.dom.screenDaily.classList.add('hidden');
      this.dom.screenWorkbench.classList.add('hidden');
      this.dom.screenSettings.classList.add('hidden');
      this.dom.hudBottomRight.classList.toggle('hidden', this.save.settings.hudMode === 'diegetic');

      this._showToast('SPEEDRUN READY — MOVE OR FIRE TO START TIMER', 'normal');
      this._setState('playing');
    }

    startSweep() {
      this.mode = 'sweep';
      const wId = this.save.equippedWeapon;
      this.weaponStats = SC.Armory.computeWeaponStats(
        wId,
        this.save.weaponLoadouts[wId],
        this.save.weaponUpgrades[wId],
        this.save.settings,
        { standardIssue: false }
      );

      this.sweepRun = {
        isDaily: false,
        dailyDateKey: null,
        dailyCodename: null,
        dailySeedCode: null,
        dailyTotalFloors: null,
        floorNumber: 1,
        storiesCleared: 0,
        sectorsCleared: 0,
        hostilesNeutralized: 0,
        cleanBreaches: 0,
        headshots: 0,
        shotsFired: 0,
        shotsHit: 0,
        totalTime: 0,
        civHitsRun: 0,
        civHitsFloor: 0,
        creditsEarned: 0,
        creditsFined: 0,
      };

      this._resetAarRun();
      this._loadSweepFloor(1, 100, null);
      this.activeModal = null;
      delete document.body.dataset.modal;
      this.dom.screenSpeedrun.classList.add('hidden');
      if (this.dom.screenDaily) this.dom.screenDaily.classList.add('hidden');
      this.dom.screenWorkbench.classList.add('hidden');
      this.dom.screenSettings.classList.add('hidden');
      this.dom.hudBottomRight.classList.toggle('hidden', this.save.settings.hudMode === 'diegetic');
      this._setState('playing');
    }

    startDailyTower(dateKeyOverride) {
      if (!SC.Daily) {
        this.startSweep();
        return;
      }
      this.mode = 'sweep';
      const wId = this.save.equippedWeapon;
      this.weaponStats = SC.Armory.computeWeaponStats(
        wId,
        this.save.weaponLoadouts[wId],
        this.save.weaponUpgrades[wId],
        this.save.settings,
        { standardIssue: false }
      );

      const dateKey = SC.Daily.getDateKey(dateKeyOverride);
      const info = SC.Daily.getDailyCodename(dateKey);

      this.sweepRun = {
        isDaily: true,
        dailyDateKey: dateKey,
        dailyCodename: info.codename,
        dailySeedCode: info.seedCode,
        dailyTotalFloors: SC.Daily.TOWER_FLOORS,
        floorNumber: 1,
        storiesCleared: 0,
        sectorsCleared: 0,
        hostilesNeutralized: 0,
        cleanBreaches: 0,
        headshots: 0,
        shotsFired: 0,
        shotsHit: 0,
        totalTime: 0,
        civHitsRun: 0,
        civHitsFloor: 0,
        creditsEarned: 0,
        creditsFined: 0,
      };

      this._resetAarRun();
      this._loadSweepFloor(1, 100, null);
      this.activeModal = null;
      delete document.body.dataset.modal;
      this.dom.screenSpeedrun.classList.add('hidden');
      if (this.dom.screenDaily) this.dom.screenDaily.classList.add('hidden');
      this.dom.screenWorkbench.classList.add('hidden');
      this.dom.screenSettings.classList.add('hidden');
      this.dom.hudBottomRight.classList.toggle('hidden', this.save.settings.hudMode === 'diegetic');
      this._setState('playing');
    }

    _resetAarRun() {
      this.aarFloors = [];
      this.aarActiveFloor = null;
      this.aarFloorElapsed = 0;
      this.aarSelectedIdx = 0;
      this.aarReplay = { playing: false, t: 1.0 };
    }

    _beginAarFloor(level, meta) {
      if (!SC.AAR || !level) return;
      const rec = SC.AAR.createFloorRecord(level, meta || {});
      this.aarFloors.push(rec);
      this.aarActiveFloor = rec;
      this.aarFloorElapsed = 0;
      if (this.player) {
        SC.AAR.samplePathPoint(rec, this.player.x, this.player.y, 0, true);
      }
    }

    _finalizeActiveAarFloor(isKia) {
      if (!SC.AAR || !this.aarActiveFloor) return;
      SC.AAR.finalizeFloorRecord(this.aarActiveFloor, this.level, {
        duration: this.mode === 'speedrun' ? this.srTimer : this.aarFloorElapsed,
        playerX: this.player ? this.player.x : null,
        playerY: this.player ? this.player.y : null,
        kia: !!isKia,
      });
    }

    _loadSweepFloor(floorNum, carryHp, carryAmmo) {
      const isDaily = !!(this.sweepRun && this.sweepRun.isDaily && SC.Daily);
      this.level = isDaily
        ? SC.Daily.buildDailyFloor(this.sweepRun.dailyDateKey, floorNum)
        : SC.Levels.buildSweepFloor(floorNum);
      this.sweepRun.floorNumber = floorNum;
      this.sweepRun.civHitsFloor = 0;
      this._initPlayerForLevel(carryHp != null ? carryHp : 100, carryAmmo);
      this.decals = SC.Textures.createDecalSystem(300);
      this.tracers = [];
      this.particles = [];
      this.flashes = [];
      this.corpses = [];
      this.noiseRings = [];
      this._stealthToastCd = 0;
      this.incomingHitHistory = SC.KillCam ? SC.KillCam.createHitHistory() : [];
      this.killCam = null;
      this.camera.zoom = 1.0;
      this._beginAarFloor(this.level, {
        mode: 'sweep',
        floorNumber: floorNum,
        isDaily,
        dailyDateKey: isDaily ? this.sweepRun.dailyDateKey : null,
      });
      const modStr = this.level.modifier ? ` · ${this.level.modifier}` : '';
      const prefix = isDaily ? `DAILY F${pad2(floorNum)}/${pad2(this.sweepRun.dailyTotalFloors)}` : `FLOOR ${pad2(floorNum)}`;
      this._showToast(`${prefix} · ${this.level.layoutName}${modStr}`, 'normal');
    }

    _initPlayerForLevel(hp, carryAmmo) {
      const sp = this.level.spawn;
      const fullReserve = this.weaponStats.magSize * this.weaponStats.reserveMags;
      this.player = {
        x: sp.x,
        y: sp.y,
        radius: 13,
        angle: sp.angle,
        hp: clamp(hp, 1, 100),
        maxHp: 100,
        hpGhost: clamp(hp, 1, 100),
        ammo: carryAmmo ? Math.min(this.weaponStats.magSize + 1, carryAmmo.ammo) : this.weaponStats.magSize,
        reserve: carryAmmo ? carryAmmo.reserve : fullReserve,
        reloading: false,
        reloadIsDry: false,
        reloadTimer: 0,
        reloadTotal: 1,
        magCheckTimer: 0,
        magCheckDisplayTimer: 0,
        fireCooldown: 0,
        recoilOffset: 0,
        strideDist: 0,
        stridePhase: 0,
        footstepAcc: 0,
        flashlightOn: true,
        capacitor: 1.0,
        insideRoom: null,
        bounceAlpha: 0,
        currentSectorId: this.level.sectors[0] ? this.level.sectors[0].id : null,
      };
      this.leanDir = 0;
      this.leanAmount = 0;
      this.camera.x = sp.x;
      this.camera.y = sp.y;
      this.camera.zoom = 1.0;
      this.camera.shakeTrauma = 0;
    }

    _showToast(msg, tone) {
      this.dom.hudToast.textContent = msg;
      this.dom.hudToast.className = 'hud-toast' + (tone && tone !== 'normal' ? ' ' + tone : '');
      this.toastTimer = 2.6;
    }

    _toggleFlashlight() {
      if (!this.player) return;
      this.player.flashlightOn = !this.player.flashlightOn;
      SC.Audio.playLightClick(this.player.flashlightOn);
      if (!this.player.flashlightOn) {
        // Instant cut of bounce and cone
        this.player.bounceAlpha = 0;
      } else {
        // Capacitor draw + recharge pulse
        this.player.capacitor = Math.max(0.35, this.player.capacitor - 0.35);
      }
    }

    _startReload() {
      const p = this.player;
      const ws = this.weaponStats;
      if (!p || !ws || p.reloading) return;
      const plan = SC.Armory.computeReloadPlan(p.ammo, p.reserve, ws.magSize, ws.tacReload, ws.dryReload);
      if (!plan) {
        if (p.reserve <= 0 && p.ammo === 0) {
          this._showToast('NO RESERVE AMMO', 'danger');
        }
        return;
      }
      p.reloading = true;
      p.reloadIsDry = plan.isDry;
      p.reloadTotal = plan.duration;
      p.reloadTimer = plan.duration;
      p.magCheckTimer = 0;
      SC.Audio.playReload(plan.isDry, plan.duration);
      this._showToast(plan.isDry ? 'DRY RELOAD · RACK BOLT' : 'TACTICAL RELOAD · +1', 'normal');
    }

    _performMagCheck() {
      const p = this.player;
      if (!p || p.reloading) return;
      p.magCheckTimer = 0.36;
      p.magCheckDisplayTimer = 2.3;
      SC.Audio.playMagCheck();
    }

    _isPlayerOnUnlockedLanding() {
      if (!this.player || !this.level || !this.level.stairwellSector) return false;
      if (!this.level.stairwellUnlocked) return false;
      const st = this.level.stairwellSector;
      return (
        this.player.x >= st.x &&
        this.player.x <= st.x + st.w &&
        this.player.y >= st.y &&
        this.player.y <= st.y + st.h
      );
    }

    /**
     * Context interaction finder (Doors, Ammo Crates, Landing Workbench Terminal).
     */
    _findNearestInteractable() {
      const p = this.player;
      if (!p || !this.level) return null;
      let best = null;
      let bestD = 58;

      // Doors
      for (const d of this.level.doors) {
        const dist = Math.hypot(d.cx - p.x, d.cy - p.y);
        if (dist < bestD) {
          bestD = dist;
          best = { type: 'door', target: d, x: d.cx, y: d.cy, dist };
        }
      }

      // Ammo / Med Crates
      for (const c of this.level.crates) {
        if (c.used) continue;
        const dist = Math.hypot(c.x - p.x, c.y - p.y);
        if (dist < 48 && dist < bestD) {
          bestD = dist;
          best = { type: 'crate', target: c, x: c.x, y: c.y, dist };
        }
      }

      // Stairwell Workbench Terminal (Sweep Mode)
      if (
        this.mode === 'sweep' &&
        this.level.stairwellUnlocked &&
        this.level.stairwellSector &&
        this.level.stairwellSector.workbenchTerminal
      ) {
        const wb = this.level.stairwellSector.workbenchTerminal;
        const dist = Math.hypot(wb.x - p.x, wb.y - p.y);
        if (dist < 56 && dist < bestD) {
          bestD = dist;
          best = { type: 'workbench', target: wb, x: wb.x, y: wb.y, dist };
        }
      }

      return best;
    }

    _triggerInteract(isBreach) {
      const inter = this._findNearestInteractable();
      if (!inter) return;

      if (inter.type === 'door') {
        const d = inter.target;
        if (d.lockedStairwell && !this.level.stairwellUnlocked) {
          const rem = this.level.enemies.filter((e) => e.alive).length;
          if (rem === 0) {
            this._checkSweepSectorAndFloorClear(null, null, null);
          } else {
            SC.Audio.playDryFire();
            this._showToast(`FLOOR NOT CLEAR: ${rem} ${rem === 1 ? 'HOSTILE' : 'HOSTILES'} REMAINING`, 'danger');
            return;
          }
        }
        if (d.breachOnly && !d.breached && !isBreach) {
          SC.Audio.playDryFire();
          this._showToast('SECURITY DOOR — HOLD [F] OR [SHIFT+F] TO BREACH', 'normal');
          return;
        }

        // Determine swing direction away from player
        const toDoorX = d.cx - this.player.x;
        const toDoorY = d.cy - this.player.y;
        const doorDirX = Math.cos(d.baseAngle);
        const doorDirY = Math.sin(d.baseAngle);
        const cross = doorDirX * toDoorY - doorDirY * toDoorX;
        const swingSign = cross >= 0 ? 1 : -1;

        if (isBreach && !d.isOpen) {
          this._breachDoor(d, swingSign);
        } else {
          d.isOpen = !d.isOpen;
          d.targetAngle = d.isOpen ? swingSign * (Math.PI * 0.56) : 0;
          SC.Audio.playDoorQuiet();
        }
      } else if (inter.type === 'crate') {
        const c = inter.target;
        c.used = true;
        const addAmmo = this.weaponStats.magSize * 2;
        this.player.reserve += addAmmo;
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 30);
        SC.Audio.playReload(false);
        let msg = `RESTOCKED +${addAmmo} RDS · +30 HP`;
        if (c.bonusCredits > 0 && this.sweepRun) {
          this.sweepRun.creditsEarned += c.bonusCredits;
          this.save.credits += c.bonusCredits;
          SC.Armory.writeSave(this.save);
          msg += ` · +${c.bonusCredits} SC VAULT`;
        }
        this._showToast(msg, 'success');
      } else if (inter.type === 'workbench') {
        SC.Audio.playUiClick(true);
        this._openModal('workbench', 'playing');
      }
    }

    _breachDoor(door, swingSign) {
      door.isOpen = true;
      door.breached = true;
      door.targetAngle = swingSign * (Math.PI * 0.72);
      SC.Audio.playDoorBreach();
      this.camera.shakeTrauma = Math.min(1, this.camera.shakeTrauma + 0.42);
      if (SC.AAR && this.aarActiveFloor) {
        SC.AAR.recordEvent(this.aarActiveFloor, {
          type: 'breach',
          x: door.cx,
          y: door.cy,
          t: this.mode === 'speedrun' ? this.srTimer : this.aarFloorElapsed,
        });
      }

      const breachDir = Math.atan2(door.cy - this.player.y, door.cx - this.player.x);
      SC.Textures.stampWoodSplinters(this.decals, door.cx, door.cy, breachDir, 12);
      this._spawnParticles(door.cx, door.cy, breachDir, 14, '#7d6246', 140, 0.35);

      // Loud breach alerts nearby hostiles through walls based on noise level
      this._alertEnemiesByNoise(door.cx, door.cy, 320, false);

      // Stun any hostile standing behind the breached door (~1.85s); breach shock also breaks hostage standoffs within 135px
      let stunnedAny = false;
      let brokeStandoff = false;
      for (const e of this.level.enemies) {
        if (!e.alive) continue;
        const dist = Math.hypot(e.x - door.cx, e.y - door.cy);
        const stunRad = e.archetype === 'standoff' && e.holdingHostage ? 135 : 78;
        if (dist <= stunRad) {
          e.state = 'STUNNED';
          e.stunTimer = e.archetype === 'standoff' ? 2.4 : 1.85;
          e.wasStunned = true;
          e.telegraphTimer = 0;
          if (e.holdingHostage) {
            this._releaseStandoffHostage(e);
            brokeStandoff = true;
          }
          stunnedAny = true;
        }
      }
      if (brokeStandoff) {
        this._showToast('BREACH SHOCK — HOSTAGE RELEASED', 'success');
      } else if (stunnedAny) {
        this._showToast('HOSTILE STUNNED BY BREACH', 'success');
      }
    }

    _releaseStandoffHostage(captor) {
      if (!captor || !this.level) return;
      captor.holdingHostage = false;
      if (captor.hostageId) {
        const civ = this.level.civilians.find((c) => c.id === captor.hostageId);
        if (civ) {
          civ.isShieldHostage = false;
          civ.captorId = null;
        }
      }
    }

    _alertEnemiesByNoise(nx, ny, radius, isGunshot, opaqueSegments) {
      if (!this.level || !radius || radius <= 0) return [];
      const segs = opaqueSegments || SC.Lighting.collectOpaqueSegments(this.level);
      const openRange = SC.Stealth.computeEffectiveHearingRange(radius, 0);

      if (openRange >= 65) {
        if (this.noiseRings.length > 14) this.noiseRings.shift();
        const maxLife = isGunshot ? 0.48 : 0.34;
        this.noiseRings.push({
          x: nx,
          y: ny,
          maxRadius: Math.min(openRange, 440),
          life: maxLife,
          maxLife,
          isGunshot: !!isGunshot,
        });
      }

      const alerted = SC.Stealth.propagateNoise(nx, ny, radius, !!isGunshot, this.level.enemies, segs);

      // Flankers actively plot a multi-door flank route when they hear gunfire (max 2 active flankers at once)
      if (isGunshot && alerted && alerted.length && SC.Tactics) {
        let activeFlankers = this.level.enemies.filter((e) => e.alive && e.state === 'FLANK').length;
        for (let i = 0; i < alerted.length && activeFlankers < 2; i++) {
          const fl = alerted[i];
          if (
            !fl ||
            !fl.alive ||
            fl.archetype !== 'flanker' ||
            fl.state === 'ENGAGE' ||
            fl.state === 'TELEGRAPH' ||
            fl.state === 'STUNNED' ||
            (fl.flankCooldown || 0) > 0
          ) {
            continue;
          }
          const route = SC.Tactics.planFlankPath(
            fl,
            nx,
            ny,
            this.level,
            this.player ? this.player.angle : null
          );
          if (route && route.length >= 2) {
            fl.state = 'FLANK';
            fl.flankWaypoints = route;
            fl.flankWpIdx = 0;
            fl.flankTimer = 11.5;
            fl.flankDoorPause = 0;
            fl.flankStepAcc = 0;
            fl.flankCooldown = 3.5;
            activeFlankers++;
          }
        }
      }

      return alerted;
    }

    _spawnParticles(x, y, baseAngle, count, color, speed, life) {
      for (let i = 0; i < count; i++) {
        if (this.particles.length > 180) this.particles.shift();
        const a = baseAngle + (Math.random() - 0.5) * 1.4;
        const spd = speed * (0.35 + Math.random() * 0.75);
        this.particles.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          r: 1.3 + Math.random() * 1.8,
          color,
          life: life * (0.6 + Math.random() * 0.5),
          maxLife: life,
        });
      }
    }

    /* ======================================================================
       BALLISTICS & WEAPON FIRING
       ====================================================================== */
    _computePlayerMuzzleOrigin(opaqueSegments) {
      const p = this.player;
      const perpX = -Math.sin(p.angle);
      const perpY = Math.cos(p.angle);
      const leanDist = this.leanAmount * 18; // ~16-20px lateral shift around doorframe
      const segs = SC.Ballistics.collectBallisticSegments(
        this.level,
        opaqueSegments || SC.Lighting.collectOpaqueSegments(this.level)
      );
      return SC.Lighting.clampMuzzleOrigin(
        p.x,
        p.y,
        p.angle,
        perpX * leanDist,
        perpY * leanDist,
        this.weaponStats.muzzleLen,
        segs
      );
    }

    _firePlayerWeapon(opaqueSegments) {
      const p = this.player;
      const ws = this.weaponStats;
      if (p.reloading || p.fireCooldown > 0) return;
      if (p.ammo <= 0) {
        if (this.mouseJustPressed) {
          SC.Audio.playDryFire();
          p.magCheckDisplayTimer = Math.max(p.magCheckDisplayTimer || 0, 1.4);
          this._startReload();
        }
        return;
      }

      // Firing immediately interrupts any mag-check gesture so you're never locked out
      p.magCheckTimer = 0;

      if (this.mode === 'speedrun' && !this.srStarted) {
        this.srStarted = true;
      }

      p.ammo--;
      p.fireCooldown = 1 / ws.fireRate;
      p.recoilOffset = Math.min(7.5, p.recoilOffset + ws.recoilKick);
      this.camera.shakeTrauma = Math.min(1, this.camera.shakeTrauma + ws.recoilKick * 0.085);

      const origin = this._computePlayerMuzzleOrigin(opaqueSegments);
      SC.Audio.playWeaponShot(ws.weaponId, ws.suppressed, p.insideRoom !== null, 1.0);

      // Tactile low-ammo spring cue & final-round metallic slide/bolt lock-back
      if (p.ammo === 0) {
        SC.Audio.playSlideLock();
        p.magCheckDisplayTimer = Math.max(p.magCheckDisplayTimer || 0, 1.35);
      } else if (SC.Armory.isLowAmmoThreshold(p.ammo, ws.magSize)) {
        SC.Audio.playLowAmmoCue(p.ammo, Math.max(2, Math.ceil(ws.magSize * 0.25)));
      }

      // Brief ~0.08s 360-degree muzzle flash polygon (shrunk by Flash Hider / Suppressor)
      const flashRadius = 115 * ws.flashScale;
      this.flashes.push({
        x: origin.muzzleX,
        y: origin.muzzleY,
        radius: flashRadius,
        alpha: 0.72 * ws.flashScale,
        life: 0.085,
        maxLife: 0.085,
        poly: SC.Lighting.computeOmniPolygon(origin.muzzleX, origin.muzzleY, flashRadius, opaqueSegments),
      });

      // Eject brass casing / shotgun shell onto persistent floor decals
      const ejectAng = p.angle + Math.PI * 0.5 + (Math.random() - 0.5) * 0.45;
      const ejectDist = 14 + Math.random() * 14;
      SC.Textures.stampCasing(
        this.decals,
        origin.torsoX + Math.cos(ejectAng) * ejectDist,
        origin.torsoY + Math.sin(ejectAng) * ejectDist,
        Math.random() * TWO_PI,
        ws.weaponId === 'm1014'
      );

      // Acoustic noise propagation based on weapon noise level (attenuated by walls/doors)
      this._alertEnemiesByNoise(origin.torsoX, origin.torsoY, ws.noise, true, opaqueSegments);

      let anyHit = false;
      let playedPenSound = false;
      this.srShotsFired++;
      if (this.sweepRun) this.sweepRun.shotsFired = (this.sweepRun.shotsFired || 0) + 1;
      if (this.aarActiveFloor) this.aarActiveFloor.shotsFired++;
      const ballisticSegments = SC.Ballistics.collectBallisticSegments(this.level, opaqueSegments);

      for (let pellet = 0; pellet < ws.pellets; pellet++) {
        const shotAngle = p.angle + (Math.random() - 0.5) * ws.spread;
        const dx = Math.cos(shotAngle);
        const dy = Math.sin(shotAngle);
        const trace = SC.Ballistics.tracePenetratingRay(
          origin.muzzleX,
          origin.muzzleY,
          shotAngle,
          ws.range,
          ws.damage,
          ws.penPower || 1.1,
          ballisticSegments
        );

        for (let sIdx = 0; sIdx < trace.segments.length; sIdx++) {
          const seg = trace.segments[sIdx];
          let bestT = seg.dist;
          let hitKind = seg.impact ? 'barrier' : 'none';
          let hitTarget = null;
          let isHeadshot = false;

          // Check Hostiles (including balanced Hostage Standoff precision/flank hit resolution)
          const handledShieldCivIds = new Set();
          for (const e of this.level.enemies) {
            if (!e.alive) continue;
            if (e.archetype === 'standoff' && e.holdingHostage && e.hostageId && SC.Tactics) {
              const shieldCiv = this.level.civilians.find((c) => c.id === e.hostageId && c.alive);
              if (shieldCiv) {
                handledShieldCivIds.add(shieldCiv.id);
                const sHit = SC.Tactics.resolveStandoffRayHit(seg.x1, seg.y1, dx, dy, bestT, e, shieldCiv);
                if (sHit && sHit.t < bestT) {
                  bestT = sHit.t;
                  hitKind = sHit.kind;
                  hitTarget = sHit.kind === 'enemy' ? e : shieldCiv;
                  isHeadshot = !!sHit.isHeadshot;
                }
                continue;
              }
            }

            const bodyR = e.heavy ? 16 : 13.5;
            const t = rayCircleIntersect(seg.x1, seg.y1, dx, dy, e.x, e.y, bodyR, bestT);
            if (t !== null && t < bestT) {
              bestT = t;
              hitKind = 'enemy';
              hitTarget = e;
              const hx = seg.x1 + dx * t;
              const hy = seg.y1 + dy * t;
              const perpDist = Math.abs((e.x - seg.x1) * dy - (e.y - seg.y1) * dx);
              isHeadshot = perpDist <= 7.0 || Math.hypot(hx - e.x, hy - e.y) <= 7.5;
            }
          }

          // Check No-Shoot Civilians along this ray segment (excluding shield hostages already resolved above)
          for (const c of this.level.civilians) {
            if (!c.alive || handledShieldCivIds.has(c.id)) continue;
            const t = rayCircleIntersect(seg.x1, seg.y1, dx, dy, c.x, c.y, 12.5, bestT);
            if (t !== null && t < bestT) {
              bestT = t;
              hitKind = 'civilian';
              hitTarget = c;
            }
          }

          const endX = seg.x1 + dx * bestT;
          const endY = seg.y1 + dy * bestT;
          this.tracers.push({
            x1: seg.x1,
            y1: seg.y1,
            x2: endX,
            y2: endY,
            life: seg.penetratedCount > 0 ? 0.048 : 0.06,
            isEnemy: false,
            penetrated: seg.penetratedCount > 0,
          });

          if (hitKind === 'enemy' && hitTarget) {
            anyHit = true;
            this._applyDamageToEnemy(hitTarget, seg.damage, ws.armorPen, isHeadshot, shotAngle, seg.penetratedCount > 0);
            break;
          } else if (hitKind === 'civilian' && hitTarget) {
            this._handleCivilianHit(hitTarget, shotAngle);
            break;
          } else if (seg.impact) {
            const imp = seg.impact;
            // M1014 Breacher shotgun knocks closed wooden/un-locked doors open at close range
            if (ws.breachBonus && imp.doorRef && imp.dist < 110) {
              const d = imp.doorRef;
              if (d && !d.isOpen && (!d.lockedStairwell || this.level.stairwellUnlocked)) {
                this._breachDoor(d, 1);
              }
            }

            if (imp.penetrated) {
              SC.Textures.stampBulletMark(this.decals, imp.x, imp.y, shotAngle);
              const dustCol = imp.material === 'wood' ? '#8c6f4e' : '#d2cec4';
              this._spawnParticles(imp.x, imp.y, shotAngle + Math.PI, 4, dustCol, 90, 0.24);
              if (seg.exitImpact) {
                SC.Textures.stampBulletMark(this.decals, seg.exitImpact.x, seg.exitImpact.y, shotAngle);
                this._spawnParticles(seg.exitImpact.x, seg.exitImpact.y, shotAngle, 6, dustCol, 125, 0.28);
              } else if (imp.material === 'wood') {
                SC.Textures.stampWoodSplinters(this.decals, imp.x, imp.y, shotAngle, 3);
                this._spawnParticles(imp.x, imp.y, shotAngle, 5, '#8c6f4e', 120, 0.26);
              }
              if (!playedPenSound) {
                playedPenSound = true;
                SC.Audio.playWallPenetrate(imp.material);
              }
            } else {
              SC.Textures.stampBulletMark(this.decals, imp.x, imp.y, shotAngle);
              this._spawnParticles(imp.x, imp.y, shotAngle + Math.PI, 4, '#a6adb4', 95, 0.22);
            }
          }
        }
      }

      if (anyHit) {
        this.srShotsHit++;
        if (this.sweepRun) this.sweepRun.shotsHit = (this.sweepRun.shotsHit || 0) + 1;
        if (this.aarActiveFloor) this.aarActiveFloor.shotsHit++;
      }
    }

    _applyDamageToEnemy(e, rawDamage, armorPen, isHeadshot, shotAngle, viaWallBang) {
      let dmg = rawDamage;
      let feedback = viaWallBang ? 'armor' : 'normal';

      if (isHeadshot) {
        // Headshots bypass light armor cleanly & reward tight angles
        dmg = rawDamage * 2.15;
        feedback = 'headshot';
      } else if (e.armor > 0) {
        const absorb = e.armor === 2 ? 0.52 : 0.36;
        dmg = rawDamage * (1 - absorb * (1 - armorPen));
        feedback = 'armor';
      }

      e.hp -= dmg;
      e.hitFlash = 0.065;
      if (e.state !== 'STUNNED') {
        e.state = 'ENGAGE';
        e.alertTarget = { x: this.player.x, y: this.player.y, timer: 4.0 };
      }
      if (e.hp <= 0 && viaWallBang) {
        this._showToast('WALL-BANG NEUTRALIZATION', 'success');
      }

      this.hitMarkerTimer = 0.14;
      this.hitMarkerKind = feedback;
      SC.Audio.playHitMarker(feedback);
      this._spawnParticles(e.x, e.y, shotAngle, 6, '#7a2b2b', 110, 0.24);
      SC.Textures.stampBloodMark(this.decals, e.x, e.y, shotAngle);

      if (e.hp <= 0 && e.alive) {
        const rescuedHostage =
          e.archetype === 'standoff' &&
          e.holdingHostage &&
          e.hostageId &&
          this.level.civilians.some((c) => c.id === e.hostageId && c.alive);
        if (e.holdingHostage) {
          this._releaseStandoffHostage(e);
        }

        e.alive = false;
        e.koTimer = 0;
        this.hitstopTimer = 0.032; // subtle tactile kill hitstop

        // Spawn persistent corpse that other hostiles can spot if it enters their view range
        this.corpses.push({
          id: 'corpse_' + (++this._corpseSeq),
          x: e.x,
          y: e.y,
          angle: shotAngle + (Math.random() - 0.5) * 0.65,
          heavy: !!e.heavy,
          armor: e.armor || 0,
          accent: e.accent,
          weaponId: e.weapon,
          sectorId: e.sectorId,
          discoveredBy: new Set(),
        });

        if (SC.AAR && this.aarActiveFloor && this.player) {
          SC.AAR.recordEvent(this.aarActiveFloor, {
            type: 'kill',
            x: e.x,
            y: e.y,
            px: this.player.x,
            py: this.player.y,
            t: this.mode === 'speedrun' ? this.srTimer : this.aarFloorElapsed,
            headshot: !!isHeadshot,
            viaWallBang: !!viaWallBang,
            archetype: e.archetype,
            weapon: this.weaponStats ? this.weaponStats.name : null,
          });
        }

        if (this.mode === 'sweep' && this.sweepRun) {
          const isCleanBreach = e.wasStunned && e.stunTimer > 0;
          const mult = this.level.difficulty.scMult;
          let reward = Math.round((e.heavy ? 26 : e.archetype === 'flanker' || e.archetype === 'sweeper' ? 16 : 12) * mult);
          if (isHeadshot) {
            reward += Math.round(4 * mult);
            this.sweepRun.headshots++;
          }
          if (rescuedHostage) {
            const rescueBonus = Math.round(18 * mult);
            reward += rescueBonus;
            this._showToast(`HOSTAGE RESCUED +${rescueBonus} SC`, 'success');
          } else if (isCleanBreach) {
            reward += Math.round(10 * mult);
            this.sweepRun.cleanBreaches++;
            this._showToast(`CLEAN BREACH +${reward} SC`, 'success');
          }
          this.sweepRun.hostilesNeutralized++;
          this.sweepRun.creditsEarned += reward;
          this.save.credits += reward;
          this.save.sweepStats.totalHostiles++;
          if (isCleanBreach) this.save.sweepStats.totalCleanBreaches++;

          this._checkSweepSectorAndFloorClear(e.sectorId, e.x, e.y);
          SC.Armory.writeSave(this.save);
        } else if (this.mode === 'speedrun' && this.level) {
          this._checkSectorClearedInPlace(e.sectorId, e.x, e.y);
        }
      }
    }

    _checkSectorClearedInPlace(sectorId, ex, ey) {
      if (!this.level) return;
      const candidates = new Set();
      const assigned = this.level.sectors.find((s) => s.id === sectorId);
      if (assigned) candidates.add(assigned);
      if (ex != null && ey != null) {
        const atPos = SC.Lighting.findSectorAtPoint(ex, ey, this.level.sectors);
        if (atPos) candidates.add(atPos);
      }
      for (const sec of candidates) {
        if (!sec.cleared && SC.Lighting.isSectorClearOfHostiles(sec, this.level.enemies, this.level.sectors)) {
          sec.cleared = true;
          if (sec.clearLightAlpha == null) sec.clearLightAlpha = 0;
        }
      }
    }

    _checkSweepSectorAndFloorClear(sectorId, ex, ey) {
      if (!this.level || this.mode !== 'sweep') return;

      // Check both the hostile's home sector and the sector where they went down
      const candidates = new Set();
      const assigned = this.level.sectors.find((s) => s.id === sectorId);
      if (assigned) candidates.add(assigned);
      if (ex != null && ey != null) {
        const atPos = SC.Lighting.findSectorAtPoint(ex, ey, this.level.sectors);
        if (atPos) candidates.add(atPos);
      }

      for (const sec of candidates) {
        if (
          sec &&
          !sec.cleared &&
          sec.archetype !== 'LOBBY' &&
          sec.archetype !== 'STAIRWELL' &&
          SC.Lighting.isSectorClearOfHostiles(sec, this.level.enemies, this.level.sectors)
        ) {
          sec.cleared = true;
          if (sec.clearLightAlpha == null) sec.clearLightAlpha = 0;
          if (!sec.clearRewarded) {
            sec.clearRewarded = true;
            const secBonus = Math.round(10 * this.level.difficulty.scMult);
            this.sweepRun.sectorsCleared++;
            this.sweepRun.creditsEarned += secBonus;
            this.save.credits += secBonus;
            this.save.sweepStats.totalSectors++;
            this._showToast(`SECTOR CLEAR: ${sec.id} (+${secBonus} SC)`, 'success');
          } else {
            this._showToast(`SECTOR RE-CLEARED: ${sec.id}`, 'success');
          }
        }
      }

      // Check if entire floor is now clear -> unlock stairwell
      const remaining = this.level.enemies.filter((e) => e.alive).length;
      if (remaining === 0 && !this.level.stairwellUnlocked) {
        this.level.stairwellUnlocked = true;
        SC.Audio.playStairwellUnlock();

        const mult = this.level.difficulty.scMult;
        const floorBonus = Math.round(35 * mult);
        const cleanBonus = this.sweepRun.civHitsFloor === 0 ? Math.round(20 * mult) : 0;
        const totalBonus = floorBonus + cleanBonus;

        this.sweepRun.storiesCleared++;
        this.sweepRun.creditsEarned += totalBonus;
        this.save.credits += totalBonus;
        this.save.sweepStats.totalStories++;
        if (this.sweepRun.floorNumber > this.save.sweepStats.bestStory) {
          this.save.sweepStats.bestStory = this.sweepRun.floorNumber;
        }
        if (this.sweepRun.storiesCleared > this.save.sweepStats.bestStreak) {
          this.save.sweepStats.bestStreak = this.sweepRun.storiesCleared;
        }

        const bonusText = cleanBonus > 0 ? ` · CLEAN SWEEP +${totalBonus} SC` : ` · +${floorBonus} SC`;
        this._showToast(`FLOOR CLEAR — STAIRWELL UNLOCKED${bonusText}`, 'success');
      }
    }

    _handleCivilianHit(civ, shotAngle) {
      civ.hit = true;
      civ.alive = false;
      SC.Audio.playCivilianPenalty();
      SC.Textures.stampBloodMark(this.decals, civ.x, civ.y, shotAngle);
      if (SC.AAR && this.aarActiveFloor) {
        SC.AAR.recordEvent(this.aarActiveFloor, {
          type: 'civ_hit',
          x: civ.x,
          y: civ.y,
          t: this.mode === 'speedrun' ? this.srTimer : this.aarFloorElapsed,
        });
      }

      if (this.mode === 'speedrun') {
        this.srCivHits++;
        this._showToast('NO-SHOOT CIVILIAN HIT (+5.00s PENALTY)', 'danger');
      } else if (this.sweepRun) {
        this.sweepRun.civHitsRun++;
        this.sweepRun.civHitsFloor++;
        const fine = 100;
        this.sweepRun.creditsFined += fine;
        this.save.credits = Math.max(0, this.save.credits - fine);
        SC.Armory.writeSave(this.save);
        this._showToast(`CIVILIAN CASUALTY (${this.sweepRun.civHitsRun}/3) · -${fine} SC`, 'danger');
        if (this.sweepRun.civHitsRun >= 3) {
          this._finishSweepRun('compromised');
        }
      }
    }

    _alertRoomTeammates(sectorId, tx, ty, minAwareness, timer, reason) {
      if (!this.level || !sectorId) return;
      for (const other of this.level.enemies) {
        if (!other.alive || other.state === 'STUNNED') continue;
        if (other.sectorId !== sectorId) continue;
        other.awareness = Math.min(1.0, Math.max(other.awareness || 0, minAwareness));
        other.minAwareness = Math.max(other.minAwareness || 0, 0.35);
        if (other.state !== 'ENGAGE' && other.state !== 'TELEGRAPH') {
          other.state = 'ALERT';
          other.alertTarget = {
            x: tx,
            y: ty,
            timer: Math.max((other.alertTarget && other.alertTarget.timer) || 0, timer),
            reason: reason || 'room_alert',
          };
        }
      }
    }

    _computePlayerLaserSegment(opaqueSegments, maxRange) {
      const p = this.player;
      const ws = this.weaponStats;
      if (!p || !ws || !ws.laserColor) return null;
      const origin = this._computePlayerMuzzleOrigin(opaqueSegments);
      const range = maxRange != null ? maxRange : ws.coneRange;
      const hit = SC.Lighting.castRay(origin.muzzleX, origin.muzzleY, p.angle, range, opaqueSegments);
      const dx = Math.cos(p.angle);
      const dy = Math.sin(p.angle);
      let bestT = hit.dist;

      for (const e of this.level.enemies) {
        if (!e.alive) continue;
        const t = rayCircleIntersect(origin.muzzleX, origin.muzzleY, dx, dy, e.x, e.y, e.heavy ? 16 : 13, bestT);
        if (t !== null && t < bestT) bestT = t;
      }

      return {
        x1: origin.muzzleX,
        y1: origin.muzzleY,
        x2: origin.muzzleX + dx * bestT,
        y2: origin.muzzleY + dy * bestT,
        color: ws.laserColor,
      };
    }

    /* ======================================================================
       ENEMY AI STATE MACHINE
       IDLE -> PATROL -> ALERT -> TELEGRAPH -> ENGAGE / STUNNED
       ====================================================================== */
    _updateEnemies(dt, opaqueSegments) {
      const p = this.player;
      const ws = this.weaponStats;
      const aiDiff = this.save.settings.aiDifficulty;
      const baseTelegraph = aiDiff === 'trainee' ? 0.62 : aiDiff === 'tier1' ? 0.28 : 0.44;
      const reactionScale = this.level.difficulty ? this.level.difficulty.reactionScale : 1.0;
      const modReaction = this.level.modifier === 'HIGH-ALERT' ? 0.78 : 1.0;
      const baseTelegraphDuration = clamp(baseTelegraph * reactionScale * modReaction, 0.22, 0.72);

      // Compute active player laser beam segment so enemies can spot it if swept into view
      const sprinting =
        (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
        (this.keys.has('KeyW') || this.keys.has('KeyS') || this.keys.has('KeyA') || this.keys.has('KeyD') ||
          this.keys.has('ArrowUp') || this.keys.has('ArrowDown') || this.keys.has('ArrowLeft') || this.keys.has('ArrowRight'));
      const laserSeg = ws && ws.laserColor
        ? this._computePlayerLaserSegment(opaqueSegments, ws.coneRange * (sprinting ? 0.72 : 1.0))
        : null;

      // Crowd attack token pool (max 3 simultaneous firing hostiles so engagements stay fair)
      let activeShooters = 0;

      for (const e of this.level.enemies) {
        if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
        if (!e.alive) {
          if (e.koTimer > 0) e.koTimer = Math.max(0, e.koTimer - dt);
          continue;
        }
        if (e.awareness == null) e.awareness = 0;
        if (e.flankCooldown > 0) e.flankCooldown = Math.max(0, e.flankCooldown - dt);
        if (e.doorEmergeBuffer > 0) e.doorEmergeBuffer = Math.max(0, e.doorEmergeBuffer - dt);

        // Maintain Hostage Standoff pairing (release automatically if hostage was killed)
        let shieldCiv = null;
        if (e.archetype === 'standoff' && e.holdingHostage && e.hostageId) {
          shieldCiv = this.level.civilians.find((c) => c.id === e.hostageId);
          if (!shieldCiv || !shieldCiv.alive) {
            this._releaseStandoffHostage(e);
            shieldCiv = null;
          }
        }

        // STUNNED state (caught behind breached door)
        if (e.state === 'STUNNED') {
          e.stunTimer -= dt;
          if (e.stunTimer <= 0) {
            e.state = 'ALERT';
            e.awareness = Math.min(1.0, Math.max(e.awareness, 0.75));
            e.alertTarget = { x: p.x, y: p.y, timer: 4.0, reason: 'stun_recovery' };
          }
          continue;
        }

        const awareness = e.awareness || 0;
        const isStandoffActive = e.archetype === 'standoff' && e.holdingHostage && shieldCiv;
        let telegraphDuration = isStandoffActive
          ? clamp(baseTelegraphDuration * 2.4, 1.1, 1.45)
          : clamp(baseTelegraphDuration * (1 - 0.22 * awareness), 0.24, 0.72);
        if (e.doorEmergeBuffer > 0) {
          telegraphDuration += 0.14;
        }

        const dx = p.x - e.x;
        const dy = p.y - e.y;
        const distToPlayer = Math.hypot(dx, dy);
        const angleToPlayer = Math.atan2(dy, dx);
        const angleDiff = Math.abs(SC.Lighting.normalizeAngle(angleToPlayer - e.angle));

        // Detection range & FOV expand when enemy awareness is elevated
        const baseDetectRange = p.flashlightOn ? 380 : 125;
        const baseFovHalf = p.flashlightOn ? 1.12 : 0.72;
        const detectRange = baseDetectRange * (1 + 0.28 * awareness);
        const fovHalf = Math.min(1.5, baseFovHalf * (1 + 0.22 * awareness));
        const peripheralRange = 75 + 28 * awareness;

        // Flashlight Patrol ("sweeper"): their beam catches even a lights-off player in the dark
        let caughtBySweeperBeam = false;
        if (e.archetype === 'sweeper' && SC.Tactics) {
          const swCone = SC.Tactics.computeSweeperCone(e, opaqueSegments);
          if (swCone && SC.Tactics.isPointInEnemyCone(p.x, p.y, swCone)) {
            caughtBySweeperBeam = true;
          }
        }

        const canSee =
          caughtBySweeperBeam ||
          (distToPlayer <= detectRange &&
            (angleDiff <= fovHalf || distToPlayer < peripheralRange) &&
            SC.Lighting.hasLineOfSight(e.x, e.y, p.x, p.y, opaqueSegments));

        if (canSee) {
          e.awareness = Math.min(1.0, Math.max(e.awareness, 0.85) + dt * 0.4);
          e.minAwareness = Math.max(e.minAwareness || 0, 0.45);
          // Standoff captors turn VERY slowly while gripping a hostage so players can flank around them!
          const turnRate = isStandoffActive ? 1.85 : e.archetype === 'sweeper' ? 5.6 : 7.5 + 2.0 * awareness;
          e.angle = lerpAngle(e.angle, angleToPlayer, clamp(dt * turnRate, 0, 1));
          if (e.state !== 'TELEGRAPH' && e.state !== 'ENGAGE') {
            e.state = 'TELEGRAPH';
            e.telegraphTimer = telegraphDuration;
            e.fireCooldown = isStandoffActive ? 0.25 : 0.12;
          }
        } else if (e.state === 'TELEGRAPH' || e.state === 'ENGAGE') {
          if (e.archetype === 'flanker' && SC.Tactics) {
            const reRoute = SC.Tactics.planFlankPath(e, p.x, p.y, this.level, p.angle);
            if (reRoute && reRoute.length >= 2) {
              e.state = 'FLANK';
              e.flankWaypoints = reRoute;
              e.flankWpIdx = 0;
              e.flankTimer = 10.0;
              e.flankDoorPause = 0;
              e.telegraphTimer = 0;
            } else {
              e.state = 'ALERT';
              e.alertTarget = { x: p.x, y: p.y, timer: 5.0, reason: 'lost_visual' };
              e.telegraphTimer = 0;
            }
          } else {
            e.state = 'ALERT';
            e.alertTarget = { x: p.x, y: p.y, timer: 5.0, reason: 'lost_visual' };
            e.telegraphTimer = 0;
          }
        }

        // Corpse discovery: if a fallen corpse enters enemy's view range & LOS -> HIGH ALERT
        if (e.state !== 'ENGAGE' && e.state !== 'TELEGRAPH') {
          const spottedCorpse = SC.Stealth.checkCorpseVisibility(e, this.corpses, opaqueSegments);
          if (spottedCorpse) {
            e.awareness = Math.min(1.0, Math.max(e.awareness, 0.85));
            e.minAwareness = Math.max(e.minAwareness || 0, 0.5);
            e.state = 'ALERT';
            e.alertTarget = { x: spottedCorpse.x, y: spottedCorpse.y, timer: 7.5, reason: 'corpse' };
            this._alertRoomTeammates(e.sectorId, spottedCorpse.x, spottedCorpse.y, 0.72, 6.5, 'corpse');
            if (this._stealthToastCd <= 0) {
              this._stealthToastCd = 3.2;
              this._showToast('BODY SPOTTED — HOSTILES ALERTED', 'danger');
            }
          }
        }

        // Laser sight detection: if player's laser dot or beam enters enemy's view -> ALERT toward beam origin
        if (laserSeg && e.state !== 'ENGAGE' && e.state !== 'TELEGRAPH') {
          const laserHit = SC.Stealth.checkLaserVisibility(e, laserSeg, opaqueSegments);
          if (laserHit) {
            const wasUnaware = (e.awareness || 0) < 0.5 && e.state !== 'ALERT';
            e.awareness = Math.min(1.0, Math.max(e.awareness, 0.72) + dt * 0.45);
            e.minAwareness = Math.max(e.minAwareness || 0, 0.4);
            e.state = 'ALERT';
            e.alertTarget = { x: laserSeg.x1, y: laserSeg.y1, timer: 5.5, reason: 'laser' };
            this._alertRoomTeammates(e.sectorId, laserSeg.x1, laserSeg.y1, 0.65, 5.0, 'laser');
            if (wasUnaware && this._stealthToastCd <= 0) {
              this._stealthToastCd = 3.2;
              this._showToast('LASER SPOTTED — HOSTILE ALERTED', 'danger');
            }
          }
        }

        if (e.state === 'TELEGRAPH') {
          e.telegraphTimer -= dt;
          if (e.telegraphTimer <= 0) {
            e.state = 'ENGAGE';
            e.burstLeft = isStandoffActive || e.weapon === 'm1014' || e.weapon === 'usp45' ? 1 : 3;
          }
        } else if (e.state === 'ENGAGE') {
          e.fireCooldown -= dt;
          if (e.fireCooldown <= 0 && activeShooters < 3) {
            activeShooters++;
            this._fireEnemyWeapon(e, opaqueSegments);
            e.burstLeft--;
            if (e.burstLeft <= 0) {
              e.fireCooldown = isStandoffActive ? 1.05 : e.weapon === 'm1014' ? 0.95 : 0.65;
              e.burstLeft = isStandoffActive || e.weapon === 'm1014' || e.weapon === 'usp45' ? 1 : 3;
            } else {
              e.fireCooldown = 0.14;
            }
          }
        } else if (e.state === 'FLANK' && e.flankWaypoints && e.flankWaypoints.length) {
          e.flankTimer = (e.flankTimer || 0) - dt;
          if (e.flankTimer <= 0 || e.flankWpIdx >= e.flankWaypoints.length) {
            e.flankWaypoints = null;
            e.state = 'ALERT';
            e.alertTarget = { x: p.x, y: p.y, timer: 4.0, reason: 'flank_complete' };
          } else if (e.flankDoorPause > 0) {
            // Brief tactical pause after opening a door so player hears the door & isn't cheaply insta-peeks
            e.flankDoorPause = Math.max(0, e.flankDoorPause - dt);
          } else {
            const wp = e.flankWaypoints[e.flankWpIdx];
            const wx = wp.x - e.x;
            const wy = wp.y - e.y;
            const wd = Math.hypot(wx, wy);

            // Open closed unlocked interior doors along the flank route with an audible door-open cue
            if (wp.door && !wp.door.isOpen && !wp.door.lockedStairwell && !wp.door.breachOnly && wd < 38) {
              wp.door.isOpen = true;
              const swingDir = wp.door.orientation === 'H' ? (e.y < wp.door.cy ? 1 : -1) : e.x < wp.door.cx ? 1 : -1;
              wp.door.targetAngle = swingDir * (Math.PI * 0.56);
              SC.Audio.playDoorToggle(true);
              e.flankDoorPause = 0.42;
              e.doorEmergeBuffer = 0.9;
              if (this.noiseRings.length > 14) this.noiseRings.shift();
              this.noiseRings.push({
                x: wp.door.cx,
                y: wp.door.cy,
                maxRadius: 95,
                life: 0.42,
                maxLife: 0.42,
                isGunshot: false,
              });
            } else if (wd < 16) {
              e.flankWpIdx++;
              if (wp.sectorId) e.sectorId = wp.sectorId;
            } else {
              const ang = Math.atan2(wy, wx);
              e.angle = lerpAngle(e.angle, ang, clamp(dt * 6.5, 0, 1));
              const step = 82 * dt;
              e.x += (wx / wd) * step;
              e.y += (wy / wd) * step;
              this._collideEntityWithWorld(e, 13);
              e.flankStepAcc = (e.flankStepAcc || 0) + step;
              if (e.flankStepAcc >= 48) {
                e.flankStepAcc = 0;
                if (distToPlayer < 320) SC.Audio.playFootstep(false);
              }
            }
          }
        } else if (e.state === 'ALERT' && e.alertTarget) {
          const tx = e.alertTarget.x;
          const ty = e.alertTarget.y;
          const distT = Math.hypot(tx - e.x, ty - e.y);
          const angT = Math.atan2(ty - e.y, tx - e.x);
          const alertTurn = isStandoffActive ? 1.85 : 5.2 + 3.5 * awareness;
          e.angle = lerpAngle(e.angle, angT, clamp(dt * alertTurn, 0, 1));

          // Standoff captors stay anchored with their hostage; roamers/sweepers advance
          const moveSpd = isStandoffActive ? 0 : e.isRoamer ? 86 + 16 * awareness : 28 + 12 * awareness;
          if (moveSpd > 0 && distT > 40) {
            e.x += Math.cos(angT) * moveSpd * dt;
            e.y += Math.sin(angT) * moveSpd * dt;
            this._collideEntityWithWorld(e, e.heavy ? 15 : 13);
          }

          e.alertTarget.timer -= dt;
          if (e.alertTarget.timer <= 0) {
            e.alertTarget = null;
            e.state = e.isRoamer ? 'PATROL' : 'IDLE';
          }
        } else if (e.state === 'PATROL' && e.waypoints && e.waypoints.length >= 2) {
          // Slow awareness decay down to elevated baseline while patrolling
          if (e.awareness > (e.minAwareness || 0)) {
            e.awareness = Math.max(e.minAwareness || 0, e.awareness - dt * 0.025);
          }
          const wp = e.waypoints[e.wpIndex % e.waypoints.length];
          const wx = wp.x - e.x;
          const wy = wp.y - e.y;
          const wd = Math.hypot(wx, wy);
          const isSweeper = e.archetype === 'sweeper';
          if (wd < 14) {
            e.wpIndex = (e.wpIndex + 1) % e.waypoints.length;
          } else {
            const ang = Math.atan2(wy, wx);
            // Sweepers sweep their flashlight gently left-to-right as they patrol at a measured pace
            const sweepOffset = isSweeper ? Math.sin(this.elapsedTime * 1.45 + e.x * 0.01) * 0.34 : 0;
            e.angle = lerpAngle(e.angle, ang + sweepOffset, clamp(dt * (isSweeper ? 3.4 : 4.5), 0, 1));
            const patrolSpd = isSweeper ? 54 : 62;
            e.x += (wx / wd) * patrolSpd * dt;
            e.y += (wy / wd) * patrolSpd * dt;
            this._collideEntityWithWorld(e, 13);
          }
        } else if (e.state === 'IDLE') {
          if (e.awareness > (e.minAwareness || 0)) {
            e.awareness = Math.max(e.minAwareness || 0, e.awareness - dt * 0.025);
          }
          // Alerted idle guards scan faster and wider (standoff captors hold steady on doorway)
          const sweepSpd = isStandoffActive ? 0.55 : 0.9 + awareness * 1.1;
          const sweepAmp = isStandoffActive ? 0.08 : 0.14 + awareness * 0.24;
          e.angle = lerpAngle(
            e.angle,
            e.baseAngle + Math.sin(this.elapsedTime * sweepSpd + e.x * 0.02) * sweepAmp,
            clamp(dt * (isStandoffActive ? 1.6 : 2 + awareness * 2.5), 0, 1)
          );
        }

        // Keep living enemy's sectorId synced to actual physical sector so moving hostiles never miscalculate room counts
        const curEnemySec = SC.Lighting.findSectorAtPoint(e.x, e.y, this.level.sectors);
        if (curEnemySec) {
          if (e.sectorId !== curEnemySec.id) {
            e.sectorId = curEnemySec.id;
          }
          // If a living hostile (e.g., Flanker/Roamer) enters a previously cleared room, it is no longer clear
          if (curEnemySec.cleared && curEnemySec.archetype !== 'LOBBY' && curEnemySec.archetype !== 'STAIRWELL') {
            curEnemySec.cleared = false;
          }
        }

        // Sync shield hostage snugly in front of standoff captor every frame
        if (isStandoffActive && SC.Tactics) {
          const geom = SC.Tactics.computeStandoffGeometry(e);
          shieldCiv.x = geom.hostageX;
          shieldCiv.y = geom.hostageY;
          shieldCiv.angle = e.angle;
        }
      }
    }

    _fireEnemyWeapon(e, opaqueSegments) {
      const p = this.player;
      const dist = Math.hypot(p.x - e.x, p.y - e.y);
      const distGain = clamp(1 - dist / 650, 0.15, 0.85);
      SC.Audio.playWeaponShot(e.weapon, false, false, distGain);

      const enemyOrigin = SC.Lighting.clampMuzzleOrigin(e.x, e.y, e.angle, 0, 0, 20, opaqueSegments);
      const mx = enemyOrigin.muzzleX;
      const my = enemyOrigin.muzzleY;

      // Enemy gunfire also carries sound into nearby rooms
      this._alertEnemiesByNoise(e.x, e.y, 360, true, opaqueSegments);

      // Enemy muzzle flash briefly illuminates their immediate surroundings!
      const fr = 95;
      this.flashes.push({
        x: mx,
        y: my,
        radius: fr,
        alpha: 0.65,
        life: 0.085,
        maxLife: 0.085,
        poly: SC.Lighting.computeOmniPolygon(mx, my, fr, opaqueSegments),
      });

      const isStandoff = e.archetype === 'standoff' && e.holdingHostage;
      const pellets = e.weapon === 'm1014' ? 4 : 1;
      const spread = isStandoff ? 0.12 : e.weapon === 'm1014' ? 0.18 : 0.095;
      const dmgPerPellet = isStandoff ? 9 : e.weapon === 'm1014' ? 11 : e.weapon === 'm4a1' ? 18 : 13;
      const enemyPen = e.weapon === 'm4a1' ? 1.15 : 0.55;
      const ballisticSegments = SC.Ballistics.collectBallisticSegments(this.level, opaqueSegments);

      for (let i = 0; i < pellets; i++) {
        const ang = e.angle + (Math.random() - 0.5) * spread;
        const dx = Math.cos(ang);
        const dy = Math.sin(ang);
        const trace = SC.Ballistics.tracePenetratingRay(mx, my, ang, 460, dmgPerPellet, enemyPen, ballisticSegments);
        const pathSegments = [];
        const penetratedMaterials = [];
        let lastPenMaterial = null;
        let lastPenX = null;
        let lastPenY = null;

        for (let sIdx = 0; sIdx < trace.segments.length; sIdx++) {
          const seg = trace.segments[sIdx];
          const tPlayer = rayCircleIntersect(seg.x1, seg.y1, dx, dy, p.x, p.y, p.radius, seg.dist);
          const endDist = tPlayer != null ? tPlayer : seg.dist;
          const endX = seg.x1 + dx * endDist;
          const endY = seg.y1 + dy * endDist;

          this.tracers.push({ x1: seg.x1, y1: seg.y1, x2: endX, y2: endY, life: 0.065, isEnemy: true });

          pathSegments.push({
            x1: seg.x1,
            y1: seg.y1,
            x2: endX,
            y2: endY,
            penetrated: sIdx > 0,
            material: sIdx > 0 ? lastPenMaterial : null,
            entryX: sIdx > 0 ? lastPenX : null,
            entryY: sIdx > 0 ? lastPenY : null,
          });

          if (tPlayer != null) {
            const isFatal = p.hp - seg.damage <= 0;
            p.hp = Math.max(0, p.hp - seg.damage);
            this.camera.shakeTrauma = Math.min(1, this.camera.shakeTrauma + 0.35);
            SC.Audio.playPlayerHurt();
            this._spawnParticles(p.x, p.y, ang, 6, '#8b2929', 95, 0.24);

            let recordedHit = null;
            if (SC.KillCam) {
              SC.KillCam.recordIncomingHit(this.incomingHitHistory, {
                shooterId: e.id,
                shooterArchetype: e.archetype,
                shooterHeavy: !!e.heavy,
                shooterWeapon: e.weapon,
                shooterX: e.x,
                shooterY: e.y,
                impactX: endX,
                impactY: endY,
                damage: seg.damage,
                isFatal,
                penetratedMaterials,
                segments: pathSegments,
                timestamp: this.elapsedTime,
              });
              recordedHit = this.incomingHitHistory[this.incomingHitHistory.length - 1];
            }

            if (SC.AAR && this.aarActiveFloor) {
              SC.AAR.recordEvent(this.aarActiveFloor, {
                type: isFatal ? 'kia' : 'damage',
                x: endX,
                y: endY,
                sx: e.x,
                sy: e.y,
                t: this.mode === 'speedrun' ? this.srTimer : this.aarFloorElapsed,
                fatal: isFatal,
                archetype: e.archetype,
                weapon: e.weapon,
              });
            }

            if (isFatal) {
              if (SC.KillCam && recordedHit) {
                this._startKillCam(recordedHit);
              } else if (this.mode === 'speedrun') {
                this._showToast('OPERATOR DOWN — RESTARTING KILLHOUSE', 'danger');
                this.startSpeedrun(this.speedrunDivision);
              } else {
                this._finishSweepRun('kia');
              }
              return;
            }
            break;
          } else if (seg.impact) {
            const imp = seg.impact;
            if (imp.penetrated) {
              lastPenMaterial = imp.material || 'drywall';
              lastPenX = imp.x;
              lastPenY = imp.y;
              if (!penetratedMaterials.includes(lastPenMaterial)) {
                penetratedMaterials.push(lastPenMaterial);
              }
            }
            SC.Textures.stampBulletMark(this.decals, imp.x, imp.y, ang);
            this._spawnParticles(imp.x, imp.y, ang + Math.PI, 3, '#9ba3ab', 80, 0.18);
            if (seg.exitImpact) {
              SC.Textures.stampBulletMark(this.decals, seg.exitImpact.x, seg.exitImpact.y, ang);
              this._spawnParticles(seg.exitImpact.x, seg.exitImpact.y, ang, 4, '#d2cec4', 100, 0.22);
            }
          }
        }
      }
    }

    _collideEntityWithWorld(ent, radius) {
      if (!this.level) return;
      for (const w of this.level.walls) {
        resolveCircleRect(ent, radius, w);
      }
      for (const p of this.level.props) {
        if (!p.solid) continue;
        resolveCircleRect(ent, radius, p);
      }
      for (const d of this.level.doors) {
        if (d.breached && d.openProgress > 0.85) continue;
        const seg = SC.Lighting.getDoorLeafSegment(d);
        resolveCircleSegment(ent, radius, seg.x1, seg.y1, seg.x2, seg.y2);
      }
      ent.x = clamp(ent.x, radius + 14, this.level.width - radius - 14);
      ent.y = clamp(ent.y, radius + 14, this.level.height - radius - 14);
    }

    /* ======================================================================
       STAIRWELL ASCENT TRANSITION (~2.2s SEQUENCE) & RUN COMPLETION
       ====================================================================== */
    _startStairwellTransition() {
      this._finalizeActiveAarFloor(false);

      // Daily Tower Summit: clearing Floor 5 completes today's seeded tower!
      if (this.sweepRun && this.sweepRun.isDaily && this.sweepRun.floorNumber >= (this.sweepRun.dailyTotalFloors || 5)) {
        this._finishSweepRun('daily_clear');
        return;
      }

      const nextFloor = this.sweepRun.floorNumber + 1;
      const isDaily = !!(this.sweepRun && this.sweepRun.isDaily && SC.Daily);
      const nextLevel = isDaily
        ? SC.Daily.buildDailyFloor(this.sweepRun.dailyDateKey, nextFloor)
        : SC.Levels.buildSweepFloor(nextFloor);

      this.transition = {
        elapsed: 0,
        duration: 2.2,
        fromFloor: this.sweepRun.floorNumber,
        toFloor: nextFloor,
        nextLevel,
        swapped: false,
        stepCount: 0,
      };
      this.state = 'transition';
      this.keys.clear();
      this.mouseDown = false;

      // Populate Stencil Floor Card
      const diff = nextLevel.difficulty;
      this.dom.transFloorLine.textContent = `FLOOR ${pad2(this.transition.fromFloor)} → FLOOR ${pad2(nextFloor)}`;
      this.dom.transLayoutLine.textContent = nextLevel.modifier
        ? `${nextLevel.layoutName} · ${nextLevel.modifier}`
        : `${nextLevel.layoutName} LAYOUT`;

      this.dom.transPips.innerHTML = '';
      for (let i = 1; i <= 5; i++) {
        const pip = document.createElement('span');
        pip.className = 'trans-pip' + (i <= diff.pips ? ' lit' : '');
        pip.style.setProperty('--pip-color', diff.color);
        this.dom.transPips.appendChild(pip);
      }
      this.dom.transTierLabel.textContent = `[${diff.tier}]`;
      this.dom.transTierLabel.style.color = diff.color;

      const roamerLabel = nextLevel.roamerCount > 0 ? 'ROAMERS ACTIVE' : 'STATIC HOSTILES';
      this.dom.transPreviewLine.textContent = `${nextLevel.sectors.length} SECTORS · ${roamerLabel} · ${diff.scMult.toFixed(2)}x SC`;
      this.dom.transSkipHint.classList.add('hidden');
    }

    _updateStairwellTransition(dt) {
      const tr = this.transition;
      if (!tr) return;
      tr.elapsed += dt;

      // Play rhythmic muffled concrete stair steps during ascent
      const desiredSteps = Math.floor(tr.elapsed / 0.36);
      if (desiredSteps > tr.stepCount && tr.stepCount < 4) {
        tr.stepCount++;
        SC.Audio.playStairClimbStep(tr.stepCount);
      }

      if (tr.elapsed < 0.45) {
        // Phase 1 (0.00s - 0.45s): Commit & Zoom 1.0x -> 1.12x
        this.camera.zoom = lerp(1.0, 1.12, tr.elapsed / 0.45);
      } else if (tr.elapsed < 1.75) {
        // Phase 2 (0.45s - 1.75s): Pitch-black Stencil Floor Card
        this.dom.screenTransition.classList.add('visible');
        if (tr.elapsed >= 0.6) {
          this.dom.transSkipHint.classList.remove('hidden');
        }
        if (tr.elapsed >= 0.9 && !tr.swapped) {
          this._commitNextSweepFloor(tr.nextLevel);
          tr.swapped = true;
        }
      } else if (tr.elapsed < tr.duration) {
        // Phase 3 (1.75s - 2.20s): Emerge on next floor, zoom 1.12x -> 1.0x
        if (!tr.swapped) {
          this._commitNextSweepFloor(tr.nextLevel);
          tr.swapped = true;
        }
        this.dom.screenTransition.classList.remove('visible');
        const t = (tr.elapsed - 1.75) / (tr.duration - 1.75);
        this.camera.zoom = lerp(1.12, 1.0, clamp(t, 0, 1));
      } else {
        this._finishStairwellTransition();
      }
    }

    _commitNextSweepFloor(nextLevel) {
      const carryHp = Math.min(100, this.player.hp + 15); // minor landing breather patch
      const carryAmmo = { ammo: this.player.ammo, reserve: this.player.reserve + this.weaponStats.magSize };
      this.level = nextLevel;
      this.sweepRun.floorNumber = nextLevel.floorNumber;
      this.sweepRun.civHitsFloor = 0;
      this._initPlayerForLevel(carryHp, carryAmmo);
      this.decals = SC.Textures.createDecalSystem(300);
      this.tracers = [];
      this.particles = [];
      this.flashes = [];
      this.incomingHitHistory = SC.KillCam ? SC.KillCam.createHitHistory() : [];
      this.killCam = null;
      this._beginAarFloor(nextLevel, {
        mode: 'sweep',
        floorNumber: nextLevel.floorNumber,
        isDaily: !!(this.sweepRun && this.sweepRun.isDaily),
        dailyDateKey: this.sweepRun && this.sweepRun.isDaily ? this.sweepRun.dailyDateKey : null,
      });
    }

    /* ======================================================================
       WAR THUNDER-STYLE KILL CAM (FULL-FLOOR ILLUMINATED BALLISTIC REPLAY)
       ====================================================================== */
    _startKillCam(fatalRecord) {
      if (!SC.KillCam || !fatalRecord || !this.level) return;
      SC.Audio.updateLowHealthHeartbeat(0, 0, 100, false);
      SC.Audio.playKillCamStart();

      this.killCam = SC.KillCam.buildKillCamState(fatalRecord, this.incomingHitHistory, {
        mode: this.mode,
        floorNumber: this.mode === 'sweep' ? this.level.floorNumber : 0,
        levelWidth: this.level.width,
        levelHeight: this.level.height,
        viewW: this.viewW,
        viewH: this.viewH,
      });

      const archLabel = SC.KillCam.formatArchetypeLabel(fatalRecord.shooterArchetype, fatalRecord.shooterHeavy);
      const wepLabel = SC.KillCam.formatWeaponLabel(fatalRecord.shooterWeapon);
      const distPx = Math.round(fatalRecord.totalLength || Math.hypot(fatalRecord.impactX - fatalRecord.shooterX, fatalRecord.impactY - fatalRecord.shooterY));
      const floorStr = this.mode === 'sweep' ? `FLOOR ${pad2(this.level.floorNumber)}` : 'KILLHOUSE';
      const metaParts = [floorStr, `${distPx} PX`, `-${fatalRecord.damage} HP`];
      if (fatalRecord.penetratedMaterials && fatalRecord.penetratedMaterials.length) {
        const matStr = fatalRecord.penetratedMaterials.map((m) => String(m).toUpperCase()).join(' + ');
        metaParts.push(`PENETRATED ${matStr}`);
      }
      if (this.killCam.recentHits.length > 0) {
        metaParts.push(`+${this.killCam.recentHits.length} PRIOR HIT${this.killCam.recentHits.length > 1 ? 'S' : ''}`);
      }

      if (this.dom.killCamKillerLine) {
        this.dom.killCamKillerLine.textContent = `KILLED BY ${archLabel} (${wepLabel})`;
      }
      if (this.dom.killCamMetaLine) {
        this.dom.killCamMetaLine.textContent = metaParts.join(' · ');
      }
      if (this.dom.killCamProgressFill) {
        this.dom.killCamProgressFill.style.width = '0%';
      }

      this._setState('killcam');
      // Snap initial camera onto killer immediately for frame 0
      const f0 = SC.KillCam.evaluateKillCamFrame(this.killCam, 0);
      if (f0) {
        this.camera.x = f0.cameraX;
        this.camera.y = f0.cameraY;
        this.camera.zoom = f0.cameraZoom;
        this.camera.shakeX = 0;
        this.camera.shakeY = 0;
      }
    }

    _updateKillCam(dt) {
      const kc = this.killCam;
      if (!kc) {
        this._finishKillCam();
        return;
      }
      kc.elapsed += dt;
      const frame = SC.KillCam.evaluateKillCamFrame(kc, kc.elapsed);
      if (!frame) {
        this._finishKillCam();
        return;
      }

      this.camera.x = frame.cameraX;
      this.camera.y = frame.cameraY;
      this.camera.zoom = frame.cameraZoom;
      this.camera.shakeX = 0;
      this.camera.shakeY = 0;

      if (frame.phase === 'IMPACT' && !kc.impactSoundPlayed) {
        kc.impactSoundPlayed = true;
        SC.Audio.playKillCamImpact();
      }

      if (this.dom.killCamProgressFill) {
        this.dom.killCamProgressFill.style.width = `${Math.round(frame.progress * 100)}%`;
      }

      if (frame.done) {
        this._finishKillCam();
      }
    }

    _finishKillCam() {
      const kc = this.killCam;
      if (!kc) return;
      const mode = kc.mode;
      this.killCam = null;
      this.camera.zoom = 1.0;
      this.camera.shakeX = 0;
      this.camera.shakeY = 0;
      if (this.dom.screenKillCam) {
        this.dom.screenKillCam.classList.add('hidden');
      }
      if (mode === 'speedrun') {
        this._showToast('OPERATOR DOWN — RESTARTING KILLHOUSE', 'danger');
        this.startSpeedrun(this.speedrunDivision);
      } else {
        this._finishSweepRun('kia');
      }
    }

    _drawKillCamChevron(ctx, x1, y1, x2, y2, color, size, alpha) {
      const dist = Math.hypot(x2 - x1, y2 - y1);
      if (dist < 28) return;
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const step = 68;
      const count = Math.max(1, Math.floor(dist / step));
      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.75;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = 1; i <= count; i++) {
        const frac = i / (count + 1);
        const mx = x1 + (x2 - x1) * frac;
        const my = y1 + (y2 - y1) * frac;
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(-size, -size * 0.7);
        ctx.lineTo(size * 0.4, 0);
        ctx.lineTo(-size, size * 0.7);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    _drawKillCamTag(ctx, x, y, text, borderColor, textColor) {
      ctx.save();
      ctx.font = '700 9.5px ui-monospace, Consolas, monospace';
      const tw = ctx.measureText(text).width + 12;
      const bx = x - tw * 0.5;
      const by = y - 14;
      ctx.fillStyle = 'rgba(8, 10, 13, 0.90)';
      ctx.fillRect(bx, by, tw, 15);
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx + 0.5, by + 0.5, tw - 1, 14);
      ctx.fillStyle = textColor;
      ctx.textAlign = 'center';
      ctx.fillText(text, x, by + 10.5);
      ctx.restore();
    }

    _renderKillCam() {
      const ctx = this.ctx;
      const kc = this.killCam;
      const p = this.player;
      const ws = this.weaponStats;
      if (!kc || !this.level || !p) return;

      const frame = SC.KillCam.evaluateKillCamFrame(kc, kc.elapsed);
      if (!frame) return;

      // 1. Clear full viewport to cold tactical slate-black
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#07090c';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      // 2. Render ENTIRE FLOOR FULLY ILLUMINATED (zero darkness mask so every room & enemy is revealed)
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.camera.applyTransform(ctx);

      for (const sec of this.level.sectors) {
        ctx.fillStyle = SC.Textures.getFloorPattern(sec.archetype);
        ctx.fillRect(sec.x, sec.y, sec.w, sec.h);
        // Subtle bright overhead tactical wash strictly inside each room/corridor
        ctx.fillStyle = 'rgba(222, 232, 242, 0.085)';
        ctx.fillRect(sec.x, sec.y, sec.w, sec.h);
      }

      SC.Textures.drawDecals(ctx, this.decals);
      for (const corpse of this.corpses) {
        drawCorpse(ctx, corpse);
      }

      drawWallAO(ctx, this.level.walls);
      drawProps(ctx, this.level, this.elapsedTime);
      drawDoors(ctx, this.level.doors);

      // Draw ALL civilians on the floor
      for (const c of this.level.civilians) {
        if (!c.alive) continue;
        drawCivilian(ctx, c, this.elapsedTime);
      }

      // Draw ALL enemies on the floor (killer & assisters clearly revealed alongside every surviving hostile)
      const fatalId = kc.fatalShot.shooterId;
      const assisterSet = new Set(kc.assisterIds || []);
      let killerEnt = null;
      const assisterEnts = [];

      for (const e of this.level.enemies) {
        if (e.id === fatalId) killerEnt = e;
        if (assisterSet.has(e.id)) assisterEnts.push(e);
        if (!e.alive && e.id !== fatalId) continue;
        drawTacticalOperator(ctx, {
          x: e.x,
          y: e.y,
          angle: e.angle,
          stridePhase: 0,
          weaponId: e.weapon,
          isPlayer: false,
          torsoColor: e.heavy ? '#1d2126' : e.armor > 0 ? '#2e3339' : '#232629',
          helmetColor: e.heavy ? '#16191d' : '#282c31',
          accentColor: e.accent,
          heavy: e.heavy,
          hitFlash: 0,
          stunSway: 0,
          telegraph: 0,
          awareness: 0,
          archetype: e.archetype,
          holdingHostage: !!e.holdingHostage,
        });
      }

      // Draw downed player operator
      drawTacticalOperator(ctx, {
        x: p.x,
        y: p.y,
        angle: p.angle,
        stridePhase: 0,
        recoilOffset: 0,
        weaponId: ws ? ws.weaponId : 'mp9s',
        loadout: ws ? ws.loadout : null,
        isPlayer: true,
        torsoColor: '#434f3f',
        helmetColor: '#282e35',
        accentColor: '#313a2e',
      });

      // Draw full 2.5D architectural walls cleanly over floor props
      drawWalls25D(ctx, this.level.walls);

      // 3. BALLISTIC OVERLAY — RECENT AMBER HITS (non-fatal incoming shots that weakened you)
      if (kc.recentHits && kc.recentHits.length && frame.recentHitsAlpha > 0.01) {
        for (const hit of kc.recentHits) {
          ctx.save();
          ctx.globalAlpha = frame.recentHitsAlpha;
          ctx.strokeStyle = '#d99838';
          ctx.lineWidth = 1.9;
          ctx.setLineDash([7, 5]);
          ctx.beginPath();
          for (const seg of hit.segments) {
            ctx.moveTo(seg.x1, seg.y1);
            ctx.lineTo(seg.x2, seg.y2);
          }
          ctx.stroke();
          ctx.setLineDash([]);

          // Subtle muzzle dot & directional chevron on recent hits
          if (hit.segments.length > 0) {
            const first = hit.segments[0];
            const last = hit.segments[hit.segments.length - 1];
            ctx.fillStyle = '#f59e0b';
            ctx.beginPath();
            ctx.arc(first.x1, first.y1, 2.8, 0, TWO_PI);
            ctx.fill();
            this._drawKillCamChevron(ctx, first.x1, first.y1, last.x2, last.y2, '#f59e0b', 4.5, frame.recentHitsAlpha * 0.9);
          }

          // Mark wall/door penetrations on amber hits too
          for (let si = 1; si < hit.segments.length; si++) {
            const s = hit.segments[si];
            if (!s.penetrated) continue;
            const px = s.entryX != null ? s.entryX : s.x1;
            const py = s.entryY != null ? s.entryY : s.y1;
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(Math.PI * 0.25);
            ctx.fillStyle = '#f5c451';
            ctx.fillRect(-3, -3, 6, 6);
            ctx.restore();
          }
          ctx.restore();
        }
      }

      // 4. BALLISTIC OVERLAY — FATAL KILLING SHOT (Bright Crimson Red Animated Trajectory)
      const fs = kc.fatalShot;
      // 4a. Faint full-path guide line so firing lane is immediately legible during Lock-On & Flight
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.24)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      for (const seg of fs.segments) {
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
      }
      ctx.stroke();
      ctx.restore();

      // 4b. Animated solid glowing crimson line from killer's muzzle to current projectile tip
      if (frame.partialSegments.length > 0) {
        ctx.save();
        ctx.lineCap = 'round';
        // Outer red tactical glow
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.36)';
        ctx.lineWidth = 6.5;
        ctx.beginPath();
        for (const seg of frame.partialSegments) {
          ctx.moveTo(seg.x1, seg.y1);
          ctx.lineTo(seg.x2, seg.y2);
        }
        ctx.stroke();

        // Crisp crimson core line
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        for (const seg of frame.partialSegments) {
          ctx.moveTo(seg.x1, seg.y1);
          ctx.lineTo(seg.x2, seg.y2);
        }
        ctx.stroke();

        // Hot inner filament
        ctx.strokeStyle = '#fecaca';
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        for (const seg of frame.partialSegments) {
          ctx.moveTo(seg.x1, seg.y1);
          ctx.lineTo(seg.x2, seg.y2);
        }
        ctx.stroke();
        ctx.restore();

        for (const seg of frame.partialSegments) {
          this._drawKillCamChevron(ctx, seg.x1, seg.y1, seg.x2, seg.y2, '#fca5a5', 5.5, 0.92);
        }
      }

      // 4c. Gold diamond penetration markers where fatal round punched through drywall/wood
      for (const node of frame.penetrationNodes) {
        ctx.save();
        ctx.translate(node.x, node.y);
        ctx.rotate(Math.PI * 0.25);
        ctx.fillStyle = '#f5c451';
        ctx.strokeStyle = '#080a0d';
        ctx.lineWidth = 1.2;
        ctx.fillRect(-4.5, -4.5, 9, 9);
        ctx.strokeRect(-4.5, -4.5, 9, 9);
        ctx.restore();
        this._drawKillCamTag(
          ctx,
          node.x,
          node.y - 12,
          String(node.material || 'WALL').toUpperCase(),
          '#f5c451',
          '#fde68a'
        );
      }

      // 4d. Bright projectile dart head during animated flight
      if (frame.phase === 'FLIGHT' && frame.partialSegments.length > 0) {
        const lastP = frame.partialSegments[frame.partialSegments.length - 1];
        const bAng = Math.atan2(lastP.y2 - lastP.y1, lastP.x2 - lastP.x1);
        ctx.save();
        ctx.translate(frame.tipX, frame.tipY);
        ctx.rotate(bAng);
        const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, 14);
        glow.addColorStop(0, 'rgba(255, 245, 235, 0.95)');
        glow.addColorStop(0.4, 'rgba(239, 68, 68, 0.65)');
        glow.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 14, 0, TWO_PI);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(7, 0);
        ctx.lineTo(-5, -2.4);
        ctx.lineTo(-3, 0);
        ctx.lineTo(-5, 2.4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 5. ASSISTER HIGHLIGHTS (Enemies who hit you earlier in amber)
      for (const ae of assisterEnts) {
        ctx.save();
        ctx.strokeStyle = 'rgba(217, 152, 56, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(ae.x, ae.y, 19, 0, TWO_PI);
        ctx.stroke();
        ctx.restore();
        this._drawKillCamTag(ctx, ae.x, ae.y - 24, 'HIT YOU', '#d99838', '#fcd34d');
      }

      // 6. KILLER HIGHLIGHT RING & CALLOUT
      const kx = killerEnt ? killerEnt.x : fs.shooterX;
      const ky = killerEnt ? killerEnt.y : fs.shooterY;
      const pulse = 0.5 + 0.5 * Math.sin(kc.elapsed * 8.5);
      ctx.save();
      ctx.strokeStyle = `rgba(239, 68, 68, ${0.45 + 0.35 * pulse})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(kx, ky, 22 + pulse * 4, 0, TWO_PI);
      ctx.stroke();

      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(kx, ky, 17, 0, TWO_PI);
      ctx.stroke();
      ctx.restore();

      const killerTag = `KILLER · ${SC.KillCam.formatArchetypeLabel(fs.shooterArchetype, fs.shooterHeavy)}`;
      this._drawKillCamTag(ctx, kx, ky - 26, killerTag, '#ef4444', '#fca5a5');

      // 7. DOWNED OPERATOR IMPACT PULSE & KIA MARKER
      if (frame.phase === 'IMPACT') {
        const ringR = 14 + (1 - frame.impactPulse) * 34;
        if (frame.impactPulse > 0.02) {
          ctx.save();
          ctx.strokeStyle = `rgba(239, 68, 68, ${frame.impactPulse * 0.9})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(fs.impactX, fs.impactY, ringR, 0, TWO_PI);
          ctx.stroke();
          ctx.restore();
        }
        // Crisp crimson impact cross on player
        ctx.save();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(fs.impactX - 6, fs.impactY - 6);
        ctx.lineTo(fs.impactX + 6, fs.impactY + 6);
        ctx.moveTo(fs.impactX + 6, fs.impactY - 6);
        ctx.lineTo(fs.impactX - 6, fs.impactY + 6);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.strokeStyle = 'rgba(229, 231, 235, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 17, 0, TWO_PI);
      ctx.stroke();
      ctx.restore();
      this._drawKillCamTag(ctx, p.x, p.y + 34, 'YOU · KIA', '#9ba4ae', '#f0f2f5');

      ctx.restore();

      // 8. Subtle screen-space cold tactical vignette
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const cx = this.viewW * 0.5;
      const cy = this.viewH * 0.5;
      const outer = Math.hypot(cx, cy);
      const vg = ctx.createRadialGradient(cx, cy, outer * 0.5, cx, cy, outer);
      vg.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vg.addColorStop(1, 'rgba(4, 6, 9, 0.42)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.restore();
    }

    _finishStairwellTransition() {
      if (this.transition && !this.transition.swapped) {
        this._commitNextSweepFloor(this.transition.nextLevel);
      }
      this.transition = null;
      this.camera.zoom = 1.0;
      this.dom.screenTransition.classList.remove('visible');
      this._setState('playing');
      const modStr = this.level.modifier ? ` · ${this.level.modifier}` : '';
      this._showToast(`FLOOR ${pad2(this.level.floorNumber)} ACTIVE${modStr}`, 'normal');
    }

    _syncAarPlayButton() {
      if (!this.dom.btnAarPlay) return;
      this.dom.btnAarPlay.textContent = this.aarReplay.playing ? 'PAUSE' : 'REPLAY';
    }

    _populateDebriefAar(ratingResult) {
      if (this.dom.debriefRating && ratingResult) {
        this.dom.debriefRating.textContent = `GRADE ${ratingResult.grade} · ${ratingResult.label}`;
        this.dom.debriefRating.style.color = ratingResult.color;
      }

      this.aarSelectedIdx = Math.max(0, this.aarFloors.length - 1);
      this.aarReplay = { playing: false, t: 1.0 };
      this._syncAarPlayButton();

      if (this.dom.debriefFloorTabs) {
        this.dom.debriefFloorTabs.innerHTML = '';
        this.aarFloors.forEach((rec, idx) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'seg-btn' + (idx === this.aarSelectedIdx ? ' active' : '');
          btn.textContent = rec.label;
          btn.addEventListener('click', () => {
            SC.Audio.playUiClick(false);
            this.aarSelectedIdx = idx;
            this.aarReplay = { playing: false, t: 1.0 };
            this._syncAarPlayButton();
            this.dom.debriefFloorTabs.querySelectorAll('.seg-btn').forEach((b, i) => {
              b.classList.toggle('active', i === idx);
            });
            this._renderDebriefBlueprint();
          });
          this.dom.debriefFloorTabs.appendChild(btn);
        });
      }

      if (this.dom.btnAarPath) this.dom.btnAarPath.classList.toggle('active', this.aarLayers.path);
      if (this.dom.btnAarShots) this.dom.btnAarShots.classList.toggle('active', this.aarLayers.shots);
      if (this.dom.btnAarEvents) this.dom.btnAarEvents.classList.toggle('active', this.aarLayers.events);

      this._renderDebriefBlueprint();
    }

    _renderDebriefBlueprint() {
      const canvas = this.dom.debriefBlueprintCanvas;
      if (!canvas || !SC.AAR) return;
      const rec = this.aarFloors[this.aarSelectedIdx] || null;

      // HiDPI canvas calibration
      const cssW = 600;
      const cssH = 390;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const dur = rec ? Math.max(0.1, rec.duration || 0) : 0;
      const isFull = this.aarReplay.t >= 0.999 && !this.aarReplay.playing;
      const curTime = isFull ? dur : dur * this.aarReplay.t;

      if (this.dom.aarTimelineSlider) {
        this.dom.aarTimelineSlider.value = String(Math.round(this.aarReplay.t * 1000));
      }
      if (this.dom.aarTimeReadout) {
        this.dom.aarTimeReadout.textContent = `${curTime.toFixed(1)}s / ${dur.toFixed(1)}s`;
      }

      const ctx = canvas.getContext('2d');
      SC.AAR.renderBlueprint(ctx, rec, {
        width: cssW,
        height: cssH,
        dpr,
        showPath: this.aarLayers.path,
        showShots: this.aarLayers.shots,
        showEvents: this.aarLayers.events,
        maxTime: isFull ? null : curTime,
      });
    }

    _finishSpeedrun() {
      this._finalizeActiveAarFloor(false);

      const missedHostiles = this.level.enemies.filter((e) => e.alive).length;
      const penalty = missedHostiles * 2.0 + this.srCivHits * 5.0;
      const rawTime = this.srTimer;
      const finalTime = rawTime + penalty;
      const accuracy = this.srShotsFired > 0 ? Math.round((this.srShotsHit / this.srShotsFired) * 100) : 100;

      const div = this.speedrunDivision;
      const rec = this.save.speedrun[div];
      const isNewPb = rec.bestTime === null || finalTime < rec.bestTime;

      if (isNewPb) {
        rec.bestTime = Number(finalTime.toFixed(3));
        rec.bestSplits = this.srCurrentSplits.slice();
        rec.ghost = this.srGhostRecord.slice();
      }

      rec.leaderboard.push({
        finalTime: Number(finalTime.toFixed(3)),
        rawTime: Number(rawTime.toFixed(3)),
        penalty: Number(penalty.toFixed(2)),
        accuracy,
        weapon: this.weaponStats.name,
      });
      rec.leaderboard.sort((a, b) => a.finalTime - b.finalTime);
      rec.leaderboard = rec.leaderboard.slice(0, 10);

      // Award small SC bonus for clean speedrun completion
      const scGain = Math.max(5, 30 - missedHostiles * 5 - this.srCivHits * 10);
      this.save.credits += scGain;
      SC.Armory.writeSave(this.save);
      SC.Audio.playStairwellUnlock();

      const activeAar = this.aarActiveFloor;
      const ratingResult = SC.AAR
        ? SC.AAR.computeTacticalRating({
            outcome: 'speedrun',
            shotsFired: this.srShotsFired,
            shotsHit: this.srShotsHit,
            kills: activeAar ? activeAar.kills : 10 - missedHostiles,
            headshots: activeAar ? activeAar.headshots : 0,
            civHits: this.srCivHits,
            missedHostiles,
          })
        : null;

      this.dom.debriefTitle.textContent = isNewPb ? 'NEW PERSONAL BEST' : 'KILLHOUSE COMPLETE';
      this.dom.debriefSubtitle.textContent = `${div.toUpperCase()} DIVISION · ${this.weaponStats.name}`;
      this.dom.debriefBadge.textContent = `+${scGain} SC`;
      this.dom.btnDebriefWb.classList.remove('hidden');
      this.dom.btnDebriefRetry.textContent = 'RETRY';
      this.dom.btnDebriefRetry.classList.remove('hidden');
      this.dom.btnDebriefMenu.classList.remove('btn-primary');
      this.dom.btnDebriefMenu.classList.add('btn-ghost');

      this.dom.debriefMetrics.innerHTML =
        `<div class="metric-cell"><div class="metric-label">FINAL TIME</div><div class="metric-value">${formatTime(finalTime)}</div></div>` +
        `<div class="metric-cell"><div class="metric-label">RAW / PENALTY</div><div class="metric-value">${formatTime(rawTime)} <span style="font-size:12px;color:${penalty > 0 ? '#b84444' : '#6ba85a'}">+${penalty.toFixed(2)}s</span></div></div>` +
        `<div class="metric-cell"><div class="metric-label">HOSTILES MISSED</div><div class="metric-value">${missedHostiles}</div></div>` +
        `<div class="metric-cell"><div class="metric-label">ACCURACY / CIV HITS</div><div class="metric-value">${accuracy}% · ${this.srCivHits} CIV</div></div>`;

      this.dom.debriefSplits.classList.remove('hidden');
      this.dom.debriefSplits.innerHTML = '<div class="wb-section-label">SECTOR SPLITS</div>';
      for (const sp of this.srCurrentSplits) {
        const dStr =
          sp.delta != null
            ? `<span style="color:${sp.delta <= 0 ? '#6ba85a' : '#b84444'}">${sp.delta <= 0 ? '' : '+'}${sp.delta.toFixed(2)}s</span>`
            : '<span style="color:#646e78">--</span>';
        const row = document.createElement('div');
        row.className = 'split-row';
        row.innerHTML = `<span>${sp.sectorId}</span><span>${formatTime(sp.time)} · ${dStr}</span>`;
        this.dom.debriefSplits.appendChild(row);
      }

      this._setState('gameover');
      this._populateDebriefAar(ratingResult);
    }

    _finishSweepRun(outcome) {
      this._finalizeActiveAarFloor(outcome === 'kia');

      const run = this.sweepRun || {
        isDaily: false,
        dailyDateKey: null,
        dailyCodename: null,
        dailySeedCode: null,
        dailyTotalFloors: 5,
        floorNumber: 1,
        storiesCleared: 0,
        sectorsCleared: 0,
        hostilesNeutralized: 0,
        cleanBreaches: 0,
        headshots: 0,
        shotsFired: 0,
        shotsHit: 0,
        totalTime: 0,
        civHitsRun: 0,
        creditsEarned: 0,
        creditsFined: 0,
      };

      const isDaily = !!run.isDaily;
      const ratingResult = SC.AAR
        ? SC.AAR.computeTacticalRating({
            outcome,
            shotsFired: run.shotsFired || 0,
            shotsHit: run.shotsHit || 0,
            kills: run.hostilesNeutralized || 0,
            headshots: run.headshots || 0,
            cleanBreaches: run.cleanBreaches || 0,
            civHits: run.civHitsRun || 0,
            floorsCleared: run.storiesCleared || 0,
          })
        : { grade: 'B', label: 'SOLID', color: '#8a9a6b', accuracyPct: 100 };

      let dailyRecordNote = '';
      if (isDaily && SC.Daily && run.dailyDateKey) {
        const completed = outcome === 'daily_clear';
        if (completed) {
          const prevRec = this.save.daily && this.save.daily.records && this.save.daily.records[run.dailyDateKey];
          const summitBonus = prevRec && prevRec.completed ? 60 : 150;
          run.creditsEarned += summitBonus;
          this.save.credits += summitBonus;
          dailyRecordNote = prevRec && prevRec.completed ? ' · REPEAT SUMMIT +60 SC' : ' · FIRST DAILY CLEAR +150 SC';
        }
        const netBeforeSave = run.creditsEarned - run.creditsFined;
        const res = SC.Daily.recordDailyAttempt(this.save, run.dailyDateKey, {
          floorsCleared: run.storiesCleared,
          completed,
          totalTime: run.totalTime || 0,
          rating: ratingResult.grade,
          netSc: netBeforeSave,
          weapon: this.weaponStats ? this.weaponStats.name : 'MP9-S',
        });
        if (res.isNewBest && !dailyRecordNote) {
          dailyRecordNote = ' · NEW DAILY BEST';
        }
      }

      if (outcome === 'daily_clear') {
        SC.Audio.playStairwellUnlock();
        this.dom.debriefTitle.textContent = 'DAILY TOWER CLEARED';
        this.dom.debriefSubtitle.textContent = `${run.dailyDateKey} · ${run.dailyCodename} · 5/5 FLOORS${dailyRecordNote}`;
      } else if (outcome === 'extracted') {
        const extractBonus = Math.round(20 * run.storiesCleared);
        run.creditsEarned += extractBonus;
        this.save.credits += extractBonus;
        SC.Audio.playStairwellUnlock();
        this.dom.debriefTitle.textContent = 'EXTRACTION CONFIRMED';
        this.dom.debriefSubtitle.textContent = isDaily
          ? `DAILY ${run.dailyDateKey} · EXFILTRATED AFTER F${pad2(run.floorNumber)}${dailyRecordNote}`
          : `EXFILTRATED AFTER FLOOR ${pad2(run.floorNumber)}`;
      } else if (outcome === 'compromised') {
        SC.Audio.playCivilianPenalty();
        this.dom.debriefTitle.textContent = 'MISSION COMPROMISED';
        this.dom.debriefSubtitle.textContent = 'EXCESSIVE CIVILIAN CASUALTIES — OPERATION TERMINATED';
      } else {
        SC.Audio.playPlayerHurt();
        this.dom.debriefTitle.textContent = 'OPERATOR DOWN';
        this.dom.debriefSubtitle.textContent = isDaily
          ? `DAILY ${run.dailyDateKey} · KIA ON F${pad2(run.floorNumber)}/${pad2(run.dailyTotalFloors || 5)} · ${this.level.difficulty.tier}`
          : `KIA ON FLOOR ${pad2(run.floorNumber)} · ${this.level.difficulty.tier}`;
      }

      SC.Armory.writeSave(this.save);
      const netSc = run.creditsEarned - run.creditsFined;
      this.dom.debriefBadge.textContent = `${netSc >= 0 ? '+' : ''}${netSc} SC`;
      this.dom.btnDebriefWb.classList.remove('hidden');
      if (isDaily) {
        this.dom.btnDebriefRetry.textContent = 'RETRY DAILY';
        this.dom.btnDebriefRetry.classList.remove('hidden');
        this.dom.btnDebriefMenu.classList.remove('btn-primary');
        this.dom.btnDebriefMenu.classList.add('btn-ghost');
      } else if (outcome === 'kia') {
        // Sweep Mode KIA: allow instant retry from Floor 1
        this.dom.btnDebriefRetry.textContent = 'RETRY FROM F1';
        this.dom.btnDebriefRetry.classList.remove('hidden');
        this.dom.btnDebriefMenu.classList.remove('btn-primary');
        this.dom.btnDebriefMenu.classList.add('btn-ghost');
      } else {
        this.dom.btnDebriefRetry.classList.add('hidden');
        this.dom.btnDebriefMenu.classList.remove('btn-ghost');
        this.dom.btnDebriefMenu.classList.add('btn-primary');
      }

      const accPct = run.shotsFired > 0 ? Math.round((run.shotsHit / run.shotsFired) * 100) : 100;
      const floorsLabel = isDaily ? `${run.storiesCleared} / ${run.dailyTotalFloors || 5}` : `${run.storiesCleared}`;
      this.dom.debriefMetrics.innerHTML =
        `<div class="metric-cell"><div class="metric-label">${isDaily ? 'DAILY FLOORS' : 'STORIES CLEARED'}</div><div class="metric-value">${floorsLabel}</div></div>` +
        `<div class="metric-cell"><div class="metric-label">RUN TIME</div><div class="metric-value">${formatTime(run.totalTime || 0)}</div></div>` +
        `<div class="metric-cell"><div class="metric-label">HOSTILES / HS</div><div class="metric-value">${run.hostilesNeutralized} <span style="font-size:12px;color:#c9a24b">(${run.headshots || 0} HS)</span></div></div>` +
        `<div class="metric-cell"><div class="metric-label">ACCURACY / BREACH</div><div class="metric-value">${accPct}% · ${run.cleanBreaches}</div></div>` +
        `<div class="metric-cell"><div class="metric-label">CIVILIAN PENALTIES</div><div class="metric-value" style="color:${run.civHitsRun > 0 ? '#b84444' : '#6ba85a'}">${run.civHitsRun}</div></div>` +
        `<div class="metric-cell"><div class="metric-label">WALLET BALANCE</div><div class="metric-value" style="color:#c9a24b">${this.save.credits} SC</div></div>`;

      // Per-floor tactical log breakdown
      if (this.aarFloors.length > 0) {
        this.dom.debriefSplits.classList.remove('hidden');
        this.dom.debriefSplits.innerHTML = '<div class="wb-section-label">FLOOR-BY-FLOOR AFTER-ACTION LOG</div>';
        for (const fl of this.aarFloors) {
          const row = document.createElement('div');
          row.className = 'split-row';
          const statusColor = fl.kia ? '#ef4444' : fl.cleared ? '#6ba85a' : '#c9a24b';
          const statusTag = fl.kia ? 'KIA' : fl.cleared ? 'CLEAR' : 'PARTIAL';
          row.innerHTML =
            `<span>${fl.label} · ${fl.layoutName}</span>` +
            `<span>${fl.kills}/${fl.totalEnemies} · ${fl.duration.toFixed(1)}s · <strong style="color:${statusColor}">${statusTag}</strong></span>`;
          this.dom.debriefSplits.appendChild(row);
        }
      } else {
        this.dom.debriefSplits.classList.add('hidden');
      }

      this._setState('gameover');
      this._populateDebriefAar(ratingResult);
    }

    /* ======================================================================
       MAIN SIMULATION UPDATE (FIXED CLAMPED DT)
       ====================================================================== */
    _updatePlaying(dt) {
      const p = this.player;
      const ws = this.weaponStats;
      if (!p || !this.level) return;

      this.elapsedTime += dt;
      this.aarFloorElapsed += dt;
      if (this.mode === 'sweep' && this.sweepRun) {
        this.sweepRun.totalTime = (this.sweepRun.totalTime || 0) + dt;
      }
      if (SC.AAR && this.aarActiveFloor) {
        const sampleT = this.mode === 'speedrun' ? this.srTimer : this.aarFloorElapsed;
        SC.AAR.samplePathPoint(this.aarActiveFloor, p.x, p.y, sampleT, false);
      }

      // Hitstop freeze keeps visual flashes/camera shake ticking while sim pauses briefly
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
        this._updateCameraAndFX(dt);
        return;
      }

      // 1. Movement & Low-Ready Sprint
      let mx = 0;
      let my = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) my -= 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) my += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mx -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mx += 1;

      const moving = mx !== 0 || my !== 0;
      if (moving && this.mode === 'speedrun' && !this.srStarted) {
        this.srStarted = true;
      }

      const sprinting = moving && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
      const baseSpeed = 148 * ws.moveMult * (sprinting ? 1.35 : 1.0);
      if (moving) {
        const inv = 1 / Math.hypot(mx, my);
        const stepX = mx * inv * baseSpeed * dt;
        const stepY = my * inv * baseSpeed * dt;
        p.x += stepX;
        p.y += stepY;
        const stepDist = Math.hypot(stepX, stepY);
        p.strideDist += stepDist;
        p.stridePhase += stepDist * 0.14;
        p.footstepAcc += stepDist;
        const footInterval = sprinting ? 42 : 52;
        if (p.footstepAcc >= footInterval) {
          p.footstepAcc = 0;
          SC.Audio.playFootstep(sprinting);
          if (sprinting) this._alertEnemiesByNoise(p.x, p.y, 115, false);
        }
      }

      // 2. Smooth Q/E Tactical Lean (Hold or Toggle)
      if (this.save.settings.leanMode === 'hold') {
        const q = this.keys.has('KeyQ');
        const e = this.keys.has('KeyE');
        this.leanDir = q && !e ? -1 : e && !q ? 1 : 0;
      }
      this.leanAmount = damp(this.leanAmount, this.leanDir, ws.leanSpeed, dt);

      // 3. Interact Hold Breach Detection (Hold F >= 0.28s)
      if (this.interactHolding && !this.interactHandledThisHold) {
        this.interactHoldTime += dt;
        if (this.interactHoldTime >= 0.28) {
          this.interactHandledThisHold = true;
          this._triggerInteract(true);
        }
      }

      // 4. Sliding Collision against walls, props, doors
      this._collideEntityWithWorld(p, p.radius);

      // 5. Update Doors smooth hinge swing
      for (const d of this.level.doors) {
        d.currentAngle = damp(d.currentAngle, d.targetAngle, d.breached ? 18 : 9, dt);
        d.openProgress = clamp(Math.abs(d.currentAngle) / (Math.PI * 0.52), 0, 1);
      }

      // 6. Aim toward world cursor
      this.mouseWorld = this._screenToWorld(this.mouseScreen.x, this.mouseScreen.y);
      const targetAngle = Math.atan2(this.mouseWorld.y - p.y, this.mouseWorld.x - p.x);
      p.angle = lerpAngle(p.angle, targetAngle, clamp(dt * 24, 0, 1));

      // 7. Weapon Cooldown, Reload & Capacitor Recharge
      if (p.fireCooldown > 0) p.fireCooldown = Math.max(0, p.fireCooldown - dt);
      p.recoilOffset = damp(p.recoilOffset, 0, 18, dt);
      p.hpGhost = damp(p.hpGhost, p.hp, 4.5, dt);
      if (p.flashlightOn && p.capacitor < 1) {
        p.capacitor = Math.min(1, p.capacitor + ws.capacitorRecharge * dt);
      }
      if (p.magCheckTimer > 0) p.magCheckTimer = Math.max(0, p.magCheckTimer - dt);
      if (p.magCheckDisplayTimer > 0) p.magCheckDisplayTimer = Math.max(0, p.magCheckDisplayTimer - dt);
      if (p.reloading) {
        p.reloadTimer -= dt;
        if (p.reloadTimer <= 0) {
          const res = SC.Armory.applyReloadResult(p.ammo, p.reserve, ws.magSize, p.reloadIsDry);
          p.ammo = res.ammo;
          p.reserve = res.reserve;
          p.reloading = false;
          p.reloadIsDry = false;
          p.magCheckDisplayTimer = Math.max(p.magCheckDisplayTimer || 0, 1.15);
        }
      }

      // 8. Collect active opaque segments & Fire Weapon
      const opaqueSegments = SC.Lighting.collectOpaqueSegments(this.level);
      const wantsFire = ws.auto ? this.mouseDown : this.mouseJustPressed;
      if (wantsFire) {
        this._firePlayerWeapon(opaqueSegments);
      }
      this.mouseJustPressed = false;

      // 9. CRITICAL HARDCORE INVARIANT: Interior Room Bounce checks ONLY actual body center (p.x, p.y)!
      p.insideRoom = SC.Lighting.findBodyInsideClosedRoom(p.x, p.y, this.level.sectors, 10);
      const bounceCeiling = SC.Lighting.computeBounceCeiling(this.save.settings, ws, this.level.modifier);
      p.bounceAlpha = SC.Lighting.updateBounceAlpha(p.bounceAlpha, p.insideRoom, p.flashlightOn, bounceCeiling, dt);

      // Update current sector badge, empty-room clear confirmation & Speedrun split deltas
      const curSec = SC.Lighting.findSectorAtPoint(p.x, p.y, this.level.sectors);
      if (curSec && curSec.id !== p.currentSectorId) {
        p.currentSectorId = curSec.id;
        if (this.mode === 'speedrun' && this.srStarted && !this.srVisitedSectors.has(curSec.id)) {
          this.srVisitedSectors.add(curSec.id);
          const pbSplits = this.save.speedrun[this.speedrunDivision].bestSplits || [];
          const matchPb = pbSplits.find((s) => s.sectorId === curSec.id);
          const delta = matchPb ? this.srTimer - matchPb.time : null;
          this.srCurrentSplits.push({ sectorId: curSec.id, time: Number(this.srTimer.toFixed(3)), delta });
          this.srLastSplitDelta = delta;
        }
      }

      // Confirm empty closed rooms / cleared rooms once the operator steps inside and checks them
      if (
        p.insideRoom &&
        !p.insideRoom.cleared &&
        p.insideRoom.archetype !== 'LOBBY' &&
        SC.Lighting.isSectorClearOfHostiles(p.insideRoom, this.level.enemies, this.level.sectors)
      ) {
        p.insideRoom.visitTimer = (p.insideRoom.visitTimer || 0) + dt;
        if (p.insideRoom.visitTimer >= 0.25) {
          p.insideRoom.cleared = true;
          if (p.insideRoom.clearLightAlpha == null) p.insideRoom.clearLightAlpha = 0;
          this._showToast(`ROOM CLEAR: ${p.insideRoom.id}`, 'success');
        }
      }

      // Smoothly ramp overhead lights ON for confirmed cleared rooms
      for (const sec of this.level.sectors) {
        const targetClearLight = sec.cleared ? 0.56 : 0;
        sec.clearLightAlpha = damp(sec.clearLightAlpha || 0, targetClearLight, 6.5, dt);
      }

      // 10. Speedrun Timer & Ghost Frame Recording
      if (this.mode === 'speedrun' && this.srStarted) {
        this.srTimer += dt;
        this.srGhostSampleAcc += dt;
        if (this.srGhostSampleAcc >= 0.08) {
          this.srGhostSampleAcc = 0;
          this.srGhostRecord.push({
            x: Math.round(p.x),
            y: Math.round(p.y),
            angle: Number(p.angle.toFixed(3)),
            t: Number(this.srTimer.toFixed(2)),
          });
        }

        // Check Final Exit threshold
        const ex = this.level.exitZone;
        if (p.x >= ex.x && p.x <= ex.x + ex.w && p.y >= ex.y && p.y <= ex.y + ex.h) {
          this._finishSpeedrun();
          return;
        }
      }

      // 11. Sweep Mode Stairwell Ascent Trigger
      if (this.mode === 'sweep' && this.level.stairwellUnlocked && this.level.exitZone) {
        const ez = this.level.exitZone;
        if (p.x >= ez.x && p.x <= ez.x + ez.w && p.y >= ez.y && p.y <= ez.y + ez.h) {
          this._startStairwellTransition();
          return;
        }
      }

      // 12. Update Enemy AI
      this._updateEnemies(dt, opaqueSegments);

      // 13. Low-HP heartbeat audio & Camera / FX / HUD
      SC.Audio.updateLowHealthHeartbeat(dt, p.hp, p.maxHp, this.state === 'playing');
      this._updateCameraAndFX(dt);
      this._updateHud(curSec);
    }

    _updateCameraAndFX(dt) {
      const p = this.player;
      if (p) {
        const lookAheadX = clamp((this.mouseWorld.x - p.x) * 0.14, -70, 70);
        const lookAheadY = clamp((this.mouseWorld.y - p.y) * 0.14, -55, 55);
        const leanPanX = -Math.sin(p.angle) * this.leanAmount * 26;
        const leanPanY = Math.cos(p.angle) * this.leanAmount * 26;
        this.camera.x = damp(this.camera.x, p.x + lookAheadX + leanPanX, 8.5, dt);
        this.camera.y = damp(this.camera.y, p.y + lookAheadY + leanPanY, 8.5, dt);
      }

      // Decaying trauma^2 screen shake scaled by Settings slider
      if (this.camera.shakeTrauma > 0) {
        this.camera.shakeTrauma = Math.max(0, this.camera.shakeTrauma - dt * 2.8);
        const amt = this.camera.shakeTrauma * this.camera.shakeTrauma * 12 * this.save.settings.screenShake;
        this.camera.shakeX = (Math.random() - 0.5) * 2 * amt;
        this.camera.shakeY = (Math.random() - 0.5) * 2 * amt;
      } else {
        this.camera.shakeX = 0;
        this.camera.shakeY = 0;
      }

      // Update dust motes, tracers, flashes, particles, noise rings, toast
      this.lighting.updateMotes(dt, this.level ? this.level.width : 1200, this.level ? this.level.height : 900);
      if (this._stealthToastCd > 0) this._stealthToastCd = Math.max(0, this._stealthToastCd - dt);

      for (let i = this.noiseRings.length - 1; i >= 0; i--) {
        this.noiseRings[i].life -= dt;
        if (this.noiseRings[i].life <= 0) this.noiseRings.splice(i, 1);
      }

      for (let i = this.tracers.length - 1; i >= 0; i--) {
        this.tracers[i].life -= dt;
        if (this.tracers[i].life <= 0) this.tracers.splice(i, 1);
      }
      for (let i = this.flashes.length - 1; i >= 0; i--) {
        this.flashes[i].life -= dt;
        if (this.flashes[i].life <= 0) this.flashes.splice(i, 1);
      }
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life -= dt;
        if (pt.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vx *= 0.9;
        pt.vy *= 0.9;
      }

      if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
      if (this.toastTimer > 0) {
        this.toastTimer -= dt;
        if (this.toastTimer <= 0) this.dom.hudToast.textContent = '';
      }
    }

    _updateHud(curSec) {
      const p = this.player;
      const ws = this.weaponStats;
      if (!p || !this.level) return;

      if (curSec) this.dom.hudSector.textContent = curSec.label;

      if (this.mode === 'sweep') {
        const total = this.level.enemies.length;
        const cleared = this.level.enemies.filter((e) => !e.alive).length;
        const diff = this.level.difficulty;
        const isDaily = !!(this.sweepRun && this.sweepRun.isDaily);
        const floorPrefix = isDaily
          ? `DAILY F${this.level.floorNumber}/${this.sweepRun.dailyTotalFloors || 5}`
          : `F${this.level.floorNumber}`;
        this.dom.hudModeReadout.textContent = `${floorPrefix} · ${diff.tier} · ${cleared}/${total}`;
        this.dom.hudModeReadout.style.color = diff.color;
        if (isDaily) {
          const timerStr = formatTime(this.sweepRun.totalTime || 0);
          this.dom.hudSubReadout.textContent = this.level.modifier
            ? `${timerStr} · ${this.level.modifier} · ${this.save.credits} SC`
            : `${timerStr} · ${this.sweepRun.dailyCodename || 'DAILY'} · ${this.save.credits} SC`;
        } else {
          this.dom.hudSubReadout.textContent = this.level.modifier
            ? `${this.level.modifier} · ${this.save.credits} SC`
            : `${this.save.credits} SC`;
        }
        this.dom.hudSplitDelta.textContent = '';
      } else {
        this.dom.hudModeReadout.textContent = formatTime(this.srTimer);
        this.dom.hudModeReadout.style.color = '#e5e7eb';
        const rem = this.level.enemies.filter((e) => e.alive).length;
        this.dom.hudSubReadout.textContent = `${this.speedrunDivision.toUpperCase()} · ${10 - rem}/10 HOSTILES · [SPACE] RESTART`;
        if (this.srLastSplitDelta != null) {
          const sign = this.srLastSplitDelta <= 0 ? '' : '+';
          this.dom.hudSplitDelta.textContent = `SPLIT ${sign}${this.srLastSplitDelta.toFixed(2)}s`;
          this.dom.hudSplitDelta.className =
            'hud-split-delta tabular ' + (this.srLastSplitDelta <= 0 ? 'ahead' : 'behind');
        } else {
          this.dom.hudSplitDelta.textContent = '';
        }
      }

      // Bottom-right Minimal HUD elements
      this.dom.hudWeaponTag.textContent = p.reloading
        ? `${ws.name} · ${p.reloadIsDry ? 'DRY RELOAD' : 'TAC RELOAD'}`
        : p.ammo > ws.magSize
        ? `${ws.name} · +1`
        : ws.name;
      this.dom.hudAmmoCur.textContent = p.ammo > ws.magSize ? `${ws.magSize}+1` : String(p.ammo);
      this.dom.hudAmmoCur.className =
        'hud-ammo-cur' + (p.ammo === 0 ? ' empty' : SC.Armory.isLowAmmoThreshold(p.ammo, ws.magSize) ? ' low' : '');
      this.dom.hudAmmoRes.textContent = `/ ${p.reserve}`;

      const hpPct = clamp((p.hp / p.maxHp) * 100, 0, 100);
      const ghostPct = clamp((p.hpGhost / p.maxHp) * 100, 0, 100);
      this.dom.hudHpLabel.textContent = `HP ${Math.round(p.hp)}`;
      this.dom.hudHpFill.style.width = hpPct + '%';
      this.dom.hudHpFill.className = 'hud-hp-fill' + (hpPct < 35 ? ' crit' : '');
      this.dom.hudHpGhost.style.width = ghostPct + '%';

      this.dom.hudLightLabel.textContent = p.flashlightOn ? '[G] LIGHT ON' : '[G] LIGHT OFF';
      this.dom.hudCapFill.style.width = Math.round((p.flashlightOn ? p.capacitor : 0) * 100) + '%';

      // Stairwell landing quick action bar
      this.dom.hudLandingBar.classList.toggle(
        'hidden',
        !(this.mode === 'sweep' && this._isPlayerOnUnlockedLanding())
      );
    }

    /* ======================================================================
       EXACT 6-PASS RENDERING PIPELINE (PER FRAME)
       ====================================================================== */
    _renderGameplay(dt) {
      const ctx = this.ctx;
      const wctx = this.lighting.worldCtx;
      const p = this.player;
      const ws = this.weaponStats;
      if (!p || !this.level || !wctx) return;

      // PASS 1: World Base Clear — Hardcore Pitch Black Void (#050608)
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#050608';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      // Compute wall- & closed-door-clamped (leaned) muzzle origin so light never pokes through doors/walls
      const opaqueSegments = SC.Lighting.collectOpaqueSegments(this.level);
      const origin = this._computePlayerMuzzleOrigin(opaqueSegments);
      const sprinting =
        (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
        (this.keys.has('KeyW') || this.keys.has('KeyS') || this.keys.has('KeyA') || this.keys.has('KeyD') ||
          this.keys.has('ArrowUp') || this.keys.has('ArrowDown') || this.keys.has('ArrowLeft') || this.keys.has('ArrowRight'));

      const effHalfFov = ws.coneHalfAngle * (sprinting ? 0.78 : 1.0);
      const effRange = ws.coneRange * (sprinting ? 0.72 : 1.0);
      const conePoly = p.flashlightOn
        ? SC.Lighting.computeConePolygon(origin.muzzleX, origin.muzzleY, p.angle, effHalfFov, effRange, opaqueSegments)
        : null;

      // Room bounce cover props & open doorway drop-off references
      const roomCoverProps = p.insideRoom
        ? this.level.props.filter((pr) => pr.sectorId === p.insideRoom.id && pr.solid)
        : [];
      const openRoomDoors = p.insideRoom
        ? this.level.doors.filter(
            (d) =>
              (d.sectorA === p.insideRoom.id || d.sectorB === p.insideRoom.id) &&
              (d.openProgress > 0.35 || d.breached)
          )
        : [];

      const activeFlashes = this.flashes.map((f) => ({
        x: f.x,
        y: f.y,
        radius: f.radius,
        alpha: f.alpha * (f.life / f.maxLife),
        poly: f.poly,
      }));

      const selfHaloRadius = p.flashlightOn ? 46 : 26;
      const selfHaloPoly = SC.Lighting.computeOmniPolygon(p.x, p.y, selfHaloRadius, opaqueSegments);

      // Compute live raycasted flashlight cones for deeper-floor Flashlight Patrols ("sweeper")
      // Only include & clip cones visible through open doors / player line-of-sight (invisible behind closed doors/walls)
      const enemyCones = [];
      if (SC.Tactics) {
        for (const e of this.level.enemies) {
          if (e.alive && e.archetype === 'sweeper' && e.state !== 'STUNNED') {
            const cone = SC.Tactics.computeSweeperCone(e, opaqueSegments);
            if (cone && SC.Tactics.isEnemyConeVisible(origin.torsoX, origin.torsoY, cone, opaqueSegments)) {
              enemyCones.push(cone);
            }
          }
        }
      }
      const playerLosPoly = enemyCones.length
        ? SC.Lighting.computeVisibilityPolygon(origin.torsoX, origin.torsoY, 760, opaqueSegments)
        : null;

      const lightState = {
        bodyX: p.x,
        bodyY: p.y,
        eyeX: origin.torsoX,
        eyeY: origin.torsoY,
        muzzleX: origin.muzzleX,
        muzzleY: origin.muzzleY,
        aimAngle: p.angle,
        coneRange: effRange,
        conePoly,
        selfHaloPoly,
        selfHaloRadius,
        playerLosPoly,
        flashlightOn: p.flashlightOn,
        capacitorPower: p.capacitor,
        insideRoom: p.insideRoom,
        bounceAlpha: p.bounceAlpha,
        roomCoverProps,
        openRoomDoors,
        flashes: activeFlashes,
        // Flashlight Patrol cones telegraph patrol movement in the dark ONLY through open doors / clear LOS
        enemyCones,
        clearedSectors: [],
        spottedHostages: [],
      };

      // Mark hostages permanently once lit by direct flash for the first time
      SC.Lighting.markSpottedHostages(this.level.civilians, lightState);
      // Track brief distance-scaled dim enemy persistence after leaving direct light
      SC.Lighting.updateEnemyLightLinger(this.level.enemies, lightState, opaqueSegments, dt || 0);

      // Populate confirmed cleared rooms & spotted hostage soft floor lights
      lightState.clearedSectors = this.level.sectors
        .filter((s) => {
          if (s.archetype === 'STAIRWELL' && !this.level.stairwellUnlocked) return false;
          return s.cleared || (s.clearLightAlpha || 0) > 0.004;
        })
        .map((s) => ({
          x: s.x,
          y: s.y,
          w: s.w,
          h: s.h,
          clearLightAlpha: s.clearLightAlpha != null ? s.clearLightAlpha : s.cleared ? 0.56 : 0,
        }));
      lightState.spottedHostages = this.level.civilians.filter((c) => c.alive && c.spotted);

      // Build environment mask (cleared rooms + spotted hostage glow + bounce + cone + flashes + self-halo + sweeper beams)
      // and strict direct-flash entity mask (cone + flashes + self-halo ONLY)
      this.lighting.renderMask(this.dpr, this.camera, lightState);
      this.lighting.renderDirectFlashMask(this.dpr, this.camera, lightState);

      const ROOM_AMBIENT_ALPHA = 0.16;

      // PASS 2A: Room Architecture onto offscreen worldCanvas (NO enemies/civilians)
      wctx.setTransform(1, 0, 0, 1, 0, 0);
      wctx.clearRect(0, 0, this.lighting.width, this.lighting.height);
      wctx.save();
      wctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.camera.applyTransform(wctx);

      // 2.1 Procedural Floor Textures per sector
      for (const sec of this.level.sectors) {
        wctx.fillStyle = SC.Textures.getFloorPattern(sec.archetype);
        wctx.fillRect(sec.x, sec.y, sec.w, sec.h);
      }

      // 2.2 Persistent Floor Decals & Fallen Corpses
      SC.Textures.drawDecals(wctx, this.decals);
      for (const corpse of this.corpses) {
        drawCorpse(wctx, corpse);
      }

      // 2.3 Soft 6-10px AO Drop Shadows along wall bases
      drawWallAO(wctx, this.level.walls);

      // 2.4 Room Storytelling Props
      drawProps(wctx, this.level, this.elapsedTime);

      // 2.5 Hinged Doors
      drawDoors(wctx, this.level.doors);

      // Blit very dimly visible room layout onto main canvas (enemies & civilians strictly excluded)
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = ROOM_AMBIENT_ALPHA;
      ctx.drawImage(this.lighting.worldCanvas, 0, 0);
      ctx.restore();

      // PASS 2B: Add Player Operator & Composite Illuminated Room + Player via full environment mask
      const barrelTuck = Math.min(11, Math.max(0, ws.muzzleLen - origin.effectiveMuzzleLen));
      drawTacticalOperator(wctx, {
        x: p.x,
        y: p.y,
        angle: p.angle,
        leanOffsetX: origin.leanOffsetX,
        leanOffsetY: origin.leanOffsetY,
        stridePhase: p.stridePhase,
        recoilOffset: p.recoilOffset + barrelTuck,
        weaponId: ws.weaponId,
        loadout: ws.loadout,
        isPlayer: true,
        torsoColor: '#434f3f',
        helmetColor: '#282e35',
        accentColor: '#313a2e',
      });
      wctx.restore();

      this.lighting.compositeToMain(ctx);

      // PASS 3A: Strictly Direct-Flash Entities (Enemies & Unspotted Civilians — invisible unless lit by flash)
      wctx.setTransform(1, 0, 0, 1, 0, 0);
      wctx.clearRect(0, 0, this.lighting.width, this.lighting.height);
      wctx.save();
      wctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.camera.applyTransform(wctx);

      for (const c of this.level.civilians) {
        if (!c.alive || c.spotted) continue;
        drawCivilian(wctx, c, this.elapsedTime);
      }

      for (const e of this.level.enemies) {
        if (!e.alive && e.koTimer <= 0) continue;
        wctx.save();
        if (!e.alive) wctx.globalAlpha = clamp(e.koTimer / 0.4, 0, 1) * 0.7;
        drawTacticalOperator(wctx, {
          x: e.x,
          y: e.y,
          angle: e.angle,
          stridePhase: e.isRoamer || e.state === 'FLANK' ? this.elapsedTime * 7 : 0,
          weaponId: e.weapon,
          isPlayer: false,
          torsoColor: e.heavy ? '#1d2126' : e.armor > 0 ? '#2e3339' : '#232629',
          helmetColor: e.heavy ? '#16191d' : '#282c31',
          accentColor: e.accent,
          heavy: e.heavy,
          hitFlash: e.hitFlash,
          stunSway: e.state === 'STUNNED' ? Math.sin(this.elapsedTime * 16) * 0.45 : 0,
          telegraph: e.state === 'TELEGRAPH' ? e.telegraphTimer : 0,
          awareness: e.awareness || 0,
          archetype: e.archetype,
          holdingHostage: !!e.holdingHostage,
        });
        wctx.restore();
      }
      wctx.restore();

      this.lighting.compositeToMain(ctx, this.lighting.entityMaskCanvas);

      // PASS 3A1: Brief Dim Enemy Afterglow (after leaving direct light; <=0.30s, hidden behind walls/doors, much dimmer than hostages)
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.camera.applyTransform(ctx);
      for (const e of this.level.enemies) {
        const lingerAlpha = SC.Lighting.computeEnemyLingerAlpha(e);
        if (lingerAlpha <= 0.004) continue;
        ctx.globalAlpha = lingerAlpha;
        drawTacticalOperator(ctx, {
          x: e.x,
          y: e.y,
          angle: e.angle,
          stridePhase: e.isRoamer || e.state === 'FLANK' ? this.elapsedTime * 7 : 0,
          weaponId: e.weapon,
          isPlayer: false,
          torsoColor: e.heavy ? '#1d2126' : e.armor > 0 ? '#2e3339' : '#232629',
          helmetColor: e.heavy ? '#16191d' : '#282c31',
          accentColor: e.accent,
          heavy: e.heavy,
          hitFlash: 0,
          stunSway: e.state === 'STUNNED' ? Math.sin(this.elapsedTime * 16) * 0.45 : 0,
          telegraph: 0,
          awareness: 0,
          archetype: e.archetype,
          holdingHostage: !!e.holdingHostage,
        });
      }
      ctx.restore();

      // PASS 3A2: Spotted Hostages stay slightly lighted even outside direct flashlight cone
      if (lightState.spottedHostages.length) {
        ctx.save();
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        this.camera.applyTransform(ctx);
        for (const c of lightState.spottedHostages) {
          const directLit = SC.Lighting.isPointLitByDirectFlash(c.x, c.y, lightState);
          ctx.globalAlpha = directLit ? 1.0 : 0.64;
          drawCivilian(ctx, c, this.elapsedTime);
        }
        ctx.restore();
      }

      // PASS 3B: 2.5D Extruded Walls (subtle dim ambient + lit cap) & Volumetric Cone Atmosphere above entities
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.camera.applyTransform(ctx);
      ctx.globalAlpha = ROOM_AMBIENT_ALPHA;
      drawWalls25D(ctx, this.level.walls);
      ctx.restore();

      wctx.setTransform(1, 0, 0, 1, 0, 0);
      wctx.clearRect(0, 0, this.lighting.width, this.lighting.height);
      wctx.save();
      wctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.camera.applyTransform(wctx);
      drawWalls25D(wctx, this.level.walls);
      this.lighting.drawConeAtmosphere(wctx, lightState);
      wctx.restore();

      this.lighting.compositeToMain(ctx);

      // PASS 4: Additive World FX (Above Mask, Below UI)
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.camera.applyTransform(ctx);

      // Speedrun PB Ghost Replay (faint pale-cyan translucent flashlight cone; never lights hidden geometry)
      if (this.mode === 'speedrun' && this.ghostEnabled && this.srStarted) {
        this._drawSpeedrunGhost(ctx);
      }

      // Subtle expanding acoustic noise pulse rings (shows gunshot/breach hearing radius)
      for (const nr of this.noiseRings) {
        const progress = 1 - clamp(nr.life / nr.maxLife, 0, 1);
        const curR = 14 + (nr.maxRadius - 14) * (1 - Math.pow(1 - progress, 2.2));
        const alpha = (1 - progress) * (nr.isGunshot ? 0.24 : 0.14);
        ctx.save();
        ctx.strokeStyle = nr.isGunshot ? `rgba(235, 188, 108, ${alpha})` : `rgba(180, 194, 208, ${alpha})`;
        ctx.lineWidth = nr.isGunshot ? 1.25 : 0.9;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.arc(nr.x, nr.y, curR, 0, TWO_PI);
        ctx.stroke();
        ctx.restore();
      }

      // Diegetic Green / IR Laser Beam & Dot (strictly clipped to walls/enemies, no room bounce)
      if (ws.laserColor) {
        this._drawPlayerLaser(ctx, origin.muzzleX, origin.muzzleY, p.angle, effRange, opaqueSegments, ws.laserColor);
      }

      // Bright Orange-White Muzzle Flash cores
      for (const f of this.flashes) {
        const t = f.life / f.maxLife;
        const r = 18 * t + 6;
        const g = ctx.createRadialGradient(f.x, f.y, 1, f.x, f.y, r);
        g.addColorStop(0, `rgba(255, 250, 224, ${0.95 * t})`);
        g.addColorStop(0.45, `rgba(255, 174, 66, ${0.75 * t})`);
        g.addColorStop(1, 'rgba(255, 174, 66, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(f.x, f.y, r, 0, TWO_PI);
        ctx.fill();
      }

      // Fast Bullet Tracer Streaks
      for (const tr of this.tracers) {
        const a = clamp(tr.life / 0.065, 0, 1);
        ctx.strokeStyle = tr.isEnemy ? `rgba(255, 138, 92, ${a * 0.9})` : `rgba(255, 242, 198, ${a * 0.92})`;
        ctx.lineWidth = tr.isEnemy ? 1.5 : 1.35;
        ctx.beginPath();
        ctx.moveTo(tr.x1, tr.y1);
        ctx.lineTo(tr.x2, tr.y2);
        ctx.stroke();
      }

      // Plaster Dust Puffs & Wood Splinter Particles
      for (const pt of this.particles) {
        ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, TWO_PI);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // PASS 5: World Context Prompts & Diegetic Mag Check Readout
      this._drawWorldContextPrompt(ctx);
      this._drawDiegeticMagCheck(ctx);

      ctx.restore();

      // PASS 6: Screen-Space Reticle / Diegetic Arc & Subtle Vignette
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._drawVignette(ctx);
      if (this.state === 'playing' && !this.activeModal) {
        this._drawReticle(ctx);
      }
      ctx.restore();
    }

    _drawPlayerLaser(ctx, ox, oy, angle, maxRange, opaqueSegments, color) {
      const hit = SC.Lighting.castRay(ox, oy, angle, maxRange, opaqueSegments);
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      let bestT = hit.dist;

      for (const e of this.level.enemies) {
        if (!e.alive) continue;
        const t = rayCircleIntersect(ox, oy, dx, dy, e.x, e.y, e.heavy ? 16 : 13, bestT);
        if (t !== null && t < bestT) bestT = t;
      }

      const lx = ox + dx * bestT;
      const ly = oy + dy * bestT;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(lx, ly);
      ctx.stroke();

      ctx.globalAlpha = 0.92;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(lx, ly, 2.3, 0, TWO_PI);
      ctx.fill();
      ctx.restore();
    }

    _drawSpeedrunGhost(ctx) {
      const ghost = this.save.speedrun[this.speedrunDivision].ghost;
      if (!ghost || ghost.length < 2) return;
      const t = this.srTimer;
      if (t > ghost[ghost.length - 1].t + 0.5) return;

      let idx = 0;
      while (idx < ghost.length - 2 && ghost[idx + 1].t < t) idx++;
      const a = ghost[idx];
      const b = ghost[idx + 1];
      const frac = clamp((t - a.t) / Math.max(0.001, b.t - a.t), 0, 1);
      const gx = lerp(a.x, b.x, frac);
      const gy = lerp(a.y, b.y, frac);
      const ga = lerpAngle(a.angle, b.angle, frac);

      // Faint pale-cyan translucent flashlight cone silhouette racing through the dark
      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(ga);
      const grad = ctx.createRadialGradient(8, 0, 4, 8, 0, 170);
      grad.addColorStop(0, 'rgba(130, 224, 240, 0.22)');
      grad.addColorStop(0.7, 'rgba(130, 224, 240, 0.08)');
      grad.addColorStop(1, 'rgba(130, 224, 240, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 170, -0.36, 0.36);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(140, 232, 245, 0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, TWO_PI);
      ctx.stroke();
      ctx.restore();
    }

    _drawWorldContextPrompt(ctx) {
      const inter = this._findNearestInteractable();
      if (!inter) return;
      let label = '';
      if (inter.type === 'door') {
        return;
      } else if (inter.type === 'crate') {
        label = '[F] RESTOCK AMMO / MED';
      } else if (inter.type === 'workbench') {
        label = '[F] WORKBENCH TERMINAL';
      }

      if (!label) return;
      ctx.save();
      ctx.font = '600 10px ui-monospace, Consolas, monospace';
      const w = ctx.measureText(label).width + 14;
      const px = inter.x - w * 0.5;
      const py = inter.y - 26;
      ctx.fillStyle = 'rgba(10, 12, 15, 0.88)';
      ctx.fillRect(px, py - 11, w, 17);
      ctx.strokeStyle = '#46505a';
      ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py - 10.5, w - 1, 16);
      ctx.fillStyle = '#e5e7eb';
      ctx.textAlign = 'center';
      ctx.fillText(label, inter.x, py + 1);
      ctx.restore();
    }

    _drawVignette(ctx) {
      const cx = this.viewW * 0.5;
      const cy = this.viewH * 0.5;
      const outer = Math.hypot(cx, cy);
      const vg = ctx.createRadialGradient(cx, cy, outer * 0.45, cx, cy, outer);
      vg.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vg.addColorStop(1, 'rgba(0, 0, 0, 0.52)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, this.viewW, this.viewH);

      // Low-HP peripheral crimson pulse (<35% HP)
      if (this.player && this.player.hp / this.player.maxHp < 0.35) {
        const urgency = 1 - this.player.hp / (this.player.maxHp * 0.35);
        const pulse = 0.22 + (0.14 + urgency * 0.2) * (0.5 + 0.5 * Math.sin(this.elapsedTime * 6));
        const hg = ctx.createRadialGradient(cx, cy, outer * 0.38, cx, cy, outer);
        hg.addColorStop(0, 'rgba(140, 20, 20, 0)');
        hg.addColorStop(1, `rgba(145, 22, 22, ${pulse})`);
        ctx.fillStyle = hg;
        ctx.fillRect(0, 0, this.viewW, this.viewH);
      }
    }

    _drawDiegeticMagCheck(ctx) {
      const p = this.player;
      const ws = this.weaponStats;
      if (!p || !ws || p.magCheckDisplayTimer <= 0 || p.reloading) return;

      const info = SC.Armory.describeMagWeight(p.ammo, ws.magSize);
      const alpha = clamp(p.magCheckDisplayTimer / 0.45, 0, 1);
      const reserveMags = Math.ceil(p.reserve / Math.max(1, ws.magSize));
      const toneColor =
        info.tone === 'empty'
          ? '#d93838'
          : info.tone === 'low'
          ? '#d97706'
          : info.tone === 'mid'
          ? '#c9a24b'
          : '#8a9a6b';

      ctx.save();
      ctx.globalAlpha = alpha;
      const anchorX = p.x;
      const anchorY = p.y - 29;

      // Segmented magazine weight bar (5 bars + optional bright +1 chamber pip)
      const segW = 8;
      const segGap = 2;
      const totalBarW = 5 * segW + 4 * segGap + (info.chamberedPlusOne ? 7 : 0);
      const startX = anchorX - totalBarW * 0.5;
      const barY = anchorY - 5;

      for (let i = 0; i < 5; i++) {
        const bx = startX + i * (segW + segGap);
        ctx.fillStyle = i < info.bars ? toneColor : 'rgba(229, 231, 235, 0.14)';
        ctx.fillRect(bx, barY, segW, 3.5);
      }
      if (info.chamberedPlusOne) {
        const px = startX + 5 * (segW + segGap) + 1;
        ctx.fillStyle = '#f5c451';
        ctx.fillRect(px, barY - 0.5, 4.5, 4.5);
      }

      // Crisp diegetic weight & reserve magazine text
      ctx.font = '700 8.5px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(10, 12, 15, 0.72)';
      const lineText = `${info.label} · ${reserveMags}M`;
      const tw = ctx.measureText(lineText).width + 10;
      ctx.fillRect(anchorX - tw * 0.5, anchorY - 19, tw, 12);
      ctx.fillStyle = info.tone === 'empty' ? '#ef4444' : info.chamberedPlusOne ? '#f5c451' : '#e5e7eb';
      ctx.fillText(lineText, anchorX, anchorY - 10);
      ctx.restore();
    }

    _drawReticle(ctx) {
      const mx = this.mouseScreen.x;
      const my = this.mouseScreen.y;
      const style = this.save.settings.crosshair;
      const diegetic = this.save.settings.hudMode === 'diegetic';

      // Diegetic whisper-thin curved mag & HP arc around cursor
      if (diegetic && this.player && this.weaponStats) {
        const ammoFrac = Math.min(1, this.player.ammo / this.weaponStats.magSize);
        const hpFrac = this.player.hp / this.player.maxHp;
        ctx.save();
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(229, 231, 235, 0.16)';
        ctx.beginPath();
        ctx.arc(mx, my, 18, -Math.PI * 0.35, Math.PI * 0.35);
        ctx.stroke();

        ctx.strokeStyle = this.player.ammo === 0 ? '#d93838' : ammoFrac <= 0.25 ? '#c9a24b' : '#e5e7eb';
        ctx.beginPath();
        ctx.arc(mx, my, 18, -Math.PI * 0.35, -Math.PI * 0.35 + Math.PI * 0.7 * ammoFrac);
        ctx.stroke();

        // Subtle gold +1 chambered pip above the diegetic ammo arc
        if (this.player.ammo > this.weaponStats.magSize) {
          ctx.fillStyle = '#f5c451';
          ctx.beginPath();
          ctx.arc(mx + Math.cos(-Math.PI * 0.42) * 18, my + Math.sin(-Math.PI * 0.42) * 18, 2.2, 0, TWO_PI);
          ctx.fill();
        }

        ctx.strokeStyle = hpFrac < 0.35 ? '#d93838' : '#8a9a6b';
        ctx.beginPath();
        ctx.arc(mx, my, 18, Math.PI * 0.65, Math.PI * 0.65 + Math.PI * 0.7 * hpFrac);
        ctx.stroke();
        ctx.restore();
      }

      // Reload ring around reticle (distinguishes faster Tactical vs slower Dry Bolt-Rack reload)
      if (this.player && this.player.reloading) {
        const prog = 1 - this.player.reloadTimer / Math.max(0.01, this.player.reloadTotal);
        const isDry = !!this.player.reloadIsDry;
        const racking = isDry && prog >= 0.72;
        ctx.save();
        ctx.strokeStyle = isDry ? (racking ? '#ef4444' : '#d97706') : '#c9a24b';
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.arc(mx, my, 12, -Math.PI * 0.5, -Math.PI * 0.5 + TWO_PI * prog);
        ctx.stroke();

        ctx.font = '700 8px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = isDry ? '#f59e0b' : '#e5e7eb';
        ctx.fillText(isDry ? (racking ? 'RACK' : 'DRY') : 'TAC', mx, my + 24);
        ctx.restore();
      }

      // Hitmarker flash
      if (this.hitMarkerTimer > 0) {
        const col =
          this.hitMarkerKind === 'headshot' ? '#d93838' : this.hitMarkerKind === 'armor' ? '#c9a24b' : '#e5e7eb';
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.6;
        const s = 4;
        const e = 9;
        ctx.beginPath();
        ctx.moveTo(mx - e, my - e); ctx.lineTo(mx - s, my - s);
        ctx.moveTo(mx + e, my - e); ctx.lineTo(mx + s, my - s);
        ctx.moveTo(mx - e, my + e); ctx.lineTo(mx - s, my + s);
        ctx.moveTo(mx + e, my + e); ctx.lineTo(mx + s, my + s);
        ctx.stroke();
      }

      if (style === 'none') return;
      ctx.strokeStyle = 'rgba(235, 240, 244, 0.82)';
      ctx.fillStyle = 'rgba(235, 240, 244, 0.9)';
      if (style === 'dot') {
        ctx.beginPath();
        ctx.arc(mx, my, 2, 0, TWO_PI);
        ctx.fill();
      } else {
        const gap = 4 + (this.player ? this.player.recoilOffset * 1.1 : 0);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(mx - gap - 5, my); ctx.lineTo(mx - gap, my);
        ctx.moveTo(mx + gap, my); ctx.lineTo(mx + gap + 5, my);
        ctx.moveTo(mx, my - gap - 5); ctx.lineTo(mx, my - gap);
        ctx.moveTo(mx, my + gap); ctx.lineTo(mx, my + gap + 5);
        ctx.stroke();
      }
    }

    /* ======================================================================
       LIVE TITLE SCREEN BACKDROP (BREATHING OPERATOR SWEEPING DOORWAY)
       ====================================================================== */
    _renderTitleBackdrop(dt) {
      this.titleTime += dt;
      const ctx = this.ctx;
      const wctx = this.lighting.worldCtx;
      const ts = this.titleScene;
      if (!ts || !wctx) return;

      this.lighting.updateMotes(dt, 760, 420);

      // Position camera so the operator & sweeping concrete doorway anchor the right 60% of the viewport
      const cam = {
        x: 335,
        y: 200,
        zoom: clamp(Math.min(this.viewW / 860, this.viewH / 460), 1.0, 1.8),
        applyTransform: (c) => {
          c.translate(this.viewW * 0.56, this.viewH * 0.5);
          c.scale(cam.zoom, cam.zoom);
          c.translate(-cam.x, -cam.y);
        },
      };

      const op = ts.operator;
      const sweepAng = Math.sin(this.titleTime * 0.55) * 0.42;
      const breathe = Math.sin(this.titleTime * 1.9) * 0.9;
      const muzzleX = op.x + Math.cos(sweepAng) * 20;
      const muzzleY = op.y + Math.sin(sweepAng) * 20;

      const opaque = SC.Lighting.collectOpaqueSegments(ts);
      const conePoly = SC.Lighting.computeConePolygon(muzzleX, muzzleY, sweepAng, 0.48, 430, opaque);

      const lightState = {
        bodyX: op.x,
        bodyY: op.y,
        muzzleX,
        muzzleY,
        aimAngle: sweepAng,
        coneRange: 410,
        conePoly,
        flashlightOn: true,
        capacitorPower: 1,
        insideRoom: null,
        bounceAlpha: 0,
        flashes: [],
        enemyCones: [],
      };

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#050608';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      this.lighting.renderMask(this.dpr, cam, lightState);

      wctx.setTransform(1, 0, 0, 1, 0, 0);
      wctx.clearRect(0, 0, this.lighting.width, this.lighting.height);
      wctx.save();
      wctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      cam.applyTransform(wctx);

      for (const sec of ts.sectors) {
        wctx.fillStyle = SC.Textures.getFloorPattern(sec.archetype);
        wctx.fillRect(sec.x, sec.y, sec.w, sec.h);
      }
      drawWallAO(wctx, ts.walls);
      drawProps(wctx, ts, this.titleTime);

      const eqW = this.save.equippedWeapon || 'mp9s';
      drawTacticalOperator(wctx, {
        x: op.x,
        y: op.y,
        angle: sweepAng,
        recoilOffset: breathe * 0.45,
        weaponId: eqW,
        loadout: this.save.weaponLoadouts[eqW],
        isPlayer: true,
        torsoColor: '#434f3f',
        helmetColor: '#282e35',
      });

      drawWalls25D(wctx, ts.walls);
      this.lighting.drawConeAtmosphere(wctx, lightState);
      wctx.restore();

      this.lighting.compositeToMain(ctx);
    }

    /* ======================================================================
       MAIN REQUESTANIMATIONFRAME LOOP
       ====================================================================== */
    _loop(ts) {
      const rawDt = (ts - this._lastFrameTs) / 1000;
      this._lastFrameTs = ts;
      const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);

      if (this.activeModal === 'workbench') {
        this._renderWorkbenchPreview(dt);
      } else if (this.state === 'gameover' && this.activeModal === null && this.aarReplay && this.aarReplay.playing) {
        this.aarReplay.t = Math.min(1, this.aarReplay.t + dt / 5.5);
        if (this.aarReplay.t >= 1) {
          this.aarReplay.playing = false;
          this._syncAarPlayButton();
        }
        this._renderDebriefBlueprint();
      } else if (this.activeModal !== null || this.state === 'paused' || this.state === 'gameover') {
        // Keep background canvas static while modal overlay is open so CPU stays idle and responsive
      } else if (this.state === 'title') {
        this._renderTitleBackdrop(dt);
      } else if (this.state === 'playing') {
        this._updatePlaying(dt);
        this._renderGameplay(dt);
      } else if (this.state === 'killcam') {
        this._updateKillCam(dt);
        this._renderKillCam();
      } else if (this.state === 'transition') {
        this._updateStairwellTransition(dt);
        this._renderGameplay(dt);
      }

      requestAnimationFrame((nextTs) => this._loop(nextTs));
    }
  }

  // Boot cleanly on DOM ready
  if (typeof document !== 'undefined') {
    const boot = function () {
      if (!SC.Game) {
        SC.Game = new SectorClearGame();
      }
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
