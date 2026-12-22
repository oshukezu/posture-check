import { bodyTurn, handAtHip, POINTS } from './geometry.js';

/**
 * 關鍵點偵測介面。要改接診所地端 API 時，另寫一個具有相同 detect() 的物件，
 * 並替換檔案底部的 `detector`；若 API 在不同主機，需同步調整 index.html 的 CSP connect-src。
 *
 *   detect(canvas, view) → null（找不到人）或
 *   { points, legs, facing, people, uncertain: string[], limbs, feet, handOnHip, turn }，座標為影像像素
 *   legs：側面的膝、踝、足尖；未完整入鏡時為 null
 *   limbs：火柴人用的肘、腕、膝、踝 { x, y, sure }；可能落在畫面外，sure 為 false 表示推測
 *   feet：正面的雙踝中點；雙腳未入鏡或被遮住時為 null
 *   handOnHip：側面的手掌是否在髖部旁；成立時 points.hip 取手掌中心，否則為 AI 估計的髖關節
 *   turn：身體方向估計，見 geometry.js 的 bodyTurn；無法估計時為 null
 */
const mediapipe = {
  _load: null,
  ready: false,
  load() {
    return (this._load ??= (async () => {
      const { FilesetResolver, PoseLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
      const base = new URL('../', import.meta.url);
      const files = await FilesetResolver.forVisionTasks(new URL('vendor/mediapipe/wasm', base).href);
      const model = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: new URL('models/pose_landmarker_full.task', base).href, delegate: 'CPU' },
        runningMode: 'IMAGE',
        numPoses: 2,
      });
      this.ready = true;
      return model;
    })().catch((e) => { this._load = null; throw e; }));
  },
  async detect(canvas, view) {
    const result = (await this.load()).detect(canvas);
    const poses = result.landmarks ?? [];
    if (!poses.length) return null;
    const { width: w, height: h } = canvas;
    // 多人入鏡時，取軀幹最大的一位
    const torso = (l) => Math.hypot((l[11].x + l[12].x - l[23].x - l[24].x) * w, (l[11].y + l[12].y - l[23].y - l[24].y) * h);
    const lm = poses.reduce((a, b) => (torso(b) > torso(a) ? b : a));
    const pt = (i) => ({ x: Math.min(w, Math.max(0, lm[i].x * w)), y: Math.min(h, Math.max(0, lm[i].y * h)) });
    const vis = (i) => lm[i].visibility ?? 1;
    const world = result.worldLandmarks?.[poses.indexOf(lm)];
    const turn = world ? bodyTurn(view, { shoulderL: world[11], shoulderR: world[12], hipL: world[23], hipR: world[24] }) : null;
    const inside = (i) => lm[i].x >= 0 && lm[i].x <= 1 && lm[i].y >= 0 && lm[i].y <= 1;
    let map;
    let feet = null;
    const limb = (i) => ({ x: lm[i].x * w, y: lm[i].y * h, sure: inside(i) && vis(i) >= 0.6 });
    const LEFT = { elbow: 13, wrist: 15, knee: 25, ankle: 27 }; // 右側編號為左側加 1
    const side = (right, suffix = '') => Object.fromEntries(Object.entries(LEFT).map(([k, i]) => [k + suffix, limb(i + right)]));
    let limbs;
    let handOnHip = false;
    let legs = null;
    let facing = 1;
    if (view === 'front') {
      limbs = { ...side(1, 'R'), ...side(0, 'L') };
      map = { earR: 8, earL: 7, shoulderR: 12, shoulderL: 11, hipR: 24, hipL: 23, handR: 16, handL: 15 };
      if ([27, 28].every((i) => inside(i) && vis(i) >= 0.6)) feet = { x: (pt(27).x + pt(28).x) / 2, y: (pt(27).y + pt(28).y) / 2 };
    } else {
      const left = vis(7) + vis(11) + vis(23) >= vis(8) + vis(12) + vis(24);
      map = left ? { ear: 7, shoulder: 11, hip: 23 } : { ear: 8, shoulder: 12, hip: 24 };
      limbs = side(left ? 0 : 1);
      facing = lm[0].x >= lm[map.ear].x ? 1 : -1;
      const ids = left ? { knee: 25, ankle: 27, toe: 31 } : { knee: 26, ankle: 28, toe: 32 };
      if (Object.values(ids).every(inside)) {
        legs = { points: Object.fromEntries(Object.entries(ids).map(([k, i]) => [k, pt(i)])), uncertain: Object.keys(ids).filter((k) => vis(ids[k]) < 0.6) };
      }
    }
    const points = Object.fromEntries(Object.entries(map).map(([k, i]) => [k, pt(i)]));
    const web = (...ids) => { const q = ids.map(pt); return { x: q.reduce((a, b) => a + b.x, 0) / q.length, y: q.reduce((a, b) => a + b.y, 0) / q.length }; };
    if (view === 'front') { points.handR = web(16, 20, 22); points.handL = web(15, 19, 21); } // 虎口約在腕、食指與拇指之間
    else if (limbs.wrist.sure && limbs.elbow.sure) {
      const palm = map.ear === 7 ? web(15, 17, 19) : web(16, 18, 20); // 腕、小指與食指根部的中心
      handOnHip = handAtHip(points, limbs.elbow, limbs.wrist, palm);
      if (handOnHip) points.hip = palm;
    }
    const shown = POINTS[view].map(([k]) => k);
    return {
      points,
      legs,
      limbs,
      feet,
      handOnHip,
      turn,
      facing,
      people: poses.length,
      uncertain: Object.keys(map).filter((k) => shown.includes(k) && !(k === 'hip' && handOnHip) && vis(map[k]) < 0.6),
    };
  },
};
export const detector = mediapipe;
