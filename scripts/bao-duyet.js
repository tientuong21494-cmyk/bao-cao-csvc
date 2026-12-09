// Thông báo tiến độ duyệt phiếu chi CP CSVC qua Lark (chạy trong mỗi lần cập nhật báo cáo).
//  1) 10h mỗi ngày: mỗi người duyệt nhận danh sách phiếu đang chờ chính họ duyệt.
//  2) Mỗi lần cập nhật: phiếu nào qua cấp (duyệt / từ chối / duyệt xong / đã thanh toán) → báo SM của phiếu.
// Chế độ ở bao-duyet.json: "tat" = không gửi · "thu" = gom mọi tin định gửi, chỉ gửi cho Tường xem trước · "bat" = gửi thật.
const fs = require('fs'), path = require('path');
const LARK = 'https://open.larksuite.com';
const CAP = { 2: 'Cấp 1 – GĐKV', 3: 'Cấp 2.1 – Nguyễn Tiến Tường', 4: 'Cấp 2.2 – Hoàng Mạnh Cường', 5: 'Cấp 3 – Ngô Hoàng Quân',
  6: 'Cấp 4 – KTTT/KSNB (Vũ Thị Soi, Lương Thị Thúy)', 7: 'Cấp 5 – CFO Đỗ Thị Thu Hiền', 8: 'Kế toán thanh toán' };
const nf = n => Number(n || 0).toLocaleString('vi-VN');
const vn = ms => new Date(ms + 7 * 3600e3);
const dtt = ms => { if (!ms) return ''; const d = vn(ms).toISOString(); return d.slice(11, 16) + ' ' + d.slice(8, 10) + '/' + d.slice(5, 7); };
const ngay = ms => vn(ms).toISOString().slice(0, 10);
const gio = h => h < 1 ? Math.round(h * 60) + ' phút' : h < 48 ? Math.round(h) + ' giờ' : Math.round(h / 24) + ' ngày';
const ten = s => String(s || '').normalize('NFC').replace(/\s+(SM[A-Z]*|GDKV|GĐKV)\s*$/i, '').replace(/\s*\(\d+\)\s*$/, '').trim();
function nguoi(v) { const a = Array.isArray(v) ? v : (v && Array.isArray(v.value) ? v.value : []); return a.filter(x => x && x.id).map(x => ({ id: x.id, ten: ten(x.name) })); }
function link(iid) { return iid ? 'https://applink.larksuite.com/client/mini_program/open?appId=cli_9c7cc8a9a9edd105&mode=appCenter&path_pc=pc/pages/in-process/index?instanceId=' + iid + '&source=bitable&path=pages/detail/index?instanceId=' + iid + '&source=bitable' : ''; }
function tenCap(k, p) { return k === 2 && p.gd ? 'Cấp 1 – GĐKV ' + ten(p.gd) : CAP[k] || ''; }

module.exports = async function baoDuyet({ rawC, C, mocCu, moc, now, tenant, owner }) {
  let cfg = { che_do: 'tat' }; try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'bao-duyet.json'), 'utf8')); } catch (e) {}
  const mode = cfg.che_do, st = Object.assign({ ngay: '', thuNgay: '' }, mocCu && mocCu.baoDuyet);
  moc.baoDuyet = st;
  if (mode !== 'thu' && mode !== 'bat') return;
  const cu = (mocCu && mocCu.chi) || null, moi = moc.chi || {};
  const P = C.map((r, i) => ({ ma: r['Request No.'], st: r['Trạng thái'], salon: r['Tên Salon/Bộ phận'], tien: +r['Số tiền tạm ứng'] || 0, gd: r['Giám đốc khu vực'],
    dg: String(r['Diễn giải chi tiết'] || '').replace(/\s+/g, ' ').slice(0, 90), iid: r._iid, c: +r['Ngày xin'] || 0,
    ng: nguoi(rawC[i].fields['Người duyệt tiếp theo']), sm: nguoi(rawC[i].fields['SM / Người phụ trách']) })).filter(p => p.ma);
  const tin = []; // { to: open_id, ten, text }
  const dau = p => '#' + p.ma + ' · ' + (p.salon || '–') + ' · ' + nf(p.tien) + ' đ';

  // 2) phiếu qua cấp → báo SM (chỉ khi có trạng thái lần trước, tránh gửi dồn lần đầu)
  if (cu) P.forEach(p => {
    const a = cu[p.ma], b = moi[p.ma]; if (!a || !b || !p.sm.length) return;
    const ka = a.k, kb = b.k, ttA = !!(a.t && a.t['9']), ttB = !!(b.t && b.t['9']);
    let noi = '';
    if (kb === 0 && ka >= 2 && ka <= 7) noi = 'đã bị TỪ CHỐI ở ' + tenCap(ka, p) + '. Mở phiếu xem lý do, sửa và lên phiếu mới nếu cần.';
    else if (kb > ka && ka >= 2) {
      const qua = []; for (let k = ka; k < Math.min(kb, 8); k++) qua.push(tenCap(k, p));
      const ds = qua.filter(Boolean);
      noi = 'đã được duyệt ở ' + ds.join(', ') + '.\n' + (kb === 8 ? (ttB ? '→ Phiếu đã duyệt xong tất cả các cấp' + (ttA ? ' (đã thanh toán từ trước).' : ' và đã được THANH TOÁN.') : '→ Phiếu đã duyệt xong tất cả các cấp, đang chờ kế toán thanh toán.') : '→ Đang chờ ' + tenCap(kb, p) + (p.ng.length ? ' (' + p.ng.map(x => x.ten).join(', ') + ')' : '') + '. Phiếu chờ lâu ở bước này thì liên hệ trực tiếp người duyệt.');
    } else if (ttB && !ttA) noi = 'đã được THANH TOÁN.';
    if (!noi) return;
    p.sm.forEach(s => tin.push({ to: s.id, ten: s.ten, loai: 'SM', text: 'Chào ' + s.ten + ',\nPhiếu chi CSVC ' + dau(p) + ' ' + noi + (link(p.iid) ? '\nMở phiếu: ' + link(p.iid) : '') }));
  });

  // 1) 10h mỗi ngày → mỗi người duyệt nhận phiếu đang chờ họ
  const h = vn(now).getUTCHours(), hom = ngay(now);
  const guiNgay = cfg.nhac_10h !== false && ((h >= 10 && h < 14 && st.ngay !== hom) || (mode === 'thu' && st.thuNgay !== hom));
  if (guiNgay) {
    const theo = {};
    P.filter(p => p.st === 'Under Review').forEach(p => {
      const b = moi[p.ma] || {}, vao = (b.t && b.t[String(b.k)]) || p.c;
      p.ng.forEach(n => { (theo[n.id] = theo[n.id] || { ten: n.ten, ds: [] }).ds.push(Object.assign({ vao, k: b.k }, p)); });
    });
    Object.keys(theo).forEach(id => {
      const x = theo[id], ds = x.ds.sort((a, b) => a.vao - b.vao), tong = ds.reduce((s, p) => s + p.tien, 0);
      const lines = ds.slice(0, 30).map((p, i) => (i + 1) + '. ' + dau(p) + ' · chờ ' + gio((now - p.vao) / 3600e3) + (p.dg ? '\n   ' + p.dg : '') + (link(p.iid) ? '\n   Mở phiếu: ' + link(p.iid) : ''));
      tin.push({ to: id, ten: x.ten, loai: 'Người duyệt', text: 'Chào ' + x.ten + ',\nTổng hợp 10h ' + hom.slice(8, 10) + '/' + hom.slice(5, 7) + ': anh/chị đang có ' + ds.length + ' phiếu chi CSVC chờ duyệt, tổng ' + nf(tong) + ' đ (phiếu chờ lâu nhất ở trên):\n' + lines.join('\n') + (ds.length > 30 ? '\n… và ' + (ds.length - 30) + ' phiếu khác' : '') });
    });
  }
  const nSM = tin.filter(t => t.loai === 'SM').length, nND = tin.length - nSM;
  const thieuId = P.filter(p => p.st === 'Under Review' && !p.ng.length).length;
  console.log('Báo duyệt (' + mode + '):', nND, 'tin cho người duyệt,', nSM, 'tin cho SM' + (thieuId ? ', ' + thieuId + ' phiếu chờ duyệt không lấy được người duyệt' : ''));
  if (!tin.length) { if (guiNgay) { if (mode === 'bat') st.ngay = hom; else st.thuNgay = hom; } return; }

  const send = async (to, text) => {
    const r = await fetch(LARK + '/open-apis/im/v1/messages?receive_id_type=open_id', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8', Authorization: 'Bearer ' + tenant },
      body: JSON.stringify({ receive_id: to, msg_type: 'text', content: JSON.stringify({ text }) }) });
    const j = await r.json().catch(() => ({ code: -1, msg: 'HTTP ' + r.status })); if (j.code !== 0) throw new Error(j.code + ' ' + j.msg);
  };
  if (mode === 'thu') {
    if (!owner) { console.log('Báo duyệt: thiếu open_id của Tường (CANH_BAO_CFG.owner)'); return; }
    // gom thành vài tin (giới hạn độ dài tin Lark)
    let buf = '[XEM THỬ – bot chưa gửi cho ai] ' + tin.length + ' tin bot sẽ gửi:\n';
    const parts = [];
    tin.forEach((t, i) => { const s = '\n━━ ' + (i + 1) + '. Gửi ' + t.loai + ': ' + t.ten + ' ━━\n' + t.text + '\n'; if ((buf + s).length > 9000) { parts.push(buf); buf = '[XEM THỬ – tiếp]\n'; } buf += s; });
    parts.push(buf);
    for (const s of parts) await send(owner, s);
    if (guiNgay) st.thuNgay = hom;
    console.log('Báo duyệt: đã gửi bản xem thử cho Tường (' + parts.length + ' tin)');
    return;
  }
  let ok = 0, loi = {};
  for (const t of tin) { try { await send(t.to, t.text); ok++; } catch (e) { loi[e.message] = (loi[e.message] || 0) + 1; } }
  if (guiNgay) st.ngay = hom;
  console.log('Báo duyệt: gửi', ok, '/', tin.length, Object.keys(loi).length ? 'lỗi: ' + JSON.stringify(loi) : '');
};
