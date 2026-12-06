// Đưa "PHẦN B — Nguyên tắc vận hành" trong file FULL FLOW (.md) vào tab "Nguyên tắc chia việc" của báo cáo.
// Nội dung được mã hóa bằng mật khẩu xem báo cáo (giống doi-tac.enc.json), vì repo và trang để công khai.
//
// Chạy (trong thư mục bao-cao-web):
//   node scripts/ma-hoa-nguyen-tac.js            → hỏi mật khẩu xem báo cáo, ghi nguyen-tac.enc.json
//   node scripts/ma-hoa-nguyen-tac.js --thu out  → không mã hóa, ghi bản xem thử (JSON) ra file out
// Sửa nguyên tắc: sửa file FULL FLOW .md → chạy lại lệnh trên → git add nguyen-tac.enc.json, commit, push.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), readline = require('readline');

const NGUON = path.resolve(__dirname, '../../../../Luồng csvc/Cải tiến luồng CSVC',
  '06-28 FULL FLOW CSVC — Luồng Ghi Nhận & Xử Lý Yêu Cầu Cơ Sở Vật Chất 30Shine.md');
const RA = path.resolve(__dirname, '../nguyen-tac.enc.json');
const KIEM = path.resolve(__dirname, '../doi-tac.enc.json'); // dùng để kiểm tra mật khẩu đúng
const ITER = 200000;

// ---------- markdown → HTML (đủ cho file FULL FLOW: tiêu đề, bảng, danh sách, trích dẫn, khối mã) ----------
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inl = s => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<i>$2</i>');
const cells = l => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
let idN = 0;

function md(lines) {
  const out = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*$/.test(l) || /^---+\s*$/.test(l)) { i++; continue; }
    let m;
    if ((m = l.match(/^(#{2,4})\s+(.*)$/))) {
      const lv = m[1].length, id = 'nt' + (++idN);
      out.push({ h: lv, id, t: m[2].replace(/\*\*/g, '') });
      out.push(`<h${lv + 1} id="${id}">${inl(m[2])}</h${lv + 1}>`); i++; continue;
    }
    if (/^```/.test(l)) {
      const b = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) b.push(lines[i++]);
      i++; out.push('<pre>' + esc(b.join('\n')) + '</pre>'); continue;
    }
    if (/^\s*>/.test(l)) {
      const b = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) b.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push('<blockquote>' + md(b).filter(x => typeof x === 'string').join('') + '</blockquote>'); continue;
    }
    if (/^\s*\|/.test(l)) {
      const b = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) b.push(lines[i++]);
      const head = cells(b[0]), body = b.slice(/^\s*\|[\s:|-]+\|\s*$/.test(b[1] || '') ? 2 : 1).map(cells);
      out.push('<div class="tbl-wrap"><table><thead><tr>' + head.map(c => '<th>' + inl(c) + '</th>').join('') +
        '</tr></thead><tbody>' + body.map(r => '<tr>' + head.map((_, k) => '<td>' + inl(r[k] || '') + '</td>').join('') + '</tr>').join('') +
        '</tbody></table></div>'); continue;
    }
    if (/^\s*(\d+\.|[-*])\s+/.test(l)) {
      // danh sách, có thể lồng 1 cấp (thụt ≥ 2 dấu cách)
      const ol = /^\s*\d+\./.test(l), items = [];
      while (i < lines.length && /^\s*(\d+\.|[-*])\s+/.test(lines[i])) {
        const s = lines[i], ind = s.match(/^\s*/)[0].length, txt = s.replace(/^\s*(\d+\.|[-*])\s+/, '');
        if (ind >= 2 && items.length) items[items.length - 1].sub.push(txt); else items.push({ t: txt, sub: [] });
        i++;
      }
      const tag = ol ? 'ol' : 'ul';
      out.push(`<${tag}>` + items.map(x => '<li>' + inl(x.t) + (x.sub.length ? '<ul>' + x.sub.map(s => '<li>' + inl(s) + '</li>').join('') + '</ul>' : '') + '</li>').join('') + `</${tag}>`);
      continue;
    }
    const p = [];
    while (i < lines.length && lines[i].trim() && !/^(#{2,4}\s|```|\s*>|\s*\||\s*(\d+\.|[-*])\s|---+\s*$)/.test(lines[i])) p.push(lines[i++].trim());
    if (p.length) out.push('<p>' + p.map(inl).join('<br>') + '</p>'); else i++;
  }
  return out;
}

// ---------- tách Phần B, đưa B4 (bộ 13 nguyên tắc) lên đầu, bỏ B6 (việc cần làm nội bộ) ----------
function dungNoiDung() {
  const txt = fs.readFileSync(NGUON, 'utf8').replace(/\r/g, '');
  const a = txt.indexOf('\n# PHẦN B');
  if (a < 0) throw new Error('Không thấy "# PHẦN B" trong file nguồn');
  const lines = txt.slice(a + 1).split('\n').slice(1); // bỏ dòng "# PHẦN B …"
  const muc = []; let cur = null;
  for (const l of lines) {
    const m = l.match(/^## (B\d+)\.?\s*(.*)$/);
    if (m) { cur = { ma: m[1], ten: m[2], dong: [] }; muc.push(cur); continue; }
    if (cur) cur.dong.push(l);
  }
  const thuTu = ['B4', 'B1', 'B2', 'B3', 'B5'];
  const chon = thuTu.map(ma => muc.find(x => x.ma === ma)).filter(Boolean);
  const phan = chon.map(x => {
    idN++; const id = 'nt' + idN;
    const r = md(x.dong);
    return { id, ma: x.ma, ten: x.ten, muc: r.filter(y => typeof y !== 'string' && y.h === 3).map(y => ({ id: y.id, t: y.t })),
      html: r.filter(y => typeof y === 'string').join('') };
  });
  const st = fs.statSync(NGUON);
  return { v: 1, capNhat: Date.now(), suaFile: st.mtimeMs, nguon: path.basename(NGUON), phan };
}

function maHoa(obj, pw) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(pw, salt, ITER, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final(), c.getAuthTag()]);
  return { v: 1, iter: ITER, salt: salt.toString('base64'), iv: iv.toString('base64'), ct: ct.toString('base64') };
}
function dungMatKhau(pw) {
  try {
    const j = JSON.parse(fs.readFileSync(KIEM, 'utf8')), buf = Buffer.from(j.ct, 'base64');
    const key = crypto.pbkdf2Sync(pw, Buffer.from(j.salt, 'base64'), j.iter, 32, 'sha256');
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(j.iv, 'base64'));
    d.setAuthTag(buf.subarray(buf.length - 16)); d.update(buf.subarray(0, buf.length - 16)); d.final();
    return true;
  } catch (e) { return false; }
}
function hoiMatKhau() {
  return new Promise(res => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (/Mật khẩu/.test(s)) process.stdout.write(s); };
    rl.question('Mật khẩu xem báo cáo: ', a => { rl.close(); process.stdout.write('\n'); res(a.trim()); });
  });
}

(async () => {
  const data = dungNoiDung();
  const k = process.argv.indexOf('--thu');
  if (k > 0) { fs.writeFileSync(process.argv[k + 1], JSON.stringify(data)); console.log('Đã ghi bản xem thử:', process.argv[k + 1]); return; }
  const pw = process.env.VIEW_PASSWORD || await hoiMatKhau();
  if (!dungMatKhau(pw)) { console.error('Sai mật khẩu (không mở được doi-tac.enc.json). Không ghi gì.'); process.exit(1); }
  fs.writeFileSync(RA, JSON.stringify(maHoa(data, pw)));
  console.log(`Đã ghi ${path.basename(RA)}: ${data.phan.length} phần (${data.phan.map(p => p.ma).join(', ')}).`);
  console.log('Tiếp theo: git add nguyen-tac.enc.json && git commit -m "Cập nhật nguyên tắc chia việc" && git push');
})().catch(e => { console.error(e.message); process.exit(1); });
