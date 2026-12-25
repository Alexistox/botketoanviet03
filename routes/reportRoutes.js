const express = require('express');
const router = express.Router();
const Transaction = require('../models/Transaction');
const Group = require('../models/Group');
const Config = require('../models/Config');
const { getNumberFormat: getGroupNumberFormat } = require('../utils/formatter');
const { resolveReportDisplayName } = require('../utils/reportDisplayName');
const { generateReportDashboardHTML } = require('./reportDashboardHtml');
const { resolveReportDateRange } = require('../utils/reportHistory');
const { checkProfitLink } = require('../utils/profitLink');
const { buildProfitSessions, feePerOrder } = require('../utils/profitSessions');
const { generateProfitTableHTML } = require('./profitTableHtml');

function deniedPage(title, message) {
  return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${title}</title>
<style>
body{font-family:system-ui,sans-serif;background:#f3efe6;color:#1c1917;display:grid;place-items:center;min-height:100vh;margin:0}
.card{background:#fffdf8;border:1px solid #e2d8c8;padding:28px 24px;border-radius:4px;max-width:420px;text-align:center}
h1{margin:0 0 8px;font-size:1.4rem}p{margin:0;color:#6b635a}
</style></head>
<body><div class="card"><h1>${title}</h1><p>${message}</p></div></body></html>`;
}

/**
 * GET /report/:chatId - Dashboard báo cáo giao dịch (token 24h)
 */
router.get('/report/:chatId', async (req, res) => {
  try {
    const { chatId } = req.params;
    const { token } = req.query;

    const group = await Group.findOne({ chatId });
    if (!group || !group.reportToken || group.reportToken !== token) {
      return res.status(403).send(deniedPage('🚫 Truy cập bị từ chối', 'Token không hợp lệ hoặc link đã hết hạn'));
    }

    if (group.reportTokenExpiry && new Date() > group.reportTokenExpiry) {
      return res.status(403).send(deniedPage('⏰ Link đã hết hạn', 'Gửi lại /report trong bot để lấy link mới'));
    }

    const transactions = await Transaction.find({
      chatId,
      skipped: { $ne: true }
    })
      .sort({ timestamp: 1 })
      .lean();

    const configCurrency = await Config.findOne({
      key: `CURRENCY_UNIT_${chatId}`
    });
    const currencyUnit = configCurrency ? configCurrency.value : 'USDT';
    const numberFormat = await getGroupNumberFormat(chatId);
    const displayName = await resolveReportDisplayName(group, chatId);
    const range = resolveReportDateRange(req.query.from, req.query.to);

    const html = generateReportDashboardHTML(transactions, chatId, {
      currencyUnit,
      numberFormat,
      displayName,
      defaultLang: 'vi',
      token,
      from: range.from,
      to: range.to,
      rangeInvalid: range.invalid
    });
    res.send(html);
  } catch (error) {
    console.error('Error in report route:', error);
    res.status(500).send(deniedPage('❌ Lỗi máy chủ', 'Lỗi tạo báo cáo. Thử lại.'));
  }
});

/**
 * GET /loi/:chatId - Bảng lời theo phiên (link ký riêng, 24h). Chỉ đọc.
 */
router.get('/loi/:chatId', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY' });
  try {
    const { chatId } = req.params;
    const { exp, sig } = req.query;
    const state = checkProfitLink(chatId, exp, sig);
    if (state !== 'ok') {
      return res.status(403).send(deniedPage(
        state === 'expired' ? 'Link đã hết hạn' : 'Không mở được bảng lời',
        'Gửi lại /loi trong bot để lấy link mới'
      ));
    }

    const group = await Group.findOne({ chatId }).lean();
    if (!group) return res.status(404).send(deniedPage('Không có dữ liệu', 'Bot không còn sổ của nhóm này'));

    const [transactions, unit, displayName] = await Promise.all([
      Transaction.find({ chatId, skipped: { $ne: true } }).sort({ timestamp: 1 }).lean(),
      Config.findOne({ key: `CURRENCY_UNIT_${chatId}` }).lean(),
      resolveReportDisplayName(group, chatId)
    ]);
    const range = resolveReportDateRange(req.query.from, req.query.to);
    const price = Number(req.query.price);
    const fee = feePerOrder(group);
    res.send(generateProfitTableHTML({
      rows: buildProfitSessions(transactions, group, range),
      chatId,
      displayName,
      unit: unit ? unit.value : 'USDT',
      price: Number.isFinite(price) && price > 0 ? price : 0,
      exp,
      sig,
      from: range.from,
      to: range.to,
      rangeInvalid: range.invalid,
      feeBlocked: fee.blocked,
      hasFee: fee.usdt > 0
    }));
  } catch (error) {
    console.error('Error in profit table route:', error);
    res.status(500).send(deniedPage('Lỗi máy chủ', 'Không tạo được bảng lời. Thử lại sau.'));
  }
});

module.exports = router;
