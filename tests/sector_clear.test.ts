import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// Load the exact classic browser scripts into a shared globalThis.SectorClear sandbox
const rootDir = process.cwd();
const sandbox: Record<string, any> = {
  console,
  Math,
  Date,
  Number,
  String,
  Array,
  Object,
  Map,
  Set,
  JSON,
  isNaN,
};
sandbox.globalThis = sandbox;

for (const file of ['armory.js', 'lighting.js', 'levels.js', 'aar.js']) {
  const code = fs.readFileSync(path.join(rootDir, file), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: file });
}

const SC = sandbox.SectorClear;

test('Hardcore room bounce invariant: Q/E lean from outside doorway keeps insideRoom === null and bounce === 0', () => {
  const sectors = [
    { id: 'HALL', archetype: 'CORRIDOR', isClosedRoom: false, x: 0, y: 0, w: 300, h: 120 },
    { id: 'OFFICE', archetype: 'OFFICE', isClosedRoom: true, x: 0, y: 120, w: 300, h: 200 },
  ];

  // Player body stands in hallway near doorway threshold (y = 114), leaning muzzle deep into office (y = 148)
  const bodyX = 150;
  const bodyY = 114;
  const insideOutside = SC.Lighting.findBodyInsideClosedRoom(bodyX, bodyY, sectors, 10);
  assert.equal(insideOutside, null);

  // Even right on threshold (y = 125, less than 10px inset) must NOT trigger bounce
  const onThreshold = SC.Lighting.findBodyInsideClosedRoom(150, 125, sectors, 10);
  assert.equal(onThreshold, null);

  let alpha = SC.Lighting.updateBounceAlpha(0, onThreshold, true, 0.14, 0.25);
  assert.equal(alpha, 0);

  // Stepping actual body center past the 10px inset (y = 132) activates bounce smoothly
  const insideRoom = SC.Lighting.findBodyInsideClosedRoom(150, 132, sectors, 10);
  assert.ok(insideRoom);
  assert.equal(insideRoom.id, 'OFFICE');

  alpha = SC.Lighting.updateBounceAlpha(0, insideRoom, true, 0.14, 0.25);
  assert.ok(alpha > 0.13 && alpha <= 0.141);

  // Cutting flashlight immediately decays bounce back toward 0
  alpha = SC.Lighting.updateBounceAlpha(alpha, insideRoom, false, 0.14, 0.2);
  assert.equal(alpha, 0);
});

test('Speedrun Killhouse matches exact spec counts, 48px doorway clearance, and clear spawn', () => {
  const level = SC.Levels.buildSpeedrunLevel();
  assert.equal(level.sectors.length, 6);
  assert.equal(level.enemies.length, 10);
  assert.equal(level.enemies.filter((e: any) => e.isRoamer).length, 0);
  assert.equal(level.civilians.length, 3);

  // Spawn must not overlap walls or solid props
  assert.equal(
    SC.Levels.isSpawnPointClear(level.spawn.x, level.spawn.y, 13, level.walls, level.props),
    true
  );

  // Strict 48px doorway clearance for every solid prop
  for (const prop of level.props) {
    if (!prop.solid) continue;
    for (const d of level.doorSpecs) {
      const dist = SC.Levels.distPointToRect(d.cx, d.cy, prop);
      assert.ok(
        dist >= SC.Levels.DOOR_CLEARANCE - 0.01,
        `Prop ${prop.type} violates 48px clearance (${dist.toFixed(1)}px) at door (${d.cx},${d.cy})`
      );
    }
  }
});

test('Procedural Sweep Floors F1-F10 enforce 48px clearance, 100% reachability, safe lobby, empty room rule, and tier scaling', () => {
  const expectedTiers: Record<number, string> = {
    1: 'LOW',
    2: 'LOW',
    3: 'MODERATE',
    4: 'MODERATE',
    5: 'ELEVATED',
    6: 'ELEVATED',
    7: 'HIGH',
    8: 'HIGH',
    9: 'EXTREME',
    10: 'EXTREME',
  };

  for (let floor = 1; floor <= 10; floor++) {
    const level = SC.Levels.buildSweepFloor(floor, 4200 + floor * 37);
    assert.equal(level.difficulty.tier, expectedTiers[floor]);

    // Player spawn clear of walls/props
    assert.equal(
      SC.Levels.isSpawnPointClear(level.spawn.x, level.spawn.y, 13, level.walls, level.props),
      true,
      `Floor ${floor} spawn stuck in wall/prop`
    );

    // Lobby & locked Stairwell always have 0 hostiles (prevents unreachable soft-lock on Floor 3+)
    const lobby = level.sectors.find((s: any) => s.archetype === 'LOBBY');
    assert.ok(lobby);
    const lobbyHostiles = level.enemies.filter((e: any) => e.sectorId === lobby.id);
    assert.equal(lobbyHostiles.length, 0, `Floor ${floor} Lobby must have 0 hostiles`);

    const stairwell = level.sectors.find((s: any) => s.archetype === 'STAIRWELL');
    assert.ok(stairwell);
    const stairHostiles = level.enemies.filter(
      (e: any) =>
        e.sectorId === stairwell.id ||
        (e.x >= stairwell.x && e.x <= stairwell.x + stairwell.w && e.y >= stairwell.y && e.y <= stairwell.y + stairwell.h)
    );
    assert.equal(stairHostiles.length, 0, `Floor ${floor} locked Stairwell must have 0 hostiles`);

    // Empty Room Rule: at least 1 non-lobby closed room sector has 0 hostiles
    const closedNonLobby = level.sectors.filter(
      (s: any) => s.isClosedRoom && s.archetype !== 'STAIRWELL'
    );
    const hasEmptyRoom = closedNonLobby.some(
      (s: any) => !level.enemies.some((e: any) => e.sectorId === s.id)
    );
    assert.equal(hasEmptyRoom, true, `Floor ${floor} must include at least 1 empty room sector`);

    // 100% sector reachability BFS from Lobby across carved doors
    const adj = new Map<string, string[]>();
    for (const s of level.sectors) adj.set(s.id, []);
    for (const d of level.doorSpecs) {
      adj.get(d.sectorA)?.push(d.sectorB);
      adj.get(d.sectorB)?.push(d.sectorA);
    }
    const visited = new Set<string>([lobby.id]);
    const queue = [lobby.id];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    assert.equal(
      visited.size,
      level.sectors.length,
      `Floor ${floor} (${level.layoutName}) has unreachable sectors (${visited.size}/${level.sectors.length})`
    );

    // Strict 48px doorway clearance across all solid props
    for (const prop of level.props) {
      if (!prop.solid) continue;
      for (const d of level.doorSpecs) {
        const dist = SC.Levels.distPointToRect(d.cx, d.cy, prop);
        assert.ok(
          dist >= SC.Levels.DOOR_CLEARANCE - 0.01,
          `Floor ${floor} prop ${prop.type} violates 48px clearance (${dist.toFixed(1)}px)`
        );
      }
    }
  }
});

test('2D Raycast visibility cone clips accurately against opaque walls', () => {
  const wallSegs = [{ x1: 200, y1: 0, x2: 200, y2: 400, kind: 'wall' }];
  const poly = SC.Lighting.computeConePolygon(100, 200, 0, 0.45, 400, wallSegs);
  assert.ok(poly.length >= 10);
  // No ray pointing right should penetrate past x = 200.01
  for (let i = 1; i < poly.length; i++) {
    assert.ok(poly[i].x <= 200.05, `Ray penetrated wall at x=${poly[i].x}`);
  }
  assert.equal(SC.Lighting.hasLineOfSight(100, 200, 250, 200, wallSegs), false);
  assert.equal(SC.Lighting.hasLineOfSight(100, 200, 180, 200, wallSegs), true);
});

test('Armory stat engine & save schema enforce attachment deltas, Lv 1-5 upgrades, and Standard Issue lock', () => {
  const save = SC.Armory.createDefaultSave();
  assert.equal(save.version, 1);
  assert.deepEqual(Array.from(save.ownedWeapons), ['mp9s']);

  const base = SC.Armory.computeWeaponStats('mp9s', save.weaponLoadouts.mp9s, save.weaponUpgrades.mp9s, save.settings);
  const suppressed = SC.Armory.computeWeaponStats(
    'mp9s',
    { ...save.weaponLoadouts.mp9s, muzzle: 'suppressor', light: 'tight_beam' },
    { receiver: 5, barrel: 5, action: 5, capacitor: 5 },
    save.settings
  );

  assert.ok(suppressed.noise < base.noise * 0.5, 'Suppressor must drastically cut noise');
  assert.ok(suppressed.coneHalfAngle < base.coneHalfAngle, 'Tight-Beam must narrow cone');
  assert.ok(suppressed.coneRange > base.coneRange * 1.3, 'Tight-Beam + Capacitor must boost reach');
  assert.ok(suppressed.damage > base.damage * 1.3, 'Lv 5 Receiver must boost damage');

  // Standard Issue Speedrun ignores unlocked weapon & upgrades
  const stdRun = SC.Armory.computeWeaponStats(
    'mk18',
    { light: 'high_lumen', muzzle: 'compensator', optic: 'green_laser', mag: 'ext_mag' },
    { receiver: 5, barrel: 5, action: 5, capacitor: 5 },
    { ...save.settings, standardSuppression: 'suppressed' },
    { standardIssue: true }
  );
  assert.equal(stdRun.weaponId, 'mp9s');
  assert.equal(stdRun.suppressed, true);
  assert.equal(stdRun.magSize, 25);
});

test('Direct-flash & close-body halo visibility: close enemies in body halo are lit, distant room-bounce & behind-wall enemies stay hidden', () => {
  const wallSegs = [{ x1: 125, y1: 0, x2: 125, y2: 400, kind: 'wall' }];
  const conePoly = SC.Lighting.computeConePolygon(100, 200, Math.PI, 0.35, 350, wallSegs);
  const selfHaloPoly = SC.Lighting.computeOmniPolygon(100, 200, 46, wallSegs);

  const lightState = {
    bodyX: 100,
    bodyY: 200,
    muzzleX: 100,
    muzzleY: 200,
    coneRange: 350,
    conePoly,
    selfHaloPoly,
    selfHaloRadius: 46,
    flashlightOn: true,
    insideRoom: { id: 'OFFICE', x: 0, y: 0, w: 400, h: 400, isClosedRoom: true },
    bounceAlpha: 0.14,
    flashes: [],
  };

  // Point-blank enemy right beside/behind player inside the 46px body halo (unobstructed LOS) -> MUST be lit
  assert.equal(SC.Lighting.isPointLitByDirectFlash(118, 215, lightState), true);
  assert.equal(SC.Lighting.isPointLitByDirectFlash(100, 168, lightState), true);

  // Enemy just 30px away but on the OTHER side of the opaque wall at x = 125 -> MUST stay strictly hidden
  assert.equal(SC.Lighting.isPointLitByDirectFlash(130, 200, lightState), false);

  // Enemy inside same room & room-bounce area OUTSIDE body halo and cone -> MUST stay hidden
  assert.equal(SC.Lighting.isPointLitByDirectFlash(100, 310, lightState), false);
  assert.equal(SC.Lighting.isPointLitByDirectFlash(50, 320, lightState), false);

  // Enemy directly inside unobstructed flashlight cone -> visible
  assert.equal(SC.Lighting.isPointLitByDirectFlash(20, 200, lightState), true);

  // Turning flashlight OFF hides enemy 80px ahead (outside 26px off-halo)
  const offHalo = SC.Lighting.computeOmniPolygon(100, 200, 26, wallSegs);
  const lightOffState = { ...lightState, flashlightOn: false, conePoly: null, selfHaloPoly: offHalo, selfHaloRadius: 26 };
  assert.equal(SC.Lighting.isPointLitByDirectFlash(20, 200, lightOffState), false);

  // Active muzzle flash with LOS illuminates distant enemy briefly even with flashlight OFF
  const flashPoly = SC.Lighting.computeOmniPolygon(60, 200, 120, wallSegs);
  const flashState = {
    ...lightOffState,
    flashes: [{ x: 60, y: 200, radius: 120, alpha: 0.85, poly: flashPoly }],
  };
  assert.equal(SC.Lighting.isPointLitByDirectFlash(20, 200, flashState), true);
  assert.equal(SC.Lighting.isPointLitByDirectFlash(140, 200, flashState), false);
});

test('Muzzle clamping prevents seeing or shooting through closed doors and thin walls when pressed flush', () => {
  // Horizontal closed door at y = 200 spanning x = [100, 148]
  const closedDoor = {
    hingeX: 100,
    hingeY: 200,
    baseAngle: 0,
    currentAngle: 0,
    width: 48,
    length: 46,
    isOpen: false,
    breached: false,
  };
  const doorSeg = SC.Lighting.getDoorLeafSegment(closedDoor);
  // Closed door segment must overlap doorframe jambs with zero latch crack
  assert.ok(doorSeg.x1 < 100, 'Closed door hinge must overlap doorframe');
  assert.ok(doorSeg.x2 > 148, 'Closed door latch must overlap opposite doorframe');

  const segs = [
    { x1: 0, y1: 200, x2: 100, y2: 200, kind: 'wall' },
    doorSeg,
    { x1: 148, y1: 200, x2: 300, y2: 200, kind: 'wall' },
  ];

  // Player body pressed flush against south side of closed door (y = 213), aiming straight north (-PI/2) with 28px rifle muzzle
  const origin = SC.Lighting.clampMuzzleOrigin(124, 213, -Math.PI / 2, 0, 0, 28, segs);
  assert.equal(origin.muzzleBlocked, true);
  assert.ok(origin.muzzleY > 200.5, `Muzzle poked through closed door to y=${origin.muzzleY}`);

  // Casting flashlight cone from clamped muzzle MUST NOT emit any vertex past y = 200
  const cone = SC.Lighting.computeConePolygon(origin.muzzleX, origin.muzzleY, -Math.PI / 2, 0.45, 360, segs);
  for (const pt of cone) {
    assert.ok(pt.y >= 199.9, `Flashlight leaked past closed door to y=${pt.y}`);
  }

  // Leaning directly into a vertical wall at x = 200 must also clamp torso & muzzle strictly to player side
  const vWall = [{ x1: 200, y1: 0, x2: 200, y2: 400, kind: 'wall' }];
  const leanOrigin = SC.Lighting.clampMuzzleOrigin(187, 200, 0, 18, 0, 26, vWall);
  assert.ok(leanOrigin.torsoX < 199, `Lean torso clipped through wall to x=${leanOrigin.torsoX}`);
  assert.ok(leanOrigin.muzzleX < 199, `Lean muzzle clipped through wall to x=${leanOrigin.muzzleX}`);
});

test('Hostage spotting persists after first flash and cleared sectors confirm only with zero living hostiles', () => {
  const civs = [
    { id: 'c1', x: 180, y: 200, alive: true, spotted: false },
    { id: 'c2', x: 60, y: 200, alive: true, spotted: false },
  ];
  const conePoly = SC.Lighting.computeConePolygon(100, 200, 0, 0.35, 300, []);
  const litState = { flashlightOn: true, conePoly, flashes: [] };

  // First sweep lights c1, leaves c2 unspotted
  const newly1 = SC.Lighting.markSpottedHostages(civs, litState);
  assert.equal(newly1.length, 1);
  assert.equal(civs[0].spotted, true);
  assert.equal(civs[1].spotted, false);

  // Turning flashlight away keeps c1 permanently spotted
  const darkState = { flashlightOn: false, conePoly: null, flashes: [] };
  const newly2 = SC.Lighting.markSpottedHostages(civs, darkState);
  assert.equal(newly2.length, 0);
  assert.equal(civs[0].spotted, true);

  // Sector clear check accounts for both assigned sectorId and roaming hostiles standing inside bounds
  const room = { id: 'R1', x: 0, y: 0, w: 200, h: 200 };
  const enemies = [
    { alive: true, sectorId: 'R1', x: 50, y: 50 },
    { alive: true, sectorId: 'R2', x: 120, y: 120 }, // roamer physically inside R1!
  ];
  assert.equal(SC.Lighting.isSectorClearOfHostiles(room, enemies), false);
  enemies[0].alive = false;
  assert.equal(SC.Lighting.isSectorClearOfHostiles(room, enemies), false, 'Roamer inside room must block clear');
  enemies[1].alive = false;
  assert.equal(SC.Lighting.isSectorClearOfHostiles(room, enemies), true);
});

test('Armory progression economy enforces steep multi-run weapon, attachment, and upgrade costs', () => {
  const { WEAPONS, ATTACHMENTS, UPGRADE_TRACKS } = SC.Armory;
  assert.equal(WEAPONS.mp9s.cost, 0);
  assert.ok(WEAPONS.usp45.cost >= 700, 'Sidearm unlock should require several runs');
  assert.ok(WEAPONS.m4a1.cost >= 1500, 'Carbine unlock should require sustained progression');
  assert.ok(WEAPONS.m1014.cost >= 2400, 'Breacher shotgun should be mid-late progression');
  assert.ok(WEAPONS.mk18.cost >= 4000, 'MK18 endgame SBR should be a long-term milestone');

  // Strict monotonic weapon tier pricing
  assert.ok(WEAPONS.usp45.cost < WEAPONS.m4a1.cost && WEAPONS.m4a1.cost < WEAPONS.m1014.cost && WEAPONS.m1014.cost < WEAPONS.mk18.cost);

  // Every paid attachment costs at least 450 SC
  for (const att of Object.values(ATTACHMENTS) as any[]) {
    if (att.cost > 0) {
      assert.ok(att.cost >= 450, `Attachment ${att.id} too cheap (${att.cost} SC)`);
    }
  }

  // Every upgrade track scales steeply from Lv 2 to Lv 5 (>= 4500 SC total per maxed track)
  for (const track of UPGRADE_TRACKS) {
    assert.equal(track.costs.length, 5);
    assert.ok(track.costs[1] >= 350, `${track.key} Lv2 too cheap`);
    assert.ok(track.costs[4] >= 2400, `${track.key} Lv5 too cheap`);
    const total = track.costs.reduce((a: number, b: number) => a + b, 0);
    assert.ok(total >= 4500, `${track.key} total upgrade cost too low (${total})`);
  }
});

test('Noise system: hearing range scales by weapon noise level, attenuates through walls, and raises room-wide awareness', () => {
  // Single structural wall at x = 200 (two faces 14px apart should count as 1 barrier)
  const wallSegs = [
    { x1: 193, y1: 0, x2: 193, y2: 500, kind: 'wall' },
    { x1: 207, y1: 0, x2: 207, y2: 500, kind: 'wall' },
  ];
  assert.equal(SC.Stealth.countSegmentBarriers(100, 200, 300, 200, wallSegs), 1);
  assert.equal(SC.Stealth.countSegmentBarriers(100, 200, 160, 200, wallSegs), 0);

  const effOpen = SC.Stealth.computeEffectiveHearingRange(500, 0);
  const effWall = SC.Stealth.computeEffectiveHearingRange(500, 1);
  assert.equal(effOpen, 360);
  assert.ok(effWall < effOpen && effWall >= 220 && effWall <= 260, `Wall should significantly attenuate hearing range (${effWall})`);

  // Enemy A is 250px away behind 1 wall in ROOM_B; Enemy B is his room-mate in ROOM_B (430px away, outside direct earshot);
  // Enemy C is far away in ROOM_C (650px away).
  const makeEnemy = (id: string, x: number, y: number, sectorId: string) => ({
    id,
    x,
    y,
    alive: true,
    state: 'GUARD',
    sectorId,
    awareness: 0,
    minAwareness: 0,
    alertTarget: null as any,
  });

  // Suppressed shot (noise = 110) must NOT alert enemy 250px away
  const quietEnemies = [makeEnemy('a', 350, 200, 'ROOM_B'), makeEnemy('b', 530, 200, 'ROOM_B')];
  const quietAlerted = SC.Stealth.propagateNoise(100, 200, 110, true, quietEnemies, wallSegs);
  assert.equal(quietAlerted.length, 0);
  assert.equal(quietEnemies[0].state, 'GUARD');
  assert.equal(quietEnemies[0].awareness, 0);

  // Loud rifle shot (noise = 520, attenuated through 1 wall to ~405px) alerts Enemy A directly
  // and propagates room-wide alert & awareness boost to Enemy B in the same room, while leaving Enemy C unalerted
  const loudEnemies = [
    makeEnemy('a', 350, 200, 'ROOM_B'),
    makeEnemy('b', 530, 200, 'ROOM_B'),
    makeEnemy('c', 750, 200, 'ROOM_C'),
  ];
  const loudAlerted = SC.Stealth.propagateNoise(100, 200, 520, true, loudEnemies, wallSegs);
  assert.equal(loudAlerted.length, 2);
  assert.equal(loudEnemies[0].state, 'ALERT');
  assert.ok(loudEnemies[0].awareness >= 0.55, 'Direct gunshot listener must have high awareness');
  assert.ok(loudEnemies[0].minAwareness >= 0.35, 'Gunshot listener retains elevated minimum awareness');
  assert.equal(loudEnemies[1].state, 'ALERT');
  assert.equal(loudEnemies[1].alertTarget.reason, 'room_alert');
  assert.ok(loudEnemies[1].awareness >= 0.65, 'Same-room teammate must receive elevated awareness');
  assert.equal(loudEnemies[2].state, 'GUARD');
  assert.equal(loudEnemies[2].awareness, 0);
});

test('Corpse discovery: enemy becomes alerted only when corpse enters view range, FOV, and line of sight', () => {
  const wallSegs = [{ x1: 200, y1: 0, x2: 200, y2: 400, kind: 'wall' }];
  const enemy = { id: 'e1', x: 100, y: 200, angle: 0, alive: true, state: 'PATROL', awareness: 0 };

  const corpseBehindWall = { id: 'c1', x: 240, y: 200, discoveredBy: new Set<string>() };
  const corpseBehindBack = { id: 'c2', x: 10, y: 200, discoveredBy: new Set<string>() };
  const corpseInFront = { id: 'c3', x: 175, y: 210, discoveredBy: new Set<string>() };

  // Behind wall or outside FOV behind back -> NOT seen
  assert.equal(SC.Stealth.checkCorpseVisibility(enemy, [corpseBehindWall, corpseBehindBack], wallSegs), null);

  // Inside view range, FOV, and LOS -> spotted!
  const found = SC.Stealth.checkCorpseVisibility(enemy, [corpseBehindWall, corpseInFront], wallSegs);
  assert.ok(found);
  assert.equal(found.id, 'c3');

  // Same enemy should not re-discover the same corpse infinitely
  assert.equal(SC.Stealth.checkCorpseVisibility(enemy, [corpseInFront], wallSegs), null);
});

test('Enemy laser sight detection: enemies detect laser dot and beam inside FOV/LOS and ignore occluded lasers', () => {
  const wallSegs = [{ x1: 300, y1: 0, x2: 300, y2: 400, kind: 'wall' }];

  // Enemy at (220, 260) facing north-east (-PI/4) looking toward wall around (300, 180)
  const enemyFacingWall = {
    id: 'e1',
    x: 220,
    y: 260,
    angle: -Math.PI / 4,
    alive: true,
    state: 'GUARD',
    awareness: 0,
  };

  // Player shines laser from (120, 180) onto wall at (300, 180) -> enemy sees the laser dot on the wall!
  const visibleLaser = { x1: 120, y1: 180, x2: 300, y2: 180 };
  const hitDot = SC.Stealth.checkLaserVisibility(enemyFacingWall, visibleLaser, wallSegs);
  assert.ok(hitDot, 'Enemy facing laser impact wall must detect laser');
  assert.equal(hitDot.kind, 'dot');

  // Enemy facing straight south (+PI/2) away from the laser must NOT detect it
  const enemyFacingAway = { ...enemyFacingWall, angle: Math.PI / 2 };
  assert.equal(SC.Stealth.checkLaserVisibility(enemyFacingAway, visibleLaser, wallSegs), null);

  // Enemy behind the wall at x = 350 facing west (PI) must NOT see laser blocked by wall at x = 300
  const enemyBehindWall = {
    id: 'e2',
    x: 350,
    y: 180,
    angle: Math.PI,
    alive: true,
    state: 'GUARD',
    awareness: 0,
  };
  assert.equal(SC.Stealth.checkLaserVisibility(enemyBehindWall, visibleLaser, wallSegs), null);
});

test('Tactical reloads retain +1 chambered round, dry reloads are noticeably slower, and diegetic mag-weight describes capacity accurately', () => {
  const mp9 = SC.Armory.WEAPONS.mp9s;

  // Partial reload (mag > 0) retains +1 chambered round (25 + 1 = 26) and uses faster tacReload
  const tacPlan = SC.Armory.computeReloadPlan(14, 100, mp9.magSize, mp9.tacReload, mp9.dryReload);
  assert.ok(tacPlan);
  assert.equal(tacPlan.isDry, false);
  assert.equal(tacPlan.targetCapacity, 26);
  assert.equal(tacPlan.roundsToLoad, 12);
  assert.equal(tacPlan.chamberedPlusOne, true);

  const tacRes = SC.Armory.applyReloadResult(14, 100, mp9.magSize, false);
  assert.equal(tacRes.ammo, 26);
  assert.equal(tacRes.reserve, 88);
  assert.equal(tacRes.chamberedPlusOne, true);

  // Already topped off at magSize + 1 -> no reload needed
  assert.equal(SC.Armory.computeReloadPlan(26, 88, mp9.magSize, mp9.tacReload, mp9.dryReload), null);

  // Dry reload (mag === 0) is noticeably slower (>= 1.4x tacReload) and loads exact magSize (25, no +1)
  const dryPlan = SC.Armory.computeReloadPlan(0, 100, mp9.magSize, mp9.tacReload, mp9.dryReload);
  assert.ok(dryPlan);
  assert.equal(dryPlan.isDry, true);
  assert.ok(dryPlan.duration >= tacPlan.duration * 1.4, `Dry reload (${dryPlan.duration}) must be noticeably slower than tac (${tacPlan.duration})`);
  assert.equal(dryPlan.targetCapacity, 25);
  assert.equal(dryPlan.chamberedPlusOne, false);

  const dryRes = SC.Armory.applyReloadResult(0, 100, mp9.magSize, true);
  assert.equal(dryRes.ammo, 25);
  assert.equal(dryRes.reserve, 75);
  assert.equal(dryRes.chamberedPlusOne, false);

  // Low-ammo threshold & diegetic mag weight check
  assert.equal(SC.Armory.isLowAmmoThreshold(6, 25), true);
  assert.equal(SC.Armory.isLowAmmoThreshold(10, 25), false);
  assert.equal(SC.Armory.isLowAmmoThreshold(0, 25), false);

  const wPlus = SC.Armory.describeMagWeight(26, 25);
  assert.equal(wPlus.chamberedPlusOne, true);
  assert.equal(wPlus.bars, 5);

  const wHalf = SC.Armory.describeMagWeight(12, 25);
  assert.equal(wHalf.tone, 'mid');
  assert.equal(wHalf.bars, 3);

  const wEmpty = SC.Armory.describeMagWeight(0, 25);
  assert.equal(wEmpty.tone, 'empty');
  assert.equal(wEmpty.bars, 0);
});

test('Bullet penetration: rifles punch through wooden doors & drywall with reduced damage while concrete & steel stop rounds', () => {
  const drywallRect = { x: 193, y: 0, w: 14, h: 400, material: 'drywall' };
  const concreteRect = { x: 350, y: 0, w: 14, h: 400, material: 'concrete' };

  const makeRectSegs = (r: any) => [
    { x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y, kind: 'wall', material: r.material, wallRef: r },
    { x1: r.x + r.w, y1: r.y, x2: r.x + r.w, y2: r.y + r.h, kind: 'wall', material: r.material, wallRef: r },
    { x1: r.x + r.w, y1: r.y + r.h, x2: r.x, y2: r.y + r.h, kind: 'wall', material: r.material, wallRef: r },
    { x1: r.x, y1: r.y + r.h, x2: r.x, y2: r.y, kind: 'wall', material: r.material, wallRef: r },
  ];

  const ballisticSegs = [
    { x1: 120, y1: 0, x2: 120, y2: 400, kind: 'door', material: 'wood' },
    ...makeRectSegs(drywallRect),
    ...makeRectSegs(concreteRect),
  ];

  // M4A1 rifle (penPower = 2.35): punches wood door (120) -> punches drywall (193..207) -> STOPS at concrete (350)
  const rifleTrace = SC.Ballistics.tracePenetratingRay(50, 200, 0, 500, 80, 2.35, ballisticSegs);
  assert.equal(rifleTrace.segments.length, 3);
  assert.equal(rifleTrace.segments[0].impact.material, 'wood');
  assert.equal(rifleTrace.segments[0].impact.penetrated, true);
  assert.equal(rifleTrace.segments[1].impact.material, 'drywall');
  assert.equal(rifleTrace.segments[1].impact.penetrated, true);
  assert.ok(rifleTrace.segments[1].exitImpact, 'Drywall penetration must emit exit impact on far face');
  assert.ok(rifleTrace.segments[2].x1 > 207, 'Ray must emerge cleanly past drywall far face');
  assert.equal(rifleTrace.segments[2].impact.material, 'concrete');
  assert.equal(rifleTrace.segments[2].impact.penetrated, false);
  assert.ok(rifleTrace.segments[2].damage < 80 && rifleTrace.segments[2].damage > 25, 'Penetrated shot retains reduced damage');
  assert.equal(rifleTrace.segments[2].penetratedCount, 2);

  // Stock USP-45 pistol (penPower = 0.95): punches wood door (0.68 -> 0.27 left), STOPS at drywall (cost 1.05)
  const pistolTrace = SC.Ballistics.tracePenetratingRay(50, 200, 0, 500, 58, 0.95, ballisticSegs);
  assert.equal(pistolTrace.segments.length, 2);
  assert.equal(pistolTrace.segments[0].impact.material, 'wood');
  assert.equal(pistolTrace.segments[0].impact.penetrated, true);
  assert.equal(pistolTrace.segments[1].impact.material, 'drywall');
  assert.equal(pistolTrace.segments[1].impact.penetrated, false);
});

test('Generated levels classify interior drywall vs concrete walls with no glass windows', () => {
  const sr = SC.Levels.buildSpeedrunLevel();
  assert.ok(sr.walls.some((w: any) => w.material === 'drywall'), 'Speedrun level must include interior drywall partitions');
  assert.ok(sr.walls.some((w: any) => w.material === 'concrete'), 'Speedrun level must retain reinforced concrete walls');
  assert.equal(sr.glassPanes, undefined, 'Glass mechanics must be removed from generated levels');

  const sw = SC.Levels.buildSweepFloor(1);
  assert.ok(sw.walls.some((w: any) => w.material === 'drywall'), 'Sweep floor must include interior drywall partitions');
  assert.ok(sw.walls.some((w: any) => w.material === 'concrete'), 'Sweep floor must retain reinforced concrete walls');
  assert.equal(sw.glassPanes, undefined, 'Glass mechanics must be removed from Sweep floors');
});

test('Enemy flash-exit afterglow: distance-scaled <= 0.30s, shorter muzzle/halo windows, instant wall/door cutoff, and far dimmer than hostages', () => {
  const openSegs: any[] = [];
  const conePoly = SC.Lighting.computeConePolygon(100, 200, 0, 0.55, 360, openSegs);
  const haloPoly = SC.Lighting.computeOmniPolygon(100, 200, 46, openSegs);
  const flashPoly = SC.Lighting.computeOmniPolygon(100, 200, 140, openSegs);

  const closeEnemy: any = { x: 145, y: 200, alive: true };
  const farEnemy: any = { x: 420, y: 200, alive: true };
  const enemies = [closeEnemy, farEnemy];

  // 1. Both lit by flashlight cone -> close gets longer linger than far, both strictly <= 0.30s
  const litState = {
    bodyX: 100,
    bodyY: 200,
    eyeX: 100,
    eyeY: 200,
    muzzleX: 100,
    muzzleY: 200,
    coneRange: 360,
    conePoly,
    selfHaloPoly: haloPoly,
    selfHaloRadius: 46,
    flashlightOn: true,
    flashes: [],
  };
  SC.Lighting.updateEnemyLightLinger(enemies, litState, openSegs, 0.016);
  const closeConeDur = closeEnemy.lingerDuration;
  assert.ok(closeConeDur <= 0.300001 && closeConeDur > 0.2, 'Close enemy linger capped at <= 0.30s');
  assert.ok(farEnemy.lingerDuration > 0 && farEnemy.lingerDuration < closeConeDur, 'Farther enemy gets shorter linger duration');
  assert.equal(SC.Lighting.computeEnemyLingerAlpha(closeEnemy), 0, 'Directly lit enemy does not double-draw in linger pass');

  // 2. Turn flashlight off -> both enter dim linger pass, well below spotted hostage alpha (0.64)
  const darkState = {
    ...litState,
    flashlightOn: false,
    conePoly: null,
    selfHaloPoly: null,
  };
  SC.Lighting.updateEnemyLightLinger(enemies, darkState, openSegs, 0.016);
  const closeAlpha = SC.Lighting.computeEnemyLingerAlpha(closeEnemy);
  const farAlpha = SC.Lighting.computeEnemyLingerAlpha(farEnemy);
  assert.ok(closeAlpha > 0 && closeAlpha <= 0.24, 'Lingering enemy peak alpha stays <= 0.24 (far dimmer than 0.64 hostages)');
  assert.ok(farAlpha > 0 && farAlpha < closeAlpha, 'Farther lingering enemy starts dimmer than close enemy');

  // 3. After 0.30s total, linger must completely extinguish
  SC.Lighting.updateEnemyLightLinger(enemies, darkState, openSegs, 0.30);
  assert.equal(SC.Lighting.computeEnemyLingerAlpha(closeEnemy), 0, 'Afterglow must fully end within 0.30s');
  assert.equal(SC.Lighting.computeEnemyLingerAlpha(farEnemy), 0);

  // 4. Muzzle flash & body halo trigger significantly shorter linger than close flashlight cone
  const flashInfo = SC.Lighting.computeDirectLightPersistence(130, 200, {
    bodyX: 100,
    bodyY: 200,
    flashlightOn: false,
    conePoly: null,
    selfHaloPoly: null,
    flashes: [{ x: 100, y: 200, radius: 140, alpha: 0.9, poly: flashPoly }],
  });
  const haloInfo = SC.Lighting.computeDirectLightPersistence(120, 200, {
    bodyX: 100,
    bodyY: 200,
    flashlightOn: false,
    conePoly: null,
    selfHaloPoly: haloPoly,
    selfHaloRadius: 46,
    flashes: [],
  });
  assert.ok(flashInfo.lit && flashInfo.duration <= 0.12 && flashInfo.duration < closeConeDur * 0.5, 'Muzzle flash linger is significantly shorter than flashlight cone');
  assert.ok(haloInfo.lit && haloInfo.duration <= 0.11 && haloInfo.duration < closeConeDur * 0.5, 'Body halo linger is significantly shorter than flashlight cone');

  // 5. Wall or closed door blocking LOS hides lingering enemy immediately
  const coverEnemy: any = { x: 180, y: 200, alive: true };
  SC.Lighting.updateEnemyLightLinger([coverEnemy], litState, openSegs, 0.016);
  const wallBetween = [{ x1: 140, y1: 100, x2: 140, y2: 300, kind: 'door' }];
  SC.Lighting.updateEnemyLightLinger([coverEnemy], darkState, wallBetween, 0.016);
  assert.equal(coverEnemy.lingerTimer, 0, 'Closed door or wall must immediately zero lingerTimer');
  assert.equal(SC.Lighting.computeEnemyLingerAlpha(coverEnemy), 0, 'Occluded enemy must immediately hide');
});

test('Deeper-floor Sweep archetype scaling: Sweepers on F2+, Flankers on F3+, Hostage Standoffs on F4+ with fair stats', () => {
  const f1 = SC.Levels.buildSweepFloor(1);
  assert.equal(f1.enemies.filter((e: any) => e.archetype === 'sweeper').length, 0, 'Floor 1 has no Sweepers');
  assert.equal(f1.enemies.filter((e: any) => e.archetype === 'flanker').length, 0, 'Floor 1 has no Flankers');
  assert.equal(f1.enemies.filter((e: any) => e.archetype === 'standoff').length, 0, 'Floor 1 has no Standoffs');

  const f2 = SC.Levels.buildSweepFloor(2);
  assert.ok(f2.enemies.some((e: any) => e.archetype === 'sweeper'), 'Floor 2+ must spawn a Flashlight Patrol (sweeper)');

  const f3 = SC.Levels.buildSweepFloor(3);
  const flankers3 = f3.enemies.filter((e: any) => e.archetype === 'flanker');
  assert.ok(flankers3.length >= 1, 'Floor 3+ must spawn Flankers');
  assert.equal(flankers3[0].armor, 0, 'Flankers remain unarmored glass cannons for fair counterplay');

  const f4 = SC.Levels.buildSweepFloor(4);
  const standoffs4 = f4.enemies.filter((e: any) => e.archetype === 'standoff' && e.holdingHostage);
  assert.ok(standoffs4.length >= 1, 'Floor 4+ must spawn at least one Hostage Standoff');
  const cap = standoffs4[0];
  const shieldCiv = f4.civilians.find((c: any) => c.id === cap.hostageId);
  assert.ok(shieldCiv && shieldCiv.isShieldHostage && shieldCiv.captorId === cap.id, 'Standoff captor must be paired with a shield hostage');
  const capSec = f4.sectors.find((s: any) => s.id === cap.sectorId);
  assert.ok(capSec && capSec.archetype !== 'LOBBY' && capSec.archetype !== 'STAIRWELL', 'Standoff never spawns in Lobby or Stairwell');
});

test('Flashlight Patrol beam detection and Flanker door-graph BFS route selection prefer flanking doorways', () => {
  // 1. Flashlight Patrol beam cone clips against walls & detects player inside cone
  const sweeper: any = { id: 'sw1', x: 100, y: 200, angle: 0, alive: true, archetype: 'sweeper', state: 'PATROL', beamRange: 255, beamHalfFov: 0.42 };
  const wallSegs = [{ x1: 220, y1: 120, x2: 220, y2: 280, kind: 'wall' }];
  const cone = SC.Tactics.computeSweeperCone(sweeper, wallSegs);
  assert.ok(cone && cone.poly.length >= 3);
  assert.equal(SC.Tactics.isPointInEnemyCone(180, 200, cone), true, 'Player inside sweeper beam is detected');
  assert.equal(SC.Tactics.isPointInEnemyCone(250, 200, cone), false, 'Player behind solid wall is hidden from sweeper beam');
  assert.equal(SC.Tactics.isPointInEnemyCone(100, 120, cone), false, 'Player outside sweeper cone FOV is hidden');

  // 2. Flanker BFS chooses alternate side door away from where player is aiming
  const mockLevel = {
    sectors: [
      { id: 'S_START', x: 0, y: 0, w: 200, h: 200, archetype: 'OFFICE' },
      { id: 'S_HALL', x: 0, y: 200, w: 400, h: 120, archetype: 'CORRIDOR' },
      { id: 'S_GOAL', x: 200, y: 0, w: 200, h: 200, archetype: 'STORAGE' },
    ],
    doors: [
      // Direct door on the West wall of S_GOAL (player is aiming West = PI right at this door!)
      { id: 'D_DIRECT', cx: 200, cy: 100, orientation: 'V', sectorA: 'S_START', sectorB: 'S_GOAL', lockedStairwell: false, breachOnly: false },
      // Alternate flank route via S_HALL entering S_GOAL from the South door
      { id: 'D_HALL_A', cx: 100, cy: 200, orientation: 'H', sectorA: 'S_START', sectorB: 'S_HALL', lockedStairwell: false, breachOnly: false },
      { id: 'D_SOUTH', cx: 300, cy: 200, orientation: 'H', sectorA: 'S_HALL', sectorB: 'S_GOAL', lockedStairwell: false, breachOnly: false },
    ],
  };
  const flanker: any = { x: 80, y: 100, sectorId: 'S_START', archetype: 'flanker' };
  const route = SC.Tactics.planFlankPath(flanker, 300, 100, mockLevel, Math.PI);
  assert.ok(route.length >= 3, 'Flanker computes multi-waypoint door route');
  const doorIds = route.filter((w: any) => w.door).map((w: any) => w.door.id);
  assert.ok(doorIds.includes('D_SOUTH'), 'Flanker prefers flanking South door when player is aiming straight at West door');
});

test('Hostage Standoff balance: sloppy center spray hits hostage, while precision headshot and side/rear flank hit captor cleanly', () => {
  const captor: any = { id: 'cap1', x: 300, y: 200, angle: Math.PI, alive: true, archetype: 'standoff', holdingHostage: true };
  const geom = SC.Tactics.computeStandoffGeometry(captor);
  const hostage: any = { id: 'civ1', x: geom.hostageX, y: geom.hostageY, alive: true, isShieldHostage: true };

  // 1. Sloppy center-mass shot from the front (left -> right directly into hostage center)
  const sloppyHit = SC.Tactics.resolveStandoffRayHit(150, 200, 1, 0, 300, captor, hostage);
  assert.ok(sloppyHit && sloppyHit.kind === 'civilian', 'Center-mass spray from the front hits the human shield');

  // 2. Clean precision shot aimed straight at captor's exposed peeked head (y = exposedHeadY)
  const headDx = geom.exposedHeadX - 150;
  const headDy = geom.exposedHeadY - 200;
  const headLen = Math.hypot(headDx, headDy);
  const headHit = SC.Tactics.resolveStandoffRayHit(150, 200, headDx / headLen, headDy / headLen, 300, captor, hostage);
  assert.ok(headHit && headHit.kind === 'enemy' && headHit.isHeadshot, 'Aimed shot at exposed head scores a clean headshot past the hostage');

  // 3. Flank shot from behind/side (right -> left directly into captor's exposed back)
  const rearHit = SC.Tactics.resolveStandoffRayHit(420, 200, -1, 0, 300, captor, hostage);
  assert.ok(rearHit && rearHit.kind === 'enemy', 'Rear/side flank shot hits captor directly without harming hostage');
});

test('Enemy flashlight cone stays invisible behind closed doors and appears once the door opens', () => {
  // Dividing wall at x=200 with a 60px doorway from y=170 to y=230
  const wallSegs = [
    { x1: 200, y1: 0, x2: 200, y2: 170, kind: 'wall', material: 'concrete' },
    { x1: 200, y1: 230, x2: 200, y2: 400, kind: 'wall', material: 'concrete' },
  ];
  const door = {
    hingeX: 200,
    hingeY: 170,
    baseAngle: Math.PI * 0.5,
    currentAngle: 0,
    length: 60,
    width: 60,
    openProgress: 0,
    breached: false,
    material: 'wood',
  };
  const level = { wallSegments: wallSegs, props: [], doors: [door] };

  const sweeper = { id: 'sw_door', alive: true, archetype: 'sweeper', state: 'PATROL', x: 310, y: 200, angle: Math.PI, beamRange: 255, beamHalfFov: 0.42 };

  // 1. Door CLOSED: player at (120, 200) must NOT see the sweeper's flashlight at all
  const closedSegs = SC.Lighting.collectOpaqueSegments(level);
  const closedCone = SC.Tactics.computeSweeperCone(sweeper, closedSegs);
  assert.ok(closedCone, 'Sweeper cone exists on its own side of the door');
  assert.equal(
    SC.Tactics.isEnemyConeVisible(120, 200, closedCone, closedSegs),
    false,
    'Sweeper flashlight is invisible while the separating door is closed'
  );
  const closedLos = SC.Lighting.computeVisibilityPolygon(120, 200, 500, closedSegs);
  assert.equal(
    SC.Lighting.pointInPolygon(260, 200, closedLos),
    false,
    'Player visibility polygon does not cross a closed door'
  );

  // 2. Door OPEN: player at (120, 200) immediately sees the sweeper's beam through the open doorway
  door.currentAngle = Math.PI * 0.52;
  door.openProgress = 1;
  const openSegs = SC.Lighting.collectOpaqueSegments(level);
  const openCone = SC.Tactics.computeSweeperCone(sweeper, openSegs);
  assert.equal(
    SC.Tactics.isEnemyConeVisible(120, 200, openCone, openSegs),
    true,
    'Sweeper flashlight becomes visible once the separating door opens'
  );
  const openLos = SC.Lighting.computeVisibilityPolygon(120, 200, 500, openSegs);
  assert.equal(
    SC.Lighting.pointInPolygon(260, 200, openLos),
    true,
    'Player visibility polygon extends through the open doorway'
  );
});

test('Kill Cam hit history prunes stale hits, tracks assisters, and samples multi-segment penetration paths accurately', () => {
  const hist = SC.KillCam.createHitHistory();
  // Stale hit 25s earlier should be pruned when fatal hit occurs at t=30s
  SC.KillCam.recordIncomingHit(hist, {
    shooterId: 'e_old',
    shooterArchetype: 'guard',
    shooterWeapon: 'mp9s',
    shooterX: 100,
    shooterY: 100,
    impactX: 200,
    impactY: 100,
    damage: 13,
    isFatal: false,
    timestamp: 5,
  });
  // Recent assister hit 3s before death
  SC.KillCam.recordIncomingHit(hist, {
    shooterId: 'e_assist',
    shooterArchetype: 'sweeper',
    shooterWeapon: 'mp9s',
    shooterX: 180,
    shooterY: 260,
    impactX: 300,
    impactY: 200,
    damage: 13,
    isFatal: false,
    timestamp: 27,
  });
  // Fatal wall-banging shot through drywall at t=30s
  SC.KillCam.recordIncomingHit(hist, {
    shooterId: 'e_killer',
    shooterArchetype: 'flanker',
    shooterWeapon: 'm4a1',
    shooterX: 100,
    shooterY: 200,
    impactX: 300,
    impactY: 200,
    damage: 18,
    isFatal: true,
    penetratedMaterials: ['drywall'],
    segments: [
      { x1: 100, y1: 200, x2: 200, y2: 200, penetrated: false },
      { x1: 200, y1: 200, x2: 300, y2: 200, penetrated: true, material: 'drywall', entryX: 200, entryY: 200 },
    ],
    timestamp: 30,
  });

  const fatal = hist[hist.length - 1];
  const kc = SC.KillCam.buildKillCamState(fatal, hist, {
    mode: 'sweep',
    floorNumber: 4,
    levelWidth: 1200,
    levelHeight: 900,
    viewW: 1440,
    viewH: 900,
  });

  assert.equal(kc.recentHits.length, 1, 'Stale hit >15s old is pruned while recent hit is kept');
  assert.equal(kc.recentHits[0].shooterId, 'e_assist', 'Recent hit references the assisting shooter');
  assert.deepEqual(kc.assisterIds, ['e_assist'], 'Assister IDs exclude killer and include recent wounders');

  const midSample = SC.KillCam.samplePolylineAtProgress(fatal.segments, 0.75);
  assert.ok(Math.abs(midSample.tipX - 250) < 0.5, '75% progress along 200px total path lands at x=250');
  assert.equal(midSample.penetrationNodes.length, 1, 'Penetration node at x=200 is emitted once projectile crosses wall');
  assert.equal(midSample.penetrationNodes[0].material, 'drywall', 'Penetration node preserves drywall material');
});

test('Kill Cam 3-phase evaluator pans from killer to player along fatal shot and completes cleanly at 4.0s', () => {
  const hist = SC.KillCam.createHitHistory();
  SC.KillCam.recordIncomingHit(hist, {
    shooterId: 'e_k',
    shooterArchetype: 'flanker',
    shooterWeapon: 'm4a1',
    shooterX: 120,
    shooterY: 160,
    impactX: 520,
    impactY: 160,
    damage: 18,
    isFatal: true,
    timestamp: 12,
  });
  const kc = SC.KillCam.buildKillCamState(hist[0], hist, {
    mode: 'sweep',
    floorNumber: 3,
    levelWidth: 1200,
    levelHeight: 900,
    viewW: 1440,
    viewH: 900,
  });

  const fLock = SC.KillCam.evaluateKillCamFrame(kc, 0.2);
  assert.equal(fLock.phase, 'LOCK_ON', 'Starts in LOCK_ON phase');
  assert.equal(fLock.cameraX, 120, 'LOCK_ON centers camera on killer');
  assert.equal(fLock.projectileProgress, 0, 'Projectile has not launched yet during LOCK_ON');

  const fFlight = SC.KillCam.evaluateKillCamFrame(kc, 1.45);
  assert.equal(fFlight.phase, 'FLIGHT', 'Transitions to FLIGHT phase mid-replay');
  assert.ok(fFlight.cameraX > 200 && fFlight.cameraX < 440, 'Camera tracks projectile midpoint between killer and victim');
  assert.ok(fFlight.projectileProgress > 0.2 && fFlight.projectileProgress < 0.8, 'Projectile smoothly animates along line');

  const fImpact = SC.KillCam.evaluateKillCamFrame(kc, 2.9);
  assert.equal(fImpact.phase, 'IMPACT', 'Reaches IMPACT phase after bullet lands');
  assert.equal(fImpact.projectileProgress, 1, 'Full fatal trajectory line is drawn on IMPACT');
  assert.ok(fImpact.cameraZoom < fLock.cameraZoom, 'Camera zooms out during IMPACT to reveal broader floor context');
  assert.equal(fImpact.done, false, 'Not done before 4.0s');

  const fDone = SC.KillCam.evaluateKillCamFrame(kc, 4.05);
  assert.equal(fDone.done, true, 'Kill Cam finishes cleanly at duration');
});

test('Room hostile clearing tracks physical enemy movement across sectors without ghost counts', () => {
  const secA = { id: 'S-A', x: 0, y: 0, w: 200, h: 200 };
  const secB = { id: 'S-B', x: 200, y: 0, w: 200, h: 200 };
  const sectors = [secA, secB];

  // Enemy spawned in S-A but physically walked into S-B while sectorId hasn't caught up yet
  const flanker = { id: 'e1', alive: true, sectorId: 'S-A', x: 260, y: 100 };
  assert.equal(
    SC.Lighting.isSectorClearOfHostiles(secA, [flanker], sectors),
    true,
    'Origin room S-A is clear once the enemy physically leaves into S-B'
  );
  assert.equal(
    SC.Lighting.isSectorClearOfHostiles(secB, [flanker], sectors),
    false,
    'Destination room S-B is NOT clear while the enemy physically stands inside it'
  );
});

test('Daily Tower deterministic seeding produces identical 5-story buildings per date and distinct buildings across dates', () => {
  const d1 = '2026-12-19';
  const d2 = '2026-12-20';

  // Identical date + floor always produces identical seed and floor geometry
  const seedA = SC.Daily.hashDailySeed(d1, 3);
  const seedB = SC.Daily.hashDailySeed(d1, 3);
  const seedNextDay = SC.Daily.hashDailySeed(d2, 3);
  const seedFloor4 = SC.Daily.hashDailySeed(d1, 4);

  assert.equal(seedA, seedB);
  assert.notEqual(seedA, seedNextDay);
  assert.notEqual(seedA, seedFloor4);

  const f3First = SC.Daily.buildDailyFloor(d1, 3);
  const f3Replay = SC.Daily.buildDailyFloor(d1, 3);
  assert.equal(f3First.isDaily, true);
  assert.equal(f3First.dailyDateKey, d1);
  assert.equal(f3First.layoutName, f3Replay.layoutName);
  assert.equal(f3First.modifier, f3Replay.modifier);
  assert.equal(f3First.enemies.length, f3Replay.enemies.length);
  assert.deepEqual(
    f3First.enemies.map((e: any) => ({ x: Math.round(e.x), y: Math.round(e.y), arch: e.archetype })),
    f3Replay.enemies.map((e: any) => ({ x: Math.round(e.x), y: Math.round(e.y), arch: e.archetype }))
  );

  // Manifest builds all 5 floors cleanly with zero hostiles in Stairwell or Lobby
  const manifest = SC.Daily.buildDailyTowerManifest(d1, 5);
  assert.equal(manifest.floors.length, 5);
  assert.ok(manifest.codename.startsWith('OP '));
  assert.equal(manifest.seedCode.length, 6);
  for (let f = 1; f <= 5; f++) {
    const lvl = SC.Daily.buildDailyFloor(d1, f);
    const stair = lvl.sectors.find((s: any) => s.archetype === 'STAIRWELL');
    const lobby = lvl.sectors.find((s: any) => s.archetype === 'LOBBY');
    assert.equal(
      lvl.enemies.filter((e: any) => e.sectorId === stair.id || e.sectorId === lobby.id).length,
      0,
      `Daily Floor ${f} must never spawn hostiles inside Lobby or locked Stairwell`
    );
  }
});

test('Daily Tower save persistence tracks attempts, first clear bonus flag, and fastest clear PB cleanly', () => {
  const save = SC.Armory.mergeSave({ credits: 200 });
  assert.ok(save.daily && typeof save.daily.records === 'object');

  const dateKey = '2026-12-19';
  // Attempt 1: partial 3/5 floors
  const r1 = SC.Daily.recordDailyAttempt(save, dateKey, {
    floorsCleared: 3,
    completed: false,
    totalTime: 142.5,
    rating: 'B',
    netSc: 180,
    weapon: 'MP9-S',
  });
  assert.equal(r1.isFirstClear, false);
  assert.equal(r1.isNewBest, true);
  assert.equal(save.daily.records[dateKey].bestFloors, 3);
  assert.equal(save.daily.records[dateKey].attempts, 1);

  // Attempt 2: full 5/5 clear -> triggers isFirstClear
  const r2 = SC.Daily.recordDailyAttempt(save, dateKey, {
    floorsCleared: 5,
    completed: true,
    totalTime: 245.2,
    rating: 'A',
    netSc: 490,
    weapon: 'MK18',
  });
  assert.equal(r2.isFirstClear, true);
  assert.equal(r2.isNewBest, true);
  assert.equal(save.daily.records[dateKey].completed, true);
  assert.equal(save.daily.records[dateKey].bestTime, 245.2);
  assert.equal(save.daily.records[dateKey].bestRating, 'A');

  // Attempt 3: faster 5/5 clear -> updates PB time & grade, NOT first clear
  const r3 = SC.Daily.recordDailyAttempt(save, dateKey, {
    floorsCleared: 5,
    completed: true,
    totalTime: 198.4,
    rating: 'S',
    netSc: 410,
    weapon: 'MK18',
  });
  assert.equal(r3.isFirstClear, false);
  assert.equal(r3.isNewBest, true);
  assert.equal(save.daily.records[dateKey].bestTime, 198.4);
  assert.equal(save.daily.records[dateKey].bestRating, 'S');
  assert.equal(save.daily.records[dateKey].attempts, 3);
});

test('Tactical After-Action Blueprint records path/events, scrubs timeline accurately, fits aspect ratio, and grades runs transparently', () => {
  const lvl = SC.Daily.buildDailyFloor('2026-12-19', 1);
  const rec = SC.AAR.createFloorRecord(lvl, { mode: 'sweep', floorNumber: 1, isDaily: true });

  // Path sampling deduplicates micro jitter and records meaningful strides
  assert.equal(SC.AAR.samplePathPoint(rec, 100, 100, 0, true), true);
  assert.equal(SC.AAR.samplePathPoint(rec, 103, 102, 0.1, false), false);
  assert.equal(SC.AAR.samplePathPoint(rec, 125, 100, 1.0, false), true);
  assert.equal(SC.AAR.samplePathPoint(rec, 180, 140, 2.0, false), true);
  assert.equal(rec.path.length, 3);

  // Events update floor counters cleanly
  SC.AAR.recordEvent(rec, { type: 'breach', x: 140, y: 110, t: 0.8 });
  SC.AAR.recordEvent(rec, { type: 'kill', x: 200, y: 150, px: 125, py: 100, t: 1.4, headshot: true });
  SC.AAR.recordEvent(rec, { type: 'kia', x: 180, y: 140, sx: 260, sy: 140, t: 2.0, fatal: true });
  SC.AAR.finalizeFloorRecord(rec, lvl, { duration: 2.0, playerX: 180, playerY: 140, kia: true });

  assert.equal(rec.breaches, 1);
  assert.equal(rec.kills, 1);
  assert.equal(rec.headshots, 1);
  assert.equal(rec.kia, true);

  // Timeline filter at t=1.0 includes breach (0.8s) but hides kill (1.4s) & kia (2.0s)
  const mid = SC.AAR.filterRecordByTime(rec, 1.0);
  assert.equal(mid.events.length, 1);
  assert.equal(mid.events[0].type, 'breach');
  assert.equal(mid.path.length, 2);

  // Blueprint transform preserves world bounds inside canvas margins without clipping
  const tf = SC.AAR.computeBlueprintTransform(rec, 600, 390, 28);
  assert.ok(tf.scale > 0);
  assert.ok(tf.offsetX >= 27);
  assert.ok(tf.offsetY >= 27);
  assert.ok(tf.offsetX + tf.drawW <= 600 - 27);
  assert.ok(tf.offsetY + tf.drawH <= 390 - 25);

  // Transparent rating rewards clean daily clear with high accuracy, penalizes civilian hits
  const gradeS = SC.AAR.computeTacticalRating({
    outcome: 'daily_clear',
    shotsFired: 40,
    shotsHit: 36,
    kills: 35,
    headshots: 18,
    cleanBreaches: 3,
    civHits: 0,
    floorsCleared: 5,
  });
  assert.equal(gradeS.grade, 'S');

  const gradeBad = SC.AAR.computeTacticalRating({
    outcome: 'compromised',
    shotsFired: 50,
    shotsHit: 10,
    kills: 4,
    headshots: 0,
    civHits: 3,
    floorsCleared: 0,
  });
  assert.equal(gradeBad.grade, 'D');
});

