import { cameraLevel } from './geometry.js';

// ── 水平儀 ──
export const level = {
  current: null, last: 0, listening: false,
  get supported() { return typeof DeviceOrientationEvent !== 'undefined'; },
  get needsPermission() { return this.supported && typeof DeviceOrientationEvent.requestPermission === 'function'; },
  async start() {
    if (!this.supported) return false;
    if (this.listening) return true;
    if (this.needsPermission && (await DeviceOrientationEvent.requestPermission()) !== 'granted') return false;
    this.listening = true;
    addEventListener('deviceorientation', (e) => {
      if (e.beta == null || e.gamma == null) return;
      const raw = cameraLevel(e.beta, e.gamma, screen.orientation?.angle ?? window.orientation ?? 0);
      // 輕度平滑以減少手震跳動；停頓過久則重新開始
      const k = this.current && performance.now() - this.last < 500 ? 0.3 : 1;
      const mix = (a, b) => (Math.abs(b - a) > 20 ? b : a + (b - a) * k);
      this.current = k === 1 ? raw : { pitch: mix(this.current.pitch, raw.pitch), roll: mix(this.current.roll, raw.roll) };
      this.last = performance.now();
    });
    return true;
  },
  /** 感測器停止回報超過 1 秒即視為無讀數 */
  read() { return this.current && performance.now() - this.last < 1000 ? this.current : null; },
};

// ── 相機 ──
export const camera = {
  stream: null, facing: 'environment', ticket: 0,
  get live() { return !!this.stream?.getVideoTracks().some((t) => t.readyState === 'live'); },
  /** 取得相機權限並開啟鏡頭；已開啟時直接沿用。 */
  async open() {
    if (this.live) return true;
    this.stop();
    const ticket = this.ticket;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('insecure');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: this.facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    // 等待授權期間若已離開此步驟，立即關閉鏡頭
    if (ticket !== this.ticket) { stream.getTracks().forEach((t) => t.stop()); return false; }
    this.stream = stream;
    return true;
  },
  /** 瀏覽器記錄的相機權限：granted、prompt、denied；無法查詢時為 null。 */
  async permission() {
    try { return await navigator.permissions.query({ name: 'camera' }); } catch { return null; }
  },
  /** 影像需順時針轉回的角度。前鏡頭與螢幕方向相反，所以正負相反。 */
  uprightAngle(lv) {
    if (lv?.kind !== 'sensor') return 0;
    const facing = this.stream?.getVideoTracks()[0]?.getSettings?.().facingMode ?? this.facing;
    return facing === 'user' ? -lv.roll : lv.roll;
  },
  stop() {
    this.ticket++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  },
};

export const MAX_SIDE = 2000;
export function toCanvas(src, w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
/** 擷取影格，並以水平儀讀數修正手機的左右傾斜。角度都在 2° 內，轉動後的空角以原影像填補，不裁切身體。 */
export function grab(video, lv) {
  const c = toCanvas(video, video.videoWidth, video.videoHeight), a = camera.uprightAngle(lv);
  if (!a) return c;
  const out = toCanvas(c, c.width, c.height), x = out.getContext('2d');
  x.translate(c.width / 2, c.height / 2); x.rotate((a * Math.PI) / 180); x.translate(-c.width / 2, -c.height / 2);
  x.drawImage(c, 0, 0);
  x.setTransform(1, 0, 0, 1, 0, 0);
  return out;
}

/** 觀察 3 秒，於中段的水平影格中挑出前後變化最小者；沒有水平影格則回傳 null。不錄製或保存影片。 */
export async function grabStable(video, { onTick, alive, readLevel }) {
  const small = document.createElement('canvas');
  small.width = 48; small.height = 48;
  const sx = small.getContext('2d', { willReadFrequently: true });
  const start = performance.now();
  let prev = null, best = null;
  for (;;) {
    const t = performance.now() - start;
    if (t >= 3000) break;
    if (!alive()) return null;
    onTick(t / 3000);
    sx.drawImage(video, 0, 0, 48, 48);
    const d = sx.getImageData(0, 0, 48, 48).data;
    if (prev && t > 800 && t < 2300) {
      let diff = 0;
      for (let i = 0; i < d.length; i += 4) diff += Math.abs(d[i] - prev[i]) + Math.abs(d[i + 1] - prev[i + 1]);
      const lv = readLevel();
      if (lv && (!best || diff < best.diff)) best = { diff, canvas: grab(video, lv), level: lv };
    }
    prev = d;
    await new Promise((r) => setTimeout(r, 100));
  }
  return best;
}

export async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return toCanvas(img, img.naturalWidth, img.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}
