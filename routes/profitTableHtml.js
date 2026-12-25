/** Trang bảng lời kiểu Excel: mỗi dòng một phiên, sửa được giá USDT ngay trong ô. */
const { calculateProfit } = require('../utils/profitReport');
const { ledgerDateKey, ledgerDateLabel } = require('../utils/reportHistory');
const { formatTimeString, escapeHtml } = require('../utils/formatter');

const DAY = 24 * 60 * 60 * 1000;

/** Chạy trong trình duyệt; calculateProfit được nhúng nguyên văn để bảng và /loi dùng chung công thức. */
function clientMain(data, calculate) {
  const $ = (id) => document.getElementById(id);
  const round = (v, d) => { const p = 10 ** d; return Math.round((Number(v) || 0) * p) / p || 0; };
  const show = (v, d = 2) => round(v, d).toLocaleString('en-US', { maximumFractionDigits: d });
  // 26.500 và 26,500 đều là 26500
  const parse = (raw) => {
    const text = String(raw).trim().replace(/\s/g, '');
    let plain = text.replace(',', '.');
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) plain = text.replace(/,/g, '');
    else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(text)) plain = text.replace(/\./g, '').replace(',', '.');
    const value = /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : NaN;
    return value > 0 ? value : null;
  };
  const key = (row) => `loi:${data.chatId}:${row.start || 'dau'}`;
  const load = (row) => { try { return parse(localStorage.getItem(key(row)) || ''); } catch (e) { return null; } };
  const save = (row, value) => { try { if (value) localStorage.setItem(key(row), value); else localStorage.removeItem(key(row)); } catch (e) { /* trình duyệt chặn lưu */ } };
  const put = (cell, value, signed) => { cell.textContent = show(value); if (signed) cell.className = `num ${round(value, 2) < 0 ? 'lo' : 'loi'}`; };

  function draw() {
    const common = parse($('price').value);
    $('price').classList.toggle('sai', !common && Boolean($('price').value.trim()));
    const total = { received: 0, receivedUsdt: 0, withdrawn: 0, withdrawnUsdt: 0, feeUsdt: 0, payable: 0, profitBeforeFee: 0, profit: 0, profitVnd: 0 };
    let missing = 0;
    data.rows.forEach((row) => {
      const tr = $(`p${row.n}`);
      const input = tr.querySelector('input');
      const own = parse(input.value);
      input.classList.toggle('sai', Boolean(input.value.trim()) && !own);
      input.classList.toggle('rieng', Boolean(own));
      input.classList.toggle('gan', Boolean(row.price) && !own);
      input.placeholder = row.price || common ? show(row.price || common, 6) : '';
      const price = input.value.trim() ? own : row.price || common;
      const cell = (name) => tr.querySelector(`[data-c=${name}]`);
      if (!price) {
        missing += 1;
        ['profitBeforeFee', 'profit', 'profitVnd'].forEach((name) => { cell(name).textContent = '—'; cell(name).className = 'num'; });
        return;
      }
      const r = calculate(row, price, { perDepositFeeTotalUsdt: row.feeUsdt });
      put(cell('profitBeforeFee'), r.profitBeforeFee, true);
      put(cell('profit'), r.profit, true);
      put(cell('profitVnd'), r.profitVnd, true);
      Object.keys(total).forEach((name) => { total[name] += r[name]; });
    });
    ['profitBeforeFee', 'profit', 'profitVnd'].forEach((name) => document.querySelectorAll(`[data-t=${name}]`).forEach((el) => {
      el.textContent = show(total[name]);
      el.classList.toggle('lo', round(total[name], 2) < 0);
      el.classList.toggle('loi', round(total[name], 2) >= 0);
    }));
    $('phi').textContent = show(total.feeUsdt);
    $('thieu').textContent = missing && !common && !$('price').value.trim() ? `${missing} phiên chưa có giá. Nhập giá USDT chung để tính lời các phiên này.` : missing ? `${missing} phiên chưa có giá USDT hợp lệ nên chưa cộng vào tổng lời.` : '';
    // Giữ giá đang nhập khi đổi khoảng ngày
    if (common) {
      $('gia').value = common;
      document.querySelectorAll('a[data-range]').forEach((a) => { const u = new URL(a.href); u.searchParams.set('price', common); a.href = u.href; });
    }
  }

  data.rows.forEach((row) => {
    const input = $(`p${row.n}`).querySelector('input');
    const saved = load(row);
    if (saved) input.value = show(saved, 6);
    input.addEventListener('input', () => { save(row, parse(input.value)); draw(); });
  });
  $('price').addEventListener('input', draw);
  $('xoa').addEventListener('click', () => {
    data.rows.forEach((row) => { save(row, null); $(`p${row.n}`).querySelector('input').value = ''; });
    draw();
  });
  draw();
}

const STYLE = `
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1f2328;background:#f3f5f4}
main{max-width:1500px;margin:0 auto;padding:16px 12px 40px}h1{font-size:20px;margin:0}.sub{color:#57606a;margin:2px 0 14px}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-bottom:10px}label{display:grid;gap:3px;font-size:12px;color:#57606a}
input,button,.bar a{font:inherit;font-size:16px;min-height:40px;border:1px solid #b9c2bd;border-radius:4px;background:#fff;color:#1f2328;padding:6px 10px}
.bar a{display:inline-flex;align-items:center;text-decoration:none;font-size:14px}.bar a[aria-current]{background:#e2f0e8;border-color:#217346;color:#17552f;font-weight:600}
button{cursor:pointer;font-size:14px}button.main{background:#217346;border-color:#217346;color:#fff}#price{width:130px;font-weight:600}
:focus-visible{outline:2px solid #217346;outline-offset:1px}
.tong{font-size:16px;margin:14px 0}.tong b{font-size:22px;font-variant-numeric:tabular-nums}
.wrap{overflow:auto;max-height:75vh;border:1px solid #9fb0a7;background:#fff}table{border-collapse:separate;border-spacing:0;width:100%;font-variant-numeric:tabular-nums}
th,td{border-right:1px solid #d5dbd8;border-bottom:1px solid #d5dbd8;padding:6px 9px;white-space:nowrap;text-align:left}
thead th{position:sticky;top:0;z-index:2;background:#217346;color:#fff;font-weight:600}
tbody tr:nth-child(even) td{background:#f6faf8}td:first-child,th:first-child{position:sticky;left:0;z-index:1;background:#e9efec;text-align:center}
tbody tr:nth-child(even) td:first-child{background:#e9efec}thead th:first-child{z-index:3;background:#217346}
th.num,td.num{text-align:right}td input{width:84px;min-height:32px;padding:3px 6px;text-align:right;background:#fffbe6}td input.gan{background:#e2f0e8;border-color:#217346}td input.gan::placeholder{color:#17552f;opacity:1;font-weight:600}td input.rieng{border-color:#b7791f;font-weight:600}
input.sai{border-color:#b42318;background:#fdecea}tfoot td{position:sticky;bottom:0;background:#dbe9e1!important;font-weight:700;border-top:2px solid #217346}
.loi{color:#17693a}.lo{color:#b42318}.note{color:#57606a;font-size:13px;margin:10px 0 0;max-width:80ch}.warn{color:#b42318;margin:8px 0}.empty{padding:28px;text-align:center;color:#57606a}`;

const when = (ms) => `${ledgerDateLabel(ms).split('/').reverse().join('/')} ${formatTimeString(new Date(ms)).slice(0, 5)}`;
const fixed = (value) => (Math.round((Number(value) || 0) * 100) / 100 || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** Khoảng ngày dựng sẵn, tính theo giờ của sổ. */
function presets(now = Date.now()) {
  const today = ledgerDateKey(new Date(now));
  const back = (days) => ledgerDateKey(new Date(now - days * DAY));
  return [
    ['Tất cả', '', ''],
    ['Hôm nay', today, today],
    ['Hôm qua', back(1), back(1)],
    ['7 ngày', back(6), today],
    ['Tháng này', `${today.slice(0, 8)}01`, today]
  ];
}

function generateProfitTableHTML({ rows, chatId, displayName, unit = 'USDT', price, exp, sig, from = '', to = '', rangeInvalid = false, feeBlocked = false, hasFee = false }) {
  const e = escapeHtml;
  const attr = (value) => e(value).replace(/"/g, '&quot;');
  const link = (f, t) => {
    const q = new URLSearchParams({ price: String(price), exp, sig });
    if (f) q.set('from', f);
    if (t) q.set('to', t);
    return `?${attr(q)}`;
  };
  const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
  const payable = (row) => row.totalUSDTPlus - row.totalUSDTMinus - row.feeUsdt;
  const num = (value) => `<td class="num">${fixed(value)}</td>`;
  const body = rows.map((row) => `<tr id="p${row.n}"><td>${row.n}</td><td>${row.start ? when(row.start) : 'Đầu sổ'}${row.partial ? ' *' : ''}</td>
<td><input inputmode="decimal" autocomplete="off" aria-label="Giá USDT phiên ${row.n}"></td><td class="num" data-c="profitBeforeFee"></td><td class="num" data-c="profit"></td>${num(row.feeUsdt)}<td class="num" data-c="profitVnd"></td>
${num(row.orders)}${num(row.totalVNDPlus)}${num(row.totalUSDTPlus)}${num(row.totalVNDMinus)}${num(row.totalUSDTMinus)}${num(payable(row))}<td>${row.end ? when(row.end) : 'Đang mở'}</td></tr>`).join('\n');
  const u = e(unit);
  const data = JSON.stringify({ chatId: String(chatId), rows }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Bảng lời · ${e(displayName)}</title><style>${STYLE}</style></head><body><main>
<h1>Bảng lời theo phiên</h1><p class="sub">${e(displayName)}</p>
<div class="bar"><label>Giá cho phiên chưa có giá<input id="price" inputmode="decimal" autocomplete="off" placeholder="26,500" value="${price > 0 ? attr(price.toLocaleString('en-US', { maximumFractionDigits: 6 })) : ''}"${price > 0 ? '' : ' autofocus'}></label><button type="button" id="xoa">Xóa giá tự nhập trên bảng</button></div>
<div class="bar">${presets().map(([label, f, t]) => `<a data-range href="${link(f, t)}"${f === from && t === to ? ' aria-current="true"' : ''}>${label}</a>`).join('')}</div>
<form class="bar" method="get"><input type="hidden" name="price" id="gia" value="${attr(price)}"><input type="hidden" name="exp" value="${attr(exp)}"><input type="hidden" name="sig" value="${attr(sig)}">
<label>Từ ngày<input type="date" name="from" value="${attr(from)}"></label><label>Đến ngày<input type="date" name="to" value="${attr(to)}"></label><button class="main">Xem</button></form>
${rangeInvalid ? '<p class="warn">Ngày không hợp lệ. Hãy chọn lại.</p>' : ''}
<p class="tong">Tổng lời ${rows.length} phiên: <b data-t="profit"></b> ${u} · <b data-t="profitVnd"></b> VND</p><p class="sub">Chưa tính phí đơn: <b data-t="profitBeforeFee"></b> ${u} · Phí đơn: <span id="phi"></span> ${u}</p><p class="warn" id="thieu"></p>
<div class="wrap">${rows.length ? `<table><thead><tr><th>#</th><th>Bắt đầu</th><th>Giá USDT</th><th class="num">Lời chưa phí đơn</th><th class="num">Lời ${u}</th><th class="num">Phí đơn ${u}</th><th class="num">Lời VND</th><th class="num">Số đơn</th><th class="num">Nhận VND</th><th class="num">Nhận ${u}</th><th class="num">Rút VND</th><th class="num">Rút ${u}</th><th class="num">Cần thanh toán ${u}</th><th>Kết thúc</th></tr></thead>
<tbody>${body}</tbody><tfoot><tr><td></td><td>Tổng cộng</td><td></td><td class="num" data-t="profitBeforeFee"></td><td class="num" data-t="profit"></td>${num(sum('feeUsdt'))}<td class="num" data-t="profitVnd"></td>${num(sum('orders'))}${num(sum('totalVNDPlus'))}${num(sum('totalUSDTPlus'))}${num(sum('totalVNDMinus'))}${num(sum('totalUSDTMinus'))}${num(rows.reduce((t, r) => t + payable(r), 0))}<td></td></tr></tfoot></table>` : '<p class="empty">Không có giao dịch trong khoảng thời gian này.</p>'}</div>
<p class="note">Ô xanh là giá đã gõ bằng /loi trong phiên hoặc trong ngày đó. Ô vàng chưa có giá, đang dùng giá ở trên cùng. Muốn dùng giá khác thì nhập vào ô của phiên đó; giá nhập ở đây chỉ lưu trên trình duyệt này, không đổi sổ của bot.</p>
${rows.some((row) => row.partial) ? '<p class="note">* Phiên này chỉ tính các giao dịch nằm trong khoảng ngày đang chọn.</p>' : ''}
${hasFee ? '<p class="note">Phí mỗi đơn của mọi phiên tính theo mức phí hiện tại của nhóm.</p>' : ''}
${feeBlocked ? '<p class="warn">Phí mỗi đơn bằng VND cần /d2 trước nên chưa tính vào lời.</p>' : ''}
<p class="note">Giờ Việt Nam. Link dùng được đến ${when(Number(exp))}.</p>
</main><script>(function(){const num=(value)=>Number(value)||0;${calculateProfit.toString()}
(${clientMain.toString()})(${data},calculateProfit)})()</script></body></html>`;
}

module.exports = { generateProfitTableHTML, clientMain, presets };
