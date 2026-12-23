const Transaction = require('../models/Transaction');

function hasWithdrawRate(group) {
  return !!(group && Number(group.wexchangeRate) > 0);
}

function readFee(group) {
  if (!group) return null;
  const amount = Number(group.perDepositFeeAmount);
  const currency = group.perDepositFeeCurrency;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (currency !== 'USDT' && currency !== 'VND') return null;
  return { amount, currency };
}

/** Số bút tính phí: cả lệnh + và lệnh -, không gồm lệnh đã xóa. */
async function countSessionDeposits(group) {
  if (!group || !group.chatId) return 0;
  const query = {
    chatId: String(group.chatId),
    type: { $in: ['deposit', 'withdraw'] },
    skipped: { $ne: true }
  };
  if (group.lastClearDate) {
    query.timestamp = { $gt: group.lastClearDate };
  }
  return Transaction.countDocuments(query);
}

async function attachPerDepositFee(responseData, group) {
  if (!responseData) return responseData;
  const fee = readFee(group);
  if (!fee) return responseData;

  const count = await countSessionDeposits(group);
  responseData.perDepositFeeAmount = fee.amount;
  responseData.perDepositFeeCurrency = fee.currency;
  responseData.perDepositFeeCount = count;

  if (fee.currency === 'VND') {
    if (!hasWithdrawRate(group)) {
      responseData.perDepositFeeBlocked = true;
      responseData.perDepositFeeTotalUsdt = 0;
      return responseData;
    }
    responseData.perDepositFeeUsdt = fee.amount / Number(group.wexchangeRate);
  } else {
    responseData.perDepositFeeUsdt = fee.amount;
  }

  responseData.perDepositFeeBlocked = false;
  responseData.perDepositFeeTotalUsdt = responseData.perDepositFeeUsdt * count;
  return responseData;
}

module.exports = {
  attachPerDepositFee,
  countSessionDeposits,
  hasWithdrawRate,
  readFee
};
