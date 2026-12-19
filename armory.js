/* ==========================================================================
   SECTOR CLEAR — armory.js
   Weapon catalog, attachment definitions, Lv 1–5 upgrades, live stat engine,
   and versioned localStorage persistence ("sector_clear_save")
   ========================================================================== */
(function (root) {
  'use strict';

  const SC = (root.SectorClear = root.SectorClear || {});
  const SAVE_KEY = 'sector_clear_save';

  const WEAPONS = {
    mp9s: {
      id: 'mp9s',
      name: 'MP9-S',
      role: 'Compact SMG',
      cost: 0,
      auto: true,
      pellets: 1,
      damage: 52, // 2 body shots unarmored (100 HP), 1 headshot
      armorPen: 0.2,
      penPower: 1.2,
      fireRate: 11.5, // rounds/sec
      magSize: 25,
      reserveMags: 5,
      tacReload: 1.15,
      dryReload: 1.75,
      spread: 0.045, // rad
      recoilKick: 2.2,
      range: 460,
      noise: 340,
      moveMult: 1.04,
      leanSpeed: 12.5,
      coneHalfAngle: 0.44, // ~50 deg total
      coneRange: 390,
      muzzleLen: 18,
      breachBonus: false,
      description: 'Compact starter SMG. Agile handling, fast reload, steady CQB control.',
    },
    usp45: {
      id: 'usp45',
      name: 'USP-45 Tac',
      role: 'Tactical Sidearm',
      cost: 750,
      auto: false,
      pellets: 1,
      damage: 58,
      armorPen: 0.25,
      penPower: 0.95,
      fireRate: 5.8,
      magSize: 12,
      reserveMags: 6,
      tacReload: 0.95,
      dryReload: 1.45,
      spread: 0.028,
      recoilKick: 1.8,
      range: 430,
      noise: 260,
      moveMult: 1.12,
      leanSpeed: 15.0,
      coneHalfAngle: 0.45,
      coneRange: 375,
      muzzleLen: 16,
      breachBonus: false,
      description: 'Featherweight sidearm. Fastest stride and lean snap, whisper-quiet suppressed.',
    },
    m4a1: {
      id: 'm4a1',
      name: 'M4A1 CQB',
      role: 'Tactical Carbine',
      cost: 1600,
      auto: true,
      pellets: 1,
      damage: 78,
      armorPen: 0.45,
      penPower: 2.35,
      fireRate: 9.2,
      magSize: 30,
      reserveMags: 5,
      tacReload: 1.45,
      dryReload: 2.2,
      spread: 0.032,
      recoilKick: 3.1,
      range: 610,
      noise: 540,
      moveMult: 0.95,
      leanSpeed: 10.5,
      coneHalfAngle: 0.42,
      coneRange: 430,
      muzzleLen: 23,
      breachBonus: false,
      description: 'Balanced 5.56 carbine. High velocity, crisp 1-2 shot downs, punches drywall & doors.',
    },
    m1014: {
      id: 'm1014',
      name: 'M1014 Breacher',
      role: 'Semi-Auto Shotgun',
      cost: 2600,
      auto: false,
      pellets: 7,
      damage: 28, // per pellet (196 close)
      armorPen: 0.35,
      penPower: 1.35,
      fireRate: 2.6,
      magSize: 6,
      reserveMags: 5,
      tacReload: 1.95,
      dryReload: 2.85,
      spread: 0.145,
      recoilKick: 6.2,
      range: 310,
      noise: 690,
      moveMult: 0.91,
      leanSpeed: 9.8,
      coneHalfAngle: 0.46,
      coneRange: 380,
      muzzleLen: 24,
      breachBonus: true,
      description: 'Multi-pellet close devastation. Blasts closed doors open and punches thin walls.',
    },
    mk18: {
      id: 'mk18',
      name: 'MK18 Mod 1',
      role: 'Endgame SBR',
      cost: 4500,
      auto: true,
      pellets: 1,
      damage: 86,
      armorPen: 0.62,
      penPower: 2.75,
      fireRate: 10.4,
      magSize: 30,
      reserveMags: 5,
      tacReload: 1.3,
      dryReload: 1.95,
      spread: 0.026,
      recoilKick: 2.7,
      range: 640,
      noise: 520,
      moveMult: 0.98,
      leanSpeed: 11.8,
      coneHalfAngle: 0.43,
      coneRange: 445,
      muzzleLen: 22,
      breachBonus: false,
      description: 'Short-barreled rifle. High cyclic rate, armor piercing punch, tight attachment synergy.',
    },
  };

  const WEAPON_ORDER = ['mp9s', 'usp45', 'm4a1', 'm1014', 'mk18'];

  const ATTACHMENTS = {
    // Light Module
    stock_bulb: {
      id: 'stock_bulb',
      slot: 'light',
      name: 'Stock Bulb',
      cost: 0,
      desc: 'Balanced beam angle and hallway reach.',
      coneAngleMult: 1.0,
      coneRangeMult: 1.0,
      bounceBonus: 0,
    },
    tight_beam: {
      id: 'tight_beam',
      slot: 'light',
      name: 'Tight-Beam Tactical',
      cost: 480,
      desc: 'Narrower cone, +35% hallway throw.',
      coneAngleMult: 0.72,
      coneRangeMult: 1.35,
      bounceBonus: 0,
    },
    flood_lens: {
      id: 'flood_lens',
      slot: 'light',
      name: 'Flood Lens',
      cost: 480,
      desc: 'Wider corner-clearing cone, -18% max reach.',
      coneAngleMult: 1.32,
      coneRangeMult: 0.82,
      bounceBonus: 0.01,
    },
    high_lumen: {
      id: 'high_lumen',
      slot: 'light',
      name: 'High-Lumen Core',
      cost: 920,
      desc: 'Boosts interior closed-room bounce & throw.',
      coneAngleMult: 1.04,
      coneRangeMult: 1.18,
      bounceBonus: 0.055,
    },

    // Muzzle
    flash_hider: {
      id: 'flash_hider',
      slot: 'muzzle',
      name: 'Flash Hider',
      cost: 0,
      desc: 'Standard pronged hider. Shrinks 360° muzzle pop.',
      spreadMult: 1.0,
      noiseMult: 1.0,
      rangeMult: 1.0,
      flashScale: 0.65,
      suppressed: false,
    },
    compensator: {
      id: 'compensator',
      slot: 'muzzle',
      name: 'Compensator',
      cost: 560,
      desc: 'Tighter recoil & spread, louder acoustic signature.',
      spreadMult: 0.74,
      recoilMult: 0.72,
      noiseMult: 1.24,
      rangeMult: 1.02,
      flashScale: 1.05,
      suppressed: false,
    },
    suppressor: {
      id: 'suppressor',
      slot: 'muzzle',
      name: 'Suppressor',
      cost: 880,
      desc: 'Drastically reduces aggro radius and flash. Slight range drop.',
      spreadMult: 0.92,
      recoilMult: 0.88,
      noiseMult: 0.34,
      rangeMult: 0.92,
      flashScale: 0.28,
      suppressed: true,
    },

    // Optic / Laser
    iron_sights: {
      id: 'iron_sights',
      slot: 'optic',
      name: 'Iron Sights',
      cost: 0,
      desc: 'Unobstructed sight picture, fastest lean snap.',
      spreadMult: 1.0,
      leanMult: 1.06,
      laserColor: null,
    },
    red_dot: {
      id: 'red_dot',
      slot: 'optic',
      name: 'Red Dot Reflex',
      cost: 450,
      desc: 'Tighter first-shot precision.',
      spreadMult: 0.78,
      leanMult: 1.0,
      laserColor: null,
    },
    green_laser: {
      id: 'green_laser',
      slot: 'optic',
      name: 'Tactical Green Laser',
      cost: 780,
      desc: 'Projects thin diegetic green beam & dot inside cone. Ideal for Q/E peeks.',
      spreadMult: 0.82,
      leanMult: 1.03,
      laserColor: '#3aff7a',
    },
    ir_laser: {
      id: 'ir_laser',
      slot: 'optic',
      name: 'IR Red Laser',
      cost: 780,
      desc: 'Projects crisp crimson laser sight & dot clipped to walls/hostiles.',
      spreadMult: 0.82,
      leanMult: 1.03,
      laserColor: '#ff3b30',
    },

    // Magazine & Internals
    std_mag: {
      id: 'std_mag',
      slot: 'mag',
      name: 'Standard Mag',
      cost: 0,
      desc: 'Factory magazine & trigger group.',
      magMult: 1.0,
      reloadMult: 1.0,
      fireRateMult: 1.0,
      recoilMult: 1.0,
    },
    ext_mag: {
      id: 'ext_mag',
      slot: 'mag',
      name: 'Extended Mag',
      cost: 520,
      desc: '+30% magazine capacity, slightly slower reload.',
      magMult: 1.3,
      reloadMult: 1.12,
      fireRateMult: 1.0,
      recoilMult: 1.0,
    },
    quick_mag: {
      id: 'quick_mag',
      slot: 'mag',
      name: 'Quick-Pull Mag',
      cost: 580,
      desc: '-25% tactical and dry reload duration.',
      magMult: 1.0,
      reloadMult: 0.75,
      fireRateMult: 1.0,
      recoilMult: 1.0,
    },
    hair_trigger: {
      id: 'hair_trigger',
      slot: 'mag',
      name: 'Hair Trigger / Bolt',
      cost: 760,
      desc: '+15% fire rate, subtle recoil reduction.',
      magMult: 1.0,
      reloadMult: 0.96,
      fireRateMult: 1.15,
      recoilMult: 0.9,
    },
  };

  const ATTACHMENT_SLOTS = [
    { key: 'light', label: 'LIGHT MODULE', items: ['stock_bulb', 'tight_beam', 'flood_lens', 'high_lumen'] },
    { key: 'muzzle', label: 'MUZZLE', items: ['flash_hider', 'compensator', 'suppressor'] },
    { key: 'optic', label: 'OPTIC / LASER', items: ['iron_sights', 'red_dot', 'green_laser', 'ir_laser'] },
    { key: 'mag', label: 'MAG & INTERNALS', items: ['std_mag', 'ext_mag', 'quick_mag', 'hair_trigger'] },
  ];

  const UPGRADE_TRACKS = [
    { key: 'receiver', label: 'RECEIVER', desc: '+Damage & armor penetration', costs: [0, 420, 880, 1650, 2900] },
    { key: 'barrel', label: 'BARREL', desc: '+Range & tighter bullet spread', costs: [0, 380, 800, 1500, 2650] },
    { key: 'action', label: 'ACTION', desc: '+Fire rate & faster reload', costs: [0, 400, 840, 1580, 2750] },
    { key: 'capacitor', label: 'CAPACITOR', desc: '+Light throw & toggle recovery', costs: [0, 350, 740, 1380, 2400] },
  ];

  function defaultWeaponLoadout() {
    return { light: 'stock_bulb', muzzle: 'flash_hider', optic: 'iron_sights', mag: 'std_mag' };
  }

  function defaultWeaponUpgrades() {
    return { receiver: 1, barrel: 1, action: 1, capacitor: 1 };
  }

  function createDefaultSave() {
    return {
      version: 1,
      credits: 0,
      ownedWeapons: ['mp9s'],
      ownedAttachments: ['stock_bulb', 'flash_hider', 'iron_sights', 'std_mag'],
      weaponLoadouts: {
        mp9s: defaultWeaponLoadout(),
      },
      weaponUpgrades: {
        mp9s: defaultWeaponUpgrades(),
      },
      equippedWeapon: 'mp9s',
      settings: {
        beamWidth: 'standard',
        bounceIntensity: 'standard',
        standardSuppression: 'suppressed',
        aiDifficulty: 'operator',
        hudMode: 'minimal',
        leanMode: 'hold',
        volume: 0.7,
        screenShake: 0.6,
        crosshair: 'dot',
      },
      speedrun: {
        standard: { bestTime: null, bestSplits: [], leaderboard: [], ghost: [] },
        open: { bestTime: null, bestSplits: [], leaderboard: [], ghost: [] },
      },
      sweepStats: {
        bestStory: 0,
        bestStreak: 0,
        totalStories: 0,
        totalSectors: 0,
        totalHostiles: 0,
        totalCleanBreaches: 0,
      },
      daily: {
        records: {},
        lastDateKey: null,
      },
    };
  }

  function mergeSave(raw) {
    const def = createDefaultSave();
    if (!raw || typeof raw !== 'object') return def;

    const out = Object.assign({}, def, raw);
    out.version = 1;
    out.credits = Math.max(0, Math.floor(Number(out.credits) || 0));

    out.ownedWeapons = Array.isArray(raw.ownedWeapons) && raw.ownedWeapons.length
      ? Array.from(new Set(['mp9s'].concat(raw.ownedWeapons.filter((w) => WEAPONS[w]))))
      : ['mp9s'];

    out.ownedAttachments = Array.isArray(raw.ownedAttachments)
      ? Array.from(
          new Set(
            ['stock_bulb', 'flash_hider', 'iron_sights', 'std_mag'].concat(
              raw.ownedAttachments.filter((a) => ATTACHMENTS[a])
            )
          )
        )
      : def.ownedAttachments.slice();

    out.weaponLoadouts = {};
    out.weaponUpgrades = {};
    for (const wId of WEAPON_ORDER) {
      const rl = raw.weaponLoadouts && raw.weaponLoadouts[wId];
      out.weaponLoadouts[wId] = Object.assign(defaultWeaponLoadout(), rl || {});
      const ru = raw.weaponUpgrades && raw.weaponUpgrades[wId];
      const up = Object.assign(defaultWeaponUpgrades(), ru || {});
      for (const k of ['receiver', 'barrel', 'action', 'capacitor']) {
        up[k] = Math.max(1, Math.min(5, Math.floor(Number(up[k]) || 1)));
      }
      out.weaponUpgrades[wId] = up;
    }

    if (!WEAPONS[out.equippedWeapon] || !out.ownedWeapons.includes(out.equippedWeapon)) {
      out.equippedWeapon = 'mp9s';
    }

    out.settings = Object.assign({}, def.settings, raw.settings || {});
    out.settings.volume = Math.max(0, Math.min(1, Number(out.settings.volume)));
    if (Number.isNaN(out.settings.volume)) out.settings.volume = 0.7;
    out.settings.screenShake = Math.max(0, Math.min(1, Number(out.settings.screenShake)));
    if (Number.isNaN(out.settings.screenShake)) out.settings.screenShake = 0.6;

    out.speedrun = {
      standard: Object.assign(
        { bestTime: null, bestSplits: [], leaderboard: [], ghost: [] },
        raw.speedrun && raw.speedrun.standard
      ),
      open: Object.assign(
        { bestTime: null, bestSplits: [], leaderboard: [], ghost: [] },
        raw.speedrun && raw.speedrun.open
      ),
    };

    out.sweepStats = Object.assign({}, def.sweepStats, raw.sweepStats || {});
    out.daily = {
      records:
        raw.daily && raw.daily.records && typeof raw.daily.records === 'object'
          ? Object.assign({}, raw.daily.records)
          : {},
      lastDateKey: raw.daily && typeof raw.daily.lastDateKey === 'string' ? raw.daily.lastDateKey : null,
    };
    return out;
  }

  function loadSave() {
    try {
      if (typeof localStorage === 'undefined') return createDefaultSave();
      const text = localStorage.getItem(SAVE_KEY);
      if (!text) return createDefaultSave();
      return mergeSave(JSON.parse(text));
    } catch (_err) {
      return createDefaultSave();
    }
  }

  function writeSave(data) {
    try {
      if (typeof localStorage === 'undefined') return false;
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function getBeamWidthMult(beamWidthSetting) {
    if (beamWidthSetting === 'narrow') return 0.82;
    if (beamWidthSetting === 'wide') return 1.2;
    return 1.0;
  }

  function getBounceBase(bounceSetting) {
    if (bounceSetting === 'subtle') return 0.08;
    if (bounceSetting === 'bright') return 0.22;
    return 0.14;
  }

  /**
   * Computes final effective weapon stats given weaponId, loadout, upgrades, and settings.
   * Supports overrides for Workbench delta preview and Speedrun Standard Issue preset.
   */
  function computeWeaponStats(weaponId, loadout, upgrades, settings, options) {
    const opts = options || {};
    const isStandardSpeedrun = !!opts.standardIssue;
    const base = WEAPONS[isStandardSpeedrun ? 'mp9s' : weaponId] || WEAPONS.mp9s;

    const ld = isStandardSpeedrun
      ? {
          light: 'stock_bulb',
          muzzle: settings && settings.standardSuppression === 'suppressed' ? 'suppressor' : 'flash_hider',
          optic: 'iron_sights',
          mag: 'std_mag',
        }
      : Object.assign(defaultWeaponLoadout(), loadout || {});

    const up = isStandardSpeedrun
      ? defaultWeaponUpgrades()
      : Object.assign(defaultWeaponUpgrades(), upgrades || {});

    const lightAtt = ATTACHMENTS[ld.light] || ATTACHMENTS.stock_bulb;
    const muzzleAtt = ATTACHMENTS[ld.muzzle] || ATTACHMENTS.flash_hider;
    const opticAtt = ATTACHMENTS[ld.optic] || ATTACHMENTS.iron_sights;
    const magAtt = ATTACHMENTS[ld.mag] || ATTACHMENTS.std_mag;

    const lvRec = (up.receiver || 1) - 1;
    const lvBar = (up.barrel || 1) - 1;
    const lvAct = (up.action || 1) - 1;
    const lvCap = (up.capacitor || 1) - 1;

    const damage = base.damage * (1 + lvRec * 0.085);
    const armorPen = Math.min(0.95, base.armorPen + lvRec * 0.08);
    const penPower = (base.penPower || 1.0) + lvBar * 0.14 + lvRec * 0.08;
    const range = base.range * (muzzleAtt.rangeMult || 1) * (1 + lvBar * 0.065);
    const spread =
      base.spread *
      (muzzleAtt.spreadMult || 1) *
      (opticAtt.spreadMult || 1) *
      Math.max(0.58, 1 - lvBar * 0.075);
    const recoilKick =
      base.recoilKick *
      (muzzleAtt.recoilMult || 1) *
      (magAtt.recoilMult || 1) *
      Math.max(0.7, 1 - lvBar * 0.04);
    const fireRate = base.fireRate * (magAtt.fireRateMult || 1) * (1 + lvAct * 0.055);
    const magSize = Math.max(1, Math.round(base.magSize * (magAtt.magMult || 1)));
    const reloadFactor = (magAtt.reloadMult || 1) * Math.max(0.68, 1 - lvAct * 0.065);
    const tacReload = base.tacReload * reloadFactor;
    const dryReload = base.dryReload * reloadFactor;
    const noise = base.noise * (muzzleAtt.noiseMult || 1);
    const beamMult = getBeamWidthMult(settings && settings.beamWidth);
    const coneHalfAngle = Math.min(0.78, Math.max(0.22, base.coneHalfAngle * (lightAtt.coneAngleMult || 1) * beamMult));
    const coneRange = base.coneRange * (lightAtt.coneRangeMult || 1) * (1 + lvCap * 0.065);
    const capacitorRecharge = 0.55 + lvCap * 0.22; // units per sec (1.0 full)
    const bounceBonus = lightAtt.bounceBonus || 0;
    const suppressed = !!muzzleAtt.suppressed;
    const flashScale = muzzleAtt.flashScale != null ? muzzleAtt.flashScale : 0.8;
    const leanSpeed = base.leanSpeed * (opticAtt.leanMult || 1);

    // Normalized 0..100 UI display bars for the 6 core stats
    const totalEffectiveDmg = damage * (base.pellets > 1 ? Math.min(base.pellets, 5.2) : 1);
    const bars = {
      damage: Math.min(100, Math.round((totalEffectiveDmg / 150) * 100)),
      fireRate: Math.min(100, Math.round((fireRate / 14) * 100)),
      magSize: Math.min(100, Math.round((magSize / 40) * 100)),
      reloadSpeed: Math.min(100, Math.round(((3.0 - tacReload) / 2.3) * 100)),
      control: Math.min(100, Math.round((1 - Math.min(0.18, spread) / 0.19) * 100)),
      stealth: Math.min(100, Math.round((1 - Math.min(820, noise) / 860) * 100)),
    };

    return {
      weaponId: base.id,
      name: base.name,
      role: base.role,
      auto: base.auto,
      pellets: base.pellets,
      damage,
      armorPen,
      penPower,
      fireRate,
      magSize,
      reserveMags: base.reserveMags,
      tacReload,
      dryReload,
      spread,
      recoilKick,
      range,
      noise,
      moveMult: base.moveMult,
      leanSpeed,
      coneHalfAngle,
      coneRange,
      capacitorRecharge,
      bounceBonus,
      suppressed,
      flashScale,
      muzzleLen: base.muzzleLen + (suppressed ? 8 : ld.muzzle === 'compensator' ? 3 : 0),
      breachBonus: base.breachBonus,
      laserColor: opticAtt.laserColor || null,
      loadout: ld,
      upgrades: up,
      bars,
    };
  }

  /* ========================================================================
     TACTICAL RELOAD (+1 CHAMBERED) & DIEGETIC MAG-WEIGHT HELPERS
     ======================================================================== */
  function computeReloadPlan(currentAmmo, reserve, magSize, tacReloadTime, dryReloadTime) {
    const cap = Math.max(1, magSize | 0);
    const cur = Math.max(0, currentAmmo | 0);
    const res = Math.max(0, reserve | 0);
    if (res <= 0) return null;

    const isDry = cur === 0;
    // Partial/tactical reload retains the +1 chambered round (max = magSize + 1);
    // Dry reload must rack the bolt/slide to chamber the first round (max = magSize).
    const targetCapacity = isDry ? cap : cap + 1;
    if (cur >= targetCapacity) return null;

    const roundsToLoad = Math.min(res, targetCapacity - cur);
    if (roundsToLoad <= 0) return null;

    const tac = Math.max(0.3, Number(tacReloadTime) || 1.2);
    const dry = Math.max(tac * 1.4, Number(dryReloadTime) || tac * 1.5);
    return {
      isDry,
      duration: isDry ? dry : tac,
      targetCapacity,
      roundsToLoad,
      chamberedPlusOne: cur + roundsToLoad > cap,
    };
  }

  function applyReloadResult(currentAmmo, reserve, magSize, isDry) {
    const cap = Math.max(1, magSize | 0);
    const cur = Math.max(0, currentAmmo | 0);
    const res = Math.max(0, reserve | 0);
    const targetCapacity = isDry ? cap : cap + 1;
    const need = Math.max(0, targetCapacity - cur);
    const loaded = Math.min(need, res);
    return {
      ammo: cur + loaded,
      reserve: res - loaded,
      loaded,
      chamberedPlusOne: cur + loaded > cap,
    };
  }

  function isLowAmmoThreshold(currentAmmo, magSize) {
    const cap = Math.max(1, magSize | 0);
    const cur = Math.max(0, currentAmmo | 0);
    const threshold = Math.max(2, Math.ceil(cap * 0.25));
    return cur > 0 && cur <= threshold;
  }

  function describeMagWeight(currentAmmo, magSize) {
    const cap = Math.max(1, magSize | 0);
    const cur = Math.max(0, currentAmmo | 0);
    const chamberedPlusOne = cur > cap;
    const ratio = Math.min(1, cur / cap);

    if (cur === 0) {
      return { label: 'EMPTY · BOLT LOCKED', tone: 'empty', ratio: 0, chamberedPlusOne: false, bars: 0 };
    }
    if (cur === 1) {
      return { label: 'LAST ROUND', tone: 'empty', ratio, chamberedPlusOne: false, bars: 1 };
    }
    if (chamberedPlusOne) {
      return { label: 'FULL · +1 CHAMBERED', tone: 'full', ratio: 1, chamberedPlusOne: true, bars: 5 };
    }
    if (ratio >= 0.85) {
      return { label: 'FULL · HEAVY', tone: 'full', ratio, chamberedPlusOne: false, bars: 5 };
    }
    if (ratio >= 0.58) {
      return { label: 'HEAVY · ~3/4', tone: 'good', ratio, chamberedPlusOne: false, bars: 4 };
    }
    if (ratio >= 0.32) {
      return { label: 'HALF · ~1/2', tone: 'mid', ratio, chamberedPlusOne: false, bars: 3 };
    }
    return { label: 'LIGHT · LOW', tone: 'low', ratio, chamberedPlusOne: false, bars: 2 };
  }

  SC.Armory = {
    SAVE_KEY,
    WEAPONS,
    WEAPON_ORDER,
    ATTACHMENTS,
    ATTACHMENT_SLOTS,
    UPGRADE_TRACKS,
    defaultWeaponLoadout,
    defaultWeaponUpgrades,
    createDefaultSave,
    mergeSave,
    loadSave,
    writeSave,
    getBeamWidthMult,
    getBounceBase,
    computeWeaponStats,
    computeReloadPlan,
    applyReloadResult,
    isLowAmmoThreshold,
    describeMagWeight,
  };
})(typeof window !== 'undefined' ? window : globalThis);
