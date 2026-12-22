import { metrics, bodySway, stickFigure, POINTS, LEGS } from './geometry.js';

const FONT = '"PingFang TC","Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif';
const INK = '#2a2236', MUTED = '#5f566c', ACCENT = '#77589b', LINE = '#ffd23f', PLUMB = '#cfaeff';
export const VIEW = { front: '正面', side: '側面', pelvis: '骨盆定位' };
const MODE = { stand: '站姿', sit: '坐姿' }; // 舊紀錄使用；新的拍攝一律為 guided
/** guided：以手定位骨盆或髖部的站姿。 */
export const modeName = (mode, view) => MODE[mode] ?? (view === 'side' ? '手貼髖側站姿' : '叉腰站姿');
export const DISCLAIMER = '本圖為姿勢影像紀錄與角度量測輔助，僅供參考，非醫療診斷。量測值受拍攝距離、鏡頭高度、水平校準、穿著與當下姿勢影響，可能有誤差；最終評估須由執業醫師綜合判定。';

/** 馬賽克：先填滿底色再疊上極低解析度影像，原始像素不會保留在輸出圖中。 */
function drawMask(ctx, img, { x, y, r }) {
  const n = 8, s = document.createElement('canvas');
  s.width = s.height = n;
  const c = s.getContext('2d');
  c.fillStyle = '#a39cab'; c.fillRect(0, 0, n, n);
  c.drawImage(img, x - r, y - r, r * 2, r * 2, 0, 0, n, n);
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = '#a39cab'; ctx.fill(); ctx.clip();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(s, x - r, y - r, r * 2, r * 2);
  ctx.restore();
}

function line(ctx, u, a, b, color, width, dash = []) {
  ctx.setLineDash(dash.map((d) => d * u));
  for (const [c, k] of [['rgba(0,0,0,.55)', width + 2], [color, width]]) {
    ctx.strokeStyle = c; ctx.lineWidth = k * u;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.setLineDash([]);
}
/** 火柴人；推測的線段畫成虛線。 */
export function drawStick(ctx, u, { lines, head }, color = '#fff', width = 5) {
  ctx.lineCap = 'round';
  for (const [a, b, sure] of lines) line(ctx, u, a, b, color, width, sure ? [] : [7, 11]);
  ctx.lineCap = 'butt';
  for (const [c, k] of [['rgba(0,0,0,.55)', width + 2], [color, width]]) {
    ctx.strokeStyle = c; ctx.lineWidth = k * u;
    ctx.beginPath(); ctx.arc(head.x, head.y, head.r, 0, Math.PI * 2); ctx.stroke();
  }
}

/** 以影像像素座標繪製照片、格線、連線與標點。maskOutline：未遮蔽時改畫遮蔽範圍的外框。 */
export function drawScene(ctx, shot, { blur, dots = true, maskOutline = false }) {
  const { canvas: img, points: p, view, mask } = shot;
  const w = img.width, h = img.height, u = Math.max(w, h) / 1000;
  ctx.drawImage(img, 0, 0);
  if (blur) drawMask(ctx, img, mask);
  else if (maskOutline) {
    ctx.save();
    ctx.setLineDash([8 * u, 8 * u]); ctx.lineWidth = 2 * u; ctx.strokeStyle = '#fff';
    ctx.beginPath(); ctx.arc(mask.x, mask.y, mask.r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  ctx.lineWidth = Math.max(1, u);
  ctx.strokeStyle = 'rgba(255,255,255,.28)';
  const step = Math.max(w, h) / 12;
  ctx.beginPath();
  for (let x = (w / 2) % step; x < w; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();

  const seg = (...a) => line(ctx, u, ...a);
  if (shot.stick && shot.limbs) drawStick(ctx, u, stickFigure(view, p, shot.limbs, shot));
  if (view === 'front') {
    const cx = (p.handL.x + p.handR.x) / 2;
    seg({ x: cx, y: 0 }, { x: cx, y: h }, PLUMB, 2, [12, 8]);
    for (const k of ['ear', 'shoulder', 'hand']) {
      const a = p[k + 'R'], b = p[k + 'L'], my = (a.y + b.y) / 2, pad = Math.abs(b.x - a.x) * 0.35;
      seg({ x: Math.min(a.x, b.x) - pad, y: my }, { x: Math.max(a.x, b.x) + pad, y: my }, PLUMB, 1.5, [6, 6]);
      seg(a, b, LINE, 3.5);
    }
  } else {
    seg({ x: p.hip.x, y: 0 }, { x: p.hip.x, y: h }, PLUMB, 2, [12, 8]);
    seg(p.shoulder, { x: p.shoulder.x, y: Math.min(p.ear.y, p.shoulder.y) - 40 * u }, PLUMB, 1.5, [6, 6]);
    seg(p.hip, p.shoulder, LINE, 3.5);
    seg(p.shoulder, p.ear, LINE, 3.5);
    const legs = LEGS.every((k) => p[k]);
    if (legs) { seg(p.hip, p.knee, LINE, 3.5); seg(p.knee, p.ankle, LINE, 3.5); seg(p.ankle, p.toe, LINE, 3.5); }
    if (p.c7) {
      seg(p.c7, { x: p.ear.x + shot.facing * 30 * u, y: p.c7.y }, PLUMB, 1.5, [6, 6]);
      seg(p.c7, p.ear, '#ff9d5c', 3);
    }
  }
  if (dots) for (const [k] of POINTS[view]) if (p[k]) {
    ctx.beginPath(); ctx.arc(p[k].x, p[k].y, 7 * u, 0, Math.PI * 2);
    ctx.fillStyle = k === 'c7' ? '#ff9d5c' : LINE; ctx.fill();
    ctx.lineWidth = 2.5 * u; ctx.strokeStyle = INK; ctx.stroke();
  }
  if (view === 'side') drawJointLabels(ctx, shot);
}

/** 在關節旁標出角度，放在身體後側以免蓋住肢體。 */
function drawJointLabels(ctx, { canvas: img, points: p, view, facing }) {
  const u = Math.max(img.width, img.height) / 1000, at = { hipJoint: p.hip, kneeJoint: p.knee, ankleJoint: p.ankle };
  ctx.font = `700 ${24 * u}px ${FONT}`;
  ctx.textBaseline = 'middle';
  for (const m of metrics(view, p, facing).filter((i) => i.leg)) {
    const s = `${m.leg} ${Math.round(m.value)}°`, w = ctx.measureText(s).width + 16 * u, h = 34 * u, q = at[m.key], gap = 22 * u;
    let x = facing > 0 ? q.x - gap - w : q.x + gap;
    if (x < 0) x = q.x + gap; else if (x + w > img.width) x = q.x - gap - w;
    ctx.fillStyle = 'rgba(27,21,36,.82)'; ctx.fillRect(x, q.y - h / 2, w, h);
    ctx.fillStyle = '#fff'; ctx.fillText(s, x + 8 * u, q.y);
  }
}

export const fmtDate = (t) => new Date(t).toLocaleString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const signed = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}°`;
export function levelText(l) {
  if (l.kind === 'upload') return '上傳照片，未確認水平';
  if (l.kind === 'manual') return '人工確認已水平';
  const v = `俯仰 ${signed(l.pitch)}／側傾 ${signed(l.roll)}`;
  return l.ok ? `已校準（${v}）` : `拍攝時超出 ±2°（${v}）`;
}
/** 角度取 5° 為單位，避免讓粗估值看起來很精確。 */
export function turnText(shot) {
  const t = shot.turn, want = shot.view !== 'side' ? '正對' : '正側對';
  if (!t) return '未評估';
  if (t.back) return '可能背對鏡頭（AI 粗估）';
  return t.ok ? `大致${want}鏡頭（AI 粗估）` : `可能偏離${want}約 ${Math.round(t.deg / 5) * 5}°（AI 粗估）`;
}
/** 正面站姿的歪斜檢查；不適用時為 null。左右以受檢者為準。 */
export function stance(shot, info) {
  if (shot.view !== 'front' || info.mode === 'sit') return null;
  if (shot.source === 'manual') return { ok: true, text: '未評估' };
  if (!shot.feet) return { ok: false, text: '雙腳未完整入鏡，無法評估' };
  const s = bodySway(shot.points, shot.feet), side = s.deg > 0 ? '左' : '右';
  return s.ok ? { ok: true, text: '大致直立（AI 粗估）' } : { ok: false, sway: true, text: `全身偏向${side}側約 ${Math.round(Math.abs(s.deg))}°（AI 粗估）` };
}
export function conditions(shot, info) {
  return [
    ['受檢者代號', info.subject || '未填'],
    [shot.level.kind === 'upload' ? '匯入時間' : '拍攝時間', fmtDate(shot.takenAt)],
    ['模式／視角', `${modeName(info.mode, shot.view)}／${VIEW[shot.view]}`],
    ['水平校準', levelText(shot.level)],
    ['身體方向', turnText(shot)],
    ...(stance(shot, info) ? [['站姿歪斜', stance(shot, info).text]] : []),
    ['標點方式', { ai: 'AI 標點，人員確認', adjusted: 'AI 標點，人工調整', manual: '人工標點' }[shot.source]],
    ...(shot.stick && shot.limbs ? [['火柴人（白線）', '虛線為推測位置，僅供輔助顯示']] : []),
    ['臉部遮蔽', info.blur ? '是' : '否'],
    ...(info.note ? [['備註', info.note]] : []),
  ];
}
export function summaryText(shots, info) {
  return shots.map((s) => [
    `【姿勢量測｜${modeName(info.mode, s.view)}・${VIEW[s.view]}】`,
    ...metrics(s.view, s.points, s.facing).map((m) => `${m.label}：${m.direction ? `${m.text}（${m.direction}）` : m.text}`),
    ...conditions(s, info).filter(([k]) => k !== '模式／視角').map(([k, v]) => `${k}：${v}`),
  ].join('\n')).join('\n\n') + '\n\n僅供參考，非醫療診斷。左右以受檢者為準。';
}

function wrap(ctx, text, width) {
  const lines = [];
  let line = '';
  for (const ch of text) {
    if (line && ctx.measureText(line + ch).width > width) { lines.push(line); line = ch; } else line += ch;
  }
  return line ? [...lines, line] : lines;
}

export function buildCard(shot, info) {
  const W = 1600, P = 60, img = shot.canvas, ratio = img.width / img.height;
  const tall = document.createElement('canvas');
  tall.width = W; tall.height = 3200;
  const ctx = tall.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, tall.height);
  const text = (s, x, y, size, color = INK, weight = 400) => {
    ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.fillText(s, x, y);
  };
  ctx.textBaseline = 'top';

  ctx.fillStyle = '#8c6ead'; ctx.fillRect(0, 0, W, 14);
  ctx.fillStyle = '#f97c96'; ctx.fillRect(W * 0.6, 0, W * 0.4, 14);
  text('姿勢量測對照卡', P, 54, 60, INK, 700);
  ctx.font = `700 40px ${FONT}`;
  const tag = `${modeName(info.mode, shot.view)}・${VIEW[shot.view]}`, tw = ctx.measureText(tag).width + 56;
  ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.roundRect(W - P - tw, 50, tw, 74, 12); ctx.fill();
  text(tag, W - P - tw + 28, 66, 40, '#fff', 700);

  const drawMetrics = (x, y, w) => {
    const all = metrics(shot.view, shot.points, shot.facing);
    for (const m of all.filter((i) => !i.leg)) {
      text(m.label, x, y, 34, MUTED);
      text(m.text, x, y + 42, 84, INK, 700);
      const vw = ctx.measureText(m.text).width;
      const small = m.key === 'cva';
      text(m.direction, small ? x : x + vw + 22, small ? y + 142 : y + 84, small ? 28 : 36, small ? MUTED : ACCENT, small ? 400 : 700);
      y += small ? 196 : 164;
      ctx.fillStyle = '#e0d8e9'; ctx.fillRect(x, y - 10, w, 2);
      y += 18;
    }
    const legs = all.filter((i) => i.leg), col = w / 3;
    legs.forEach((m, i) => {
      text(m.label, x + col * i, y, 27, MUTED);
      text(m.text, x + col * i, y + 38, 46, INK, 700);
      text(m.direction, x + col * i, y + 94, 27, ACCENT, 700);
    });
    if (legs.length) { ctx.fillStyle = '#e0d8e9'; ctx.fillRect(x, y + 138, w, 2); y += 156; }
    return y;
  };
  const drawConditions = (x, y, w) => {
    for (const [k, v] of conditions(shot, info)) {
      text(k, x, y, 26, MUTED);
      ctx.font = `500 31px ${FONT}`;
      const lines = wrap(ctx, v, w);
      lines.forEach((l, i) => text(l, x, y + 34 + i * 42, 31, INK, 500));
      y += 34 + lines.length * 42 + 16;
    }
    return y;
  };
  const picture = (x, y, w) => {
    const k = w / img.width;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, img.height * k); ctx.clip();
    ctx.translate(x, y); ctx.scale(k, k);
    drawScene(ctx, shot, { blur: info.blur });
    ctx.restore();
    return y + img.height * k;
  };

  const top = 170;
  let end;
  if (ratio < 0.9) {
    const iw = Math.min(880, 1560 * ratio), cx = P + iw + 50, cw = W - P - cx;
    end = Math.max(picture(P, top, iw), drawConditions(cx, drawMetrics(cx, top, cw) + 14, cw));
  } else {
    const iw = Math.min(W - P * 2, 1300 * ratio), y = picture((W - iw) / 2, top, iw) + 40, cw = (W - P * 2 - 60) / 2;
    end = Math.max(drawMetrics(P, y, cw), drawConditions(P + cw + 60, y, cw));
  }
  end += 30;
  ctx.fillStyle = '#e0d8e9'; ctx.fillRect(P, end, W - P * 2, 2);
  end += 24;
  ctx.font = `400 26px ${FONT}`;
  for (const l of wrap(ctx, `左右以受檢者為準。${DISCLAIMER}`, W - P * 2)) { text(l, P, end, 26, MUTED); end += 38; }

  const out = document.createElement('canvas');
  out.width = W; out.height = Math.ceil(end + 40);
  out.getContext('2d').drawImage(tall, 0, 0);
  return new Promise((ok, no) => out.toBlob((b) => (b ? ok(b) : no(new Error('無法產生圖片'))), 'image/png'));
}
