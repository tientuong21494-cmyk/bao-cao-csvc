// Lấy dữ liệu 2 Lark Base → tính báo cáo → mã hóa → ghi data.enc.json
// Chạy trên GitHub Actions 4 lần/ngày. Biến môi trường (GitHub Secrets):
//   LARK_APP_ID, LARK_APP_SECRET, STATE_KEY (khóa mã hóa token), VIEW_PASSWORD (mật khẩu xem trang),
//   GDKV_MIEN (JSON tên GĐKV → miền), DINH_MUC (JSON định mức theo tháng, có thể bỏ trống)
// Lần đầu: đặt thêm SEED_REFRESH_TOKEN để tạo state.enc.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { CFG, flatRecords } = require('../lib/core.js');
const { reportSuaChua, reportNganSach, duLieuTrang } = require('../lib/compute.js');

const LARK = 'https://open.larksuite.com', LARK_WEB = 'https://thirtyshine.sg.larksuite.com/base/';
const ROOT = path.join(__dirname, '..'), STATE = path.join(ROOT, 'state.enc'), DATA = path.join(ROOT, 'data.enc.json');
const ITER = 200000;
function env(k) { const v = process.env[k]; if (!v) throw new Error('Thiếu biến ' + k); return v; }
const b64 = b => Buffer.from(b).toString('base64'), unb64 = s => Buffer.from(s, 'base64');

// ---- mã hóa token Lark (lưu trong repo dưới dạng đã mã hóa) ----
function stateKey() { return crypto.createHash('sha256').update(env('STATE_KEY')).digest(); }
function saveState(o) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', stateKey(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(o), 'utf8'), c.final()]);
  fs.writeFileSync(STATE, JSON.stringify({ iv: b64(iv), ct: b64(ct), tag: b64(c.getAuthTag()) }));
}
function loadState() {
  const j = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const d = crypto.createDecipheriv('aes-256-gcm', stateKey(), unb64(j.iv)); d.setAuthTag(unb64(j.tag));
  return JSON.parse(Buffer.concat([d.update(unb64(j.ct)), d.final()]).toString('utf8'));
}

// ---- mã hóa dữ liệu báo cáo bằng mật khẩu xem (trang web tự giải mã) ----
function encView(obj) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(env('VIEW_PASSWORD'), salt, ITER, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final(), c.getAuthTag()]);
  return { v: 1, iter: ITER, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}
function decView(j) {
  const key = crypto.pbkdf2Sync(env('VIEW_PASSWORD'), unb64(j.salt), j.iter, 32, 'sha256');
  const buf = unb64(j.ct), d = crypto.createDecipheriv('aes-256-gcm', key, unb64(j.iv));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8'));
}

async function post(url, body, tok) {
  const h = { 'Content-Type': 'application/json; charset=utf-8' };
  if (tok) h.Authorization = 'Bearer ' + tok;
  const r = await fetch(url, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { throw new Error('Lark trả về không phải JSON (HTTP ' + r.status + ')'); }
}

async function userToken() {
  const app = await post(LARK + '/open-apis/auth/v3/app_access_token/internal', { app_id: env('LARK_APP_ID'), app_secret: env('LARK_APP_SECRET') });
  if (!app.app_access_token) throw new Error('Không lấy được app token Lark (' + app.msg + ')');
  const st = process.env.SEED_REFRESH_TOKEN ? { refresh_token: process.env.SEED_REFRESH_TOKEN } : loadState();
  const j = await post(LARK + '/open-apis/authen/v1/oidc/refresh_access_token', { grant_type: 'refresh_token', refresh_token: st.refresh_token }, app.app_access_token);
  if (j.code !== 0) throw new Error('Lark không chấp nhận đăng nhập (' + j.code + ' ' + j.msg + '). Cần đăng nhập Lark lại.');
  // lưu NGAY token mới (token cũ đã hết hiệu lực sau khi đổi)
  saveState({ refresh_token: j.data.refresh_token, refresh_exp: Date.now() + j.data.refresh_expires_in * 1000, at: Date.now() });
  return j.data.access_token;
}

async function getJ(url, tok) {
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + tok } });
  const t = await r.text(); try { return JSON.parse(t); } catch (e) { return { code: -1, msg: 'HTTP ' + r.status }; }
}
// Giờ duyệt chính xác từng cấp: đọc lịch sử phê duyệt Lark (approval v4) theo instanceId của phiếu.
// Trả về { mã phiếu: { '3'..'8': lúc qua cấp trước (ms), x: lúc từ chối } } – lỗi quyền thì bỏ qua, báo cáo dùng mốc ước lượng.
function capK(n) { const m = /C\S{1,4}p\s*(\d)(?:\.(\d))?/.exec(String(n || '').normalize('NFC')); if (!m) return 0; const a = +m[1], b = +(m[2] || 0); return a === 1 ? 2 : a === 2 ? (b === 2 ? 4 : 3) : a === 3 ? 5 : a === 4 ? 6 : a === 5 ? 7 : 0; }
// Base chỉ lưu instanceId (số) → đổi sang instance_code qua danh sách việc duyệt của Tường (tasks/query: process_id → process_code)
async function maPhieu(tok, owner, iids) {
  const map = {}, need = new Set(iids); let loi = '', mau = '';
  for (const topic of ['1', '2']) {
    let pt = '';
    for (let pg = 0; pg < 25 && need.size; pg++) {
      const j = await getJ(LARK + '/open-apis/approval/v4/tasks/query?user_id_type=open_id&page_size=200&topic=' + topic + '&user_id=' + encodeURIComponent(owner) + (pt ? '&page_token=' + encodeURIComponent(pt) : ''), tok);
      if (j.code !== 0) { loi += ' [tasks ' + topic + ': ' + j.code + ' ' + j.msg + ']'; break; }
      (j.data.tasks || []).forEach(t => { if (!mau) mau = Object.keys(t).join(','); const id = String(t.process_id || ''); if (need.has(id) && t.process_code) { map[id] = t.process_code; need.delete(id); } });
      if (!j.data.has_more) break; pt = j.data.page_token;
    }
  }
  console.log('Mã phê duyệt: khớp', Object.keys(map).length, '/', iids.length, 'phiếu' + loi + (Object.keys(map).length ? '' : ' – trường task: ' + mau));
  return map;
}
async function gioDuyet(C, now, mocCu, tok, owner) {
  const cu = (mocCu && mocCu.chi) || {}, out = {}, can = C.filter(r => {
    if (!r._iid) return false; const st = r['Trạng thái'], o = cu[r['Request No.']];
    if (o && o.t && o.t.e8 && o.t.e3) return false;                          // đã có đủ giờ chính xác đến duyệt xong
    if (st === 'Under Review') return true;
    return (st === 'Approved' || st === 'Rejected') && (+r['Ngày xin'] || 0) > now - 45 * 864e5;
  });
  if (!can.length || !tok) return out;
  if (!owner) { console.log('Giờ duyệt chính xác: thiếu open_id Tường (CANH_BAO_CFG.owner)'); return out; }
  const ma = await maPhieu(tok, owner, can.map(r => r._iid));
  let n = 0, loi = {}; const buoc = {};
  const co = can.filter(r => ma[r._iid]);
  for (let i = 0; i < co.length; i += 5) {
    await Promise.all(co.slice(i, i + 5).map(async r => {
      const j = await getJ(LARK + '/open-apis/approval/v4/instances/' + encodeURIComponent(ma[r._iid]), tok); if (j.code !== 0) { loi[j.code + ' ' + j.msg] = 1; return; }
      const e = {}; let cuoi = 0;
      (j.data.task_list || []).forEach(k => { buoc[k.node_name + ' | ' + k.status] = (buoc[k.node_name + ' | ' + k.status] || 0) + 1; const b = capK(k.node_name), end = +k.end_time || 0; if (!b || !end) return;
        if (k.status === 'APPROVED') { const key = String(b + 1); if (!e[key] || end < e[key]) e[key] = end; if (b > cuoi) cuoi = b; }
        if (k.status === 'REJECTED') e.x = end; });
      if (j.data.status === 'APPROVED' && cuoi) { e['8'] = Math.max(e['8'] || 0, e[String(cuoi + 1)] || 0); }
      if (Object.keys(e).length) { out[r['Request No.']] = e; n++; }
    }));
  }
  if (process.env.DEBUG_BUOC) console.log('Bước duyệt:', JSON.stringify(buoc));
  console.log('Giờ duyệt chính xác:', n, '/', can.length, 'phiếu' + (Object.keys(loi).length ? ' – lỗi: ' + Object.keys(loi).join(' | ') : ''));
  return out;
}

async function fetchAll(c, tok) {
  let out = [], pt = '';
  do {
    const url = LARK + '/open-apis/bitable/v1/apps/' + c.app + '/tables/' + c.table + '/records/search?page_size=500' + (pt ? '&page_token=' + encodeURIComponent(pt) : '');
    const j = await post(url, { field_names: c.fields, filter: c.filter }, tok);
    if (j.code !== 0) throw new Error('Đọc bảng ' + c.table + ' lỗi: ' + j.code + ' ' + j.msg);
    out = out.concat(j.data.items || []);
    pt = j.data.has_more ? j.data.page_token : '';
  } while (pt);
  return out;
}

(async () => {
  const now = Date.now();
  try {
    const tok = await userToken();
    const T = flatRecords(await fetchAll(CFG.THE, tok), CFG.THE.fields);
    const rawC = await fetchAll(CFG.CP, tok), C = flatRecords(rawC, CFG.CP.fields);
    // mã phiếu duyệt Lark (instanceId) để mở thẳng phiếu xin chi
    rawC.forEach((it, i) => { const v = it.fields['Request No.'], l = v && (Array.isArray(v) ? v[0] : v); const m = l && l.link && /instanceId=(\d+)/.exec(l.link); C[i]._iid = m ? m[1] : ''; });
    const N = flatRecords(await fetchAll(CFG.NT, tok), CFG.NT.fields);
    // thử quyền đọc sheet wiki (chỉ ghi mã lỗi / số dòng – log công khai)
    try {
      const app0 = await post(LARK + '/open-apis/auth/v3/tenant_access_token/internal', { app_id: env('LARK_APP_ID'), app_secret: env('LARK_APP_SECRET') });
      for (const [ten, t] of [['user', tok], ['tenant', app0.tenant_access_token]]) {
        const w = await getJ(LARK + '/open-apis/wiki/v2/spaces/get_node?token=CC79whzF2ietHKkNMkOlIYhYgrc', t);
        if (w.code !== 0) { console.log('Thử sheet wiki (' + ten + '): get_node', w.code, w.msg); continue; }
        const st = w.data.node.obj_token, v = await getJ(LARK + '/open-apis/sheets/v2/spreadsheets/' + st + '/values/YqP5e!A1:Z2000', t);
        console.log('Thử sheet wiki (' + ten + '): loại', w.data.node.obj_type, '· đọc giá trị', v.code, v.code === 0 ? (((v.data.valueRange || {}).values || []).length + ' dòng') : v.msg);
      }
    } catch (e) { console.log('Thử sheet wiki: lỗi', e.message); }
    let mocCu0 = null; try { mocCu0 = decView(JSON.parse(fs.readFileSync(DATA, 'utf8'))).moc || null; } catch (e) {}
    try {
      const app = await post(LARK + '/open-apis/auth/v3/tenant_access_token/internal', { app_id: env('LARK_APP_ID'), app_secret: env('LARK_APP_SECRET') });
      let own = ''; try { own = JSON.parse(process.env.CANH_BAO_CFG || '{}').owner || ''; } catch (e) {}
      const ex = await gioDuyet(C, now, mocCu0, app.tenant_access_token, own);
      C.forEach(r => { const e = ex[r['Request No.']]; if (e) r._ex = e; });
    } catch (e) { console.log('Giờ duyệt chính xác: lỗi', e.message); }
    let dm = {}; try { dm = JSON.parse(process.env.DINH_MUC || '{}'); } catch (e) {}
    // mốc duyệt / thanh toán ghi từ các lần cập nhật trước (nằm trong data.enc.json)
    let mocCu = null; try { mocCu = decView(JSON.parse(fs.readFileSync(DATA, 'utf8'))).moc || null; } catch (e) { console.log('Chưa có mốc cũ – bắt đầu ghi từ lần này'); }
    let xn = null; try { xn = JSON.parse(fs.readFileSync(path.join(ROOT, 'xac-nhan.json'), 'utf8')); } catch (e) {}
    const v2 = duLieuTrang(T, now, C, N, mocCu, xn), moc = v2.moc; delete v2.moc;
    // thông báo tiến độ duyệt phiếu chi (10h cho người duyệt, qua cấp → báo SM) – lỗi không làm hỏng báo cáo
    try {
      const app = await post(LARK + '/open-apis/auth/v3/tenant_access_token/internal', { app_id: env('LARK_APP_ID'), app_secret: env('LARK_APP_SECRET') });
      let owner = ''; try { owner = JSON.parse(process.env.CANH_BAO_CFG || '{}').owner || ''; } catch (e) {}
      await require('./bao-duyet.js')({ rawC, C, mocCu, moc, now, tenant: app.tenant_access_token, owner });
    } catch (e) { console.log('Báo duyệt: lỗi', e.message); if (mocCu && mocCu.baoDuyet && !moc.baoDuyet) moc.baoDuyet = mocCu.baoDuyet; }
    const data = {
      capNhatLuc: now, loi: '', giay: 0,
      ns: reportNganSach(C, now, dm), v2: v2, moc: moc, dinhMuc: dm,
      link: { theApp: CFG.THE.app, theTable: CFG.THE.table, theView: 'vewlH8yrPD', web: LARK_WEB }
    };
    data.giay = Math.round((Date.now() - now) / 100) / 10;
    fs.writeFileSync(DATA, JSON.stringify(encView(data)));
    console.log('OK', T.length, 'thẻ,', C.length, 'phiếu,', data.giay, 'giây');
  } catch (e) {
    console.error('LỖI:', e.message);
    try {   // giữ số liệu cũ, gắn dòng báo lỗi lên trang
      const old = fs.existsSync(DATA) ? decView(JSON.parse(fs.readFileSync(DATA, 'utf8'))) : {};
      const t = new Date(now + 7 * 3600e3).toISOString();
      old.loi = 'Lần cập nhật ' + t.slice(11, 16) + ' ' + t.slice(8, 10) + '/' + t.slice(5, 7) + '/' + t.slice(0, 4) + ' bị lỗi: ' + e.message + ' – số liệu đang hiển thị là của lần cập nhật trước.';
      fs.writeFileSync(DATA, JSON.stringify(encView(old)));
    } catch (e2) { console.error('Không ghi được dòng báo lỗi:', e2.message); }
    process.exit(1);
  }
})();
