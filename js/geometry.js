// 純計算，不依賴瀏覽器。座標為影像像素：x 向右、y 向下。
// 「左／右」一律指受檢者的左右；正面照中，受檢者左側位於畫面右側。
const deg = (r) => (r * 180) / Math.PI;
export const LEVEL_TOLERANCE = 2;

export const POINTS = {
  front: [
    ['earR', '右耳垂'], ['earL', '左耳垂'],
    ['shoulderR', '右肩峰'], ['shoulderL', '左肩峰'],
    ['hipR', '右髖'], ['hipL', '左髖'],
  ],
  side: [['ear', '耳垂'], ['shoulder', '肩峰'], ['hip', '髖關節'], ['c7', 'C7']],
};

export function defaultPoints(view, w, h) {
  const p = (x, y) => ({ x: x * w, y: y * h });
  // 以高度推算橫向距離，橫式照片才不會把點拉得過開
  const k = Math.min(1, (h * 0.56) / w);
  const c = (dx, y) => p(0.5 + dx * k, y);
  return view === 'front'
    ? { earR: c(-0.07, 0.17), earL: c(0.07, 0.17), shoulderR: c(-0.17, 0.28), shoulderL: c(0.17, 0.28), hipR: c(-0.1, 0.52), hipL: c(0.1, 0.52) }
    : { ear: c(0, 0.17), shoulder: c(0, 0.29), hip: c(0, 0.52) };
}

/** 兩側連線與水平線夾角；正值代表受檢者左側較高。 */
export function tilt(right, left) {
  return deg(Math.atan2(right.y - left.y, Math.abs(left.x - right.x)));
}
/** 下→上連線與鉛錘線夾角；正值代表往面向的方向前傾。facing：1 面向畫面右，-1 面向畫面左。 */
export function lean(lower, upper, facing) {
  return deg(Math.atan2(facing * (upper.x - lower.x), lower.y - upper.y));
}
/** 頭頸角 CVA：C7→耳連線與水平線夾角；數值越小代表頭部越前移。 */
export function cva(c7, ear, facing) {
  return deg(Math.atan2(c7.y - ear.y, facing * (ear.x - c7.x)));
}

const num = (v) => `${Math.abs(v).toFixed(1)}°`;
const isZero = (v) => Math.abs(v) < 0.05;

export function metrics(view, p, facing = 1) {
  const m = (key, label, value, direction) => ({ key, label, value: Math.round(value * 10) / 10, text: num(value), direction });
  if (view === 'front') {
    const higher = (v) => (isZero(v) ? '水平' : v > 0 ? '左側較高' : '右側較高');
    const s = tilt(p.shoulderR, p.shoulderL), h = tilt(p.hipR, p.hipL), e = tilt(p.earR, p.earL);
    return [
      m('shoulder', '雙肩傾斜角', s, higher(s)),
      m('hip', '骨盆傾斜角', h, higher(h)),
      m('head', '頭部側傾角', e, isZero(e) ? '水平' : e > 0 ? '向右側傾' : '向左側傾'),
    ];
  }
  const dir = (v) => (isZero(v) ? '垂直' : v > 0 ? '向前' : '向後');
  const a = lean(p.shoulder, p.ear, facing), t = lean(p.hip, p.shoulder, facing);
  const out = [
    m('headForward', '頭部前傾角（耳–肩）', a, dir(a)),
    m('trunk', '軀幹傾角（駝背參考）', t, dir(t)),
  ];
  if (p.c7) {
    const c = cva(p.c7, p.ear, facing);
    out.push({ ...m('cva', '頭頸角 CVA（耳–C7）', c, '越小代表頭部越前移'), text: `${c.toFixed(1)}°` });
  }
  return out;
}

/** 依標點估計需遮蔽的頭部圓形範圍。 */
export function autoMask(view, p, facing = 1) {
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  if (view === 'front') {
    const r = Math.max(dist(p.earL, p.earR) * 0.95, dist(p.shoulderL, p.shoulderR) * 0.36);
    return { x: (p.earL.x + p.earR.x) / 2, y: (p.earL.y + p.earR.y) / 2 - r * 0.05, r };
  }
  const d = dist(p.ear, p.shoulder);
  return { x: p.ear.x + facing * d * 0.2, y: p.ear.y - d * 0.05, r: d * 0.8 };
}

/**
 * 由 DeviceOrientation 的 beta/gamma 推得重力方向，再換算成鏡頭的俯仰與側傾。
 * 不直接使用 gamma：手機直立時（beta≈90°）gamma 會因萬向鎖而跳動。
 * pitch 正值＝後鏡頭朝下；roll 正值＝手機順時針（向右）傾斜。
 */
export function cameraLevel(beta, gamma, screenAngle = 0) {
  const r = Math.PI / 180, b = beta * r, g = gamma * r, s = screenAngle * r;
  const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g);
  const sx = ux * Math.cos(s) - uy * Math.sin(s), sy = ux * Math.sin(s) + uy * Math.cos(s);
  return { pitch: deg(Math.atan2(uz, Math.hypot(sx, sy))), roll: -deg(Math.atan2(sx, sy)) };
}
export const isLevel = (l) => !!l && Math.abs(l.pitch) <= LEVEL_TOLERANCE && Math.abs(l.roll) <= LEVEL_TOLERANCE;
