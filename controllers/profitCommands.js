const Group = require('../models/Group');
const { isUserOperator } = require('../utils/permissions');
const { getNumberFormat } = require('../utils/formatter');
const { attachPerDepositFee } = require('../utils/perDepositFee');
const { parseUsdtPrice, calculateProfit, formatProfitMessage } = require('../utils/profitReport');
const { buildProfitUrl } = require('../utils/profitLink');
const { normalizeReportChatIdArg } = require('./utilCommands');

const USAGE = 'Cú pháp: /loi <giá USDT>. Ví dụ: /loi 26500 hoặc /loi -1001234567890 26500. Chỉ ghi ID nhóm để mở bảng lời.';

/** Một tham số là ID nhóm chứ không phải giá: có dấu trừ, hoặc từ 9 chữ số liền (giá USDT không dài vậy). */
const isGroupIdArg = (arg) => /^(-\d+|\d{9,})$/.test(arg);

const MAX_SAVED_PRICES = 1000;

/** Nhớ giá để bảng lời dùng lại. Lỗi lưu không chặn báo cáo; không đổi updatedAt vì sổ không đổi. */
async function rememberPrice(chatId, price, userId) {
  try {
    await Group.updateOne(
      { chatId },
      { $push: { profitPrices: { $each: [{ price, at: new Date(), by: userId }], $slice: -MAX_SAVED_PRICES } } },
      { timestamps: false }
    );
  } catch (error) {
    console.error('Không lưu được giá /loi:', error.message);
  }
}

const tableButton = (chatId, price) => ({
  inline_keyboard: [[{ text: '📊 Mở bảng lời theo phiên', url: buildProfitUrl(chatId, price) }]]
});

function isProfitCommand(text) {
  const first = String(text || '').trim().split(/\s+/)[0] || '';
  return first.split('@')[0].toLowerCase() === '/loi';
}

/** /loi [ID nhóm] <giá USDT> — lời từ lần 上课 gần nhất; /loi <ID nhóm> — chỉ mở bảng lời. Không đổi sổ, chỉ nhớ lại giá đã gõ. */
async function handleProfitCommand(bot, msg) {
  const replyChatId = msg.chat.id;
  const userId = msg.from && msg.from.id != null ? String(msg.from.id) : null;
  const args = String(msg.text || '').trim().split(/\s+/).slice(1);

  try {
    if (userId == null) {
      await bot.sendMessage(replyChatId, 'Không xác minh được người gửi.');
      return;
    }

    let targetChatId = String(replyChatId);
    const tableOnly = args.length === 1 && isGroupIdArg(args[0]);
    if (args.length === 2 || tableOnly) {
      targetChatId = normalizeReportChatIdArg(args[0]);
      if (!targetChatId) {
        await bot.sendMessage(replyChatId, `ID nhóm không hợp lệ. ${USAGE}`);
        return;
      }
    } else if (args.length !== 1) {
      await bot.sendMessage(replyChatId, USAGE);
      return;
    } else if (!targetChatId.startsWith('-')) {
      await bot.sendMessage(replyChatId, 'Chat riêng cần ghi ID nhóm. Ví dụ: /loi -1001234567890 26500');
      return;
    }

    if (!(await isUserOperator(userId, targetChatId))) {
      await bot.sendMessage(replyChatId, 'Chỉ operator hoặc admin của nhóm đó mới dùng được lệnh này.');
      return;
    }

    const price = tableOnly ? 0 : parseUsdtPrice(args[args.length - 1]);
    if (!tableOnly && (!Number.isFinite(price) || price <= 0)) {
      await bot.sendMessage(replyChatId, `Giá USDT không hợp lệ. ${USAGE}`);
      return;
    }

    const group = await Group.findOne({ chatId: targetChatId });
    if (!group) {
      await bot.sendMessage(replyChatId, 'Không có dữ liệu của nhóm này.');
      return;
    }
    if (tableOnly) {
      await bot.sendMessage(replyChatId, `Bảng lời nhóm ${targetChatId}. Mỗi phiên lấy giá USDT đã gõ bằng /loi trong phiên hoặc trong ngày đó. Link dùng được 24 giờ.`, {
        reply_markup: tableButton(targetChatId, 0)
      });
      return;
    }
    await rememberPrice(targetChatId, price, userId);
    if (!group.totalVNDPlus && !group.totalVNDMinus && !group.totalUSDTPlus && !group.totalUSDTMinus) {
      await bot.sendMessage(replyChatId, 'Chưa có giao dịch trong phiên này.');
      return;
    }

    const fee = await attachPerDepositFee({}, group);
    const result = calculateProfit(group, price, fee);
    const text = formatProfitMessage(result, {
      fee,
      numberFormat: await getNumberFormat(targetChatId),
      title: targetChatId === String(replyChatId) ? '' : `Nhóm ${targetChatId}`
    });
    await bot.sendMessage(replyChatId, text, {
      parse_mode: 'HTML',
      reply_markup: tableButton(targetChatId, price)
    });
  } catch (error) {
    console.error('Error in handleProfitCommand:', error);
    await bot.sendMessage(replyChatId, 'Lỗi khi tính lời. Thử lại sau.');
  }
}

module.exports = { isProfitCommand, handleProfitCommand };
