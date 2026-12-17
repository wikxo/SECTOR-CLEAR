/* ==========================================================================
   SECTOR CLEAR — textures.js
   Procedural 64x64 tileable CanvasPattern generators & persistent floor decals
   ========================================================================== */
(function (root) {
  'use strict';

  const SC = (root.SectorClear = root.SectorClear || {});

  function createRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function makeOffscreen(size) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return c;
  }

  function buildConcreteCanvas() {
    const size = 64;
    const c = makeOffscreen(size);
    const ctx = c.getContext('2d');
    const rng = createRng(104729);

    ctx.fillStyle = '#3c4146';
    ctx.fillRect(0, 0, size, size);

    // Mottled value noise blocks
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const v = rng();
        if (v < 0.25) {
          ctx.fillStyle = 'rgba(20, 23, 27, 0.14)';
          ctx.fillRect(x, y, 2, 2);
        } else if (v > 0.78) {
          ctx.fillStyle = 'rgba(130, 138, 146, 0.10)';
          ctx.fillRect(x, y, 2, 2);
        }
      }
    }

    // Subtle scuff blotches
    for (let i = 0; i < 6; i++) {
      const sx = rng() * size;
      const sy = rng() * size;
      const r = 4 + rng() * 9;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
      g.addColorStop(0, 'rgba(26, 29, 33, 0.16)');
      g.addColorStop(1, 'rgba(26, 29, 33, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Tiny pit specks
    for (let i = 0; i < 42; i++) {
      const px = Math.floor(rng() * size);
      const py = Math.floor(rng() * size);
      ctx.fillStyle = rng() > 0.4 ? 'rgba(16, 18, 21, 0.35)' : 'rgba(150, 158, 165, 0.2)';
      ctx.fillRect(px, py, 1, 1);
    }

    // Faint hairline fracture
    ctx.strokeStyle = 'rgba(22, 25, 29, 0.32)';
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    let cx = 8 + rng() * 14;
    let cy = 6 + rng() * 12;
    ctx.moveTo(cx, cy);
    for (let seg = 0; seg < 6; seg++) {
      cx += 4 + rng() * 7;
      cy += (rng() - 0.35) * 9;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();

    // Subtle expansion seam along one edge
    ctx.strokeStyle = 'rgba(24, 27, 31, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 0.5);
    ctx.lineTo(size, 0.5);
    ctx.stroke();

    return c;
  }

  function buildCarpetCanvas() {
    const size = 64;
    const c = makeOffscreen(size);
    const ctx = c.getContext('2d');
    const rng = createRng(224737);

    ctx.fillStyle = '#32353d';
    ctx.fillRect(0, 0, size, size);

    // Subtle woven crosshatch fibers
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const checker = ((x >> 1) + (y >> 1)) & 1;
        const jitter = (rng() - 0.5) * 0.08;
        if (checker) {
          ctx.fillStyle = `rgba(74, 79, 92, ${0.18 + jitter})`;
        } else {
          ctx.fillStyle = `rgba(22, 24, 30, ${0.18 + jitter})`;
        }
        ctx.fillRect(x, y, 2, 1);
      }
    }

    // Vertical subtle weave thread lines
    ctx.fillStyle = 'rgba(18, 20, 26, 0.12)';
    for (let x = 0; x < size; x += 4) {
      ctx.fillRect(x, 0, 1, size);
    }

    // Slight uneven wear spots
    for (let i = 0; i < 5; i++) {
      const wx = rng() * size;
      const wy = rng() * size;
      const wr = 6 + rng() * 12;
      const g = ctx.createRadialGradient(wx, wy, 0, wx, wy, wr);
      g.addColorStop(0, i % 2 === 0 ? 'rgba(66, 70, 80, 0.14)' : 'rgba(20, 22, 28, 0.16)');
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(wx, wy, wr, 0, Math.PI * 2);
      ctx.fill();
    }

    return c;
  }

  function buildTileCanvas() {
    const size = 64;
    const c = makeOffscreen(size);
    const ctx = c.getContext('2d');
    const rng = createRng(350377);

    // Base linoleum / institutional tile
    ctx.fillStyle = '#4b4f4c';
    ctx.fillRect(0, 0, size, size);

    // Slight per-tile tonal variation (2x2 tiles in 64x64)
    const tile = 32;
    for (let ty = 0; ty < 2; ty++) {
      for (let tx = 0; tx < 2; tx++) {
        const delta = (rng() - 0.5) * 10;
        const r = Math.round(75 + delta);
        const g = Math.round(79 + delta);
        const b = Math.round(76 + delta);
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        ctx.fillRect(tx * tile + 1, ty * tile + 1, tile - 2, tile - 2);
      }
    }

    // Fine speckle / linoleum flecks
    for (let i = 0; i < 65; i++) {
      const px = Math.floor(rng() * size);
      const py = Math.floor(rng() * size);
      ctx.fillStyle = rng() > 0.5 ? 'rgba(130, 136, 132, 0.14)' : 'rgba(30, 34, 32, 0.18)';
      ctx.fillRect(px, py, 1, 1);
    }

    // Scuffed darker grout lines
    ctx.strokeStyle = 'rgba(25, 28, 27, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 0.5);
    ctx.lineTo(size, 0.5);
    ctx.moveTo(0, 32.5);
    ctx.lineTo(size, 32.5);
    ctx.moveTo(0.5, 0);
    ctx.lineTo(0.5, size);
    ctx.moveTo(32.5, 0);
    ctx.lineTo(32.5, size);
    ctx.stroke();

    // Subtle boot scuff arc
    ctx.strokeStyle = 'rgba(24, 26, 25, 0.18)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(22, 46, 8, 0.2, 1.8);
    ctx.stroke();

    return c;
  }

  function buildWoodCanvas() {
    const size = 64;
    const c = makeOffscreen(size);
    const ctx = c.getContext('2d');
    const rng = createRng(479909);

    ctx.fillStyle = '#3b2f26';
    ctx.fillRect(0, 0, size, size);

    const plankH = 16;
    for (let row = 0; row < 4; row++) {
      const y = row * plankH;
      const shift = Math.round((rng() - 0.5) * 14);
      const r = Math.max(38, Math.min(82, 62 + shift));
      const g = Math.max(30, Math.min(68, 49 + Math.round(shift * 0.85)));
      const b = Math.max(24, Math.min(56, 39 + Math.round(shift * 0.7)));
      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.fillRect(0, y, size, plankH);

      // Subtle horizontal wood grain lines
      for (let l = 0; l < 5; l++) {
        const gy = y + 2 + rng() * (plankH - 4);
        ctx.strokeStyle =
          rng() > 0.5 ? 'rgba(26, 18, 12, 0.20)' : 'rgba(104, 84, 66, 0.12)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.bezierCurveTo(20, gy + (rng() - 0.5) * 1.8, 44, gy + (rng() - 0.5) * 1.8, size, gy);
        ctx.stroke();
      }

      // Vertical plank end seam staggered per row
      const seamX = ((row * 27 + 19) % 56) + 4;
      ctx.strokeStyle = 'rgba(18, 13, 9, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(seamX + 0.5, y);
      ctx.lineTo(seamX + 0.5, y + plankH);
      ctx.stroke();

      // Horizontal seam
      ctx.strokeStyle = 'rgba(16, 11, 8, 0.55)';
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(size, y + 0.5);
      ctx.stroke();
    }

    return c;
  }

  function buildHazardCanvas() {
    const size = 64;
    const c = makeOffscreen(size);
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#222427';
    ctx.fillRect(0, 0, size, size);

    ctx.fillStyle = '#9a8438';
    const stripe = 16;
    for (let x = -size; x < size * 2; x += stripe) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + stripe * 0.5, 0);
      ctx.lineTo(x + stripe * 0.5 - size, size);
      ctx.lineTo(x - size, size);
      ctx.closePath();
      ctx.fill();
    }

    // Muted grit overlay so hazard strip feels industrial, not neon
    ctx.fillStyle = 'rgba(14, 16, 19, 0.28)';
    ctx.fillRect(0, 0, size, size);

    return c;
  }

  const Textures = {
    canvases: {},
    patterns: {},
    initialized: false,

    init(ctx) {
      if (!this.initialized) {
        this.canvases.concrete = buildConcreteCanvas();
        this.canvases.carpet = buildCarpetCanvas();
        this.canvases.tile = buildTileCanvas();
        this.canvases.wood = buildWoodCanvas();
        this.canvases.hazard = buildHazardCanvas();
        this.initialized = true;
      }
      if (ctx) {
        this.patterns.concrete = ctx.createPattern(this.canvases.concrete, 'repeat');
        this.patterns.carpet = ctx.createPattern(this.canvases.carpet, 'repeat');
        this.patterns.tile = ctx.createPattern(this.canvases.tile, 'repeat');
        this.patterns.wood = ctx.createPattern(this.canvases.wood, 'repeat');
        this.patterns.hazard = ctx.createPattern(this.canvases.hazard, 'repeat');
      }
      return this.patterns;
    },

    getPatternForContext(ctx, name) {
      if (!this.initialized) this.init(ctx);
      const canvas = this.canvases[name] || this.canvases.concrete;
      return ctx.createPattern(canvas, 'repeat');
    },

    getFloorPattern(archetype) {
      switch (archetype) {
        case 'OFFICE':
          return this.patterns.carpet || '#32353d';
        case 'LOBBY':
        case 'CORRIDOR':
          return this.patterns.tile || '#4b4f4c';
        case 'BREAKROOM':
          return this.patterns.wood || '#3b2f26';
        case 'STORAGE':
        case 'STAIRWELL':
        default:
          return this.patterns.concrete || '#3c4146';
      }
    },

    // Persistent floor decal management
    createDecalSystem(maxDecals) {
      return {
        items: [],
        max: maxDecals || 280,
      };
    },

    pushDecal(system, decal) {
      if (!system) return;
      if (system.items.length >= system.max) {
        system.items.shift();
      }
      system.items.push(decal);
    },

    stampCasing(system, x, y, angle, isShell) {
      this.pushDecal(system, {
        type: isShell ? 'shell' : 'casing',
        x,
        y,
        angle,
      });
    },

    stampBulletMark(system, x, y, angle) {
      this.pushDecal(system, {
        type: 'bullet',
        x,
        y,
        angle: angle || 0,
        r: 2.2 + Math.random() * 1.4,
      });
    },

    stampWoodSplinters(system, x, y, dirAngle, count) {
      const n = count || 10;
      for (let i = 0; i < n; i++) {
        const spread = (Math.random() - 0.5) * 1.3;
        const dist = 6 + Math.random() * 34;
        this.pushDecal(system, {
          type: 'splinter',
          x: x + Math.cos(dirAngle + spread) * dist,
          y: y + Math.sin(dirAngle + spread) * dist,
          angle: dirAngle + (Math.random() - 0.5) * 2.4,
          len: 4 + Math.random() * 6,
          w: 1.2 + Math.random() * 1.1,
        });
      }
    },

    stampGlassShards(system, x, y, dirAngle, count) {
      const n = count || 12;
      for (let i = 0; i < n; i++) {
        const spread = (Math.random() - 0.5) * 1.65;
        const dist = 4 + Math.random() * 28;
        this.pushDecal(system, {
          type: 'glassShard',
          x: x + Math.cos(dirAngle + spread) * dist,
          y: y + Math.sin(dirAngle + spread) * dist,
          angle: Math.random() * Math.PI * 2,
          size: 2.2 + Math.random() * 3.4,
          alpha: 0.45 + Math.random() * 0.35,
        });
      }
    },

    stampBloodMark(system, x, y, dirAngle) {
      for (let i = 0; i < 3; i++) {
        const a = dirAngle + (Math.random() - 0.5) * 0.9;
        const d = 3 + Math.random() * 12;
        this.pushDecal(system, {
          type: 'scuff',
          x: x + Math.cos(a) * d,
          y: y + Math.sin(a) * d,
          r: 2.5 + Math.random() * 4.5,
        });
      }
    },

    drawDecals(ctx, system) {
      if (!system || !system.items.length) return;
      for (let i = 0; i < system.items.length; i++) {
        const d = system.items[i];
        if (d.type === 'casing') {
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.angle);
          ctx.fillStyle = '#b49448';
          ctx.fillRect(-2.1, -0.75, 4.2, 1.5);
          ctx.fillStyle = '#d8be74';
          ctx.fillRect(-1.4, -0.5, 1.6, 0.6);
          ctx.restore();
        } else if (d.type === 'shell') {
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.angle);
          ctx.fillStyle = '#8b2e2a';
          ctx.fillRect(-2.6, -1.0, 3.8, 2.0);
          ctx.fillStyle = '#b89a52';
          ctx.fillRect(1.2, -1.0, 1.6, 2.0);
          ctx.restore();
        } else if (d.type === 'bullet') {
          ctx.fillStyle = 'rgba(20, 22, 25, 0.72)';
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(130, 136, 142, 0.35)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r + 1.2, 0, Math.PI * 2);
          ctx.stroke();
        } else if (d.type === 'splinter') {
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.angle);
          ctx.fillStyle = '#5c4632';
          ctx.fillRect(-d.len * 0.5, -d.w * 0.5, d.len, d.w);
          ctx.fillStyle = '#7e6349';
          ctx.fillRect(-d.len * 0.3, -d.w * 0.35, d.len * 0.5, d.w * 0.45);
          ctx.restore();
        } else if (d.type === 'glassShard') {
          ctx.save();
          ctx.translate(d.x, d.y);
          ctx.rotate(d.angle);
          ctx.fillStyle = `rgba(176, 224, 240, ${d.alpha})`;
          ctx.beginPath();
          ctx.moveTo(-d.size * 0.6, -d.size * 0.3);
          ctx.lineTo(d.size * 0.7, 0);
          ctx.lineTo(-d.size * 0.2, d.size * 0.55);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = `rgba(232, 248, 255, ${d.alpha * 0.7})`;
          ctx.lineWidth = 0.5;
          ctx.stroke();
          ctx.restore();
        } else if (d.type === 'scuff') {
          ctx.fillStyle = 'rgba(42, 16, 16, 0.42)';
          ctx.beginPath();
          ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
  };

  SC.Textures = Textures;
})(typeof window !== 'undefined' ? window : globalThis);
