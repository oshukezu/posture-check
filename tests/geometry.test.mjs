import test from 'node:test';
import assert from 'node:assert/strict';
import { tilt, lean, cva, metrics, cameraLevel, isLevel, autoMask, bodyTurn } from '../app/js/geometry.js';
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);

test('受檢者左肩較高為正值', () => {
  near(tilt({ x: 100, y: 200 }, { x: 200, y: 100 }), 45);
  near(tilt({ x: 100, y: 100 }, { x: 200, y: 200 }), -45);
  const p = { earR: { x: 0, y: 10 }, earL: { x: 100, y: 0 }, shoulderR: { x: 0, y: 0 }, shoulderL: { x: 100, y: 10 }, hipR: { x: 0, y: 0 }, hipL: { x: 100, y: 0 } };
  assert.deepEqual(metrics('front', p).map((m) => m.direction), ['右側較高', '水平', '向右側傾']);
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
