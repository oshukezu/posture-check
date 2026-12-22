// 紀錄只存在這台裝置的瀏覽器（IndexedDB）。只保存報告卡與數值，不保存原始照片。
export const KEEP_DAYS = 30;
const KEEP_MS = KEEP_DAYS * 864e5;
let dbp;
const open = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open('clinic-align', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('records', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { dbp = undefined; no(r.error); };
}));
async function run(mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const tx = db.transaction('records', mode);
    const req = fn(tx.objectStore('records'));
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  });
}
export const expiresAt = (rec) => rec.createdAt + KEEP_MS;
export const saveRecord = (rec) => run('readwrite', (s) => s.put(rec));
export const deleteRecord = (id) => run('readwrite', (s) => s.delete(id));
export const clearRecords = () => run('readwrite', (s) => s.clear());
/** 先清除過期資料再列出，新到舊。 */
export async function listRecords() {
  const all = await run('readonly', (s) => s.getAll());
  const now = Date.now();
  const keep = [];
  for (const r of all) (expiresAt(r) <= now ? await deleteRecord(r.id) : keep.push(r));
  return keep.sort((a, b) => b.createdAt - a.createdAt);
}
