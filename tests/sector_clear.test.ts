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

for (const file of ['armory.js', 'lighting.js', 'levels.js']) {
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

    // Lobby always has 0 hostiles
    const lobby = level.sectors.find((s: any) => s.archetype === 'LOBBY');
    assert.ok(lobby);
    const lobbyHostiles = level.enemies.filter((e: any) => e.sectorId === lobby.id);
    assert.equal(lobbyHostiles.length, 0, `Floor ${floor} Lobby must have 0 hostiles`);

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

test('Bullet penetration: rifles punch through drywall, wood doors & glass with reduced damage while concrete & steel stop rounds', () => {
  const drywallRect = { x: 193, y: 0, w: 14, h: 400, material: 'drywall' };
  const concreteRect = { x: 350, y: 0, w: 14, h: 400, material: 'concrete' };
  const glassPane = { id: 'g1', x1: 120, y1: 0, x2: 120, y2: 400, intact: true };

  const makeRectSegs = (r: any) => [
    { x1: r.x, y1: r.y, x2: r.x + r.w, y2: r.y, kind: 'wall', material: r.material, wallRef: r },
    { x1: r.x + r.w, y1: r.y, x2: r.x + r.w, y2: r.y + r.h, kind: 'wall', material: r.material, wallRef: r },
    { x1: r.x + r.w, y1: r.y + r.h, x2: r.x, y2: r.y + r.h, kind: 'wall', material: r.material, wallRef: r },
    { x1: r.x, y1: r.y + r.h, x2: r.x, y2: r.y, kind: 'wall', material: r.material, wallRef: r },
  ];

  const ballisticSegs = [
    { x1: glassPane.x1, y1: glassPane.y1, x2: glassPane.x2, y2: glassPane.y2, kind: 'glass', material: 'glass', glassRef: glassPane },
    ...makeRectSegs(drywallRect),
    ...makeRectSegs(concreteRect),
  ];

  // M4A1 rifle (penPower = 2.35): punches glass (120) -> punches drywall (193..207) -> STOPS at concrete (350)
  const rifleTrace = SC.Ballistics.tracePenetratingRay(50, 200, 0, 500, 80, 2.35, ballisticSegs);
  assert.equal(rifleTrace.segments.length, 3);
  assert.equal(rifleTrace.segments[0].impact.material, 'glass');
  assert.equal(rifleTrace.segments[0].impact.penetrated, true);
  assert.equal(rifleTrace.segments[1].impact.material, 'drywall');
  assert.equal(rifleTrace.segments[1].impact.penetrated, true);
  assert.ok(rifleTrace.segments[1].exitImpact, 'Drywall penetration must emit exit impact on far face');
  assert.ok(rifleTrace.segments[2].x1 > 207, 'Ray must emerge cleanly past drywall far face');
  assert.equal(rifleTrace.segments[2].impact.material, 'concrete');
  assert.equal(rifleTrace.segments[2].impact.penetrated, false);
  assert.ok(rifleTrace.segments[2].damage < 80 && rifleTrace.segments[2].damage > 35, 'Penetrated shot retains reduced damage');
  assert.equal(rifleTrace.segments[2].penetratedCount, 1);

  // Stock USP-45 pistol (penPower = 0.95): punches glass (0.25 -> 0.70 left), STOPS at drywall (cost 1.05)
  const pistolTrace = SC.Ballistics.tracePenetratingRay(50, 200, 0, 500, 58, 0.95, ballisticSegs);
  assert.equal(pistolTrace.segments.length, 2);
  assert.equal(pistolTrace.segments[0].impact.material, 'glass');
  assert.equal(pistolTrace.segments[0].impact.penetrated, true);
  assert.equal(pistolTrace.segments[1].impact.material, 'drywall');
  assert.equal(pistolTrace.segments[1].impact.penetrated, false);
});

test('Generated levels classify interior drywall vs concrete and carve transparent interior glass windows that pass flashlight rays', () => {
  const sr = SC.Levels.buildSpeedrunLevel();
  assert.ok(sr.walls.some((w: any) => w.material === 'drywall'), 'Speedrun level must include interior drywall partitions');
  assert.ok(sr.walls.some((w: any) => w.material === 'concrete'), 'Speedrun level must retain reinforced concrete walls');
  assert.ok(sr.glassPanes && sr.glassPanes.length >= 1, 'Speedrun level must include interior glass windows');

  // Glass pane must NOT block flashlight rays (opaqueSegments), yet MUST appear in ballisticSegments while intact
  const g = sr.glassPanes[0];
  const opaque = SC.Lighting.collectOpaqueSegments(sr);
  const ballistic = SC.Ballistics.collectBallisticSegments(sr, opaque);
  assert.ok(ballistic.length > opaque.length, 'Intact glass must be included in ballisticSegments but omitted from opaqueSegments');

  const nx = g.orientation === 'H' ? 0 : 28;
  const ny = g.orientation === 'H' ? 28 : 0;
  assert.equal(
    SC.Lighting.hasLineOfSight(g.cx - nx, g.cy - ny, g.cx + nx, g.cy + ny, opaque),
    true,
    'Flashlight and line of sight must pass cleanly through interior glass windows'
  );
});






