// 將 MediaPipe 套件整理成離線版本，並移除其使用統計回傳。
// 用法：node tools/vendor-mediapipe.mjs <解壓後的 package 資料夾>
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) throw new Error('請指定 @mediapipe/tasks-vision 解壓後的資料夾');
const out = join(dirname(fileURLToPath(import.meta.url)), '../app/vendor/mediapipe');
mkdirSync(join(out, 'wasm'), { recursive: true });

let js = readFileSync(join(src, 'vision_bundle.mjs'), 'utf8');
// flush() 原本會將統計 POST 到 Google；改為直接丟棄佇列。
const before = 'flush(t,e){if(this.error)';
if (js.split(before).length !== 2) throw new Error('找不到統計回傳程式，套件版本可能已變更，請重新檢查');
js = js.replace(before, 'flush(t,e){this.j=[];t?.();return;if(this.error)');
js = js.replaceAll('https://odml.pa.googleapis.com/v1/log', 'about:blank#telemetry-removed');
js = js.replace(/\n?\/\/# sourceMappingURL=.*$/m, '');
// type.googleapis.com 只是 protobuf 型別名稱，不是連線網址
if (/https?:[^'"`]*googleapis\.com/.test(js)) throw new Error('仍有 Google API 網址');
writeFileSync(join(out, 'vision_bundle.mjs'),
  '/* Modified by ClinicAlign: usage-metrics upload removed. Original: @mediapipe/tasks-vision, Apache-2.0 */\n' + js);
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(join(src, 'wasm', f), join(out, 'wasm', f));
for (const f of ['LICENSE', 'NOTICE']) copyFileSync(join(src, f), join(out, f));
console.log('完成：', out);
