const Group = require('../models/Group');
const { isUserOperator } = require('../utils/permissions');
const { parseNumberWithUnits, formatSmart } = require('../utils/formatter');
const { normalizeReportChatIdArg } = require('./utilCommands');
const { hasWithdrawRate } = require('../utils/perDepositFee');

function commandName(text) {
  const first = String(text || '').trim().split(/\s+/)[0] || '';
  return first.split('@')[0].toLowerCase();
}

function isFeeCommand(text) {
  const cmd = commandName(text);
  return cmd === '/biusdt' || cmd === '/bivnd';
}

function usage(currency) {
  const cmd = currency === 'VND' ? '/bivnd' : '/biusdt';
  const example = currency === 'VND' ? '50000' : '2';
  return `Cú pháp không hợp lệ. Ví dụ: ${cmd} ${example} hoặc ${cmd} -1001234567890 ${example} hoặc ${cmd} off`;
}

function showAmount(amount) {
  const text = formatSmart(amount, 'comma');
  if (!String(text).includes('.')) return text;
  return String(text).replace(/0+$/, '').replace(/\.$/, '');
}

async function handlePerDepositFeeCommand(bot, msg) {
  const replyChatId = msg.chat.id;
  const userId = msg.from && msg.from.id != null ? String(msg.from.id) : null;
  const text = String(msg.text || '').trim();
  const parts = text.split(/\s+/).filter(Boolean);
  const cmd = commandName(text);
  const currency = cmd === '/bivnd' ? 'VND' : 'USDT';

  try {
    if (userId == null) {
      await bot.sendMessage(replyChatId, 'Không xác minh được người gửi.');
      return;
    }

    let targetChatId = String(replyChatId);
    let valueToken = parts[1] || '';

    if (parts.length >= 3) {
      const normalized = normalizeReportChatIdArg(parts[1]);
      if (!normalized) {
        await bot.sendMessage(replyChatId, 'ID nhóm không hợp lệ. Ví dụ: /biusdt -1001234567890 2');
        return;
      }
      targetChatId = normalized;
      valueToken = parts[2] || '';
    } else if (!String(replyChatId).startsWith('-') && parts.length < 3) {
      await bot.sendMessage(replyChatId, `Chat riêng cần ghi ID nhóm. Ví dụ: ${cmd} -1001234567890 ${currency === 'VND' ? '50000' : '2'}`);
      return;
    }

    if (!valueToken) {
      await bot.sendMessage(replyChatId, usage(currency));
      return;
    }

    const allowed = await isUserOperator(userId, targetChatId);
    if (!allowed) {
      await bot.sendMessage(replyChatId, 'Chỉ operator hoặc admin của nhóm đó mới dùng được lệnh này.');
      return;
    }

    let group = await Group.findOne({ chatId: targetChatId });
    if (!group) {
      group = new Group({ chatId: targetChatId });
    }

    if (String(valueToken).toLowerCase() === 'off') {
      group.perDepositFeeAmount = null;
      group.perDepositFeeCurrency = null;
      await group.save();
      await bot.sendMessage(replyChatId, `Đã tắt phí mỗi bút (cả + và -). Nhóm ${targetChatId}`);
      return;
    }

    const amount = parseNumberWithUnits(valueToken);
    if (!Number.isFinite(amount) || amount <= 0) {
      await bot.sendMessage(replyChatId, 'Số tiền không hợp lệ.');
      return;
    }

    if (currency === 'VND' && !hasWithdrawRate(group)) {
      await bot.sendMessage(replyChatId, 'Cần đặt /d2 trước khi dùng /bivnd.');
      return;
    }

    group.perDepositFeeAmount = amount;
    group.perDepositFeeCurrency = currency;
    await group.save();

    const shown = showAmount(amount);
    if (currency === 'VND') {
      await bot.sendMessage(
        replyChatId,
        `Đã đặt phí mỗi bút (cả + và -): ${shown} VND. Nhóm ${targetChatId}. Đổi sang USDT theo tỷ giá xuất ${group.wexchangeRate}.`
      );
      return;
    }

    await bot.sendMessage(replyChatId, `Đã đặt phí mỗi bút (cả + và -): ${shown} USDT. Nhóm ${targetChatId}`);
  } catch (error) {
    console.error('Error in handlePerDepositFeeCommand:', error);
    await bot.sendMessage(replyChatId, 'Lỗi khi xử lý phí mỗi bút (cả + và -). Thử lại sau.');
  }
}

module.exports = {
  isFeeCommand,
  handlePerDepositFeeCommand
};
