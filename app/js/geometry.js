// 純計算，不依賴瀏覽器。座標為影像像素：x 向右、y 向下。
// 「左／右」一律指受檢者的左右；正面照中，受檢者左側位於畫面右側。
const deg = (r) => (r * 180) / Math.PI;
export const LEVEL_TOLERANCE = 2;

export const POINTS = {
  front: [
    ['earR', '右耳垂'], ['earL', '左耳垂'],
    ['shoulderR', '右肩峰'], ['shoulderL', '左肩峰'],
    // 髖關節（hipR、hipL）仍存在 points 中供火柴人與動作檢查使用，但不顯示為標點
    ['handR', '右骨盆上緣（虎口）'], ['handL', '左骨盆上緣（虎口）'],
  ],
  side: [['ear', '耳垂'], ['shoulder', '肩峰'], ['hip', '髖部（手掌處）'], ['c7', 'C7'], ['knee', '膝'], ['ankle', '踝'], ['toe', '足尖']],
};

export const LEGS = ['knee', 'ankle', 'toe'];

export function defaultPoints(view, w, h) {
  const p = (x, y) => ({ x: x * w, y: y * h });
  // 以高度推算橫向距離，橫式照片才不會把點拉得過開
  const k = Math.min(1, (h * 0.56) / w);
  const c = (dx, y) => p(0.5 + dx * k, y);
  return view === 'front'
    ? { earR: c(-0.07, 0.17), earL: c(0.07, 0.17), shoulderR: c(-0.17, 0.28), shoulderL: c(0.17, 0.28), hipR: c(-0.1, 0.52), hipL: c(0.1, 0.52), handR: c(-0.13, 0.45), handL: c(0.13, 0.45) }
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

/** 以 b 為頂點的夾角，0–180°。 */
export function jointAngle(a, b, c) {
  const u = [a.x - b.x, a.y - b.y], v = [c.x - b.x, c.y - b.y];
  return deg(Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])));
}
/** mid 位於 top→bottom 連線的前方為正、後方為負。 */
const forwardOf = (top, mid, bottom, facing) =>
  -facing * ((bottom.x - top.x) * (mid.y - top.y) - (bottom.y - top.y) * (mid.x - top.x));

/** 身體偏轉超過此角度就提醒。只是 AI 粗估，用來提示重拍，不用來修正量測值。 */
export const TURN_LIMIT = 20;
/**
 * 由 3D 估計座標（公尺，z 為深度）判斷身體是否正對或正側對鏡頭。
 * 以雙肩與雙髖「右→左」向量的合計方向計算。
 */
export function bodyTurn(view, { shoulderL, shoulderR, hipL, hipR }) {
  const dx = shoulderL.x - shoulderR.x + hipL.x - hipR.x, dz = shoulderL.z - shoulderR.z + hipL.z - hipR.z;
  const a = deg(Math.atan2(Math.abs(dz), Math.abs(dx))); // 0＝正對，90＝正側
  const off = view !== 'side' ? a : 90 - a, back = view !== 'side' && dx < 0 && a < 70;
  return { deg: off, back, ok: !back && off <= TURN_LIMIT };
}

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** 正面站姿：雙踝中點→雙肩中點偏離鉛錘線超過此角度就提醒。這是提示用的門檻，不是臨床標準。 */
export const SWAY_LIMIT = 3;
/** 正面全身側傾；正值代表偏向受檢者左側。feet 為雙踝中點。 */
export function bodySway(p, feet) {
  const v = lean(feet, mid(p.shoulderR, p.shoulderL), 1);
  return { deg: v, ok: Math.abs(v) <= SWAY_LIMIT };
}

/** 雙手高度是否像叉腰：垂放時手會低於髖關節。只能排除明顯錯誤，無法確認是否真的貼住髂嵴。 */
export function handsOnHips(p) {
  const hip = (p.hipR.y + p.hipL.y) / 2, torso = hip - (p.shoulderR.y + p.shoulderL.y) / 2;
  return [p.handR, p.handL].every((h) => h.y < hip + torso * 0.05 && h.y > hip - torso * 0.6)
    && Math.abs(p.handL.x - p.handR.x) > Math.abs(p.hipL.x - p.hipR.x); // 排除雙手交握在身前
}
/** 側面：手臂接近伸直且手掌在 AI 估計的髖部附近。無法確認是否真的貼住大轉子。 */
export function handAtHip({ shoulder, hip }, elbow, wrist, hand) {
  const torso = Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y);
  return jointAngle(shoulder, elbow, wrist) >= 130 && Math.abs(hand.y - hip.y) < torso * 0.3 && Math.abs(hand.x - hip.x) < torso * 0.25;
}

/**
 * 火柴人的線段 [起點, 終點, 是否確定] 與頭部圓形。軀幹沿用標點，四肢取自 AI 的 limbs。
 * hipChecked：側面髖部是否以手掌或人員定位過。衣服蓋住時 AI 仍可能給高信心值，所以否則一律視為推測。
 * 正面軀幹畫到兩手虎口中點，以下的髖關節為推測。
 */
export function stickFigure(view, p, limbs, { uncertain = [], hipChecked = false } = {}) {
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const sure = (k) => !uncertain.includes(k), hipSure = (k) => hipChecked && sure(k);
  const lines = [];
  const chain = (from, ok, keys) => {
    for (const k of keys) {
      const q = p[k] ? { ...p[k], sure: sure(k) } : limbs[k];
      if (!q) return;
      lines.push([from, q, ok && q.sure]);
      from = q; ok = q.sure;
    }
  };
  if (view === 'side') {
    chain(p.shoulder, sure('shoulder'), ['elbow', 'wrist']);
    lines.push([p.ear, p.shoulder, sure('ear') && sure('shoulder')], [p.shoulder, p.hip, sure('shoulder') && hipSure('hip')]);
    chain(p.hip, hipSure('hip'), ['knee', 'ankle']);
    return { lines, head: { ...p.ear, r: dist(p.ear, p.shoulder) * 0.55 } };
  }
  const neck = mid(p.shoulderR, p.shoulderL), pelvis = mid(p.hipR, p.hipL), crest = mid(p.handR, p.handL), head = mid(p.earR, p.earL);
  const shoulders = sure('shoulderR') && sure('shoulderL'), hips = hipSure('hipR') && hipSure('hipL');
  lines.push([head, neck, shoulders && sure('earR') && sure('earL')], [neck, crest, shoulders && sure('handR') && sure('handL')], [crest, pelvis, hips]);
  lines.push([p.shoulderR, p.shoulderL, shoulders], [p.hipR, p.hipL, hips]);
  for (const s of ['R', 'L']) {
    chain(p['shoulder' + s], sure('shoulder' + s), ['elbow' + s, 'wrist' + s]);
    chain(p['hip' + s], hipSure('hip' + s), ['knee' + s, 'ankle' + s]);
  }
  return { lines, head: { ...head, r: Math.max(dist(p.earR, p.earL) * 0.75, dist(p.shoulderR, p.shoulderL) * 0.24) } };
}

/**
 * 拍攝畫面的即時動作檢查：f 為 detector.detect() 的結果。只檢查「有沒有照範本站好」，
 * 不要求左右對稱或站直，否則會把受檢者原本的歪斜擋掉。
 */
export function poseCheck(view, mode, f) {
  const no = (msg) => ({ ok: false, msg });
  if (!f) return no('找不到人，請站到畫面中央');
  const { points: p, limbs } = f;
  if (f.turn?.back) return no('請面向鏡頭');
  if (f.turn && !f.turn.ok) return no(view === 'side' ? '請轉成側身，側面正對鏡頭' : '身體請轉向正面');
  if (f.uncertain.length) return no('身體被遮住或沒有完整入鏡');
  if (mode !== 'sit' && !(view === 'front' ? f.feet : f.legs)) return no('請退後，讓頭到腳都入鏡');
  if (view === 'front' && !handsOnHips(p)) return no('請雙手叉腰，虎口貼住骨盆上緣');
  if (view === 'side' && mode !== 'sit' && !f.handOnHip) return no('手自然垂下，手掌貼住大腿外側最凸的骨頭');
  return { ok: true, msg: '' };
}
/** 兩次偵測之間肩、髖的平均移動速度，以每秒幾個軀幹長表示。 */
export function moveSpeed(a, b, seconds) {
  const keys = Object.keys(b).filter((k) => /^(shoulder|hip)/.test(k) && a[k]);
  const d = keys.reduce((s, k) => s + Math.hypot(a[k].x - b[k].x, a[k].y - b[k].y), 0) / keys.length;
  const s = b.shoulder ?? mid(b.shoulderR, b.shoulderL), h = b.hip ?? mid(b.hipR, b.hipL);
  return d / Math.max(1, Math.hypot(s.x - h.x, s.y - h.y)) / seconds;
}
/** 拍照範本：以畫面高度為單位的標準姿勢，格式與 detect() 的 points、limbs 相同。 */
export function poseTemplate(view, mode, w, h) {
  const at = (dx, y) => ({ x: w / 2 + dx * h * 0.86, y: h * (0.07 + y * 0.86), sure: true });
  const sit = mode === 'sit';
  if (view === 'side') return {
    points: { ear: at(0.01, 0.07), shoulder: at(0, 0.18), hip: at(0, 0.48) },
    limbs: { elbow: at(-0.03, 0.33), wrist: at(0.01, 0.46), knee: sit ? at(0.2, 0.5) : at(0, 0.72), ankle: sit ? at(0.2, 0.74) : at(0, 0.95) },
  };
  const points = {}, limbs = {};
  for (const [k, s] of [['R', -1], ['L', 1]]) {
    Object.assign(points, { ['ear' + k]: at(s * 0.04, 0.07), ['shoulder' + k]: at(s * 0.105, 0.18), ['hip' + k]: at(s * 0.055, 0.48), ['hand' + k]: at(s * 0.085, 0.42) });
    Object.assign(limbs, {
      ['elbow' + k]: at(s * 0.2, 0.33), ['wrist' + k]: at(s * 0.09, 0.42),
      ['knee' + k]: at(s * (sit ? 0.075 : 0.06), sit ? 0.56 : 0.72), ['ankle' + k]: at(s * (sit ? 0.075 : 0.06), sit ? 0.8 : 0.95),
    });
  }
  return { points, limbs };
}

const num = (v) => `${Math.abs(v).toFixed(1)}°`;
const isZero = (v) => Math.abs(v) < 0.05;

export function metrics(view, p, facing = 1) {
  const m = (key, label, value, direction) => ({ key, label, value: Math.round(value * 10) / 10, text: num(value), direction });
  const higher = (v) => (isZero(v) ? '水平' : v > 0 ? '左側較高' : '右側較高');
  if (view === 'front') {
    const s = tilt(p.shoulderR, p.shoulderL), h = tilt(p.handR, p.handL), e = tilt(p.earR, p.earL);
    const t = lean(mid(p.handR, p.handL), mid(p.shoulderR, p.shoulderL), 1);
    return [
      m('shoulder', '雙肩傾斜角', s, higher(s)),
      m('crest', '骨盆傾斜角（手叉腰）', h, higher(h)),
      m('head', '頭部側傾角', e, isZero(e) ? '水平' : e > 0 ? '向右側傾' : '向左側傾'),
      m('trunkSide', '軀幹側傾角', t, isZero(t) ? '垂直' : t > 0 ? '向左側傾' : '向右側傾'),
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
  if (LEGS.every((k) => p[k])) {
    const straight = (v) => v >= 179.5;
    const h = jointAngle(p.shoulder, p.hip, p.knee), k = jointAngle(p.hip, p.knee, p.ankle), f = jointAngle(p.knee, p.ankle, p.toe);
    const leg = (key, label, joint, v, direction) => ({ ...m(key, label, v, direction), leg: joint });
    out.push(
      leg('hipJoint', '髖關節角', '髖', h, straight(h) ? '伸直' : forwardOf(p.shoulder, p.hip, p.knee, facing) < 0 ? '彎曲' : '伸展'),
      leg('kneeJoint', '膝關節角', '膝', k, straight(k) ? '伸直' : forwardOf(p.hip, p.knee, p.ankle, facing) > 0 ? '彎曲' : '膝部偏後'),
      leg('ankleJoint', '踝關節角', '踝', f, ''),
    );
  }
  return out;
}
/** 數值加方向的單行文字；CVA 的說明不屬於方向，故略過。 */
export const metricText = (m) => (m.direction && m.key !== 'cva' ? `${m.text} ${m.direction}` : m.text);

/** 依標點估計需遮蔽的頭部圓形範圍。 */
export function autoMask(view, p, facing = 1) {
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  if (view !== 'side') {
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
