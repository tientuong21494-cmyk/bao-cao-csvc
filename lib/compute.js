// ===== TÍNH BÁO CÁO (dùng chung Node + Apps Script) =====
var TZ_MS = 7 * 3600 * 1000, DAY = 86400000;
var QUA_HAN_NGAY = 7;   // thẻ mở quá 7 ngày = quá hạn
var TON_CU_NGAY = 90;   // thẻ mở > 90 ngày = tồn cũ, cần rà soát đóng thẻ
var BULK_MIN = 50;      // ngày có >= 50 thẻ xong cùng lúc = đóng thẻ hàng loạt
var MAX_NGAY_XL = 60;   // bỏ ca xử lý > 60 ngày khi tính trung bình
// Danh sách GĐKV → miền lấy từ secret GDKV_MIEN (không để tên người trong mã công khai)
var GDKV_MIEN = (typeof process !== 'undefined' && process.env.GDKV_MIEN) ? JSON.parse(process.env.GDKV_MIEN) : {};

function vn(ms) { return new Date(+ms + TZ_MS); }
function ym(ms) { var d = vn(ms); return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1; }
function dstr(ms) {
  if (!ms) return '';
  var d = vn(ms);
  return ('0' + d.getUTCDate()).slice(-2) + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '/' + d.getUTCFullYear();
}
function dayKey(ms) { return Math.floor((+ms + TZ_MS) / DAY); }
function firstNum(s) {
  if (s === '' || s === null || s === undefined) return null;
  var n = +String(s).split(',')[0];
  return isNaN(n) ? null : n;
}
function gdName(s) { return String(s || '').normalize('NFC').replace(/\s*G[DĐ]KV\s*$/, '').trim() || '(chưa rõ)'; }
function avg(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }
function median(a) {
  if (!a.length) return null;
  var b = a.slice().sort(function (x, y) { return x - y; }), m = Math.floor(b.length / 2);
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
}
function r1(x) { return x === null ? '' : Math.round(x * 10) / 10; }
function pct(a, b) { return b ? Math.round(a / b * 1000) / 10 + '%' : ''; }
function cnt(a, f) { return a.filter(f).length; }
function hs(a) { return a.filter(function (t) { return t.h !== null; }).map(function (t) { return t.h; }); }
// Phiếu chi do CSVC nội bộ làm: diễn giải có tên Phúc / Tuấn Anh (bỏ trùng tên SM: Hoàng Phúc, Xuân Phúc, Đoàn Tuấn Anh)
var RE_NB = /(?<![\p{L}\d])(?:phúc|phuc|tuấn anh|tuan anh)(?![\p{L}\d])/iu, RE_NB_BO = /(?:hoàng|xuân|hoang|xuan)\s+ph[uú]c|đoàn\s+tu[aấ]n\s+anh/giu;
function laNoiBo(dg) { return RE_NB.test(String(dg || '').normalize('NFC').replace(RE_NB_BO, '')); }
function sortGd(a, b) { return (GDKV_MIEN[a] || 'Z').localeCompare(GDKV_MIEN[b] || 'Z') || a.localeCompare(b); }

// ---------- BÁO CÁO 1: SỬA CHỮA ----------
function prepThe(rows, now, cpRows, ntRows) {
  // phiếu xin chi phí CSVC gắn với thẻ qua "Mã phiếu CSVC"
  var cp = {};
  (cpRows || []).forEach(function (p) { var m = String(p['Mã phiếu CSVC'] || ''); if (m) (cp[m] = cp[m] || []).push(p); });
  // phiếu salon nghiệm thu (bảng 3.2): chỉ tính "Đã hoàn thành"; "Không xử lý được" = vẫn đang xử lý
  var nt = null;
  if (ntRows) {
    nt = {};
    ntRows.forEach(function (r) {
      var m = String(r['Mã phiếu'] || ''), st = String(r['Trạng thái nghiệm thu'] || ''), o = nt[m] = nt[m] || { d: null, kx: false };
      if (/Đã hoàn thành/.test(st)) { var x = firstNum(r['Ngày hoàn thành']); if (x && (!o.d || x < o.d)) o.d = x; }
      else if (/Không xử lý/.test(st)) o.kx = true;
    });
  }
  function ntD(r) { return nt ? ((nt[String(r['Mã phiếu'])] || {}).d || null) : firstNum(r['Thời gian hoàn thành thực tế']); }
  var doneDays = {};
  rows.forEach(function (r) {
    var d = ntD(r);
    if (d) doneDays[dayKey(d)] = (doneDays[dayKey(d)] || 0) + 1;
  });
  return rows.map(function (r) {
    var c = +r['Ngày lên yêu cầu'] || null, d = ntD(r);
    var duyet = r['Trạng thái duyệt'] || '(trống)';
    var bulk = !!(d && doneDays[dayKey(d)] >= BULK_MIN);
    var h = (c && d && !bulk && d >= c) ? (d - c) / 3600000 : null;
    if (h !== null && h > MAX_NGAY_XL * 24) h = null;
    var open = !d && duyet !== 'Không duyệt';
    var tuoi = open && c ? Math.floor((now - c) / DAY) : null;
    var hanDK = firstNum(r['Ngày hoàn thành dự kiến']);
    var ps = cp[String(r['Mã phiếu'])] || [];
    var xin = ps.map(function (p) { return +p['Ngày xin'] || 0; }).filter(Boolean);
    return {
      coChi: ps.length > 0, chiOk: ps.some(function (p) { return p['Trạng thái'] === 'Approved'; }),
      chiCho: ps.some(function (p) { return p['Trạng thái'] === 'Under Review'; }),
      chiTT: ps.some(function (p) { return /Đã thanh toán/.test(p['Trạng thái thanh toán']); }),
      chiTuChoi: ps.length > 0 && ps.every(function (p) { return p['Trạng thái'] === 'Rejected' || p['Trạng thái'] === 'Recalled'; }),
      xin: xin.length ? Math.min.apply(null, xin) : null,
      // đã lên phiếu xin chi (kể cả bị từ chối – Tường từ chối vì SM điền sai, việc đã sửa xong; trừ thu hồi / xóa) → bằng chứng đã xử lý
      xinOk: (function () { var a = ps.filter(function (p) { return !/Recalled|Deleted/.test(p['Trạng thái'] || ''); }).map(function (p) { return +p['Ngày xin'] || 0; }).filter(Boolean); return a.length ? Math.min.apply(null, a) : null; })(),
      kx: !!(nt && (nt[String(r['Mã phiếu'])] || {}).kx), tang: r['Tầng'] || '', kv: r['Khu vực'] || '',
      noiBo: ps.some(function (p) { return laNoiBo(p['Diễn giải chi tiết']); }),
      xl: /Đã hoàn thành/.test(r['Trạng thái xử lý'] || ''),
      // cột 'Tình trạng' (CSVC ghi tay) = 'Đã xử lý xong' → thẻ đã xử lý xong; mốc = Ngày hoàn thành dự kiến nếu có (≤ hiện tại)
      txong: /đã xử lý xong/i.test(String(r['Tình trạng'] || '')) ? ((hanDK && hanDK <= now) ? hanDK : 1) : 0,
      hMo: (c && !d && duyet !== 'Không duyệt') ? (now - c) / 3600000 : null,
      id: r._id, ma: r['Mã phiếu'], c: c, d: d, ymC: c ? ym(c) : 0, ymD: d ? ym(d) : 0, bulk: bulk, h: h, open: open, tuoi: tuoi,
      quahan: open && tuoi <= TON_CU_NGAY && (tuoi > QUA_HAN_NGAY || (hanDK && hanDK < now)), toncu: open && tuoi > TON_CU_NGAY,
      duyet: duyet, nhanh: duyet === 'Duyệt_Thợ ngoài' ? 'Thợ ngoài' : (duyet === 'Duyệt_Team nội bộ' ? 'Nội bộ' : ''),
      tt: /Đã thanh toán/.test(r['Trạng thái thanh toán']), salon: r['Salon'], gd: gdName(r['GDKV']), nv: r['Nhân viên CSVC'],
      nhom: r['Nhóm thiết bị'] || '(chưa chọn)', tb: r['Tên thiết bị'],
      mota: String(r['Mô tả chi tiết'] || '').replace(/\s+/g, ' ').slice(0, 120),
      mucdo: String(r['(A) Mức độ ảnh hưởng'] || '').split(':')[0], ton: firstNum(r['(I) Tổng tổn thất/ngày']) || 0
    };
  });
}

function reportSuaChua(rows, now, cpRows) {
  var T = prepThe(rows, now, cpRows), cur = ym(now), y = Math.floor(cur / 100);
  var prev = cur % 100 === 1 ? (y - 1) * 100 + 12 : cur - 1;
  var opens = T.filter(function (t) { return t.open; });
  var out = {};
  function k(m) {
    var inC = typeof m === 'function' ? function (t) { return t.c && m(t.c); } : function (t) { return t.ymC === m; };
    var inD = typeof m === 'function' ? function (t) { return t.d && m(t.d); } : function (t) { return t.ymD === m; };
    var xong = T.filter(inD);
    return {
      len: cnt(T, inC), xong: xong.length,
      tb: avg(hs(xong)), tv: median(hs(xong)),
      nb: avg(hs(xong.filter(function (t) { return t.nhanh === 'Nội bộ'; }))),
      tn: avg(hs(xong.filter(function (t) { return t.nhanh === 'Thợ ngoài'; })))
    };
  }
  var kc = k(cur), kp = k(prev), k30 = k(function (ms) { return ms > now - 30 * DAY; });
  out.kpi = [
    ['Chỉ số', '30 ngày gần nhất', 'Tháng ' + (cur % 100) + '/' + y, 'Tháng ' + (prev % 100) + '/' + Math.floor(prev / 100), 'Cách tính'],
    ['⏱ Thời gian xử lý trung bình (giờ)', r1(k30.tb), r1(kc.tb), r1(kp.tb), 'CHỈ SỐ CHÍNH. Từ lúc SM lên thẻ đến lúc salon nghiệm thu. Bỏ ngày đóng thẻ hàng loạt (≥ ' + BULK_MIN + ' thẻ/ngày) và ca > ' + MAX_NGAY_XL + ' ngày'],
    ['   Trung vị (giờ)', r1(k30.tv), r1(kc.tv), r1(kp.tv), 'Một nửa số thẻ xong nhanh hơn mức này'],
    ['   Nhánh nội bộ (giờ)', r1(k30.nb), r1(kc.nb), r1(kp.nb), 'Trạng thái duyệt = Duyệt_Team nội bộ'],
    ['   Nhánh thợ ngoài (giờ)', r1(k30.tn), r1(kc.tn), r1(kp.tn), 'Trạng thái duyệt = Duyệt_Thợ ngoài. Lưu ý: từ T8/2026 hầu hết thẻ được ghi "Duyệt_Team nội bộ" kể cả khi thuê ngoài'],
    ['Thẻ lên', k30.len, kc.len, kp.len, 'Theo ngày lên yêu cầu'],
    ['Thẻ nghiệm thu xong', k30.xong, kc.xong, kp.xong, 'Theo ngày hoàn thành thực tế (bảng Salon nghiệm thu)'],
    ['Thẻ đang mở (hiện tại)', opens.length, '', '', 'Chưa nghiệm thu, không tính thẻ Không duyệt'],
    ['   Quá hạn (mở 8–' + TON_CU_NGAY + ' ngày)', cnt(opens, function (t) { return t.quahan; }), '', '', 'Mở > ' + QUA_HAN_NGAY + ' ngày hoặc đã quá ngày hoàn thành dự kiến – danh sách ở cuối trang'],
    ['   Tồn cũ > ' + TON_CU_NGAY + ' ngày', cnt(opens, function (t) { return t.toncu; }), '', '', 'Phần lớn là thẻ đã sửa nhưng salon chưa nghiệm thu → cần rà soát đóng thẻ'],
    ['   Đang chờ duyệt', cnt(opens, function (t) { return t.duyet === 'Chờ duyệt'; }), '', '', '']
  ];
  var B = [['≤ 3 ngày', 0, 3], ['4–7 ngày', 4, 7], ['8–30 ngày', 8, 30], ['31–90 ngày', 31, 90], ['> 90 ngày', 91, 1e9]];
  out.tuoi = [['Tuổi thẻ đang mở', 'Số thẻ', 'Nội bộ', 'Thợ ngoài', 'Chờ duyệt']].concat(B.map(function (b) {
    var a = opens.filter(function (t) { return t.tuoi >= b[1] && t.tuoi <= b[2]; });
    return [b[0], a.length, cnt(a, function (t) { return t.nhanh === 'Nội bộ'; }), cnt(a, function (t) { return t.nhanh === 'Thợ ngoài'; }), cnt(a, function (t) { return t.duyet === 'Chờ duyệt'; })];
  }));
  out.pheu = [['Tháng lên thẻ', 'Lên thẻ', 'Chờ duyệt', 'Không duyệt', 'Duyệt nội bộ', 'Duyệt thợ ngoài', 'Đã nghiệm thu', '% nghiệm thu / đã duyệt', 'Đã thanh toán', 'Còn mở', 'TG xử lý TB (giờ)', 'TG nội bộ (giờ)', 'TG thợ ngoài (giờ)']];
  for (var m = 1; m <= cur % 100; m++) {
    var key = y * 100 + m, a = T.filter(function (t) { return t.ymC === key; }), du = a.filter(function (t) { return t.nhanh; });
    out.pheu.push(['T' + m + '/' + y, a.length, cnt(a, function (t) { return t.duyet === 'Chờ duyệt'; }), cnt(a, function (t) { return t.duyet === 'Không duyệt'; }),
      cnt(a, function (t) { return t.nhanh === 'Nội bộ'; }), cnt(a, function (t) { return t.nhanh === 'Thợ ngoài'; }), cnt(a, function (t) { return t.d; }),
      pct(cnt(du, function (t) { return t.d; }), du.length), cnt(a, function (t) { return t.tt; }), cnt(a, function (t) { return t.open; }),
      r1(avg(hs(a))), r1(avg(hs(a.filter(function (t) { return t.nhanh === 'Nội bộ'; })))), r1(avg(hs(a.filter(function (t) { return t.nhanh === 'Thợ ngoài'; }))))]);
  }
  // ---- yêu cầu họp 30/11: phễu sửa chữa, phễu thanh toán, nhánh, TG tính cả thẻ chưa xong ----
  var thangs = [];
  for (var q = 3; q >= 0; q--) { var mm = cur % 100 - q, yy = y; if (mm < 1) { mm += 12; yy--; } thangs.push(yy * 100 + mm); }
  function tenT(k) { return 'T' + (k % 100) + '/' + Math.floor(k / 100) + (k === cur ? ' (đang chạy)' : ''); }
  function hBoth(a) { return a.map(function (t) { return t.h !== null ? t.h : t.hMo; }).filter(function (x) { return x !== null && x !== undefined; }); }
  out.pheuSC = [['Tháng lên thẻ', 'Lên thẻ', 'Được duyệt', '% duyệt', 'Đã nghiệm thu', '% nghiệm thu / được duyệt', 'Còn mở', 'TG TB thẻ đã xong (giờ)', 'TG TB tính cả thẻ chưa xong (giờ)']];
  out.pheuTT = [['Tháng lên thẻ', 'Thẻ được duyệt', 'Có phiếu xin chi', '% có xin chi', 'Chi được duyệt', '% duyệt chi', 'Đã thanh toán', 'Đang chờ duyệt chi', 'Bị từ chối', 'Lên thẻ → xin chi (ngày, trung vị)']];
  thangs.forEach(function (key) {
    var a = T.filter(function (t) { return t.ymC === key; }), du = a.filter(function (t) { return t.nhanh; }), xd = du.filter(function (t) { return t.d; });
    var ch = du.filter(function (t) { return t.coChi; }), ok = du.filter(function (t) { return t.chiOk; });
    out.pheuSC.push([tenT(key), a.length, du.length, pct(du.length, a.length), xd.length, pct(xd.length, du.length), cnt(a, function (t) { return t.open; }), r1(avg(hs(du))), r1(avg(hBoth(du)))]);
    out.pheuTT.push([tenT(key), du.length, ch.length, pct(ch.length, du.length), ok.length, pct(ok.length, ch.length), cnt(du, function (t) { return t.chiTT; }),
      cnt(du, function (t) { return t.chiCho; }), cnt(du, function (t) { return t.chiTuChoi; }),
      r1(median(ch.filter(function (t) { return t.xin && t.xin >= t.c; }).map(function (t) { return (t.xin - t.c) / DAY; })))]);
  });
  // nhánh: nhãn "Trạng thái duyệt" gần như luôn là "nội bộ" từ T8 → dùng thêm dấu hiệu "có xin chi phí"
  out.nhanh = [['Tháng nghiệm thu', 'Nhánh', 'Thẻ xong', 'TG TB (giờ)', 'Trung vị (giờ)']];
  thangs.forEach(function (key) {
    var x = T.filter(function (t) { return t.ymD === key; });
    [['Có xin chi phí (thuê ngoài / mua vật tư)', function (t) { return t.coChi; }], ['Không xin chi phí (CSVC tự xử lý)', function (t) { return !t.coChi; }]].forEach(function (b) {
      var a = x.filter(b[1]); out.nhanh.push([tenT(key), b[0], a.length, r1(avg(hs(a))), r1(median(hs(a)))]);
    });
  });
  // đã chi tiền nhưng salon chưa nghiệm thu → thực tế có thể đã xong, cần nhắc nghiệm thu để số liệu đúng
  out.chuaNT = [['Mã phiếu', 'Ngày lên', 'Tuổi (ngày)', 'Salon', 'GĐKV', 'Nhóm thiết bị', 'Mô tả', 'Chi phí', '_record_id']].concat(
    opens.filter(function (t) { return t.chiOk; }).sort(function (a, b) { return b.tuoi - a.tuoi; })
      .map(function (t) { return [t.ma, dstr(t.c), t.tuoi, t.salon, t.gd, t.nhom, t.mota, t.chiTT ? 'Đã thanh toán' : 'Đã duyệt', t.id]; }));
  var mo30 = T.filter(function (t) { return t.c > now - 30 * DAY && t.nhanh; });
  out.kpi.push(['⏱ TG xử lý TB tính cả thẻ chưa xong (giờ)', r1(avg(hBoth(mo30))), '', '', 'Thẻ được duyệt lên trong 30 ngày; thẻ chưa nghiệm thu tính đến thời điểm hiện tại (theo yêu cầu họp 30/11)']);
  out.kpi.push(['Đã chi tiền nhưng chưa nghiệm thu', out.chuaNT.length - 1, '', '', 'Phiếu chi đã duyệt/thanh toán nhưng salon chưa nghiệm thu thẻ → cần nhắc nghiệm thu để thời gian xử lý tính đúng']);
  var gds = Object.keys(T.reduce(function (o, t) { o[t.gd] = 1; return o; }, {})).sort(sortGd);
  var d30 = now - 30 * DAY;
  out.gdkv = [['Miền', 'GĐKV', 'Lên thẻ 30 ngày', 'Xong 30 ngày', 'TG xử lý TB 30 ngày (giờ)', 'Đang mở', 'Quá hạn (8–' + TON_CU_NGAY + ' ngày)', 'Tồn cũ > ' + TON_CU_NGAY + ' ngày']];
  gds.forEach(function (g) {
    var a = T.filter(function (t) { return t.gd === g; }), o = a.filter(function (t) { return t.open; });
    out.gdkv.push([GDKV_MIEN[g] || '', g, cnt(a, function (t) { return t.c > d30; }), cnt(a, function (t) { return t.d > d30; }),
      r1(avg(hs(a.filter(function (t) { return t.d > d30; })))), o.length, cnt(o, function (t) { return t.quahan; }), cnt(o, function (t) { return t.toncu; })]);
  });
  var nh = {};
  T.forEach(function (t) { if (t.c > d30 || t.d > d30 || t.quahan) nh[t.nhom] = 1; });
  out.nhom = [['Nhóm thiết bị', 'Lên thẻ 30 ngày', 'Xong 30 ngày', 'TG xử lý TB 30 ngày (giờ)', 'Quá hạn (8–' + TON_CU_NGAY + ' ngày)', 'Tồn cũ > ' + TON_CU_NGAY + ' ngày']].concat(
    Object.keys(nh).map(function (n) {
      var a = T.filter(function (t) { return t.nhom === n; }), o = a.filter(function (t) { return t.open; });
      return [n, cnt(a, function (t) { return t.c > d30; }), cnt(a, function (t) { return t.d > d30; }),
        r1(avg(hs(a.filter(function (t) { return t.d > d30; })))), cnt(o, function (t) { return t.quahan; }), cnt(o, function (t) { return t.toncu; })];
    }).sort(function (a, b) { return b[4] - a[4] || b[1] - a[1]; }));
  out.quahan = [['Mã phiếu', 'Ngày lên', 'Tuổi (ngày)', 'Salon', 'GĐKV', 'NV CSVC', 'Nhóm thiết bị', 'Thiết bị', 'Mô tả', 'Trạng thái duyệt', 'Mức độ', '_record_id']].concat(
    opens.filter(function (t) { return t.quahan; }).sort(function (a, b) { return b.tuoi - a.tuoi; })
      .map(function (t) { return [t.ma, dstr(t.c), t.tuoi, t.salon, t.gd, t.nv, t.nhom, t.tb, t.mota, t.duyet, t.mucdo, t.id]; }));
  out.meta = { cur: cur, nThe: T.length, nBulk: cnt(T, function (t) { return t.bulk; }) };
  return out;
}

// ---------- BÁO CÁO 2: NGÂN SÁCH ----------
function reportNganSach(rows, now, dinhMuc) {
  dinhMuc = dinhMuc || {};
  var cur = ym(now), y = Math.floor(cur / 100), mc = cur % 100;
  var P = rows.map(function (r) {
    var c = +r['Ngày xin'] || null;
    return {
      ma: r['Request No.'], st: r['Trạng thái'], c: c, y: +r['Chi phí của năm'] || (c ? Math.floor(ym(c) / 100) : 0),
      m: +r['Chi phí của tháng'] || (c ? vn(c).getUTCMonth() + 1 : 0), salon: r['Tên Salon/Bộ phận'], gd: gdName(r['Giám đốc khu vực']),
      tien: +r['Số tiền tạm ứng'] || 0, cap: r['Cấp duyệt tiếp theo'], nguoi: r['Người duyệt tiếp theo'],
      dg: String(r['Diễn giải chi tiết'] || '').replace(/\s+/g, ' ').slice(0, 140)
    };
  }).filter(function (p) { return p.y === y; });
  function sum(a) { return a.reduce(function (s, p) { return s + p.tien; }, 0); }
  function st(s) { return function (p) { return p.st === s; }; }
  var ap = P.filter(st('Approved')), apM = ap.filter(function (p) { return p.m === mc; });
  var rjM = P.filter(function (p) { return p.m === mc && p.st === 'Rejected'; }), ur = P.filter(st('Under Review'));
  var dmLK = 0; for (var i = 1; i <= mc; i++) dmLK += +dinhMuc[i] || 0;
  var out = {};
  out.kpi = [['Chỉ số', 'Giá trị (đ)', 'Ghi chú'],
    ['Đã duyệt tháng ' + mc, sum(apM), apM.length + ' phiếu'],
    ['Định mức tháng ' + mc, dinhMuc[mc] || '', dinhMuc[mc] ? '' : 'Chưa nhập – điền ở tab "Định mức ngân sách"'],
    ['% dùng định mức tháng ' + mc, dinhMuc[mc] ? pct(sum(apM), dinhMuc[mc]) : '', ''],
    ['Đang chờ duyệt', sum(ur), ur.length + ' phiếu – danh sách ở cuối trang'],
    ['Bị từ chối tháng ' + mc, sum(rjM), rjM.length + ' phiếu'],
    ['Lũy kế đã duyệt năm ' + y, sum(ap), ap.length + ' phiếu'],
    ['Định mức lũy kế đến tháng ' + mc, dmLK || '', ''],
    ['% dùng định mức lũy kế', dmLK ? pct(sum(ap), dmLK) : '', '']];
  out.thang = [['Tháng chi phí', 'Số phiếu', 'Đề xuất (đ)', 'Đã duyệt (đ)', 'Chờ duyệt (đ)', 'Từ chối (đ)', 'Định mức (đ)', '% dùng định mức', 'Lũy kế đã duyệt (đ)', 'Lũy kế định mức (đ)']];
  var lk = 0, lkdm = 0;
  for (var m = 1; m <= 12; m++) {
    var a = P.filter(function (p) { return p.m === m; }), apm = sum(a.filter(st('Approved')));
    lk += apm; lkdm += +dinhMuc[m] || 0;
    if (m > mc && !a.length) continue;
    out.thang.push(['T' + m + '/' + y, a.length, sum(a.filter(function (p) { return p.st !== 'Recalled' && p.st !== 'Deleted'; })), apm,
      sum(a.filter(st('Under Review'))), sum(a.filter(st('Rejected'))), dinhMuc[m] || '', dinhMuc[m] ? pct(apm, dinhMuc[m]) : '', lk, lkdm || '']);
  }
  var gds = Object.keys(P.reduce(function (o, p) { o[p.gd] = 1; return o; }, {})).sort(sortGd), tot = sum(ap);
  var hdr = ['Miền', 'GĐKV']; for (i = 1; i <= mc; i++) hdr.push('T' + i); hdr.push('Cả năm', '% tổng');
  out.gdkv = [hdr];
  gds.forEach(function (g) {
    var row = [GDKV_MIEN[g] || '', g];
    for (var j = 1; j <= mc; j++) row.push(sum(ap.filter(function (p) { return p.gd === g && p.m === j; })));
    var t = sum(ap.filter(function (p) { return p.gd === g; })); row.push(t, pct(t, tot)); out.gdkv.push(row);
  });
  var sl = {};
  ap.forEach(function (p) { var s = sl[p.salon] = sl[p.salon] || { n: 0, t: 0, tm: 0, gd: p.gd }; s.n++; s.t += p.tien; if (p.m === mc) s.tm += p.tien; });
  out.salon = [['#', 'Salon', 'GĐKV', 'Số phiếu đã duyệt', 'Đã duyệt cả năm (đ)', 'Đã duyệt tháng ' + mc + ' (đ)', 'TB / phiếu (đ)']].concat(
    Object.keys(sl).sort(function (a, b) { return sl[b].t - sl[a].t; }).slice(0, 20)
      .map(function (s, k) { return [k + 1, s, sl[s].gd, sl[s].n, sl[s].t, sl[s].tm, Math.round(sl[s].t / sl[s].n)]; }));
  out.cho = [['Mã phiếu', 'Ngày xin', 'Số ngày chờ', 'Salon', 'GĐKV', 'Số tiền (đ)', 'Cấp duyệt tiếp theo', 'Người duyệt tiếp theo', 'Diễn giải']].concat(
    ur.sort(function (a, b) { return a.c - b.c; }).map(function (p) { return [p.ma, dstr(p.c), Math.floor((now - p.c) / DAY), p.salon, p.gd, p.tien, p.cap, p.nguoi, p.dg]; }));
  out.meta = { nPhieu: P.length };
  return out;
}
// ---------- DỮ LIỆU THÔ GỌN CHO TRANG (lọc & tính ngay trên trình duyệt) ----------
// Base không lưu lúc CSVC duyệt / lúc thanh toán → mỗi lần cập nhật ghi lại trạng thái từng thẻ;
// thấy thẻ vừa chuyển sang "đã duyệt" / "đã thanh toán" thì lấy mốc = giữa lần trước và lần này (sai số ≤ 1 nửa khoảng cập nhật).
// moc = {bat: lần ghi đầu, lan: lần ghi gần nhất, the: {mã: [đã duyệt 0/1, mốc duyệt, đã TT 0/1, mốc TT]}}; mốc 0 = không biết (đã có từ trước khi bắt đầu ghi)
function ghiMoc(T, now, cu) {
  var dau = !(cu && cu.the), moi = { bat: dau ? now : cu.bat, lan: now, the: {} };
  function moc(t, daCo, cuCo, cuTs) {
    if (cuTs) return cuTs;
    if (!daCo) return 0;
    if (dau) return 0;
    if (cuCo === 0) return Math.round((cu.lan + now) / 2);        // lần trước chưa, lần này đã
    if (cuCo === undefined && t.c && t.c >= cu.lan - 3600000) return Math.round((Math.max(t.c, cu.lan) + now) / 2);   // thẻ mới lên sau lần trước
    return 0;
  }
  T.forEach(function (t) {
    if (!t.ma) return;
    var a = (t.duyet === 'Duyệt_Team nội bộ' || t.duyet === 'Duyệt_Thợ ngoài' || !!t.xinOk || !!t.d || t.xl || t.chiTT) ? 1 : 0;
    var p = (t.xl || t.chiTT) ? 1 : 0, o = cu && cu.the && cu.the[t.ma];
    moi.the[t.ma] = [a, moc(t, a, o ? o[0] : undefined, o && o[1]), p, moc(t, p, o ? o[2] : undefined, o && o[3])];
  });
  return moi;
}
// xác nhận qua chat: thẻ lên trước mốc, không nằm trong danh sách tồn → mốc xác nhận (client chỉ dùng khi Base chưa ghi xử lý xong)
function xnOf(x, t) { if (!x || !x.dot || !t.c) return 0; var ma = String(t.ma); var xg = (x.xong || []).filter(function (k) { return String(k.ma) === ma; })[0]; if (xg) return xg.luc;
  // chờ thẻ: việc đã báo xong nhưng SM chưa lên thẻ → thẻ lên sau mốc "tu", đúng salon, khớp nội dung thì tính xong luôn
  var ct = (x.choThe || []).filter(function (k) { var s = String(t.salon || '').normalize('NFC'); return s.indexOf(String(k.salon).normalize('NFC')) === 0 && t.c >= (k.tu || 0) && t.c <= (k.den || 9e15) && new RegExp(k.khop, 'i').test([t.tb, t.nhom, t.mota].join(' ').normalize('NFC')); })[0];
  if (ct) return Math.max(ct.luc, t.c);
  for (var i = x.dot.length - 1; i >= 0; i--) { var d = x.dot[i]; if (t.c < d.luc && (!d.nv || !d.nv.length || d.nv.some(function (n) { return String(t.nv || '').normalize('NFC').indexOf(n.normalize('NFC')) >= 0; }))) return d.ton.indexOf(ma) < 0 ? d.luc : -1; } return 0; }
// phản hồi của NV CSVC qua chat (nguyên nhân / phương án / chi phí dự kiến) → mốc "CSVC nhận thông tin" thật
function phOf(x, t) { var a = (x && x.phanHoi) || [], ma = String(t.ma), r = null; a.forEach(function (p) { if (String(p.ma) === ma && (!r || p.luc > r.l)) r = { l: p.luc, nv: p.nv || '', nn: p.nguyenNhan || '', pa: p.phuongAn || '', cp: +p.chiPhi || 0 }; }); return r || 0; }
// ---- phiếu xin chi CSVC: cấp duyệt hiện tại → bước quy trình (2 GĐKV · 3 Tường · 4 anh Cường · 5 Quân · 6 KTTT · 7 CFO · 8 đã duyệt) ----
function buocChi(st, cap) {
  if (st === 'Approved') return 8; if (st !== 'Under Review') return 0;
  var c = String(cap || '');
  return /Cấp 1/.test(c) ? 2 : /Cấp 2\.2/.test(c) ? 4 : /Cấp 2/.test(c) ? 3 : /Cấp 3/.test(c) ? 5 : /Cấp 4/.test(c) ? 6 : /Cấp 5/.test(c) ? 7 : 2;
}
// mốc vào từng bước: Base không lưu giờ duyệt từng cấp → báo cáo tự ghi mỗi lần cập nhật (lấy giữa 2 lần chạy).
// t: { '2': lúc SM gửi (= vào cấp 1), '3'..'7': vào cấp, '8': duyệt xong, '9': đã thanh toán, x: từ chối/thu hồi, b: bước cuối thấy trước khi bị từ chối }
function ghiMocChi(C, now, cu) {
  var old = (cu && cu.chi) || null, lan = (cu && cu.chiLan) || 0, out = {};
  C.forEach(function (r) {
    var ma = r['Request No.']; if (!ma) return;
    var o = old && old[ma], t = Object.assign({}, o && o.t), c = +r['Ngày xin'] || 0, st = r['Trạng thái'];
    var k = buocChi(st, r['Cấp duyệt tiếp theo']), tt = /Đã thanh toán/.test(r['Trạng thái thanh toán'] || '');
    var uoc = function () { if (!old || !lan) return 0; if (o) return Math.round((lan + now) / 2); return c >= lan - 3600e3 ? Math.round((Math.max(c, lan) + now) / 2) : 0; };
    if (c) t['2'] = c;
    if (k >= 3 && k <= 7 && !(String(k) in t)) t[String(k)] = uoc();
    if (k === 8 && !('8' in t)) t['8'] = uoc();
    if (tt && !('9' in t)) t['9'] = uoc();               // đã thanh toán (kể cả chi trước khi duyệt đủ cấp)
    if (k === 0 && st && !('x' in t)) { t.x = uoc(); if (o && o.k) t.b = o.k; }
    // giờ chính xác từ lịch sử phê duyệt Lark (nếu đọc được) ghi đè mốc ước lượng; e<k>=1 đánh dấu mốc chính xác
    if (r._ex) Object.keys(r._ex).forEach(function (q) { t[q] = r._ex[q]; t['e' + q] = 1; });
    out[ma] = { k: k, t: t };
  });
  return out;
}
function smName(s) { return String(s || '').split(',')[0].normalize('NFC').replace(/\s+SM[A-Z]*\s*(\(\d+\))?\s*$/, '').replace(/\s*\(\d+\)\s*$/, '').trim(); }
// kiểm tra hồ sơ theo chuẩn: có mã thẻ CSVC đúng, diễn giải đủ 6 mục, "Tổng tiền" trong diễn giải = Số tiền tạm ứng
var HS_MUC = [['nn', /nguyên nhân/i], ['pa', /phương án/i], ['vt', /(?:giá )?tiền vật tư/i], ['nc', /(?:giá )?tiền nhân công/i], ['tong', /tổng tiền/i], ['tho', /thông tin thợ|đơn vị xử lý/i]];
function soTien(s) {
  var m = String(s || '').match(/(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(k|nghìn|ngàn|tr|triệu)?/i); if (!m) return null;
  var v = +m[1].replace(/[.,]/g, ''), u = (m[2] || '').toLowerCase();
  return (u === 'k' || u === 'nghìn' || u === 'ngàn') ? v * 1000 : (u === 'tr' || u === 'triệu') ? v * 1e6 : v;
}
function hoSo(r, maThe) {
  var dg = String(r['Diễn giải chi tiết'] || '').normalize('NFC'), out = [], ma = r['Mã phiếu CSVC'] ? String(r['Mã phiếu CSVC']) : '';
  if (!ma) out.push('the0'); else if (!maThe[ma]) out.push('the1');
  // mỗi mục phải có nội dung thật sau nhãn (bỏ dòng hướng dẫn trong ngoặc của mẫu, dấu chấm, "VNĐ")
  var vt = HS_MUC.map(function (x) { var m = x[1].exec(dg); return m ? { k: x[0], a: m.index, b: m.index + m[0].length } : { k: x[0], a: -1 }; });
  var co = vt.filter(function (x) { return x.a >= 0; }).sort(function (x, y) { return x.a - y.a; });
  var thieu = vt.filter(function (x) {
    if (x.a < 0) return true;
    var i = co.indexOf(x), het = i + 1 < co.length ? co[i + 1].a : dg.length;
    var nd = dg.slice(x.b, het).replace(/\([^)]*\)?/g, ' ').replace(/sửa chữa|xử lý|sự cố|\/\s*đơn vị|vnđ|vnd|đồng|[.:\-–…_*]/gi, ' ');
    return !/[\p{L}\d]/u.test(nd);
  }).map(function (x) { return x.k; });
  if (thieu.length) out.push('dg:' + thieu.join('.'));
  var m = dg.match(/tổng tiền[^:\n]*:\s*([^\n]*)/i), tong = m ? soTien(m[1]) : null, tien = +r['Số tiền tạm ứng'] || 0;
  if (tong !== null && tong > 0 && tien && Math.abs(tong - tien) > 1000) out.push('lech:' + tong);
  return out;
}
function duLieuTrang(rows, now, cpRows, ntRows, mocCu, xacNhan) {
  var T = prepThe(rows, now, cpRows, ntRows), moc = ghiMoc(T, now, mocCu);
  moc.chi = ghiMocChi(cpRows || [], now, mocCu); moc.chiLan = now;
  var maThe = {}; T.forEach(function (t) { if (t.ma) maThe[String(t.ma)] = 1; });
  var tienOk = {};
  (cpRows || []).forEach(function (p) { if (p['Trạng thái'] === 'Approved' && p['Mã phiếu CSVC']) tienOk[p['Mã phiếu CSVC']] = (tienOk[p['Mã phiếu CSVC']] || 0) + (+p['Số tiền tạm ứng'] || 0); });
  var DC = { 'Chờ duyệt': 0, 'Duyệt_Team nội bộ': 1, 'Duyệt_Thợ ngoài': 2, 'Không duyệt': 3 };
  var the = T.map(function (t) {
    return {
      xn: xnOf(xacNhan, t), ph: phOf(xacNhan, t), tx: t.txong || 0, i: t.id, m: t.ma, c: t.c, d: t.d, b: t.bulk ? 1 : 0, du: t.duyet in DC ? DC[t.duyet] : 4, s: t.salon || '', g: t.gd, nv: String(t.nv || '').normalize('NFC'),
      n: t.nhom, tb: t.tb || '', mt: t.mota, md: t.mucdo, ch: t.coChi ? 1 : 0, xl: t.xl ? 1 : 0, nb: t.coChi ? (t.noiBo ? 1 : 2) : 0, ok: t.chiOk ? 1 : 0, cho: t.chiCho ? 1 : 0, tt: t.chiTT ? 1 : 0, x: t.xin, tien: tienOk[t.ma] || 0,
      tg: t.tang, kv: t.kv, cx: t.xinOk, kx: t.kx ? 1 : 0, pd: (t.xl || t.chiTT) ? 1 : 0,
      ad: (moc.the[t.ma] || [])[1] || 0, tp: (moc.the[t.ma] || [])[3] || 0
    };
  });
  var chi = (cpRows || []).map(function (r) {
    var c = +r['Ngày xin'] || null;
    return {
      m: r['Request No.'], st: r['Trạng thái'], c: c, y: +r['Chi phí của năm'] || (c ? Math.floor(ym(c) / 100) : 0), th: +r['Chi phí của tháng'] || (c ? vn(c).getUTCMonth() + 1 : 0),
      s: r['Tên Salon/Bộ phận'], g: gdName(r['Giám đốc khu vực']), tien: +r['Số tiền tạm ứng'] || 0, cap: r['Cấp duyệt tiếp theo'], ng: r['Người duyệt tiếp theo'],
      dg: String(r['Diễn giải chi tiết'] || '').replace(/\s+/g, ' ').slice(0, 300), nb: laNoiBo(r['Diễn giải chi tiết']) ? 1 : 2, tt: /Đã thanh toán/.test(r['Trạng thái thanh toán'] || '') ? 1 : 0, the: r['Mã phiếu CSVC'] ? String(r['Mã phiếu CSVC']) : '',
      ttt: String(r['Trạng thái thanh toán'] || ''), sm: smName(r['SM / Người phụ trách']), vat: /vat/i.test(String(r['VAT'] || '')) ? 1 : 0, iid: r._iid || '',
      hs: hoSo(r, maThe), mc: (moc.chi[r['Request No.']] || {}).t || {}
    };
  });
  return { the: the, chi: chi, mien: GDKV_MIEN, quaHan: QUA_HAN_NGAY, tonCu: TON_CU_NGAY, maxNgay: MAX_NGAY_XL, mocBat: moc.bat, moc: moc };
}
if (typeof module !== 'undefined') module.exports = { reportSuaChua: reportSuaChua, reportNganSach: reportNganSach, duLieuTrang: duLieuTrang };
