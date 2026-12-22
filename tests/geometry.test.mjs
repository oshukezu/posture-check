import test from 'node:test';
import assert from 'node:assert/strict';
import { tilt, lean, cva, metrics, cameraLevel, isLevel, autoMask, bodyTurn, bodySway, stickFigure, handsOnHips, handAtHip, defaultPoints, poseCheck, poseTemplate, moveSpeed } from '../app/js/geometry.js';
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);

test('受檢者左肩較高為正值', () => {
  near(tilt({ x: 100, y: 200 }, { x: 200, y: 100 }), 45);
  near(tilt({ x: 100, y: 100 }, { x: 200, y: 200 }), -45);
  const p = { earR: { x: 0, y: 10 }, earL: { x: 100, y: 0 }, shoulderR: { x: 0, y: 0 }, shoulderL: { x: 100, y: 10 }, handR: { x: 0, y: 80 }, handL: { x: 100, y: 80 } };
  assert.deepEqual(metrics('front', p).map((m) => m.direction), ['右側較高', '水平', '向右側傾', '垂直']);
});
test('前傾方向不受面向左右影響', () => {
  near(lean({ x: 100, y: 200 }, { x: 200, y: 100 }, 1), 45);
  near(lean({ x: 100, y: 200 }, { x: 0, y: 100 }, -1), 45);
  near(lean({ x: 100, y: 200 }, { x: 0, y: 100 }, 1), -45);
});
test('CVA', () => {
  near(cva({ x: 0, y: 100 }, { x: 100, y: 0 }, 1), 45);
  near(cva({ x: 100, y: 100 }, { x: 0, y: 0 }, -1), 45);
});
test('手機直立時水平，不受 gamma 跳動影響', () => {
  for (const g of [-80, 0, 45, 90]) { const l = cameraLevel(90, g); near(l.pitch, 0); near(l.roll, 0); }
});
test('俯仰與側傾', () => {
  near(cameraLevel(85, 0).pitch, 5);
  near(cameraLevel(95, 0).pitch, -5);
  assert.equal(isLevel(cameraLevel(88.5, 0)), true);
  assert.equal(isLevel(cameraLevel(87, 0)), false);
  near(cameraLevel(0, 0).pitch, 90);
});
test('橫向握持：兩個方向直立時皆為水平', () => {
  // 右側朝上（angle 90）：gamma=-90；左側朝上（angle 270）：gamma=90
  for (const [g, a] of [[-90, 90], [90, 270]]) { const l = cameraLevel(0, g, a); near(l.pitch, 0); near(l.roll, 0); }
});
test('遮蔽範圍涵蓋雙耳', () => {
  const p = { earR: { x: 40, y: 50 }, earL: { x: 60, y: 50 }, shoulderR: { x: 20, y: 80 }, shoulderL: { x: 80, y: 80 } };
  const k = autoMask('front', p);
  assert.ok(Math.hypot(k.x - 40, k.y - 50) < k.r);
});
test('關節角：站直、彎曲與膝部偏後', () => {
  const side = (o) => ({ ear: { x: 0, y: -60 }, shoulder: { x: 0, y: -50 }, hip: { x: 0, y: 0 }, knee: { x: 0, y: 40 }, ankle: { x: 0, y: 80 }, toe: { x: 15, y: 80 }, ...o });
  const legs = (p, f = 1) => metrics('side', p, f).filter((m) => m.leg).map((m) => [m.value, m.direction]);
  assert.deepEqual(legs(side()), [[180, '伸直'], [180, '伸直'], [90, '']]);
  assert.equal(legs(side({ knee: { x: 5, y: 40 } }))[1][1], '彎曲');
  assert.equal(legs(side({ knee: { x: -5, y: 40 } }))[1][1], '膝部偏後');
  assert.equal(legs(side({ knee: { x: -5, y: 40 } }), -1)[1][1], '彎曲');
  const sit = side({ knee: { x: 40, y: 0 }, ankle: { x: 40, y: 40 }, toe: { x: 55, y: 40 } });
  assert.deepEqual(legs(sit), [[90, '彎曲'], [90, '彎曲'], [90, '']]);
  assert.equal(metrics('side', { ear: { x: 0, y: 0 }, shoulder: { x: 0, y: 1 }, hip: { x: 0, y: 2 } }).length, 2);
});
test('身體方向', () => {
  // 受檢者向左或向右轉 a 度；0＝正對鏡頭
  const body = (a) => { const c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180); return { shoulderL: { x: c * 0.2, z: s * 0.2 }, shoulderR: { x: -c * 0.2, z: -s * 0.2 }, hipL: { x: c * 0.1, z: s * 0.1 }, hipR: { x: -c * 0.1, z: -s * 0.1 } }; };
  near(bodyTurn('front', body(30)).deg, 30);
  assert.equal(bodyTurn('front', body(-15)).ok, true);
  assert.equal(bodyTurn('front', body(30)).ok, false);
  assert.equal(bodyTurn('front', body(180)).back, true);
  for (const a of [90, -90, 100, 75]) assert.equal(bodyTurn('side', body(a)).ok, true);
  near(bodyTurn('side', body(45)).deg, 45);
});
test('正面側傾：畫面右側為受檢者左側', () => {
  const p = (dx) => ({ earR: { x: 40, y: 0 }, earL: { x: 60, y: 0 }, shoulderR: { x: 30 + dx, y: 20 }, shoulderL: { x: 70 + dx, y: 20 }, hipR: { x: 40, y: 60 }, hipL: { x: 60, y: 60 }, handR: { x: 35, y: 60 }, handL: { x: 65, y: 60 } });
  const trunk = (dx) => metrics('front', p(dx)).find((m) => m.key === 'trunkSide');
  assert.deepEqual([trunk(40).value, trunk(40).direction], [45, '向左側傾']);
  assert.equal(trunk(-10).direction, '向右側傾');
  const feet = { x: 50, y: 120 };
  assert.equal(bodySway(p(0), feet).ok, true);
  assert.equal(bodySway(p(10), feet).ok, false);
  assert.ok(bodySway(p(10), feet).deg > 0 && bodySway(p(-10), feet).deg < 0);
});
test('火柴人：髖部未確認或關節看不清楚時為推測', () => {
  const at = (x, y, sure = true) => ({ x, y, sure });
  const p = { earR: at(40, 0), earL: at(60, 0), shoulderR: at(30, 20), shoulderL: at(70, 20), hipR: at(40, 60), hipL: at(60, 60), handR: at(35, 50), handL: at(65, 50) };
  const limbs = { elbowR: at(25, 40), wristR: at(25, 60, false), elbowL: at(75, 40), wristL: at(75, 60), kneeR: at(40, 90), ankleR: at(40, 120), kneeL: at(60, 90), ankleL: at(60, 120) };
  const sure = (a, b, o) => stickFigure('front', p, limbs, o).lines.find(([s, e]) => s === a && e === b)[2];
  assert.equal(stickFigure('front', p, limbs).lines.length, 13);
  assert.equal(sure(p.hipR, p.hipL), false);
  assert.equal(sure(p.hipR, p.hipL, { hipChecked: true }), true);
  assert.equal(sure(p.shoulderR, limbs.elbowR), true);
  assert.equal(sure(limbs.elbowR, limbs.wristR), false);
});
test('火柴人：側面的腿沿用人工標點', () => {
  const p = { ear: { x: 0, y: 0 }, shoulder: { x: 0, y: 20 }, hip: { x: 0, y: 60 }, knee: { x: 9, y: 90 } };
  const { lines } = stickFigure('side', p, { knee: { x: 1, y: 90, sure: true }, ankle: { x: 1, y: 120, sure: true } });
  assert.ok(lines.some(([, e]) => e.x === 9) && !lines.some(([, e]) => e.x === 1 && e.y === 90));
});
test('正面叉腰：骨盆取雙手連線，並辨識垂放與交握', () => {
  const p = defaultPoints('front', 1000, 2000);
  const crest = (q) => metrics('front', q).find((m) => m.key === 'crest').direction;
  assert.equal(crest(p), '水平');
  assert.equal(crest({ ...p, handL: { ...p.handL, y: p.handL.y - 30 } }), '左側較高');
  assert.equal(handsOnHips(p), true);
  assert.equal(handsOnHips({ ...p, handR: { ...p.handR, y: p.hipR.y + 200 } }), false);
  assert.equal(handsOnHips({ ...p, handR: { x: 490, y: p.handR.y }, handL: { x: 510, y: p.handL.y } }), false);
});
test('側面手貼髖側', () => {
  const p = { shoulder: { x: 0, y: 0 }, hip: { x: 0, y: 100 } }, elbow = { x: -5, y: 50 };
  assert.equal(handAtHip(p, elbow, { x: 0, y: 95 }, { x: 0, y: 105 }), true);
  assert.equal(handAtHip(p, elbow, { x: 0, y: 130 }, { x: 0, y: 145 }), false); // 手太低
  assert.equal(handAtHip(p, elbow, { x: 40, y: 90 }, { x: 45, y: 95 }), false); // 手在身前
  assert.equal(handAtHip(p, { x: -50, y: 50 }, { x: 0, y: 90 }, { x: 5, y: 90 }), false); // 叉腰
});
test('即時動作檢查', () => {
  const found = (view, mode, o = {}) => ({ ...poseTemplate(view, mode, 600, 1000), uncertain: [], turn: { ok: true }, feet: {}, legs: {}, handOnHip: true, ...o });
  // 範本本身必須通過檢查
  for (const v of ['front', 'side']) for (const m of ['guided', 'sit']) assert.equal(poseCheck(v, m, found(v, m)).ok, true, `${v} ${m}`);
  const t = poseTemplate('side', 'guided', 600, 1000);
  assert.equal(handAtHip(t.points, t.limbs.elbow, t.limbs.wrist, t.limbs.wrist), true);
  assert.equal(poseCheck('front', 'guided', null).ok, false);
  assert.match(poseCheck('front', 'guided', found('front', 'guided', { feet: null })).msg, /退後/);
  assert.match(poseCheck('side', 'guided', found('side', 'guided', { turn: { ok: false } })).msg, /側身/);
  assert.match(poseCheck('side', 'guided', found('side', 'guided', { handOnHip: false })).msg, /大腿外側/);
  const down = found('front', 'guided');
  Object.assign(down.points, { handR: { x: 0, y: 700 }, handL: { x: 600, y: 700 } });
  assert.match(poseCheck('front', 'guided', down).msg, /叉腰/);
});
test('移動速度以軀幹長為單位', () => {
  const a = poseTemplate('front', 'guided', 600, 1000).points, torso = a.hipR.y - a.shoulderR.y;
  const b = Object.fromEntries(Object.entries(a).map(([k, q]) => [k, { x: q.x + torso, y: q.y }]));
  near(moveSpeed(a, a, 1), 0); near(moveSpeed(a, b, 2), 0.5);
});
