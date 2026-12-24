import { POINTS, LEGS, defaultPoints, metrics, metricText, autoMask, isLevel, handsOnHips, stickFigure, poseCheck, poseTemplate, moveSpeed } from './geometry.js';
import { level, camera, grab, grabStable, loadImage } from './camera.js';
import { detector } from './detector.js';
import { drawScene, drawStick, buildCard, summaryText, conditions, fmtDate, turnText, stance, VIEW, modeName } from './render.js';
import { saveRecord, listRecords, deleteRecord, clearRecords, expiresAt } from './db.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

let info = null;        // 本次檢測設定
let queue = [];         // 尚待拍攝的視角
let todo = [];          // 已拍攝、等待確認標點的影像
let shots = [];         // 已確認標點的影像
let retaking = false;   // 正在重拍目前的影像
let shot = null;        // 目前編輯中的影像
let current = 1;
let job = 0;            // 用來作廢已離開步驟的非同步工作
let selected = null;
let urls = [];          // 報告頁使用的 blob 網址
let historyUrls = [];

// ── 導覽 ──
function show(id) {
  document.querySelectorAll('main > section').forEach((s) => { s.hidden = s.id !== id; });
  $('steps').hidden = id === 'history';
  document.body.classList.toggle('focus', id === 's2' || id === 's3'); // 拍攝與標點時收起標題列
  scrollTo(0, 0);
  $(id).querySelector('h2').focus({ preventScroll: true });
}
function go(n) {
  current = n;
  $('toast').textContent = '';
  job++;
  if (n !== 2) stopCamera();
  resetShoot();
  [...$('steps').children].forEach((li, i) => {
    li.className = i + 1 < n ? 'done' : '';
    i + 1 === n ? li.setAttribute('aria-current', 'step') : li.removeAttribute('aria-current');
  });
  show(`s${n}`);
  ({ 2: enterCamera, 3: enterEdit, 4: enterReport })[n]?.();
}
function stopCamera() { camera.stop(); $('video').srcObject = null; }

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
$('setup').onsubmit = async (e) => {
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
  todo = []; shots = []; shot = null; retaking = false;
  // 兩項授權都在離開設定頁之前完成，之後固定好手機就不必再碰。
  // iOS 規定動作感測器授權必須直接由點擊觸發，所以要排在最前面。
  const mine = job;
  $('startBtn').disabled = true;
  $('startBtn').textContent = '請允許使用權限…';
  initSound();
  await level.start().catch(() => false);
  camError = null;
  await camera.open().catch((err) => { camError = err; });
  $('startBtn').disabled = false;
  $('startBtn').textContent = '開始拍攝';
  detector.load().catch(() => {}); // 先在背景載入 AI，拍完就能使用
  if (mine === job) go(2); else stopCamera();
};

// ── 2 拍攝（含水平儀） ──
const signed = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}°`;
function hint(l) {
  if (Math.abs(l.pitch) > 45) return '請將手機直立';
  const h = [];
  if (Math.abs(l.pitch) > 2) h.push(l.pitch > 0 ? '鏡頭往上抬' : '鏡頭往下壓');
  if (Math.abs(l.roll) > 2) h.push(l.roll > 0 ? '往左轉正' : '往右轉正');
  return h.join('、');
}
/** 目前可以拍攝時回傳水平紀錄，否則回傳 null。有感測器讀數時一律以讀數為準。 */
function readLevel() {
  const l = level.read();
  if (l) return isLevel(l) ? { kind: 'sensor', pitch: l.pitch, roll: l.roll, ok: true } : null;
  return $('manualLevel').checked ? { kind: 'manual' } : null;
}
let busy = false;       // 倒數或拍攝中
let camReady = false;
let okUntil = 0;
let enteredAt = 0;
setInterval(() => {
  if (current !== 2 || $('s2').hidden) return;
  const l = level.read(), c = $('liveLevel'), ok = l && isLevel(l);
  if (ok) okUntil = performance.now() + 1200; // 避免按下按鈕時的輕微晃動使按鈕失效
  $('gauge').hidden = !l;
  // 感測器中途停止時，也改為人工確認
  $('manualBox').hidden = !!l || !camReady || performance.now() - enteredAt < 1500;
  if (l) {
    $('manualLevel').checked = false;
    $('gauge').classList.toggle('ok', ok);
    const pos = (v) => `${50 + Math.max(-43, Math.min(43, v * 8.5))}%`; // 虛線圈半徑約等於 2°
    $('bubble').style.left = pos(-l.roll); $('bubble').style.top = pos(-l.pitch);
    c.textContent = ok ? '已水平' : hint(l);
    c.className = `chip ${ok ? 'ok' : 'bad'}`;
    c.title = `俯仰 ${signed(l.pitch)}，側傾 ${signed(l.roll)}`;
  } else c.textContent = '';
  $('shoot').disabled = !camReady || !(l ? performance.now() < okUntil : $('manualLevel').checked);
}, 100);

const DISTANCE = '距鏡頭約 2–2.5 公尺，鏡頭高度在胸口到骨盆之間，頭到腳都要入鏡。';
const GUIDE = {
  front: '面向鏡頭，雙腳與肩同寬。雙手叉腰，虎口向下壓住衣服，貼在兩側骨盆最上緣，左右放在相同位置，不要聳肩。',
  side: '側身自然站直。靠鏡頭那隻手垂下，手掌貼住大腿外側最凸的骨頭（原地踏步時會跟著滾動的那塊）。',
};
let camError = null;
function describeShoot() {
  const view = queue[0];
  $('shootTitle').textContent = `拍攝${VIEW[view]}（${modeName(info.mode, view)}）`;
  $('shootGuide').textContent = GUIDE[view] + DISTANCE + (queue.length > 1 ? '拍完正面後會接著拍側面，不用再碰手機。' : '');
  const how = option('delay') === 'auto' ? '自動拍攝' : '拍攝';
  $('shoot').textContent = queue.length > 1 ? `開始${how}（正面→側面）` : `${how}${VIEW[view]}`;
}
function camMessage(text, retry = '') {
  $('camMsg').textContent = text;
  $('camBox').hidden = !text;
  $('camRetry').hidden = !retry;
  $('camRetry').textContent = retry;
}
// 網頁無法代替使用者授權，也無法要求瀏覽器記住；只能再問一次，並說明去哪裡設成「允許」
const UA = navigator.userAgent, IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const PERMIT = IOS && /CriOS|FxiOS|EdgiOS/.test(UA) ? '到 iPhone「設定」→ 找到這個瀏覽器 → 開啟「相機」'
  : IOS ? '點網址列的選單圖示 →「網站設定」→「相機」選「允許」'
  : '點網址列左側的圖示 →「權限」或「網站設定」→「相機」選「允許」';
async function showPermission() {
  const p = await camera.permission();
  const paint = () => {
    const s = p?.state;
    $('permHint').textContent = s === 'granted' ? (level.needsPermission && !level.listening ? '相機已允許。按下後，請再允許使用動作感測器。' : '')
      : s === 'denied' ? `相機目前被封鎖。請${PERMIT}，再重新整理。`
      : `按下後，請選「允許」使用相機與動作感測器。想以後不再詢問相機：${PERMIT}。`;
  };
  paint();
  if (p) p.onchange = () => { paint(); if (p.state === 'granted' && current === 2 && !camReady && !$('camRetry').hidden) enterCamera(); };
}
async function enterCamera() {
  const mine = job;
  enteredAt = performance.now();
  camReady = false;
  $('manualLevel').checked = false;
  $('shoot').disabled = true;
  describeShoot();
  poseMsg('');
  camMessage('正在開啟相機…');
  try {
    if (camError) { const e = camError; camError = null; throw e; }
    if (!(await camera.open()) || mine !== job) return;
    const v = $('video');
    if (v.srcObject !== camera.stream) v.srcObject = camera.stream;
    await v.play();
    if (mine !== job) return;
    camMessage('');
    camReady = true;
    liveLoop(mine);
  } catch (e) {
    if (mine !== job) return;
    if (e.message === 'insecure') camMessage('這個網址無法使用相機，請改用 HTTPS 網址開啟，或選擇照片。');
    else if (e.name === 'NotAllowedError') camMessage(`需要相機權限才能拍攝。請按下方按鈕，並選「允許」。\n\n如果沒有跳出詢問：${PERMIT}，再重新整理。`, '允許使用相機');
    else if (e.name === 'NotFoundError') camMessage('找不到相機，請選擇照片。');
    else camMessage('無法開啟相機。請關閉其他使用相機的程式後再試，或選擇照片。', '重新開啟相機');
  }
}
$('camRetry').onclick = async () => {
  $('camRetry').disabled = true;
  await level.start().catch(() => false); // iOS 規定必須由點擊直接觸發，所以排在最前面
  $('camRetry').disabled = false;
  if (current === 2 && !camReady) enterCamera();
};
const fitVideo = () => { const v = $('video'); if (v.videoWidth) $('camStage').style.setProperty('--ar', v.videoWidth / v.videoHeight); };
$('video').onloadedmetadata = fitVideo;
$('video').onresize = fitVideo;

// 提示音：受檢者不必看螢幕，也知道何時拍攝
let audio = null;
function initSound() {
  try { audio ??= new (window.AudioContext ?? window.webkitAudioContext)(); audio.resume?.(); } catch { audio = null; }
}
function beep(freq, ms) {
  if (audio?.state !== 'running') return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
  o.connect(g).connect(audio.destination);
  o.start(t); o.stop(t + ms / 1000);
}

let shootId = 0;
function overlay(big, small = '') { $('count').replaceChildren(...(big === '' ? [] : [el('strong', { textContent: big }), el('span', { textContent: small })])); }
function setBusy(on) {
  busy = on;
  $('shoot').hidden = on; $('cancelShoot').hidden = !on;
  $('forceShoot').hidden = true;
  $('shootOptions').hidden = on; $('upload').disabled = on;
}
function resetShoot() { shootId++; live.paused = false; setBusy(false); overlay(''); }
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const option = (name) => document.querySelector(`input[name=${name}]:checked`).value;
const when = () => (option('delay') === 'auto' ? 'auto' : +option('delay'));

// 即時動作偵測：在相機畫面疊上範本與火柴人，姿勢符合且站定後才算 ready
const HOLD_MS = 1000, LOST_MS = 800, MAX_SPEED = 0.3;
const live = { okSince: 0, okAt: 0, paused: false, failed: false };
const poseReady = () => live.okSince && performance.now() - live.okSince >= HOLD_MS;
const poseLost = () => !live.okSince && performance.now() - live.okAt > LOST_MS; // 以偵測結果為準，偵測慢不算跑掉
function poseMsg(text, ok = false) {
  if ($('poseMsg').textContent !== text) $('poseMsg').textContent = text;
  $('poseMsg').classList.toggle('ok', ok);
}
async function liveLoop(mine) {
  const v = $('video'), small = document.createElement('canvas'), out = $('liveCanvas');
  const ctx = out.getContext('2d'), sx = small.getContext('2d', { willReadFrequently: true });
  let last = null;
  Object.assign(live, { okSince: 0, okAt: 0, paused: false, failed: false });
  const alive = () => mine === job && current === 2;
  const template = () => {
    const view = queue[0], w = out.width, h = out.height;
    if (!view) return;
    const t = poseTemplate(view, info.mode, w, h);
    ctx.globalAlpha = 0.9;
    drawStick(ctx, 1, stickFigure(view, t.points, t.limbs, { hipChecked: true }), '#cfaeff', 7);
    ctx.globalAlpha = 1;
  };
  const size = () => {
    const k = 1000 / Math.max(v.videoWidth, v.videoHeight), w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    if (out.width !== w || out.height !== h) { out.width = w; out.height = h; small.width = Math.round(w / 2); small.height = Math.round(h / 2); }
    ctx.clearRect(0, 0, w, h);
  };
  while (alive() && !v.videoWidth) await pause(100);
  if (!alive()) return;
  size(); template();
  if (!detector.ready) poseMsg('AI 載入中，完成後會自動偵測動作…');
  try { await detector.load(); } catch (e) { console.error(e); live.failed = true; if (alive()) poseMsg('AI 無法使用，請改用倒數拍攝'); return; }
  while (alive()) {
    const t0 = performance.now(), view = queue[0];
    if (live.paused || !view || !v.videoWidth) { last = null; await pause(100); continue; }
    size();
    sx.drawImage(v, 0, 0, small.width, small.height);
    let f = null;
    try { f = await detector.detect(small, view); } catch (e) { console.error(e); live.failed = true; if (alive()) { poseMsg('AI 無法使用，請改用倒數拍攝'); ctx.clearRect(0, 0, out.width, out.height); } return; }
    if (!alive()) return;
    let { ok, msg } = poseCheck(view, info.mode, f);
    if (ok && last?.view === view && moveSpeed(last.points, f.points, (t0 - last.t) / 1000) > MAX_SPEED) { ok = false; msg = '姿勢正確，請站定不動'; }
    if (ok) { live.okAt = performance.now(); live.okSince ||= live.okAt; } else live.okSince = 0;
    if (!ok) template();
    if (f) {
      ctx.save(); ctx.scale(out.width / small.width, out.height / small.height);
      drawStick(ctx, small.width / out.width, stickFigure(view, f.points, f.limbs, { uncertain: f.uncertain, hipChecked: true }), ok ? '#4be38a' : '#fff');
      ctx.restore();
    }
    poseMsg(ok ? (readLevel() ? '姿勢正確，請保持不動' : '姿勢正確，但手機未水平') : msg, ok);
    last = f && { view, points: f.points, t: t0 };
    // 偵測會占用主執行緒，每次之後至少讓出同樣長的時間給畫面與按鈕
    await pause(Math.max(120, performance.now() - t0));
  }
}
const TURN_SECONDS = 10; // 正面拍完後，留給受檢者轉身的時間
const RETRY_SECONDS = 5; // 身體偏轉時，留給受檢者轉正的時間

/** seconds 為 'auto' 時，等姿勢符合範本才倒數 3 秒，途中姿勢跑掉就重新等待。first：前一次因身體偏轉而重拍時的影像。只自動重拍一次，最後採用偏轉較小的一張。 */
async function capture(when, first = null) {
  const auto = when === 'auto' && !live.failed;
  let seconds = when === 'auto' ? 5 : when;
  const mine = job, id = ++shootId, alive = () => mine === job && id === shootId;
  setBusy(true);
  const title = `${VIEW[queue[0]]}${queue[0] === 'side' ? '：側身，手貼大腿外側' : '：雙手叉腰，請保持不動'}`;
  const label = first ? `${first.found.turn.back ? '請面向鏡頭' : queue[0] !== 'side' ? '身體請再轉向正面' : '身體請再轉向正側面'}，將重拍一次` : title;
  live.paused = false;
  if (auto) {
    live.okSince = 0;
    overlay('');
    $('forceShoot').hidden = false;
    while (!poseReady() || !readLevel()) {
      await pause(100);
      if (!alive()) return;
      if (live.failed) { capture(5); return; }
    }
    $('forceShoot').hidden = true;
    seconds = 3;
  }
  for (let n = seconds; n > 0; n--) {
    overlay(n, label);
    if (n <= 3) beep(700, 120);
    await pause(1000);
    if (!alive()) return;
    if (auto && poseLost()) { beep(400, 300); capture('auto'); return; }
  }
  // 倒數結束時若手機不水平，等它回正再拍，最多等 10 秒
  const until = performance.now() + 10000;
  while (!readLevel()) {
    overlay('…', '手機未水平，扶正後會自動拍攝');
    await pause(100);
    if (!alive()) return;
    if (performance.now() > until) {
      if (first) { accept(first, true); toast('重拍時手機未水平，保留前一張。'); return; }
      resetShoot(); toast('手機未水平，這次沒有拍攝。請扶正後再試。'); return;
    }
  }
  let got;
  live.paused = true; // 錄影與檢查時不要同時做即時偵測
  if (option('how') === 'clip') {
    got = await grabStable($('video'), { alive, readLevel, onTick: (t) => overlay(Math.ceil(3 - t * 3), '錄影中，請保持不動') });
    if (!alive()) return;
    if (!got && first) { accept(first, true); return; }
    if (!got) { resetShoot(); toast('錄影時手機未保持水平，請再試一次。'); return; }
  } else {
    const lv = readLevel();
    got = { canvas: grab($('video'), lv), level: lv };
  }
  beep(1200, 350);
  // 模型還沒載入完就不等，改在標點頁檢查，以免打斷連拍
  if (detector.ready) {
    overlay('…', '正在檢查身體方向');
    await pause(60);
    got.found = await detector.detect(got.canvas, queue[0]).catch(() => null);
    if (!alive()) return;
    const turn = got.found?.turn;
    if (!first && turn && !turn.ok) { beep(400, 500); capture(RETRY_SECONDS, got); return; }
    const score = (g) => (g.found?.turn ? g.found.turn.deg + (g.found.turn.back ? 180 : 0) : Infinity);
    if (first && score(first) < score(got)) got = first;
  }
  accept(got, true);
}
$('shoot').onclick = () => { initSound(); capture(when()); };
$('forceShoot').onclick = () => { initSound(); capture(5); };
document.querySelectorAll('input[name=delay]').forEach((r) => { r.onchange = describeShoot; });
$('cancelShoot').onclick = resetShoot;
$('flip').onclick = () => { camera.facing = camera.facing === 'environment' ? 'user' : 'environment'; job++; stopCamera(); enterCamera(); };
$('shootBack').onclick = () => {
  if (retaking) { retaking = false; queue = []; go(3); }
  else if (todo.length) { queue = []; shot = todo[0]; go(3); }
  else if (shots.length) { queue = []; go(4); }
  else go(1);
};
$('upload').onclick = () => $('file').click();
$('file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const mine = job;
  let img;
  try { img = await loadImage(file); } catch { toast('無法讀取這張照片，請改用 JPG 或 PNG'); return; }
  if (current === 2 && mine === job && queue.length) accept({ canvas: img, level: { kind: 'upload' } }, false);
};
/** 收下一張影像。還有視角未拍時留在相機畫面，全部拍完才進入標點。 */
function accept({ canvas, level: lv, found = null }, auto) {
  const view = queue.shift();
  const old = [...todo, ...shots].find((s) => s.view === view);
  if (old) deleteRecord(old.id).catch(() => {}); // 重拍成功後才移除舊影像與已存的報告卡
  todo = todo.filter((s) => s.view !== view); shots = shots.filter((s) => s.view !== view);
  retaking = false;
  todo.push({ id: uid(), view, canvas, level: lv, takenAt: Date.now(), points: null, facing: 1, mask: null, maskManual: false, source: 'manual', uncertain: [], detected: false, found, legs: null, limbs: null, stick: true, hipChecked: false, feet: null, turn: null, message: '' });
  if (queue.length) {
    describeShoot();
    toast(`${VIEW[view]}已完成，接著${auto ? '拍攝' : '選擇'}${VIEW[queue[0]]}`);
    if (auto) capture(when() === 'auto' ? 'auto' : TURN_SECONDS); else resetShoot();
    return;
  }
  todo.sort((a, b) => a.view.localeCompare(b.view));
  shot = todo[0];
  go(3);
}

// ── 3 標點 ──
async function enterEdit() {
  const mine = job, s = shot;
  $('editTitle').textContent = `確認${VIEW[s.view]}標點`;
  $('editStage').style.setProperty('--ar', s.canvas.width / s.canvas.height);
  $('sideTools').hidden = s.view !== 'side';
  $('maskTools').hidden = !info.blur;
  $('peek').checked = false;
  $('editCanvas').width = s.canvas.width; $('editCanvas').height = s.canvas.height;
  $('turnNotice').textContent = '';
  selected = POINTS[s.view][0][0];
  $('handles').replaceChildren(); // 清掉前一個視角的標點
  if (!s.points) { s.points = defaultPoints(s.view, s.canvas.width, s.canvas.height); updateMask(); }
  if (!s.detected) {
    $('confirmPoints').disabled = true;
    document.querySelector('.panel').inert = true;
    $('handles').hidden = true;
    status($('aiStatus'), 'AI 標點中，第一次使用需載入約 25 MB…');
    paint();
    await new Promise((r) => setTimeout(r, 60)); // 讓畫面先更新
    const fail = (why) => { s.message = `${why}，請逐一移動每個標點到正確位置，並確認臉部已遮蔽。`; s.uncertain = POINTS[s.view].map(([k]) => k); };
    try {
      const r = s.found ?? (await detector.detect(s.canvas, s.view));
      s.found = null;
      if (r) {
        s.points = r.points; s.facing = r.facing; s.source = 'ai'; s.uncertain = r.uncertain; s.legs = r.legs; s.limbs = r.limbs; s.feet = r.feet; s.hipChecked = r.handOnHip;
        if (s.view === 'side' && !r.handOnHip && !s.uncertain.includes('hip')) s.uncertain = [...s.uncertain, 'hip'];
        s.turn = r.turn;
        s.message = (r.people > 1 ? '畫面中有多人，請確認標到正確的受檢者，並注意其他人的臉不會被遮蔽。' : '')
          + (s.uncertain.length ? '紅色標點看不清楚，請優先確認。' : '');
      } else fail('AI 找不到受檢者');
    } catch (e) {
      console.error(e);
      fail('AI 無法使用');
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
    if (k === 'hip') shot.hipChecked = true;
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
  x.fillStyle = '#1b1524'; x.fillRect(0, 0, 260, 260);
  x.drawImage(shot.canvas, p.x - r, p.y - r, r * 2, r * 2, 0, 0, 260, 260);
  for (const [color, w] of [['#000', 5], ['#ffd23f', 2]]) {
    x.strokeStyle = color; x.lineWidth = w; x.beginPath();
    x.moveTo(130, 90); x.lineTo(130, 170); x.moveTo(90, 130); x.lineTo(170, 130); x.stroke();
  }
}
/** 拍攝問題的提醒。歪斜可能就是受檢者原本的姿勢，所以只提醒，不自動重拍也不修正數值。 */
function notice() {
  if (!shot.detected) return '';
  const st = stance(shot, info), out = [];
  if (shot.turn && !shot.turn.ok) out.push(`${turnText(shot)}，角度會失真，建議重拍。`);
  if (shot.view === 'side' && shot.source !== 'manual' && !shot.hipChecked) out.push('手沒貼在大腿外側，髖部是 AI 推測，請拖曳確認。');
  if (shot.view === 'front' && shot.source !== 'manual' && !handsOnHips(shot.points)) out.push('雙手沒有叉在骨盆兩側，請拖曳確認或重拍。');
  if (st?.sway) out.push(`${st.text}。若沒有倚靠物品，可能是原本的姿勢，可保留。`);
  else if (st && !st.ok) out.push('雙腳未完整入鏡，無法判斷是否站歪。');
  return out.join('\n');
}
// 遮蔽會蓋住這些標點，選取時需看到原始影像才能對位
const UNDER_MASK = ['earR', 'earL', 'ear', 'c7'];
function paint() {
  const { width: w, height: h } = shot.canvas;
  const reveal = shot.detected && (UNDER_MASK.includes(selected) || $('peek').checked);
  drawScene($('editCanvas').getContext('2d'), shot, { blur: info.blur && !reveal, dots: false, maskOutline: info.blur });
  const note = notice();
  if ($('turnNotice').textContent !== note) $('turnNotice').textContent = note;
  for (const n of $('handles').children) {
    const k = n.dataset.k, m = shot.mask, p = k === 'mask' ? { x: m.x, y: Math.max(h * 0.02, m.y - m.r) } : shot.points[k];
    n.style.left = `${(p.x / w) * 100}%`; n.style.top = `${(p.y / h) * 100}%`;
    n.classList.toggle('sel', k === selected);
    n.classList.toggle('warn', shot.uncertain.includes(k));
  }
  const label = Object.fromEntries(names()), todoPoints = shot.uncertain.filter((k) => label[k]).map((k) => label[k]);
  $('pointInfo').textContent = !shot.detected ? '' : `${label[selected]}・${todoPoints.length ? `待確認：${todoPoints.join('、')}` : '拖曳圓點可修正'}`;
  $('pointInfo').classList.toggle('warn', todoPoints.length > 0);
  $('metrics').replaceChildren(...metrics(shot.view, shot.points, shot.facing).map((m) =>
    el('div', {}, el('dt', { textContent: m.label }), el('dd', { textContent: m.text }, el('small', { textContent: m.direction })))));
  $('faceDir').textContent = `面向：${shot.facing > 0 ? '右' : '左'}（切換）`;
  $('toggleC7').textContent = shot.points.c7 ? '移除 C7' : '加入 C7 標點';
  $('toggleLegs').textContent = shot.points.knee ? '移除髖膝踝角度' : '加入髖膝踝角度（需全身入鏡）';
  $('stickTools').hidden = !shot.limbs;
  $('stick').checked = shot.stick;
  $('maskSize').value = (shot.mask.r / Math.max(w, h)) * 100;
}
$('faceDir').onclick = () => { shot.facing *= -1; if (shot.source === 'ai') shot.source = 'adjusted'; updateMask(); paint(); };
$('toggleC7').onclick = () => {
  const p = shot.points;
  if (p.c7) { delete p.c7; shot.uncertain = shot.uncertain.filter((k) => k !== 'c7'); if (selected === 'c7') selected = 'ear'; } else {
    const d = p.shoulder.y - p.ear.y;
    p.c7 = { x: clamp(p.shoulder.x - shot.facing * d * 0.3, shot.canvas.width), y: clamp(p.shoulder.y - d * 0.3, shot.canvas.height) };
    if (shot.source === 'ai') shot.source = 'adjusted';
    selected = 'c7';
    shot.uncertain = [...shot.uncertain, 'c7']; // 預設位置只是起點，必須由人員標定
    toast('C7 需自行標定，請拖曳到頸後下方最突出的骨突');
  }
  buildHandles(); paint();
};
$('toggleLegs').onclick = () => {
  const p = shot.points, { width: w, height: h } = shot.canvas;
  if (p.knee) {
    LEGS.forEach((k) => delete p[k]);
    shot.uncertain = shot.uncertain.filter((k) => !LEGS.includes(k));
    if (LEGS.includes(selected)) selected = 'hip';
  } else if (shot.legs) {
    LEGS.forEach((k) => { p[k] = { ...shot.legs.points[k] }; });
    shot.uncertain = [...shot.uncertain, ...shot.legs.uncertain];
    selected = 'knee';
  } else if (shot.source === 'manual') {
    const at = (dx, y) => ({ x: clamp(p.hip.x + shot.facing * dx * h, w), y: clamp(y * h, h) });
    Object.assign(p, info.mode === 'sit' ? { knee: at(0.2, 0.55), ankle: at(0.2, 0.8), toe: at(0.28, 0.83) } : { knee: at(0, 0.7), ankle: at(0, 0.88), toe: at(0.07, 0.91) });
    shot.uncertain = [...shot.uncertain, ...LEGS]; // 預設位置只是起點，必須由人員標定
    selected = 'knee';
  } else { toast('膝、踝或足尖沒有完整入鏡，無法計算。請退後一些重新拍攝。'); return; }
  buildHandles(); paint();
};
$('maskSize').oninput = (e) => { shot.mask.r = (+e.target.value / 100) * Math.max(shot.canvas.width, shot.canvas.height); shot.maskManual = true; paint(); };
$('peek').onchange = paint;
$('stick').onchange = (e) => { shot.stick = e.target.checked; paint(); };
$('retake').onclick = () => { retaking = true; queue = [shot.view]; go(2); };
$('confirmPoints').onclick = () => {
  // 沒有 AI 結果時，標點只是預設位置，全部移動過才能產生報告
  if (shot.source === 'manual' && shot.uncertain.length) { select(shot.uncertain[0]); toast('還有標點未確認，請先移到正確位置'); return; }
  if (shot.uncertain.includes('c7')) { select('c7'); toast('請先將 C7 移到正確位置，或移除 C7'); return; }
  todo = todo.filter((s) => s !== shot);
  shots = [...shots.filter((s) => s.view !== shot.view), shot].sort((a, b) => a.view.localeCompare(b.view));
  if (todo.length) { shot = todo[0]; go(3); } else go(4);
};

// ── 4 報告 ──
const fileName = (r) => `姿勢量測_${r.subject || '未填代號'}_${VIEW[r.view]}_${modeName(r.mode, r.view)}_${new Date(r.createdAt - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')}.png`;
function fileButtons(rec, url, cls = 'primary') {
  const out = [el('a', { className: cls, href: url, download: fileName(rec), textContent: '下載' })];
  const file = new File([rec.card], fileName(rec), { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    out.push(el('button', { type: 'button', className: 'secondary', textContent: '分享', onclick: () => navigator.share({ files: [file] }).catch((e) => { if (e.name !== 'AbortError') toast('無法分享，請改用下載'); }) }));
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
      el('img', { src: url, alt: `${VIEW[s.view]}報告卡：${rec.metrics.map((m) => `${m.label} ${metricText(m)}`).join('，')}` }),
      el('div', { className: 'row' }, ...fileButtons(rec, url), el('button', { type: 'button', className: 'secondary', textContent: '修改標點', onclick: () => { shot = s; go(3); } }))));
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
$('otherView').onclick = () => { queue = ['front', 'side'].filter((v) => !shots.some((s) => s.view === v)); go(2); };
$('restart').onclick = () => {
  info = null; todo = []; shots = []; shot = null; queue = [];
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
  job++; stopCamera(); resetShoot();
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
      el('h3', { textContent: `${r.subject || '未填代號'}・${modeName(r.mode, r.view)}・${VIEW[r.view]}` }),
      el('p', { textContent: `${fmtDate(r.createdAt)}，${new Date(expiresAt(r)).toLocaleDateString('zh-TW')} 後刪除` }),
      el('p', { textContent: r.metrics.map((m) => `${m.label} ${metricText(m)}`).join('；') }),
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
  const cell = (m) => (m ? metricText(m) : '–');
  const keys = [...new Map([...a.metrics, ...b.metrics].map((m) => [m.key, m.label]))];
  $('compare').replaceChildren(
    el('h3', { textContent: `${a.subject}・${VIEW[a.view]}比較` }),
    ...(a.mode !== b.mode ? [el('p', { textContent: '兩次的拍攝姿勢不同，數值不宜直接比較。' })] : []),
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
  if (current !== 2 || $('s2').hidden) return;
  if (document.hidden) { job++; stopCamera(); resetShoot(); } else enterCamera();
});
listRecords().catch(() => {}); // 開啟時清除過期紀錄
go(1);
showPermission();
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
