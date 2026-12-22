/**
 * 關鍵點偵測介面。要改接診所地端 API 時，另寫一個具有相同 detect() 的物件，
 * 並替換檔案底部的 `detector`；若 API 在不同主機，需同步調整 index.html 的 CSP connect-src。
 *
 *   detect(canvas, view) → null（找不到人）或
 *   { points, facing, people, uncertain: string[] }，座標為影像像素
 */
const mediapipe = {
  _load: null,
  load() {
    return (this._load ??= (async () => {
      const { FilesetResolver, PoseLandmarker } = await import('../vendor/mediapipe/vision_bundle.mjs');
      const base = new URL('../', import.meta.url);
      const files = await FilesetResolver.forVisionTasks(new URL('vendor/mediapipe/wasm', base).href);
      return PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: new URL('models/pose_landmarker_full.task', base).href, delegate: 'CPU' },
        runningMode: 'IMAGE',
        numPoses: 2,
      });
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
    let map;
    let facing = 1;
    if (view === 'front') map = { earR: 8, earL: 7, shoulderR: 12, shoulderL: 11, hipR: 24, hipL: 23 };
    else {
      const left = vis(7) + vis(11) + vis(23) >= vis(8) + vis(12) + vis(24);
      map = left ? { ear: 7, shoulder: 11, hip: 23 } : { ear: 8, shoulder: 12, hip: 24 };
      facing = lm[0].x >= lm[map.ear].x ? 1 : -1;
    }
    return {
      points: Object.fromEntries(Object.entries(map).map(([k, i]) => [k, pt(i)])),
      facing,
      people: poses.length,
      uncertain: Object.keys(map).filter((k) => vis(map[k]) < 0.6),
    };
  },
};
export const detector = mediapipe;
