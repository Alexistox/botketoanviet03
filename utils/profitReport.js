const { formatSmart, escapeHtml, parseNumberWithUnits } = require('./formatter');

const num = (value) => Number(value) || 0;

/** Giá USDT nhập tay. 26.500 / 1.234.567 hiểu là phân cách hàng nghìn, không phải 26,5. */
function parseUsdtPrice(raw) {
  const text = String(raw || '').trim();
  if (/^\d{1,3}(\.\d{3})+$/.test(text)) return Number(text.replace(/\./g, ''));
  return parseNumberWithUnits(text);
}

/**
 * Lời của phiên theo giá USDT thực tế.
 * gross giữ nguyên dấu: rút nhiều hơn nạp thì khách nợ lại, gross âm.
 * @param {object} group - tổng gốc của nhóm (chưa làm tròn)
 * @param {number} price - giá USDT
 * @param {object} [fee] - kết quả attachPerDepositFee
 */
function calculateProfit(group, price, fee = {}) {
  const received = num(group.totalVNDPlus);
  const withdrawn = num(group.totalVNDMinus);
  const receivedUsdt = num(group.totalUSDTPlus);
  const withdrawnUsdt = num(group.totalUSDTMinus);
  const feeUsdt = fee.perDepositFeeBlocked ? 0 : num(fee.perDepositFeeTotalUsdt);

  const net = received - withdrawn;
  const gross = receivedUsdt - withdrawnUsdt;
  // Báo cáo đã trừ phí khỏi số cần thanh toán, nên phí chỉ cộng vào lời một lần.
  const payable = gross - feeUsdt;
  const profitBeforeFee = net / price - gross;
  const profit = profitBeforeFee + feeUsdt;
  const profitVnd = profit * price;

  return {
    price,
    received,
    withdrawn,
    receivedUsdt,
    withdrawnUsdt,
    payable,
    feeUsdt,
    profitBeforeFee,
    profit,
    profitVnd,
    marginPercent: received > 0 ? (profitVnd / received) * 100 : null,
    breakEvenPrice: net > 0 && payable > 0 ? net / payable : null
  };
}

function formatProfitMessage(result, { fee = {}, numberFormat = 'comma', unit = 'USDT', title = '' } = {}) {
  // Làm tròn trước để sai số dấu phẩy động không hiện thành 80.00 hoặc -0.00
  const show = (value) => escapeHtml(formatSmart(Math.round(num(value) * 100) / 100 || 0, numberFormat));
  const u = escapeHtml(unit);
  const lines = [`<b>Báo cáo lời</b> (giá ${show(result.price)})`];
  if (title) lines.push(escapeHtml(title));
  lines.push(
    `<b>Tổng nhận</b>: ${show(result.received)} | ${show(result.receivedUsdt)} ${u}`,
    `<b>Tổng rút</b>: ${show(result.withdrawn)} | ${show(result.withdrawnUsdt)} ${u}`,
    `<b>USDT cần thanh toán</b>: ${show(result.payable)} ${u}`,
    '',
    `Lời chưa gồm phí mỗi đơn: ${show(result.profitBeforeFee)} ${u}`
  );

  if (fee.perDepositFeeAmount > 0) {
    const count = num(fee.perDepositFeeCount);
    const base = `Tổng phí mỗi đơn: ${show(fee.perDepositFeeAmount)}*${count}`;
    if (fee.perDepositFeeBlocked) {
      lines.push(`${base} VND (cần /d2 trước, chưa tính vào lời)`);
    } else if (fee.perDepositFeeCurrency === 'VND') {
      lines.push(`${base} = ${show(fee.perDepositFeeAmount * count)} VND = ${show(result.feeUsdt)} ${u}`);
    } else {
      lines.push(`${base} = ${show(result.feeUsdt)} ${u}`);
    }
  }

  lines.push(
    `<b>${result.profit < 0 ? 'Lỗ tổng' : 'Lời tổng'}</b>: <b>${show(result.profit)} ${u}</b>`,
    `Quy ra VND: ${show(result.profitVnd)}`
  );
  if (result.marginPercent != null) lines.push(`Tỷ lệ lời: ${show(result.marginPercent)}%`);
  if (result.breakEvenPrice != null) lines.push(`Giá hòa vốn: ${show(result.breakEvenPrice)}`);
  return lines.join('\n');
}

module.exports = { parseUsdtPrice, calculateProfit, formatProfitMessage };
