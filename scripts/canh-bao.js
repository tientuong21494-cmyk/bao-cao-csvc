// Theo dõi sự cố trong các nhóm "CSVC - Vùng ..." (chạy GitHub Actions mỗi 10 phút):
//  1. Lọc tin báo sự cố (theo từ khóa) → bot nhắn người phụ trách vùng: Salon – SM – Sự cố – Trích dẫn.
//  2. ~2 tiếng sau hỏi lại: xong chưa, thợ ngoài hay tự xử lý, phương án, chi phí. Chưa trả lời sau 1 tiếng → nhắc + báo chủ.
//  3. Đọc câu trả lời (tin riêng với bot), tách trạng thái / ai xử lý / chi phí → ghi bảng Lark Base.
//  4. 21h gửi chủ bản tổng hợp trong ngày.
// Biến môi trường: LARK_APP_ID, LARK_APP_SECRET, CANH_BAO_CFG (JSON, xem README), tùy chọn DRY=1, SINCE_MIN.
const fs = require('fs'), path = require('path');
const LARK = 'https://open.larksuite.com/open-apis';
const STATE = path.join(__dirname, '..', '.canh-bao', 'state.json');
const SALONS = require('../lib/salon.json');
function env(k) { const v = process.env[k]; if (!v) throw new Error('Thiếu biến ' + k); return v; }
const CFG = JSON.parse(env('CANH_BAO_CFG'));
// CFG = { owner, routes:{vùng:open_id}, exclude:[open_id], people:{open_id:{ten, xung:'ban'|'em'}}, base:{app, table} }
const ROUTES = {}; for (const k in CFG.routes) ROUTES[k.normalize('NFC').toLowerCase()] = CFG.routes[k];
const EXCLUDE = new Set(CFG.exclude || []);
const DRY = process.env.DRY === '1', SINCE_MIN = Number(process.env.SINCE_MIN || 10);
const H2 = 2 * 3600e3, H1 = 3600e3, GOM = 15 * 60e3;

// ---------- Lark ----------
let TOKEN;
async function api(p, opt = {}) {
  const r = await fetch(LARK + p, { ...opt, headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json; charset=utf-8' } });
  const j = await r.json();
  if (j.code) throw new Error(p.split('?')[0] + ' → ' + j.code + ' ' + j.msg);
  return j.data;
}
async function token() {
  const r = await fetch(LARK + '/auth/v3/tenant_access_token/internal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app_id: env('LARK_APP_ID'), app_secret: env('LARK_APP_SECRET') }) });
  const j = await r.json(); if (j.code) throw new Error('tenant token: ' + j.msg); return j.tenant_access_token;
}
async function all(p) {
  const out = []; let pt = '';
  do { const d = await api(p + (p.includes('?') ? '&' : '?') + 'page_size=50' + (pt ? '&page_token=' + encodeURIComponent(pt) : '')); out.push(...(d.items || [])); pt = d.has_more ? d.page_token : ''; } while (pt);
  return out;
}
async function send(to, text) {
  if (DRY) { console.log('--- [DRY] gửi', (CFG.people[to] || {}).ten || to, '---\n' + text); return { message_id: 'dry-' + Math.random(), chat_id: null }; }
  let r, loi = '';
  try { r = await api('/im/v1/messages?receive_id_type=open_id', { method: 'POST', body: JSON.stringify({ receive_id: to, msg_type: 'text', content: JSON.stringify({ text }) }) }); }
  catch (e) { loi = e.message; }
  await ghiTin(to, text, loi ? 'Lỗi: ' + loi : 'Đã gửi');
  if (loi) throw new Error(loi);
  return r;
}
// lưu bản sao mọi tin đã gửi vào bảng "Tin đã gửi" để Tường xem lại
async function ghiTin(to, text, kq) {
  if (!CFG.base || !CFG.base.log) return;
  const ma = [...new Set(text.match(/SC\d{6}-\d+/g) || [])].join(', ');
  try { await api(`/bitable/v1/apps/${CFG.base.app}/tables/${CFG.base.log}/records`, { method: 'POST', body: JSON.stringify({ fields: { 'Nội dung': text, 'Thời gian': Date.now(), 'Người nhận': (CFG.people[to] || {}).ten || to, 'Mã sự cố': ma, 'Kết quả': kq } }) }); }
  catch (e) { console.log('Không lưu được tin đã gửi:', e.message); }
}
async function baseSave(inc) {
  if (DRY || !CFG.base) return;
  const f = {
    'Mã': inc.id, 'Thời gian báo': inc.t, 'Nhóm': inc.group, 'Salon': inc.salon, 'SM': inc.sm, 'Sự cố': inc.issue,
    'Trích dẫn tin nhắn': inc.quote, 'Phụ trách': (CFG.people[inc.to] || {}).ten, 'Trạng thái': inc.status,
  };
  if (inc.who) f['Ai xử lý'] = inc.who;
  if (inc.plan) f['Phương án xử lý'] = inc.plan;
  if (inc.cost != null) f['Chi phí (VNĐ)'] = inc.cost;
  if (inc.replies && inc.replies.length) { f['Trả lời gốc'] = inc.replies.map(r => vn(r.t) + ': ' + r.txt).join('\n'); f['Thời gian trả lời'] = inc.replies[inc.replies.length - 1].t; }
  const u = `/bitable/v1/apps/${CFG.base.app}/tables/${CFG.base.table}/records`;
  try {
    if (inc.rec) await api(u + '/' + inc.rec, { method: 'PUT', body: JSON.stringify({ fields: f }) });
    else inc.rec = (await api(u, { method: 'POST', body: JSON.stringify({ fields: f }) })).record.record_id;
  } catch (e) { console.error('Ghi Base lỗi', inc.id, e.message); }
}

// ---------- tiện ích ----------
const vnD = ms => new Date(Number(ms) + 7 * 3600e3);
const vn = ms => { const d = vnD(ms).toISOString(); return d.slice(11, 16) + ' ' + d.slice(8, 10) + '/' + d.slice(5, 7); };
const vnDay = ms => vnD(ms).toISOString().slice(0, 10);
function gioLamViec(ms) { // dời mốc hỏi lại vào 8h00–21h00 (giờ VN)
  const d = vnD(ms), h = d.getUTCHours() + d.getUTCMinutes() / 60;
  if (h >= 8 && h < 21) return ms;
  const base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (h >= 21 ? 1 : 0), 8, 30) - 7 * 3600e3;
  return base;
}
const bo = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toUpperCase();
const SALON_RE = SALONS.map(n => { const t = bo(n).split(/\s+/); const key = t.length > 1 ? t[0] + '\\s*' + t[1] : t[0]; return { n, re: new RegExp('(^|[^0-9A-Z])' + key.replace(/\//g, '\\/') + '(?![0-9A-Z])') }; });
function timSalon(txt) { const s = bo(txt); const m = SALON_RE.find(x => x.re.test(s)); return m ? m.n : ''; }

// khớp nguyên từ (tiếng Việt): không dính chữ cái/số ở hai đầu
const W = list => new RegExp('(?<![\\p{L}\\d])(?:' + list.join('|') + ')(?![\\p{L}\\d])', 'iu');
const HONG = ['hỏng', 'hư', 'hư hỏng', 'hong', 'cúp điện', 'cup điện', 'cúp', 'cup dien', 'cắt điện', 'mất điện', 'mat dien', 'mất nước', 'mat nuoc', 'tràn', 'tràn nước', 'ngập',
  'rò rỉ', 'rò', 'rỉ', 'rỉ nước', 'chập', 'chập điện', 'cháy', 'nhảy (?:cb|cầu dao|aptomat|át)', 'gãy', 'vỡ', 'bể', 'nứt', 'dột', 'tắc', 'nghẹt', 'kêu to', 'bị kêu',
  'sập', 'bung', 'bong tróc', 'chảy nước', 'thấm', 'yếu',
  '(?:không|k|ko|hông|chưa) ?(?:hoạt động|chạy|lên|mở|sáng|mát|lạnh|nóng|ra nước|xả|sập|đóng|vào điện|dùng được|sd được|sử dụng được|bơm)'];
const NHO = ['xử lý giúp', 'qua xử lý', 'sửa giúp', 'fix giúp', 'hỗ trợ fix', 'cho người qua', 'cho thợ qua', 'kêu người qua'];
const SU_CO_HONG = W(HONG), SU_CO = W(HONG.concat(NHO));
const MENTION = /@(?:\p{Lu}\p{L}*\s?){1,6}(?:GDKV|GĐKV|SMST|SMSUP|SM)?/gu;
function cauSuCo(txt) {
  const lines = txt.split(/\n|(?<=[.!?])\s+/).map(s => s.replace(MENTION, '').trim()).filter(s => s && !/^\[(Ảnh|Video)\]$/.test(s));
  const l = lines.find(s => SU_CO_HONG.test(s)) || lines.find(s => s.length > 15) || lines[0] || '';
  return l.slice(0, 160);
}

function textOf(m) {
  let c = {}; try { c = JSON.parse(m.body.content); } catch (e) {}
  const at = s => s.replace(/@_user_\d+/g, k => { const x = (m.mentions || []).find(y => y.key === k); return x ? '@' + x.name : k; }).replace(/@_all/g, '@Tất cả');
  switch (m.msg_type) {
    case 'text': return at(String(c.text || '').replace(/<\/?p>/g, ''));
    case 'post': {
      const parts = [c.title || ''];
      for (const line of (c.content || [])) parts.push(line.map(e => e.tag === 'text' || e.tag === 'a' ? e.text : e.tag === 'at' ? '@' + (e.user_name || '') : e.tag === 'img' ? '[Ảnh]' : e.tag === 'media' ? '[Video]' : '').join(''));
      return at(parts.filter(Boolean).join('\n'));
    }
    case 'image': return '[Ảnh]';
    case 'media': return '[Video]';
    case 'file': return '[File] ' + (c.file_name || '');
    case 'audio': return '[Ghi âm]';
    default: return '[' + m.msg_type + ']';
  }
}

// ---------- câu chữ theo cách xưng hô ----------
function X(to) { const p = CFG.people[to] || {}; return p.xung === 'em' ? { ban: 'em', minh: 'anh', mo: 'Em ơi, anh' } : { ban: 'bạn', minh: 'mình', mo: 'Chào bạn, mình' }; }
const the = i => `[${i.id}] Salon: ${i.salon || 'chưa rõ'}\nSM: ${i.sm}\nSự cố: ${i.issue}\nTin báo trong nhóm ${i.group} lúc ${vn(i.t)}:\n“${i.quote}”`;

// ---------- đọc trả lời ----------
function docTraLoi(txt) {
  const s = txt.toLowerCase(), o = {};
  if (/chưa (xong|xử lý|sửa|làm|được|đc)|đang (xử lý|làm|sửa|chờ|đợi)|mai (làm|qua|xử lý)|chờ (thợ|hàng|vật tư)/.test(s)) o.status = 'Chưa xong';
  else if (/xong|đã (xử lý|sửa|thay|khắc phục|fix)|ok rồi|ổn rồi|done|hoàn thành|bình thường rồi|có điện rồi|có nước rồi/.test(s)) o.status = 'Đã xong';
  if (/thợ ngoài|gọi thợ|thuê thợ|bên ngoài|(?<!\p{L})thợ(?!\p{L})|điện lực|bảo hành|hãng/u.test(s)) o.who = 'Thợ ngoài';
  else if (/salon tự|sm tự|salon (đã )?(xử lý|sửa|làm)|bên salon/.test(s)) o.who = 'Salon tự xử lý';
  else if (/(mình|em|tôi|anh|bọn mình|team|csvc) ?(đã )?(tự )?(qua )?(làm|xử lý|sửa|thay|khắc phục)|tự (làm|xử lý|sửa|thay)|nội bộ/.test(s)) o.who = 'CSVC tự xử lý';
  if (/không mất (tiền|phí|chi phí)|0 ?(đ|đồng|k)\b|miễn phí|free|ko mất (tiền|phí)|k mất (tiền|phí)/.test(s)) o.cost = 0;
  else {
    const re = /(\d+(?:[.,]\d+)*)\s*(triệu|tr|k|nghìn|ngàn|đồng|đ|vnđ|vnd)?(?![\w])/g; let m, best = null;
    while ((m = re.exec(s))) {
      const unit = m[2] || ''; let num = m[1];
      let v = /triệu|tr/.test(unit) ? parseFloat(num.replace(',', '.')) * 1e6 : /k|nghìn|ngàn/.test(unit) ? parseFloat(num.replace(',', '.')) * 1e3 : Number(num.replace(/[.,]/g, ''));
      if (unit || v >= 10000) { best = Math.round(v); if (unit) break; }
    }
    if (best != null) o.cost = best;
  }
  return o;
}

(async () => {
  TOKEN = await token();
  const S = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
  S.cur = S.cur || {}; S.inc = S.inc || []; S.p2p = S.p2p || {}; S.p2pCur = S.p2pCur || {}; S.seq = S.seq || {}; S.smSalon = S.smSalon || {};
  const now = Date.now();
  if (Number(process.env.RESET_MIN) > 0) { S.cur = {}; console.log('Quét lại', process.env.RESET_MIN, 'phút'); }
  const SINCE = Number(process.env.RESET_MIN) > 0 ? Number(process.env.RESET_MIN) : SINCE_MIN;
  const newId = t => { const d = vnDay(t).replace(/-/g, '').slice(2); S.seq[d] = (S.seq[d] || 0) + 1; return 'SC' + d + '-' + S.seq[d]; };

  // 1) quét nhóm vùng → sự cố mới
  const chats = await all('/im/v1/chats?');
  const moi = [];
  for (const ch of chats) {
    const m = ch.name.normalize('NFC').match(/vùng\s*([^\s,()-]+)/i);
    if (!m) continue;
    const to = ROUTES[m[1].toLowerCase()];
    if (!to) { console.log('Nhóm chưa phân người:', ch.name); continue; }
    const last = S.cur[ch.chat_id] || (now - SINCE * 60e3);
    const items = (await all(`/im/v1/messages?container_id_type=chat&container_id=${ch.chat_id}&sort_type=ByCreateTimeAsc&start_time=${Math.floor(last / 1000)}`))
      .filter(x => Number(x.create_time) > last && !x.deleted);
    if (items.length) S.cur[ch.chat_id] = Math.max(...items.map(x => Number(x.create_time)));
    const keep = items.filter(x => x.sender && x.sender.sender_type === 'user' && !EXCLUDE.has(x.sender.id));
    if (!keep.length) continue;
    const names = Object.fromEntries((await all(`/im/v1/chats/${ch.chat_id}/members?member_id_type=open_id`)).map(x => [x.member_id, x.name]));
    // gom tin liên tiếp của cùng người (≤15 phút)
    const cum = [];
    for (const x of keep) {
      const t = Number(x.create_time), txt = textOf(x).trim();
      const c = cum.find(c => c.uid === x.sender.id && t - c.tEnd <= GOM);
      if (c) { c.txts.push(txt); c.tEnd = t; } else cum.push({ uid: x.sender.id, t, tEnd: t, txts: [txt] });
    }
    for (const c of cum) {
      const full = c.txts.join('\n').slice(0, 800);
      // nối vào sự cố vừa báo của cùng người nếu còn trong 15 phút
      const cu = S.inc.find(i => i.chat === ch.chat_id && i.smId === c.uid && c.t - i.tEnd <= GOM && !i.askedAt);
      if (cu) { cu.quote = (cu.quote + '\n' + full).slice(0, 1000); cu.tEnd = c.tEnd; if (!cu.salon) cu.salon = timSalon(full); await baseSave(cu); continue; }
      if (!SU_CO.test(full.replace(MENTION, ''))) continue;
      const cu2 = S.inc.find(i => i.chat === ch.chat_id && i.smId === c.uid && i.t === c.t); // đã có (khi quét lại)
      if (cu2) { if (cu2.status === 'Lỗi gửi') moi.push(cu2); continue; }
      const salon = timSalon(full) || S.smSalon[c.uid] || '';
      if (timSalon(full)) S.smSalon[c.uid] = timSalon(full);
      const inc = { id: newId(c.t), chat: ch.chat_id, group: ch.name, to, smId: c.uid, sm: names[c.uid] || 'Không rõ', salon, issue: cauSuCo(full), quote: full, t: c.t, tEnd: c.tEnd, status: 'Đã báo', replies: [] };
      S.inc.push(inc); moi.push(inc);
    }
  }
  // gửi báo sự cố mới (kèm các sự cố lần trước gửi lỗi), gom theo người nhận
  S.inc.filter(i => i.status === 'Lỗi gửi' && !moi.includes(i)).forEach(i => moi.push(i));
  const byTo = {}; moi.forEach(i => (byTo[i.to] = byTo[i.to] || []).push(i));
  for (const to in byTo) {
    const x = X(to), list = byTo[to];
    const text = `${x.mo} chuyển ${list.length > 1 ? list.length + ' sự cố' : 'sự cố'} mới trong nhóm CSVC vùng:\n\n` + list.map(the).join('\n\n') +
      `\n\n${x.ban[0].toUpperCase() + x.ban.slice(1)} kiểm tra và xử lý giúp ${x.minh} nhé. Khoảng 2 tiếng nữa ${x.minh} hỏi lại tình hình.`;
    try {
      const r = await send(to, text);
      if (r.chat_id) S.p2p[to] = r.chat_id;
      list.forEach(i => { i.notifiedAt = Date.now(); i.notifyMsg = r.message_id; i.askAt = gioLamViec(i.notifiedAt + H2); if (i.status === 'Lỗi gửi') i.status = 'Đã báo'; });
    } catch (e) { console.error('Gửi báo lỗi', to.slice(0, 8), e.message); process.exitCode = 1; list.forEach(i => { i.status = 'Lỗi gửi'; }); }
    for (const i of list) await baseSave(i);
  }

  // 2) đọc trả lời trong tin riêng với bot
  for (const to in S.p2p) {
    const cid = S.p2p[to], last = S.p2pCur[to] || (now - 30 * 60e3);
    let items = [];
    try { items = (await all(`/im/v1/messages?container_id_type=chat&container_id=${cid}&sort_type=ByCreateTimeAsc&start_time=${Math.floor(last / 1000)}`)).filter(x => Number(x.create_time) > last && !x.deleted); }
    catch (e) { console.error('Đọc tin riêng lỗi', e.message); continue; }
    if (items.length) S.p2pCur[to] = Math.max(...items.map(x => Number(x.create_time)));
    for (const x of items.filter(x => x.sender && x.sender.id === to)) {
      const txt = textOf(x).trim(); if (!txt) continue;
      const open = S.inc.filter(i => i.to === to && i.notifiedAt && !['Đã xong'].includes(i.status));
      const ref = x.parent_id || x.root_id;
      let inc = open.find(i => [i.askMsg, i.remindMsg, i.notifyMsg].includes(ref)) || S.inc.find(i => i.to === to && [i.askMsg, i.remindMsg].includes(ref));
      const idm = txt.match(/SC\d{6}-\d+/i); if (!inc && idm) inc = S.inc.find(i => i.id.toUpperCase() === idm[0].toUpperCase());
      if (!inc) { const asked = open.filter(i => i.askedAt).sort((a, b) => a.askedAt - b.askedAt); inc = asked[0] || open.sort((a, b) => a.t - b.t)[0]; }
      if (!inc) { console.log('Trả lời không gắn được sự cố nào:', txt.slice(0, 80)); continue; }
      inc.replies.push({ t: Number(x.create_time), txt: txt.slice(0, 500) });
      const o = docTraLoi(txt);
      inc.status = o.status || (inc.status === 'Đã xong' ? 'Đã xong' : 'Đã trả lời');
      if (o.who) inc.who = o.who; if (o.cost != null) inc.cost = o.cost;
      inc.plan = inc.replies.map(r => r.txt).join(' | ').slice(0, 1000);
      await baseSave(inc);
    }
  }

  // 3) hỏi lại sau 2 tiếng / nhắc sau thêm 1 tiếng
  for (const i of S.inc) {
    if (!i.notifiedAt || i.replies.length || i.status === 'Lỗi gửi') continue;
    const x = X(i.to), ten = (CFG.people[i.to] || {}).ten || '';
    if (!i.askedAt && now >= i.askAt) {
      const text = `[${i.id}] ${i.salon || i.group} – ${i.issue} (báo lúc ${vn(i.t)})\n${x.ban[0].toUpperCase() + x.ban.slice(1)} xử lý xong chưa? ${x.ban[0].toUpperCase() + x.ban.slice(1)} bấm "Trả lời" vào tin này và cho ${x.minh} biết giúp:\n1. Xong chưa\n2. Thợ ngoài hay ${x.ban} tự xử lý\n3. Phương án xử lý\n4. Chi phí bao nhiêu`;
      try { const r = await send(i.to, text); i.askMsg = r.message_id; if (r.chat_id) S.p2p[i.to] = r.chat_id; i.askedAt = Date.now(); i.status = 'Đã hỏi lại'; i.remindAt = gioLamViec(i.askedAt + H1); await baseSave(i); }
      catch (e) { console.error('Hỏi lại lỗi', i.id, e.message); process.exitCode = 1; }
    } else if (i.askedAt && !i.remindedAt && now >= i.remindAt) {
      try {
        const r = await send(i.to, `${x.minh[0].toUpperCase() + x.minh.slice(1)} nhắc lại sự cố [${i.id}] ${i.salon || i.group} – ${i.issue}: ${x.ban} cập nhật giúp ${x.minh} tình hình nhé (bấm "Trả lời" vào tin này).`);
        i.remindMsg = r.message_id; i.remindedAt = Date.now(); i.status = 'Đã nhắc'; await baseSave(i);
        if (CFG.owner) await send(CFG.owner, `⏰ ${ten} chưa trả lời sự cố [${i.id}] ${i.salon || i.group} – ${i.issue} (báo lúc ${vn(i.t)}, đã hỏi lại lúc ${vn(i.askedAt)}). Bot đã nhắc thêm 1 lần.`);
      } catch (e) { console.error('Nhắc lỗi', i.id, e.message); process.exitCode = 1; }
    }
  }

  // 4) 21h: tổng hợp trong ngày cho chủ
  const hVN = vnD(now).getUTCHours(), today = vnDay(now);
  if (CFG.owner && hVN === 21 && S.lastSum !== today) {
    const list = S.inc.filter(i => vnDay(i.t) === today || (i.status !== 'Đã xong' && now - i.t < 7 * 864e5));
    const tien = v => v == null ? '?' : v.toLocaleString('vi-VN') + 'đ';
    const text = list.length
      ? `📋 Tổng hợp sự cố CSVC vùng ngày ${today.slice(8, 10)}/${today.slice(5, 7)} (${list.length} sự cố, gồm cả sự cố cũ chưa xong):\n\n` +
        list.map(i => `[${i.id}] ${i.salon || '?'} – ${i.issue}\n   Phụ trách: ${(CFG.people[i.to] || {}).ten || '?'} | ${i.status} | ${i.who || 'chưa rõ ai xử lý'} | Chi phí: ${tien(i.cost)}${i.plan ? '\n   Trả lời: ' + i.plan.slice(0, 200) : ''}`).join('\n\n')
      : `📋 Ngày ${today.slice(8, 10)}/${today.slice(5, 7)}: không có sự cố mới trong các nhóm CSVC vùng.`;
    try { await send(CFG.owner, text); S.lastSum = today; } catch (e) { console.error('Tổng hợp lỗi', e.message); process.exitCode = 1; }
  }

  // dọn sự cố cũ hơn 14 ngày
  S.inc = S.inc.filter(i => now - i.t < 14 * 864e5);
  if (!DRY) { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(S)); }
  console.log('Xong', new Date().toISOString(), '| sự cố mới', moi.length, '| đang theo dõi', S.inc.length);
})().catch(e => { console.error('LỖI', e.message); process.exit(1); });
