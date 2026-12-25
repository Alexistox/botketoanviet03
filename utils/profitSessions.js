/** Số liệu từng phiên cho bảng lời. Chỉ đọc. */
const { groupTransactionsBySession, summarizeSession, applyReportDateRange, ledgerDateKey } = require('./reportHistory');
const { readFee, hasWithdrawRate } = require('./perDepositFee');

const MONEY = ['deposit', 'withdraw', 'payment'];
const num = (value) => Number(value) || 0;

/** Phí mỗi đơn quy ra USDT theo cài đặt hiện tại (bot không lưu mức phí của phiên cũ). */
function feePerOrder(group) {
  const fee = readFee(group);
  if (!fee) return { usdt: 0, blocked: false };
  if (fee.currency === 'USDT') return { usdt: fee.amount, blocked: false };
  if (!hasWithdrawRate(group)) return { usdt: 0, blocked: true };
  return { usdt: fee.amount / Number(group.wexchangeRate), blocked: false };
}

/**
 * Giá đã gõ bằng /loi cho một phiên: giá mới nhất gõ trong phiên (ưu tiên trong khoảng ngày đang xem),
 * không có thì giá mới nhất gõ cùng ngày với giao dịch của phiên, vd. gõ ngay sau 上课 mới.
 * @returns {number|null}
 */
function assignedPrice(prices, { start, end, days, from, to }) {
  const latest = (list) => (list.length ? list.reduce((a, b) => (b.at >= a.at ? b : a)).price : null);
  const inSession = prices.filter((p) => (!start || p.at > start) && (!end || p.at <= end));
  const inRange = inSession.filter((p) => (!from || p.day >= from) && (!to || p.day <= to));
  return latest(inRange) ?? latest(inSession) ?? latest(prices.filter((p) => days.has(p.day)));
}

/**
 * @returns {Array<object>} phiên mới nhất trước; mỗi dòng có đủ trường cho calculateProfit
 */
function buildProfitSessions(transactions, group, { from = '', to = '' } = {}) {
  const all = groupTransactionsBySession(transactions);
  const sizes = all.map((session) => session.txs.filter((tx) => MONEY.includes(tx.type)).length);
  const fee = feePerOrder(group);
  const ranged = Boolean(from || to);
  const prices = (group.profitPrices || [])
    .filter((p) => p && num(p.price) > 0 && p.at)
    .map((p) => ({ price: num(p.price), at: new Date(p.at), day: ledgerDateKey(p.at) }));

  return applyReportDateRange(all, from, to)
    .map((session) => {
      const index = session.reportNumber - 1;
      const money = session.txs.filter((tx) => MONEY.includes(tx.type));
      const sum = summarizeSession(session);
      const current = index === all.length - 1;
      const partial = money.length < sizes[index];
      const row = {
        n: session.reportNumber,
        start: session.start ? session.start.getTime() : null,
        end: current ? null : session.end.getTime(),
        partial,
        orders: sum.depositCount + sum.withdrawCount,
        totalVNDPlus: sum.depositVnd,
        totalVNDMinus: sum.withdrawVnd,
        totalUSDTPlus: sum.depositUsdt,
        totalUSDTMinus: sum.withdrawUsdt
      };
      // Phiên đang mở, xem trọn: lấy tổng của nhóm để ra đúng số của /loi.
      if (current && !partial) {
        ['totalVNDPlus', 'totalVNDMinus', 'totalUSDTPlus', 'totalUSDTMinus'].forEach((key) => {
          row[key] = num(group[key]);
        });
      }
      row.price = assignedPrice(prices, {
        start: session.start,
        end: current ? null : session.end,
        days: new Set(money.map((tx) => ledgerDateKey(tx.timestamp))),
        from,
        to
      });
      row.feeUsdt = fee.usdt * row.orders;
      return row;
    })
    .filter((row) => ranged || row.orders || row.totalVNDPlus || row.totalVNDMinus || row.totalUSDTPlus || row.totalUSDTMinus)
    .reverse();
}

module.exports = { buildProfitSessions, assignedPrice, feePerOrder };
