const Group = require('../models/Group');
const Transaction = require('../models/Transaction');
const Card = require('../models/Card');
const Config = require('../models/Config');
const { formatSmart, formatRateValue, formatRatioPart, formatTelegramMessage, isTrc20Address, formatDateUS, getNumberFormat, preprocessMathExpression, parseNumberWithUnits, extractMathIdentifiers } = require('../utils/formatter');
const { attachPerDepositFee } = require('../utils/perDepositFee');
const { getARatio, setARatio, getAVars, setAVars, RESERVED_A_VAR_NAMES } = require('../utils/aCalcStore');
const { getDepositHistory, getPaymentHistory, getCardSummary } = require('./groupCommands');
const { getButtonsStatus, getInlineKeyboard } = require('./userCommands');
const messages = require('../src/messages/vi');
const { sendReportWithReveal } = require('../utils/reportStream');
const { getCurrencyForGroup } = require('../utils/permissions');

/**
 * Xử lý lệnh định dạng số (/format)
 */
const handleFormatCommand = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const messageText = msg.text.trim();
    
    // Tìm hoặc tạo group
    let group = await Group.findOne({ chatId: chatId.toString() });
    if (!group) {
      group = new Group({
        chatId: chatId.toString(),
        numberFormat: 'comma'
      });
      await group.save();
    }
    
    // Kiểm tra định dạng lệnh
    if (messageText === '/format') {
      // Quay lại format không dấu phẩy (khác mặc định format A)
      group.numberFormat = 'default';
      await group.save();
      bot.sendMessage(chatId, "✅ Đã chuyển sang định dạng không dấu phẩy. Gửi `/format A` để về mặc định có dấu phẩy.");
    } else if (messageText.toLowerCase() === '/format a') {
      // Format A — mặc định của bot (dấu phẩy phân cách hàng nghìn)
      group.numberFormat = 'comma';
      await group.save();
      bot.sendMessage(chatId, "✅ Đã bật định dạng A (có dấu phẩy phân cách hàng nghìn) — đây là định dạng mặc định");
    } else {
      // Lệnh không hợp lệ
      bot.sendMessage(chatId, "❌ Cú pháp không hợp lệ.\n\n📝 Cách sử dụng:\n• `/format A` — Định dạng mặc định (có dấu phẩy)\n• `/format` — Định dạng không dấu phẩy");
    }
    
  } catch (error) {
    console.error('Error in handleFormatCommand:', error);
    bot.sendMessage(msg.chat.id, "❌ Xử lý lệnh định dạng số bị lỗi. Vui lòng thử lại sau.");
  }
};

/**
 * Xử lý lệnh tính toán USDT (/t)
 */
const handleCalculateUsdtCommand = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const messageText = msg.text;
    
    // Phân tích tin nhắn
    const parts = messageText.split('/t ');
    if (parts.length !== 2) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /t 1000000");
      return;
    }
    
    const rawAmount = parts[1].trim();
    const amount = parseNumberWithUnits(rawAmount);
    if (isNaN(amount)) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /t 1000000 hoặc /t 1tr hoặc /t 500m hoặc /t 2tr543k");
      return;
    }
    
    // Tìm group
    const group = await Group.findOne({ chatId: chatId.toString() });
    if (!group) {
      bot.sendMessage(chatId, "Nhóm chưa có tỷ giá. Operator cần thiết lập /d trước.");
      return;
    }
    
    // Tính toán
    const xValue = group.rate;
    const yValue = group.exchangeRate;
    const usdtValue = (amount / yValue) * (1 - xValue / 100);
    
    // Lấy đơn vị tiền tệ cho nhóm
    const currencyUnit = await getCurrencyForGroup(chatId);
    
    // Gửi kết quả
    bot.sendMessage(
      chatId,
      ` ${formatSmart(amount)} =  ${formatSmart(usdtValue)} ${currencyUnit}\n`
    );
  } catch (error) {
    console.error('Error in handleCalculateUsdtCommand:', error);
    bot.sendMessage(msg.chat.id, messages.errorProcessingMessage);
  }
};

/**
 * Xử lý lệnh tính toán VND (/v)
 */
const handleCalculateVndCommand = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const messageText = msg.text;
    
    // Phân tích tin nhắn
    const parts = messageText.split('/v ');
    if (parts.length !== 2) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /v 100");
      return;
    }
    
    const rawAmount = parts[1].trim();
    const amount = parseNumberWithUnits(rawAmount);
    if (isNaN(amount)) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /v 100 hoặc /v 50k");
      return;
    }
    
    // Tìm group
    const group = await Group.findOne({ chatId: chatId.toString() });
    if (!group) {
      bot.sendMessage(chatId, "Nhóm chưa có tỷ giá. Operator cần thiết lập /d trước.");
      return;
    }
    // Tính toán
    const xValue = group.rate;
    const yValue = group.exchangeRate;
    const vndValue = (amount / (1 - xValue / 100)) * yValue;
    
    // Lấy đơn vị tiền tệ cho nhóm
    const currencyUnit = await getCurrencyForGroup(chatId);
    
    // Gửi kết quả
    bot.sendMessage(
      chatId,
      ` ${currencyUnit} ${formatSmart(amount)} = ${formatSmart(vndValue)}\n`
    );
  } catch (error) {
    console.error('Error in handleCalculateVndCommand:', error);
    bot.sendMessage(msg.chat.id, messages.errorProcessingMessage);
  }
};

/**
 * Xử lý lệnh gán tỷ lệ /a1 x/y (toàn bot)
 */
const handleSetA1RatioCommand = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const messageText = msg.text.trim();
    const userId = msg.from && msg.from.id;

    if (messageText === '/a1') {
      const ratio = await getARatio();
      if (!ratio || !ratio.y) {
        bot.sendMessage(chatId, "Chưa gán tỷ lệ toàn bot. Ví dụ: `/a1 2/3`");
        return;
      }
      bot.sendMessage(
        chatId,
        `Tỷ lệ toàn bot: ${formatRatioPart(ratio.x)}/${formatRatioPart(ratio.y)}\nDùng \`/a [số]\` để tính. Ví dụ: /a 100`
      );
      return;
    }

    const parts = messageText.split('/a1 ');
    if (parts.length !== 2) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /a1 2/3");
      return;
    }

    const inputText = parts[1].trim();
    const slashIndex = inputText.indexOf('/');
    if (slashIndex <= 0 || slashIndex === inputText.length - 1) {
      bot.sendMessage(chatId, "Định dạng không hợp lệ. Ví dụ: /a1 2/3");
      return;
    }

    const xValue = parseNumberWithUnits(inputText.substring(0, slashIndex).trim());
    const yValue = parseNumberWithUnits(inputText.substring(slashIndex + 1).trim());
    if (isNaN(xValue) || isNaN(yValue) || yValue === 0) {
      bot.sendMessage(chatId, "Giá trị không hợp lệ. Ví dụ: /a1 2/3 (y phải khác 0)");
      return;
    }

    await setARatio(xValue, yValue, userId);

    bot.sendMessage(
      chatId,
      `✅ Đã gán tỷ lệ toàn bot: ${formatRatioPart(xValue)}/${formatRatioPart(yValue)}\nDùng \`/a [số]\` để tính. Ví dụ: /a 100 → ${formatSmart(100 * xValue / yValue)}`
    );
  } catch (error) {
    console.error('Error in handleSetA1RatioCommand:', error);
    bot.sendMessage(msg.chat.id, messages.errorProcessingMessage);
  }
};

/**
 * Xử lý lệnh tính /a z → z * x/y (tỷ lệ toàn bot)
 */
const handleCalculateACommand = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const messageText = msg.text;

    const parts = messageText.split('/a ');
    if (parts.length !== 2) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /a 100");
      return;
    }

    const rawAmount = parts[1].trim();
    const amount = parseNumberWithUnits(rawAmount);
    if (isNaN(amount)) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /a 100 hoặc /a 1tr hoặc /a 500k");
      return;
    }

    const ratio = await getARatio();
    if (!ratio || !ratio.y) {
      bot.sendMessage(chatId, "Chưa gán tỷ lệ toàn bot. Operator dùng `/a1 x/y` trước. Ví dụ: /a1 2/3");
      return;
    }

    const xValue = ratio.x;
    const yValue = ratio.y;
    const result = amount * xValue / yValue;

    bot.sendMessage(
      chatId,
      `${formatSmart(amount)} × ${formatRatioPart(xValue)}/${formatRatioPart(yValue)} = ${formatSmart(result)}`
    );
  } catch (error) {
    console.error('Error in handleCalculateACommand:', error);
    bot.sendMessage(msg.chat.id, messages.errorProcessingMessage);
  }
};

/**
 * Xử lý lệnh biến /a2 (toàn bot, tách khỏi /d)
 */
const handleSetA2VarCommand = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const messageText = msg.text.trim();
    const userId = msg.from && msg.from.id;
    const vars = await getAVars();

    if (messageText === '/a2') {
      const names = Object.keys(vars);
      if (names.length === 0) {
        bot.sendMessage(chatId, "Chưa có biến toàn bot. Ví dụ: `/a2 gia 1tr`");
        return;
      }
      const lines = names
        .sort()
        .map((name) => `${name} = ${formatSmart(vars[name])}`);
      bot.sendMessage(chatId, `Biến toàn bot:\n${lines.join('\n')}\nDùng trong biểu thức, ví dụ: gia * 2`);
      return;
    }

    if (!messageText.startsWith('/a2 ')) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /a2 gia 1tr");
      return;
    }

    const rest = messageText.slice(4).trim();
    const tokens = rest.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
      bot.sendMessage(chatId, "Cú pháp không hợp lệ. Ví dụ: /a2 gia 1tr");
      return;
    }

    const name = tokens[0];
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || RESERVED_A_VAR_NAMES.has(name.toLowerCase())) {
      bot.sendMessage(chatId, "Tên biến không hợp lệ. Dùng chữ/số/_, không dùng k, m, tr. Ví dụ: /a2 gia 1tr");
      return;
    }

    if (tokens.length === 1) {
      if (vars[name] === undefined) {
        bot.sendMessage(chatId, `Chưa gán biến \`${name}\`. Ví dụ: /a2 ${name} 1tr`);
        return;
      }
      bot.sendMessage(chatId, `${name} = ${formatSmart(vars[name])} (toàn bot)`);
      return;
    }

    if (tokens[1].toLowerCase() === 'off' && tokens.length === 2) {
      if (vars[name] === undefined) {
        bot.sendMessage(chatId, `Không có biến \`${name}\` để xóa.`);
        return;
      }
      delete vars[name];
      await setAVars(vars, userId);
      bot.sendMessage(chatId, `✅ Đã xóa biến toàn bot: ${name}`);
      return;
    }

    const rawValue = tokens.slice(1).join(' ');
    const value = parseNumberWithUnits(rawValue);
    if (isNaN(value)) {
      bot.sendMessage(chatId, "Giá trị không hợp lệ. Ví dụ: /a2 gia 1tr hoặc /a2 gia 500k");
      return;
    }

    vars[name] = value;
    await setAVars(vars, userId);
    bot.sendMessage(
      chatId,
      `✅ Đã gán biến toàn bot: ${name} = ${formatSmart(value)}\nDùng trong biểu thức, ví dụ: ${name} * 2`
    );
  } catch (error) {
    console.error('Error in handleSetA2VarCommand:', error);
    bot.sendMessage(msg.chat.id, messages.errorProcessingMessage);
  }
};

function substituteAVars(expression, vars) {
  let result = expression;
  const names = Object.keys(vars).sort((a, b) => b.length - a.length);
  for (const name of names) {
    const re = new RegExp(`\\b${name}\\b`, 'g');
    result = result.replace(re, String(vars[name]));
  }
  return result;
}

/**
 * Xử lý biểu thức toán học
 */
const handleMathExpression = async (bot, chatId, expression, senderName) => {
  try {
    const vars = await getAVars();
    const identifiers = extractMathIdentifiers(expression);
    const unknown = identifiers.filter((name) => vars[name] === undefined);
    if (unknown.length > 0) {
      bot.sendMessage(chatId, `Chưa gán biến: ${unknown.join(', ')}. Operator dùng \`/a2 [tên] [giá trị]\`.`);
      return;
    }

    const withVars = substituteAVars(expression, vars);
    const preprocessedExpression = preprocessMathExpression(withVars);

    let result;
    try {
      result = eval(preprocessedExpression);
    } catch (error) {
      bot.sendMessage(chatId, "");
      return;
    }

    if (isNaN(result)) {
      bot.sendMessage(chatId, "");
      return;
    }

    bot.sendMessage(
      chatId,
      `${expression} = ${formatSmart(result)}`
    );
  } catch (error) {
    console.error('Error in handleMathExpression:', error);
    bot.sendMessage(chatId, messages.errorProcessingMessage);
  }
};

/**
 * Xử lý địa chỉ TRC20
 */
const handleTrc20Address = async (bot, chatId, address, senderName) => {
  try {
    // Gửi kết quả
    bot.sendMessage(
      chatId,
      `🔍 Địa chỉ USDT-TRC20:\n\`${address}\``
    );
  } catch (error) {
    console.error('Error in handleTrc20Address:', error);
    bot.sendMessage(chatId, messages.errorProcessingMessage);
  }
};

/**
 * Xử lý lệnh báo cáo (/report hoặc 结束)
 */

function normalizeReportChatIdArg(raw) {
  if (raw == null || typeof raw !== 'string') return null;
  const s = raw.trim().split('@')[0].trim();
  if (!s || !/^-?\d+$/.test(s)) return null;
  if (s.startsWith('-')) return s;
  return `-100${s}`;
}

const handleReportCommand = async (bot, chatId, senderName) => {
  try {
    // Tìm group
    const group = await Group.findOne({ chatId: chatId.toString() });
    if (!group) {
      bot.sendMessage(chatId, "Không có dữ liệu khả dụng.");
      return;
    }
    
    // Lấy đơn vị tiền tệ cho nhóm và định dạng số
    const currencyUnit = await getCurrencyForGroup(chatId);
    const numberFormat = await getNumberFormat(chatId);
    
    // Lấy thông tin tất cả các giao dịch trong ngày
    const todayDate = new Date();
    const lastClearDate = group.lastClearDate;
    
    // Lấy tất cả các giao dịch deposit/withdraw
    const depositTransactions = await Transaction.find({
      chatId: chatId.toString(),
      type: { $in: ['deposit', 'withdraw'] },
      timestamp: { $gt: lastClearDate },
      skipped: { $ne: true }
    }).sort({ timestamp: 1 });
    
    // Lấy tất cả các giao dịch payment
    const paymentTransactions = await Transaction.find({
      chatId: chatId.toString(),
      type: 'payment',
      timestamp: { $gt: lastClearDate },
      skipped: { $ne: true }
    }).sort({ timestamp: 1 });
    
    // Format dữ liệu giao dịch deposit
    const depositEntries = depositTransactions.map((t, index) => {
      return {
        id: index + 1,
        details: t.details,
        messageId: t.messageId || null,
        chatLink: t.messageId ? `https://t.me/c/${chatId.toString().replace('-100', '')}/${t.messageId}` : null,
        timestamp: t.timestamp,
        senderName: t.senderName || ''
      };
    });
    
    // Format dữ liệu giao dịch payment
    const paymentEntries = paymentTransactions.map((t, index) => {
      return {
        id: index + 1,
        details: t.details,
        messageId: t.messageId || null,
        chatLink: t.messageId ? `https://t.me/c/${chatId.toString().replace('-100', '')}/${t.messageId}` : null,
        timestamp: t.timestamp,
        senderName: t.senderName || ''
      };
    });
    
    // Lấy thông tin thẻ
    const cardSummary = await getCardSummary(chatId, numberFormat);
    
    // Tạo response JSON với tất cả giao dịch
    const responseData = {
      date: formatDateUS(todayDate),
      depositData: { 
        entries: depositEntries, 
        totalCount: depositEntries.length 
      },
      paymentData: { 
        entries: paymentEntries, 
        totalCount: paymentEntries.length 
      },
      rate: formatRateValue(group.rate) + "%",
      exchangeRate: formatRateValue(group.exchangeRate),
      totalAmount: formatSmart(group.totalVNDPlus, numberFormat),
      currencyUnit,
      numberFormat,
      cards: cardSummary
    };

    // Kiểm tra có thiết lập wrate/wexchangeRate hay không để hiển thị thông tin phù hợp
    if ((group.wrate > 0 || group.wexchangeRate > 0) && group.wrate !== undefined && group.wexchangeRate !== undefined) {
      // Hiển thị thông tin mới khi đã có /d2
      const totalUSDTGross = group.totalUSDTPlus - group.totalUSDTMinus;
      const remainingUSDTOwed = totalUSDTGross - group.usdtPaid;
      responseData.wrate = formatRateValue(group.wrate) + "%";
      responseData.wexchangeRate = formatRateValue(group.wexchangeRate);
      responseData.totalVNDMinus = formatSmart(group.totalVNDMinus, numberFormat);
      responseData.totalUSDTPlus = formatSmart(group.totalUSDTPlus, numberFormat);
      responseData.totalUSDTMinus = formatSmart(group.totalUSDTMinus, numberFormat);
      responseData.totalUSDTGross = formatSmart(totalUSDTGross, numberFormat);
      responseData.paidUSDT = formatSmart(group.usdtPaid, numberFormat);
      responseData.remainingUSDTOwed = formatSmart(remainingUSDTOwed, numberFormat);
    } else {
      // Hiển thị thông tin cũ khi chưa có /d2
      responseData.totalUSDT = formatSmart(group.totalUSDT, numberFormat);
      responseData.totalUSDTPlus = formatSmart(group.totalUSDTPlus, numberFormat);
      responseData.paidUSDT = formatSmart(group.usdtPaid, numberFormat);
      responseData.remainingUSDT = formatSmart(group.remainingUSDT, numberFormat);
    }
    
    // Format và gửi tin nhắn
    await attachPerDepositFee(responseData, group);
    const response = formatTelegramMessage(responseData);
    
    // Kiểm tra trạng thái hiển thị buttons
    const showButtons = await getButtonsStatus(chatId);
    const keyboard = showButtons ? await getInlineKeyboard(chatId) : null;
    
    await sendReportWithReveal(bot, chatId, response, {
      parse_mode: 'HTML',
      reply_markup: keyboard
    });
    
  } catch (error) {
    console.error('Error in handleReportCommand:', error);
    bot.sendMessage(chatId, messages.errorProcessingMessage);
  }
};

/**
 * Xử lý lệnh trợ giúp (/help)
 */
const handleHelpCommand = async (bot, chatId) => {
  try {
    const helpMessage = `
*Hướng dẫn sử dụng Bot*

*Lệnh cơ bản:*
/start - Bắt đầu sử dụng bot
/help - Hiển thị hướng dẫn ngắn
/help3 - Hướng dẫn đầy đủ chi tiết mọi chức năng
/off - Kết thúc phiên làm việc
Start - xóa hết lịch sử giao dịch và thẻ để ghi lại từ đầu.(bắt đầu phiên làm việc mới)

*Lệnh chuyển đổi tiền tệ:*
/t [số] - Chuyển đổi VND sang USDT (hỗ trợ k, m, tr: /t 1tr, /t 500m, /t 2tr543k)
/v [số] - Chuyển đổi USDT sang VND (hỗ trợ k, m, tr)
/z0 - Giá Binance P2P USDT/VND (100tr, bỏ thương nhân đầu; nút Cập nhật lại)
/z1 - Giá OKX P2P USDT/VND (100tr, bỏ thương nhân đầu; nút Cập nhật lại)
/z2 - Giá Bybit P2P USDT/VND (100tr, bỏ thương nhân đầu; nút Cập nhật lại)
/a1 [x]/[y] - Gán tỷ lệ dùng chung mọi nhóm (ví dụ: /a1 2/3)
/a [số] - Tính số × x/y theo tỷ lệ toàn bot (ví dụ: /a 100)
/a2 [biến] [giá trị] - Gán biến số toàn bot (ví dụ: /a2 gia 1tr). /a2 xem danh sách, /a2 gia off để xóa
Gửi biểu thức có biến: gia * 2 + 500k

*Lệnh subscription USDT (TRC20):*
/plan hoặc /goi - Xem gói ngày/tháng/năm
/subscribe day|month|year - Đăng ký và thanh toán USDT
/mysub - Xem gói hiện tại và ngày hết hạn

*Lệnh định dạng số:*
/format A - Định dạng mặc định: có dấu phẩy (ví dụ: 1,000,000)
/format - Định dạng không dấu phẩy (ví dụ: 1000000)

*Lệnh quản lý:*
/m [đơn vị] - Đặt đơn vị tiền tệ cho nhóm này (VND/USDT)
/d [% vào tiền]/[Giá vào tiền] - Đặt tỷ lệ và tỷ giá (hoặc /d 2 → tỷ giá=1)
/d2 [% rút tiền]/[Giá xuất tiền] - hoặc /d2 3 → giá xuất=1; alias 出款
+[số tiền] hoặc +[số]*[phí%]/[tỷ giá] (vd +14000*12) — phí riêng giao dịch đó
%[số tiền] (thanh toán) nếu sau số tiền có kí tự thì bot sẽ tính riêng theo số tiền vào từng thẻ.
-[số tiền] hoặc -[số]*[phí%]/[tỷ giá] (vd -14000*12, mặc định /d2)
/loi [giá usdt] - Tính lời từ lần 上课 gần nhất (vd /loi 26500). Chat riêng: /loi [ID nhóm] [giá usdt]. Nút dưới báo cáo mở bảng lời từng phiên, chọn được ngày. Chỉ mở bảng: /loi [ID nhóm], mỗi phiên lấy giá đã gõ bằng /loi trong ngày đó

*Broadcast / lịch gửi (Operator):*
/g [mã] /glist /dg — quản lý tập nhóm
/g [mã] [ID nhóm] [thêm ID nhóm...] — thêm một hoặc nhiều ID nhóm vào tập
/cm [mã] /cmlist /dm [mã] — lưu tin
/send [mã tin] [mã tập|ID] — gửi ngay (hoặc reply + /send …)
/cs [mã tin] [mã tập|ID] [HH:mm] [days] — lịch gửi (TZ Asia/Phnom_Penh)
  days: 1-5=T2–T6 / 6,7=cuối tuần / 3 / wd / we (, . : đều được)
  Cùng tin/reply + cùng đích → lệnh mới thay lịch cũ
Reply + /cs [mã tập|ID] [HH:mm] [days] | /cslist | /ds [số|mã ngắn] | alias 定时
/x [ID] - Ẩn thẻ
/sx [ID] - Hiện thẻ
/hiddenCards - Xem danh sách thẻ ẩn
/delete [ID] - Xóa thẻ
/skip [ID] - Bỏ qua thẻ khi ấn lệnh nhầm hoặc sai
Trong ô chat, gõ @tênbot 36 hoặc @tênbot !2 để xem link tin gốc của ID đó. Chỉ operator của nhóm thấy kết quả; chữ đang gõ không gửi vào nhóm. Nhiều nhóm thì gõ thêm mã nhóm, ví dụ @tênbot -100... 36
/nid [ID nhóm] [số] - Giao dịch nhập/xuất tiếp theo của nhóm đó bắt đầu từ ID đó; ID ! của % không đổi

*Lệnh quản trị:*
/op [username] - Thêm người điều hành (cần gói subscription hoặc Admin)
/removeop [username] - Xóa người điều hành (cần gói subscription hoặc Admin)
/ops - Xem danh sách người điều hành
/usdt2 [địa chỉ] - Đặt ví USDT nhận thanh toán gói (chỉ Owner)

*Lệnh khác:*
/u - Xem địa chỉ USDT (kế toán nhóm)
/report - Mở báo cáo web (dashboard)
/report h - Lịch sử theo phiên + Excel
结束 - Báo cáo phiên hiện tại trên Telegram
/repeat [text] - Lặp lại text (ví dụ: /repeat Hello World)


*Lệnh QR Code:*
/qr on - Bật tạo QR code tự động cho tin nhắn chuyển khoản VN
/qr off - Tắt tạo QR code tự động

*Lệnh biến động số dư:*
/bdsd - Nhập SĐT, mật khẩu, tên, STK trong chat riêng, gửi CSV hoặc ảnh thông báo, lệnh kết quả trả về chat riêng

*Lệnh xử lý ảnh bill:*
/pic on - Bật chế độ xử lý ảnh bill tự động
/pic off - Tắt chế độ xử lý ảnh bill tự động
/pic [ID nhóm] on - Chỉnh nhóm khác từ chat riêng
/auto - Tự ghi sổ từ thông báo của bot Tiền về (vd /auto in on, /auto out on, /auto test on, /auto off). Chat riêng: /auto [ID nhóm] in on
• Reply "1" / "1*12" / "1*x/y" vào ảnh bill → +[số]*phí% (nạp)
• Reply "2" vào ảnh bill → %[số tiền] (thanh toán)
• Reply "3" / "3*12" vào ảnh bill → -[số]*phí% (rút, mặc định /d2)
`;
    bot.sendMessage(chatId, helpMessage.trim());
  } catch (error) {
    console.error('Error in handleHelpCommand:', error);
    bot.sendMessage(chatId, messages.errorDisplayHelp);
  }
};

/**
 * /help3 — hướng dẫn đầy đủ chi tiết mọi chức năng (botketoanviet03)
 */
const handleHelp3Command = async (bot, chatId) => {
  try {
    const help3Message = `
HƯỚNG DẪN ĐẦY ĐỦ — /help3
Bot kế toán Việt (botketoanviet03)

Phân quyền (tóm tắt):
- Owner: toàn quyền hệ thống, ví /usdt2, /setowner, /grantsub…
- Admin: quản trị người dùng, /ad…
- Operator: giao dịch, broadcast /cs, tỷ giá, thẻ…
- Member: quy đổi /t /v, giá P2P /z0 /z1 /z2, biểu thức, xem /help

━━━━━━━━━━━━━━━━━━
1) Lệnh cơ bản
- /start — chào + bàn phím nhanh (DM)
- /st — mở hướng dẫn nhanh (alias start)
- /help — hướng dẫn ngắn
- /help3 — hướng dẫn đầy đủ (lệnh này)
- /off — kết thúc phiên / lời kết
- 上课 / Start / Bắt đầu / start — reset phiên: xóa lịch sử giao dịch + thẻ, bắt đầu sổ mới
- 结束 — báo cáo Telegram phiên hiện tại (sau 上课)
- /report — link dashboard web nhóm/chat (Operator)
- /report h — lịch sử rich/Excel theo từng phiên 上课
- /report1 — alias của /report
- /repeat <text> — bot nhắc lại nội dung

━━━━━━━━━━━━━━━━━━
2) Quy đổi tiền & biểu thức
- /t <VND> — VND → USDT (hỗ trợ k, m, tr: /t 1tr, /t 500m, /t 2tr543k)
- /v <USDT> — USDT → VND
- /z0 /z1 /z2 — giá P2P Binance/OKX/Bybit (100tr, bỏ thương nhân đầu; nút Cập nhật lại)
- /a1 <x>/<y> — gán tỷ lệ chung mọi nhóm (vd /a1 2/3)
- /a <số> — tính số × x/y theo tỷ lệ /a1
- /a2 <biến> <giá trị> — gán biến toàn bot (vd /a2 gia 1tr)
  /a2 — xem danh sách biến; /a2 gia off — xóa biến
- Gửi biểu thức: 2+2, gia * 2 + 500k (có biến /a2)
- Hỗ trợ đơn vị số: k, m, tr…

━━━━━━━━━━━━━━━━━━
3) Tỷ giá & phí (Operator)
- /m <VND|USDT> — đơn vị tiền tệ của nhóm
- /d <phí%>/<tỷ giá> — phí & tỷ giá nạp (vd /d 2/14600)
  Một số: /d 2 → phí=2, tỷ giá=1
- Alias 价格 <phí>/<tỷ giá>
- 设置费率<số> / 设置汇率<số>
- /d2 <phí rút%>/<giá xuất> — phí & tỷ giá rút (W)
  Một số: /d2 3 → phí rút=3, giá xuất=1
- Alias 出款 <phí>/<giá> (vd 出款 3 hoặc 出款 3/14800)
- /d2 off — tắt hiển thị phí rút và tỷ giá rút
- /biusdt <USDT> — phí mỗi bút (tính cả lệnh + và lệnh -), ví dụ /biusdt 0.2; thêm ID nhóm nếu chat riêng; /biusdt off để tắt
- /bivnd <VND> — phí mỗi bút (tính cả lệnh + và lệnh -) bằng VND, đổi sang USDT theo tỷ giá xuất /d2; /bivnd off để tắt
- /loi <giá usdt> — tính lời từ lần 上课 gần nhất, ví dụ /loi 26500. Gõ trong nhóm thì cả nhóm đều thấy; muốn xem riêng thì chat với bot: /loi <ID nhóm> 26500. Chỉ mở bảng lời theo phiên: /loi <ID nhóm>. Bot nhớ giá đã gõ: phiên nào dùng giá gõ trong phiên hoặc ngày đó, gõ lại thì lấy giá mới nhất

━━━━━━━━━━━━━━━━━━
4) Giao dịch (Operator)
- +<số> [mã thẻ] [hạn mức] — ghi nạp
  Override phí từng giao dịch: +14000*12 hoặc +14000*12/14600
  (*12 = phí 12%; /tỷ giá tùy chọn; ẩn *1 và /1 trên báo cáo)
- -<số> [mã thẻ] — ghi rút (mặc định theo /d2)
  Override: -14000*12 hoặc -14000*12/y (*12 = phí rút 12%)
- %<số> [mã thẻ] hoặc 下发 <USDT> [mã thẻ] — đánh dấu đã chi / thanh toán
- /delete <ID> — xóa giao dịch
- /skip <ID> hoặc 撤回 <ID> — bỏ qua giao dịch nhầm
- Trong ô chat, gõ @tênbot 36 hoặc @tênbot !2 để xem link tin gốc của ID đó. Chỉ operator của nhóm thấy kết quả; chữ đang gõ không gửi vào nhóm. Nhiều nhóm thì gõ thêm mã nhóm, ví dụ @tênbot -100... 36
- /nid <ID nhóm> <n> — giao dịch nhập/xuất tiếp theo của nhóm đó bắt đầu từ ID n; ID ! của % không đổi

━━━━━━━━━━━━━━━━━━
5) Thẻ ngân hàng (Operator)
- /x <mã thẻ> — ẩn thẻ
- /sx <mã thẻ> — hiện lại thẻ
- /hiddenCards — danh sách thẻ đang ẩn

━━━━━━━━━━━━━━━━━━
6) QR / ảnh bill / OCR
- /qr on | /qr off — bật/tắt tạo QR VietQR từ tin chuyển khoản
- /auto in on | /auto out on — tự ghi tiền vào / tiền ra từ bot Tiền về; /auto test on: tin thử cũng vào sổ; /auto off: tắt hết; /auto: xem trạng thái. Bật thì /pic cũng tự bật. Chỉnh nhóm khác: /auto <ID nhóm> in on
- /pic on | /pic off — chế độ xử lý ảnh bill (nhóm khác: /pic <ID nhóm> on)
  Reply vào ảnh:
  • 1 / 1*12 / 1*x/y → lệnh + (nạp, phí % theo giao dịch)
  • 2 → lệnh % (thanh toán)
  • 3 / 3*12 / 3*x/y → lệnh - (rút, mặc định /d2)
- /c — trích xuất thông tin ngân hàng từ ảnh (nếu có)

━━━━━━━━━━━━━━━━━━
7) Biến động số dư (/bdsd)
- /bdsd — cấu hình SĐT, mật khẩu, tên, STK trong chat riêng
- Gửi CSV hoặc ảnh thông báo biến động → kết quả trả về chat riêng
- Không lộ mật khẩu trong log

━━━━━━━━━━━━━━━━━━
8) Subscription USDT (TRC20)
- /plan hoặc /goi — xem gói ngày / tháng / năm
- /subscribe day|month|year — đăng ký + thanh toán USDT
- /mysub — gói hiện tại & ngày hết hạn
- /usdt2 <địa chỉ> — ví nhận tiền gói (Owner)
- /setplan … / /grantsub … — cấp gói thủ công (Owner/Admin tùy quyền)

━━━━━━━━━━━━━━━━━━
9) Địa chỉ USDT kế toán nhóm
- /usdt <address> — đặt địa chỉ USDT nhóm (Admin+)
- /u — xem địa chỉ USDT hiện tại
- Gửi địa chỉ TRC20 → bot nhận diện & format

━━━━━━━━━━━━━━━━━━
10) Quản trị người dùng
- /op @user hoặc 设置操作 @user — thêm Operator (cần gói / Admin)
- /removeop @user — xóa Operator
- /ops hoặc 操作人 — danh sách Operator
- /ad @user — thêm Admin (Owner)
- /removead @user — xóa Admin
- /admins — danh sách Admin
- /users — danh sách user (Admin+)
- /listgroups / /groups — danh sách nhóm (Admin+)
- /setowner … — đổi Owner
- /remove @user — gỡ user
- /migrate — migrate dữ liệu (Owner)

━━━━━━━━━━━━━━━━━━
11) Nút tùy chỉnh & chat
- /inline <text>|<command> — thêm/sửa nút
- /removeinline <text> — xóa nút
- /buttons — xem nút
- /onbut | /offbut — bật/tắt hiện nút
- /inline2 … /removeinline2 … /buttons2 — bộ nút mở rộng
- /chat … — lệnh chat liên quan nút

━━━━━━━━━━━━━━━━━━
12) Định dạng số
- /format A — có dấu phân tách (1,000,000) — mặc định
- /format — số thuần không phân tách nghìn (1000000)

━━━━━━━━━━━━━━━━━━
13) Broadcast & lịch gửi cố định (Operator)
Tập nhóm:
- /g <mã> — thêm nhóm hiện tại vào tập
- /g <mã> <ID nhóm> [thêm ID nhóm...] — thêm một hoặc nhiều ID nhóm vào tập (cách nhau bằng khoảng trắng hoặc dấu phẩy, dùng được trong chat riêng)
- /glist — liệt kê tập (ID + tên nhóm)
- /dg — gỡ nhóm hiện tại khỏi mọi tập
- /dg <ID> — gỡ ID khỏi mọi tập
- /dg <mã> — gỡ nhóm hiện tại khỏi một tập

Tin đã lưu:
- /cm <mã> — lưu tin (reply tin, hoặc caption media /cm <mã>)
- /cmlist — xem & gửi lại toàn bộ tin đã lưu
- /dm <mã> — xóa tin đã lưu
- /send <mã tin> <mã tập|ID> — gửi ngay tin đã lưu
- Reply + /send <mã tập|ID> — gửi thẳng tin đang reply

Lịch /cs (TZ Asia/Phnom_Penh — Campuchia, giờ 24h):
- /cs <mã tin> <mã tập|ID> <HH:mm> [days]
- Reply + /cs <mã tập|ID> <HH:mm> [days]
- Alias: 定时 … = /cs …
- Không có days → gửi mỗi ngày
- days (1=T2 … 5=T6, 6=T7, 7=CN):
  • 1-5 — chỉ ngày làm việc
  • 3 — chỉ thứ 4
  • 2,5 hoặc 2.5 hoặc 2:5 — T3 và T6
  • wd / work = 1-5 ; we / weekend = 6,7
- Cùng mã tin (hoặc cùng reply) + cùng đích → lệnh mới XÓA lịch cũ rồi tạo mới
- /cslist — danh sách lịch (hiện giờ + khung ngày)
- /ds <số TT|mã ngắn> — xóa lịch

━━━━━━━━━━━━━━━━━━
Gợi ý: hầu hết lệnh nghiệp vụ cần Operator trở lên. Gõ /help để xem bản ngắn.
`;
    const maxLen = 3500;
    const chunks = [];
    let remaining = help3Message.trim();

    while (remaining.length > 0) {
      if (remaining.length <= maxLen) {
        chunks.push(remaining);
        break;
      }
      const piece = remaining.slice(0, maxLen);
      let splitAt = piece.lastIndexOf('\n');
      if (splitAt < 500) splitAt = maxLen;
      chunks.push(remaining.slice(0, splitAt).trim());
      remaining = remaining.slice(splitAt).trim();
    }

    for (let i = 0; i < chunks.length; i += 1) {
      const prefix = chunks.length > 1 ? `Help3 (${i + 1}/${chunks.length})\n\n` : '';
      await bot.sendMessage(chatId, `${prefix}${chunks[i]}`);
    }
  } catch (error) {
    console.error('Error in handleHelp3Command:', error);
    bot.sendMessage(chatId, messages.errorDisplayHelp);
  }
};

const handleStartCommand = async (bot, chatId) => {
  try {
    const startMessage = `Chào mừng sử dụng bot kế toán!

Bắt đầu hóa đơn mới / 上课
Ghi nợ▫️+10000 hoặc +số [mã thẻ] [hạn mức]
Rút tiền▫️-10000 (cần /d2 trước)
Hủy▫️撤回id
Phát hành▫️下发 100 hoặc %số [mã thẻ] [hạn mức]
Thiết lập tỷ lệ▫️设置汇率1600 hoặc | giá tỷ lệ/tỷ giá
Thiết lập phí rút / tỷ giá rút▫️/d2 wrate/wexchangerate hoặc /d2 off
Thiết lập người điều hành▫️@thành viên (thành viên phải gửi tin nhắn trước khi thiết lập)
Xóa người điều hành▫️@thành viên (thành viên phải gửi tin nhắn trước khi xóa)
Danh sách người điều hành ▫️ xem danh sách người được ủy quyền

+0▫️
Kết thúc| /report`;
    bot.sendMessage(chatId, startMessage);
  } catch (error) {
    console.error('Error in handleStartCommand:', error);
    bot.sendMessage(chatId, messages.errorProcessingMessage);
  }
};

module.exports = {
  handleCalculateUsdtCommand,
  handleCalculateVndCommand,
  handleSetA1RatioCommand,
  handleCalculateACommand,
  handleSetA2VarCommand,
  handleMathExpression,
  handleTrc20Address,
  normalizeReportChatIdArg,
  handleReportCommand,
  handleHelpCommand,
  handleHelp3Command,
  handleStartCommand,
  handleFormatCommand
}; 
