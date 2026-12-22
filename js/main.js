import { POINTS, defaultPoints, metrics, autoMask, isLevel } from './geometry.js';
import { level, camera, grab, grabStable, loadImage } from './camera.js';
import { detector } from './detector.js';
import { drawScene, buildCard, summaryText, conditions, fmtDate, VIEW, MODE } from './render.js';
import { saveRecord, listRecords, deleteRecord, clearRecords, expiresAt } from './db.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

let info = null;        // 本次檢測設定
let queue = [];         // 尚待拍攝的視角
let shots = [];         // 已確認的視角
let shot = null;        // 目前編輯中的影像
let current = 1;
let levelMode = null;   // 'sensor' | 'manual'
let job = 0;            // 用來作廢已離開步驟的非同步工作
let selected = null;
let urls = [];          // 報告頁使用的 blob 網址
let historyUrls = [];

// ── 導覽 ──
function show(id) {
  document.querySelectorAll('main > section').forEach((s) => { s.hidden = s.id !== id; });
  $('steps').hidden = id === 'history';
  scrollTo(0, 0);
  $(id).querySelector('h2').focus({ preventScroll: true });
}
function go(n) {
  current = n;
  $('toast').textContent = '';
  job++;
  camera.stop();
  $('video').srcObject = null;
  resetShoot();
  [...$('steps').children].forEach((li, i) => {
    li.className = i + 1 < n ? 'done' : '';
    i + 1 === n ? li.setAttribute('aria-current', 'step') : li.removeAttribute('aria-current');
  });
  show(`s${n}`);
  ({ 2: enterLevel, 3: enterCamera, 4: enterEdit, 5: enterReport })[n]?.();
}
document.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => go(+b.dataset.go); });

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3500);
}
function ask(msg) {
  const d = $('confirm');
  $('confirmText').textContent = msg;
  d.returnValue = 'no';
  d.showModal();
  return new Promise((ok) => {
    d.querySelectorAll('button').forEach((b) => { b.onclick = () => d.close(b.value); });
    d.onclose = () => ok(d.returnValue === 'yes');
  });
}
function status(node, text, cls = '') { node.textContent = text; node.className = `status ${cls}`; }

// ── 1 設定 ──
$('setup').onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements;
  const subject = f.subject.value.trim();
  let err = '', bad = null;
  if (!/^[A-Za-z0-9_-]*$/.test(subject)) { err = '代號只能使用英文、數字、- 或 _。'; bad = f.subject; }
  else if (/^[A-Z][A-Z1289]\d{8}$/i.test(subject)) { err = '這看起來像身分證字號，請改用流水號。'; bad = f.subject; }
  else if (!f.consent.checked) { err = '請先告知受檢者並取得同意，再勾選同意項目。'; bad = f.consent; }
  f.subject.setAttribute('aria-invalid', bad === f.subject);
  $('setupError').textContent = err;
  if (bad) { bad.focus(); return; }
  info = { session: uid(), mode: f.mode.value, subject, note: f.note.value.trim(), blur: f.blur.checked };
  queue = f.views.value.split(',');
  shots = []; shot = null;
  go(2);
};

// ── 2 水平校準 ──
let okUntil = 0;
async function enterLevel() {
  const mine = job;
  levelMode = null;
  $('manualLevel').checked = false;
  $('manualBox').hidden = true;
  $('levelNext').disabled = true;
  $('sensorBox').hidden = false;
  detector.load().catch(() => {}); // 先在背景載入 AI，拍完就能使用
  const needAsk = level.needsPermission && !level.listening;
  $('askSensor').hidden = !needAsk;
  if (needAsk) { status($('levelStatus'), '請按下方按鈕，允許使用動作感測器。'); return; }
  await level.start();
  setTimeout(() => { if (mine === job && !level.read()) noSensor(); }, 1500);
}
function noSensor() { $('manualBox').hidden = false; $('sensorBox').hidden = true; }
$('askSensor').onclick = async () => {
  const mine = job;
  let ok = false;
  try { ok = await level.start(); } catch { /* 視同未授權 */ }
  if (mine !== job) return;
  $('askSensor').hidden = true;
  if (!ok) { noSensor(); toast('未取得感測器權限，請改用人工確認'); return; }
  $('manualBox').hidden = true;
  setTimeout(() => { if (mine === job && !level.read()) noSensor(); }, 1500);
};
$('manualLevel').onchange = (e) => { levelMode = e.target.checked ? 'manual' : null; $('levelNext').disabled = !e.target.checked; };
$('levelNext').onclick = () => { if (levelMode !== 'manual') levelMode = 'sensor'; go(3); };

const signed = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}°`;
function hint(l) {
  if (Math.abs(l.pitch) > 45) return '請將手機直立';
  const h = [];
  if (Math.abs(l.pitch) > 2) h.push(l.pitch > 0 ? '鏡頭太朝下，請往上抬' : '鏡頭太朝上，請往下壓');
  if (Math.abs(l.roll) > 2) h.push(l.roll > 0 ? '手機向右傾，請往左轉正' : '手機向左傾，請往右轉正');
  return h.join('；');
}
setInterval(() => {
  const l = level.read();
  if (current === 2 && !$('s2').hidden && l) {
    const ok = isLevel(l);
    if (ok) okUntil = performance.now() + 1200; // 避免按下按鈕時的輕微晃動使按鈕失效
    $('sensorBox').hidden = false;
    $('manualBox').hidden = true;
    $('askSensor').hidden = true;
    levelMode = null;
    $('levelNext').disabled = performance.now() > okUntil;
    $('gauge').classList.toggle('ok', ok);
    const pos = (v) => `${50 + Math.max(-43, Math.min(43, v * 8.5))}%`; // 虛線圈半徑約等於 2°
    $('bubble').style.left = pos(-l.roll); $('bubble').style.top = pos(-l.pitch);
    $('pitch').textContent = signed(l.pitch); $('roll').textContent = signed(l.roll);
    status($('levelStatus'), ok ? '已水平' : hint(l), ok ? 'ok' : 'bad');
  }
  if (current === 3) {
    const c = $('liveLevel');
    if (levelMode === 'sensor' && l) { const ok = isLevel(l); c.textContent = ok ? '水平' : `未水平 ${signed(l.pitch)} / ${signed(l.roll)}`; c.className = `chip ${ok ? 'ok' : 'bad'}`; }
    else { c.textContent = ''; }
  }
}, 100);
function readLevel() {
  const l = levelMode === 'sensor' ? level.read() : null;
  return l ? { kind: 'sensor', pitch: l.pitch, roll: l.roll, ok: isLevel(l) } : { kind: 'manual' };
}

// ── 3 拍攝 ──
const GUIDE = {
  stand: '距鏡頭約 2–2.5 公尺，雙腳與肩同寬，自然放鬆，不要刻意挺胸。全身保持在畫面中央。',
  sit: '距鏡頭約 2–2.5 公尺，雙腳平放地面，以平常坐姿放鬆，不要刻意挺胸。頭部到髖部保持在畫面中央。',
};
async function enterCamera() {
  const mine = job, view = queue[0];
  $('shootTitle').textContent = `拍攝${VIEW[view]}（${MODE[info.mode]}）`;
  $('shootGuide').textContent = GUIDE[info.mode] + (view === 'side' ? '請受檢者側身站向或坐向鏡頭，雙耳連線正對鏡頭。' : '');
  $('camMsg').textContent = '正在開啟相機…';
  setShootEnabled(false);
  try {
    if (!(await camera.start($('video'))) || mine !== job) return;
    $('camMsg').textContent = '';
    setShootEnabled(true);
  } catch (e) {
    if (mine !== job) return;
    $('camMsg').textContent = e.message === 'insecure' ? '這個網址無法使用相機，請改用 HTTPS 網址開啟，或選擇現有照片。'
      : e.name === 'NotAllowedError' ? '尚未允許使用相機。請在瀏覽器的網站設定中允許相機後重新整理，或選擇現有照片。'
      : e.name === 'NotFoundError' ? '找不到相機，請選擇現有照片。'
      : '無法開啟相機。請關閉其他使用相機的程式後再試，或選擇現有照片。';
  }
}
const setShootEnabled = (on) => document.querySelectorAll('[data-shoot]').forEach((b) => { b.disabled = !on; });
const fitVideo = () => { const v = $('video'); if (v.videoWidth) $('camStage').style.setProperty('--ar', v.videoWidth / v.videoHeight); };
$('video').onloadedmetadata = fitVideo;
$('video').onresize = fitVideo;
function resetShoot() { $('shootBtns').hidden = false; $('cancelShoot').hidden = true; $('flip').disabled = false; $('count').textContent = ''; $('count').className = 'count'; }

let shootId = 0;
document.querySelectorAll('[data-shoot]').forEach((b) => {
  b.onclick = async () => {
    const mine = job, id = ++shootId, alive = () => mine === job && id === shootId;
    const clip = b.dataset.shoot === 'clip';
    $('shootBtns').hidden = true; $('cancelShoot').hidden = false; $('flip').disabled = true;
    for (let n = clip ? 3 : +b.dataset.shoot; n > 0; n--) {
      $('count').textContent = n;
      await new Promise((r) => setTimeout(r, 1000));
      if (!alive()) return;
    }
    let got;
    if (clip) {
      $('count').className = 'count text';
      got = await grabStable($('video'), { alive, readLevel, onTick: (t) => { $('count').textContent = `請保持不動 ${Math.ceil(3 - t * 3)}`; } });
      if (!got || !alive()) return;
    } else got = { canvas: grab($('video')), level: readLevel() };
    accept(got.canvas, got.level);
  };
});
$('cancelShoot').onclick = () => { shootId++; resetShoot(); };
$('flip').onclick = () => { camera.facing = camera.facing === 'environment' ? 'user' : 'environment'; job++; enterCamera(); };
document.querySelectorAll('[data-upload]').forEach((b) => { b.onclick = () => $('file').click(); });
$('file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { accept(await loadImage(file), { kind: 'upload' }); } catch { toast('無法讀取這張照片，請改用 JPG 或 PNG'); }
};
function accept(canvas, lv) {
  shot = { id: uid(), view: queue[0], canvas, level: lv, takenAt: Date.now(), points: null, facing: 1, mask: null, maskManual: false, source: 'manual', uncertain: [], detected: false, message: '' };
  go(4);
}

// ── 4 標點 ──
async function enterEdit() {
  const mine = job, s = shot;
  $('editTitle').textContent = `確認${VIEW[s.view]}標點`;
  $('editStage').style.setProperty('--ar', s.canvas.width / s.canvas.height);
  $('sideTools').hidden = s.view !== 'side';
  $('maskTools').hidden = !info.blur;
  $('peek').checked = false;
  $('editCanvas').width = s.canvas.width; $('editCanvas').height = s.canvas.height;
  selected = POINTS[s.view][0][0];
  $('handles').replaceChildren(); $('pointChips').replaceChildren(); // 清掉前一個視角的標點
  if (!s.points) { s.points = defaultPoints(s.view, s.canvas.width, s.canvas.height); updateMask(); }
  if (!s.detected) {
    $('confirmPoints').disabled = true;
    document.querySelector('.panel').inert = true;
    $('handles').hidden = true;
    status($('aiStatus'), 'AI 標點中，第一次使用需載入約 25 MB…');
    paint();
    await new Promise((r) => setTimeout(r, 60)); // 讓畫面先更新
    try {
      const r = await detector.detect(s.canvas, s.view);
      if (r) {
        s.points = r.points; s.facing = r.facing; s.source = 'ai'; s.uncertain = r.uncertain;
        s.message = (r.people > 1 ? '畫面中有多人，請確認標到正確的受檢者，並注意其他人的臉不會被遮蔽。' : '')
          + (r.uncertain.length ? '部分標點看不清楚，請優先確認標示「待確認」的點。' : '請確認每個標點的位置。');
      } else s.message = 'AI 找不到受檢者，請自行拖曳標點，並確認臉部已遮蔽。';
    } catch (e) {
      console.error(e);
      s.message = 'AI 無法使用，請自行拖曳標點，並確認臉部已遮蔽。';
    }
    s.detected = true;
    s.mask = autoMask(s.view, s.points, s.facing); // 即使中途離開頁面，也要以偵測結果更新遮蔽範圍
    if (mine !== job) return;
  }
  document.querySelector('.panel').inert = false;
  $('handles').hidden = false;
  $('confirmPoints').disabled = false;
  status($('aiStatus'), s.message, s.source === 'manual' ? 'bad' : '');
  buildHandles();
  paint();
}
function updateMask() { if (!shot.maskManual) shot.mask = autoMask(shot.view, shot.points, shot.facing); }
const names = () => [...POINTS[shot.view].filter(([k]) => shot.points[k]), ...(info.blur ? [['mask', '臉部遮蔽']] : [])];
const clamp = (v, max) => Math.max(0, Math.min(max, v));

function buildHandles() {
  $('handles').replaceChildren(...names().map(([k, label]) => {
    const h = el('button', { type: 'button', className: `handle ${k}` });
    h.dataset.k = k;
    h.setAttribute('aria-label', `${label}，可拖曳或用方向鍵移動`);
    h.onfocus = () => select(k);
    h.onpointerdown = (e) => startDrag(e, h, k);
    h.onkeydown = (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (d) { e.preventDefault(); nudge(k, d, e.shiftKey ? 10 : 1); }
    };
    return h;
  }));
  $('pointChips').replaceChildren(...names().map(([k, label]) => {
    const c = el('button', { type: 'button', textContent: label, onclick: () => select(k) });
    c.dataset.k = k;
    return c;
  }));
}
function select(k) { selected = k; paint(); }
function move(k, x, y) {
  const { width: w, height: h } = shot.canvas;
  const t = k === 'mask' ? shot.mask : shot.points[k];
  t.x = clamp(x, w); t.y = clamp(y, h);
  if (k === 'mask') shot.maskManual = true;
  else {
    if (shot.source === 'ai') shot.source = 'adjusted';
    shot.uncertain = shot.uncertain.filter((u) => u !== k);
    updateMask();
  }
  paint();
}
function nudge(k, [dx, dy], n = 1) {
  const t = k === 'mask' ? shot.mask : shot.points[k], u = (Math.max(shot.canvas.width, shot.canvas.height) / 1000) * n;
  move(k, t.x + dx * u, t.y + dy * u);
}
function startDrag(e, h, k) {
  e.preventDefault();
  h.setPointerCapture(e.pointerId);
  h.focus({ preventScroll: true });
  select(k);
  const box = $('editStage').getBoundingClientRect(), scale = shot.canvas.width / box.width;
  const t = k === 'mask' ? shot.mask : shot.points[k], from = { x: t.x, y: t.y, cx: e.clientX, cy: e.clientY };
  if (k !== 'mask') loupe(k, scale);
  h.onpointermove = (m) => {
    move(k, from.x + (m.clientX - from.cx) * scale, from.y + (m.clientY - from.cy) * scale);
    if (k !== 'mask') loupe(k, scale);
  };
  h.onpointerup = h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; $('loupe').hidden = true; };
}
/** 手指會蓋住標點，以放大鏡顯示正下方的原始影像。 */
function loupe(k, scale) {
  const c = $('loupe'), x = c.getContext('2d'), p = shot.points[k], r = 26 * scale;
  c.hidden = false;
  const leftHalf = p.x < shot.canvas.width / 2;
  c.style.left = leftHalf ? 'auto' : '8px'; c.style.right = leftHalf ? '8px' : 'auto';
  x.fillStyle = '#0c1a1c'; x.fillRect(0, 0, 260, 260);
  x.drawImage(shot.canvas, p.x - r, p.y - r, r * 2, r * 2, 0, 0, 260, 260);
  for (const [color, w] of [['#000', 5], ['#ffd23f', 2]]) {
    x.strokeStyle = color; x.lineWidth = w; x.beginPath();
    x.moveTo(130, 90); x.lineTo(130, 170); x.moveTo(90, 130); x.lineTo(170, 130); x.stroke();
  }
}
function paint() {
  const { width: w, height: h } = shot.canvas;
  drawScene($('editCanvas').getContext('2d'), shot, { blur: info.blur && !$('peek').checked, dots: false });
  for (const n of $('handles').children) {
    const k = n.dataset.k, m = shot.mask, p = k === 'mask' ? { x: m.x, y: Math.max(h * 0.02, m.y - m.r) } : shot.points[k];
    n.style.left = `${(p.x / w) * 100}%`; n.style.top = `${(p.y / h) * 100}%`;
    n.classList.toggle('sel', k === selected);
  }
  for (const c of $('pointChips').children) {
    c.setAttribute('aria-pressed', c.dataset.k === selected);
    c.classList.toggle('warn', shot.uncertain.includes(c.dataset.k));
  }
  $('metrics').replaceChildren(...metrics(shot.view, shot.points, shot.facing).map((m) =>
    el('div', {}, el('dt', { textContent: m.label }), el('dd', { textContent: m.text }, el('small', { textContent: m.direction })))));
  $('faceDir').textContent = `面向：${shot.facing > 0 ? '右' : '左'}（切換）`;
  $('toggleC7').textContent = shot.points.c7 ? '移除 C7' : '加入 C7 標點';
  $('maskSize').value = (shot.mask.r / Math.max(w, h)) * 100;
}
$('pad').onclick = (e) => { const d = e.target.dataset.nudge; if (d) nudge(selected, d.split(',').map(Number)); };
$('faceDir').onclick = () => { shot.facing *= -1; if (shot.source === 'ai') shot.source = 'adjusted'; updateMask(); paint(); };
$('toggleC7').onclick = () => {
  const p = shot.points;
  if (p.c7) { delete p.c7; if (selected === 'c7') selected = 'ear'; } else {
    const d = p.shoulder.y - p.ear.y;
    p.c7 = { x: clamp(p.shoulder.x - shot.facing * d * 0.3, shot.canvas.width), y: clamp(p.shoulder.y - d * 0.3, shot.canvas.height) };
    if (shot.source === 'ai') shot.source = 'adjusted';
    selected = 'c7';
    shot.uncertain = [...shot.uncertain, 'c7']; // 預設位置只是起點，必須由人員標定
    toast('C7 需自行標定，請拖曳到頸後下方最突出的骨突');
  }
  buildHandles(); paint();
};
$('maskSize').oninput = (e) => { shot.mask.r = (+e.target.value / 100) * Math.max(shot.canvas.width, shot.canvas.height); shot.maskManual = true; paint(); };
$('peek').onchange = paint;
$('retake').onclick = () => {
  // 從報告頁回來重拍時，先移除舊的同視角影像與已存的報告卡
  if (shots.includes(shot)) deleteRecord(shot.id).catch(() => {});
  shots = shots.filter((s) => s.view !== shot.view);
  if (queue[0] !== shot.view) queue.unshift(shot.view);
  go(levelMode ? 3 : 2);
};
$('confirmPoints').onclick = () => {
  if (shot.uncertain.includes('c7')) { select('c7'); toast('請先將 C7 移到正確位置，或移除 C7'); return; }
  shots = [...shots.filter((s) => s.view !== shot.view), shot].sort((a, b) => a.view.localeCompare(b.view));
  queue = queue.filter((v) => v !== shot.view);
  if (!queue.length) go(5);
  else { go(levelMode ? 3 : 2); toast(`接著拍攝${VIEW[queue[0]]}`); }
};

// ── 5 報告 ──
const fileName = (r) => `姿勢量測_${r.subject || '未填代號'}_${VIEW[r.view]}_${MODE[r.mode]}_${new Date(r.createdAt - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.png`;
function fileButtons(rec, url, cls = 'primary') {
  const out = [el('a', { className: cls, href: url, download: fileName(rec), textContent: '下載 PNG' })];
  const file = new File([rec.card], fileName(rec), { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    out.push(el('button', { type: 'button', className: 'secondary', textContent: '分享／存到相簿', onclick: () => navigator.share({ files: [file] }).catch((e) => { if (e.name !== 'AbortError') toast('無法分享，請改用下載'); }) }));
  }
  return out;
}
async function enterReport() {
  const mine = job;
  urls.forEach(URL.revokeObjectURL); urls = [];
  $('cards').replaceChildren();
  status($('saveStatus'), '正在產生報告卡…');
  const missing = ['front', 'side'].find((v) => !shots.some((s) => s.view === v));
  $('otherView').hidden = !missing;
  if (missing) $('otherView').textContent = `繼續拍攝${VIEW[missing]}`;
  let saved = true;
  for (const s of shots) {
    let card;
    try { card = await buildCard(s, info); } catch (e) { console.error(e); status($('saveStatus'), '無法產生報告卡，請返回重試。', 'bad'); return; }
    if (mine !== job) return;
    const rec = {
      id: s.id, session: info.session, createdAt: s.takenAt, subject: info.subject, mode: info.mode, view: s.view, card,
      metrics: metrics(s.view, s.points, s.facing), conditions: conditions(s, info),
    };
    try { await saveRecord(rec); } catch (e) { console.error(e); saved = false; }
    if (mine !== job) return;
    const url = URL.createObjectURL(card);
    urls.push(url);
    $('cards').append(el('article', {},
      el('img', { src: url, alt: `${VIEW[s.view]}報告卡：${rec.metrics.map((m) => `${m.label} ${m.text} ${m.direction}`).join('，')}` }),
      el('div', { className: 'row' }, ...fileButtons(rec, url), el('button', { type: 'button', className: 'secondary', textContent: '修改標點', onclick: () => { shot = s; go(4); } }))));
  }
  if (saved) status($('saveStatus'), '已存到這台裝置，保留 30 天。', 'ok');
  else status($('saveStatus'), '無法存到這台裝置，請務必下載報告卡。', 'bad');
}
$('copyText').onclick = async () => {
  const text = summaryText(shots, info);
  try { await navigator.clipboard.writeText(text); toast('已複製摘要文字'); } catch {
    const t = el('textarea', { value: text, readOnly: true });
    document.body.append(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    toast(ok ? '已複製摘要文字' : '無法複製，請改用下載報告卡');
  }
};
$('otherView').onclick = () => { queue = ['front', 'side'].filter((v) => !shots.some((s) => s.view === v)); go(levelMode ? 3 : 2); };
$('restart').onclick = () => {
  info = null; shots = []; shot = null; queue = [];
  urls.forEach(URL.revokeObjectURL); urls = [];
  $('cards').replaceChildren();
  $('editCanvas').width = $('editCanvas').height = 0;
  $('setup').reset();
  go(1);
};

// ── 過去紀錄 ──
let records = [];
let picked = [];
$('openHistory').onclick = async () => {
  if (!$('history').hidden) return;
  job++; camera.stop(); resetShoot();
  picked = [];
  $('filter').value = info?.subject ?? '';
  show('history');
  await refresh();
};
$('closeHistory').onclick = () => {
  historyUrls.forEach(URL.revokeObjectURL); historyUrls = [];
  $('records').replaceChildren(); $('compare').hidden = true; $('compare').replaceChildren();
  go(current);
};
$('filter').oninput = renderHistory;
async function refresh() {
  try { records = await listRecords(); } catch { records = []; status($('historyStatus'), '無法讀取紀錄。私密瀏覽模式可能不支援保存。', 'bad'); return; }
  renderHistory();
}
function renderHistory() {
  historyUrls.forEach(URL.revokeObjectURL); historyUrls = [];
  const urlOf = (r) => { const u = URL.createObjectURL(r.card); historyUrls.push(u); return u; };
  const q = $('filter').value.trim().toLowerCase();
  const list = records.filter((r) => r.subject.toLowerCase().includes(q));
  picked = picked.filter((id) => list.some((r) => r.id === id));
  status($('historyStatus'), !records.length ? '目前沒有紀錄。' : !list.length ? '沒有符合的代號。' : `共 ${list.length} 筆。勾選兩筆相同代號與視角的紀錄可以比較。`);
  $('clearAll').disabled = !records.length;
  $('records').replaceChildren(...list.map((r) => {
    const box = el('input', { type: 'checkbox', checked: picked.includes(r.id) });
    box.onchange = () => { picked = box.checked ? [...picked, r.id].slice(-2) : picked.filter((i) => i !== r.id); renderHistory(); };
    const url = urlOf(r);
    return el('li', {},
      el('h3', { textContent: `${r.subject || '未填代號'}・${MODE[r.mode]}・${VIEW[r.view]}` }),
      el('p', { textContent: `${fmtDate(r.createdAt)}，${new Date(expiresAt(r)).toLocaleDateString('zh-TW')} 後刪除` }),
      el('p', { textContent: r.metrics.map((m) => `${m.label} ${m.text}${m.key === 'cva' ? '' : ` ${m.direction}`}`).join('；') }),
      el('div', { className: 'row' },
        el('label', { className: 'check' }, box, el('span', { textContent: '比較' })),
        ...fileButtons(r, url, 'secondary'),
        el('button', { type: 'button', className: 'danger', textContent: '刪除', onclick: async () => {
          if (await ask(`刪除 ${r.subject || '未填代號'} 於 ${fmtDate(r.createdAt)} 的${VIEW[r.view]}紀錄？刪除後無法復原。`)) { await deleteRecord(r.id); await refresh(); }
        } })));
  }));
  const pair = picked.map((id) => list.find((r) => r.id === id)).sort((a, b) => a.createdAt - b.createdAt);
  $('compare').hidden = pair.length < 2;
  if (pair.length < 2) return;
  const [a, b] = pair;
  if (a.subject !== b.subject || a.view !== b.view || !a.subject) {
    $('compare').replaceChildren(el('p', { textContent: '只能比較相同代號、相同視角的兩筆紀錄。' }));
    return;
  }
  const tr = (tag, cells) => el('tr', {}, ...cells.map((c, i) => el(i ? tag : 'th', { textContent: c })));
  const cell = (m) => (m ? `${m.text}${m.key === 'cva' ? '' : ` ${m.direction}`}` : '–');
  const keys = [...new Map([...a.metrics, ...b.metrics].map((m) => [m.key, m.label]))];
  $('compare').replaceChildren(
    el('h3', { textContent: `${a.subject}・${VIEW[a.view]}比較` }),
    ...(a.mode !== b.mode ? [el('p', { textContent: '兩次的姿勢模式不同（站姿／坐姿），數值不宜直接比較。' })] : []),
    el('table', {}, tr('th', ['', fmtDate(a.createdAt), fmtDate(b.createdAt)]),
      ...keys.map(([k, label]) => tr('td', [label, cell(a.metrics.find((m) => m.key === k)), cell(b.metrics.find((m) => m.key === k))]))),
    el('div', { className: 'pair' }, ...pair.map((r) => el('img', { src: urlOf(r), alt: `${fmtDate(r.createdAt)} 報告卡` }))));
}
$('clearAll').onclick = async () => {
  if (await ask(`刪除這台裝置上的全部 ${records.length} 筆紀錄？刪除後無法復原。`)) { await clearRecords(); picked = []; await refresh(); toast('已全部清除'); }
};

// ── 啟動 ──
// 切到其他 App 時關閉鏡頭，回來再開啟
document.addEventListener('visibilitychange', () => {
  if (current !== 3 || $('s3').hidden) return;
  if (document.hidden) { job++; camera.stop(); resetShoot(); } else enterCamera();
});
listRecords().catch(() => {}); // 開啟時清除過期紀錄
go(1);
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
