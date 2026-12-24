const axios = require('axios');
const { extractBankInfoFromImage, extractAmountFromBill } = require('../utils/openai');
const { getDownloadLink, logMessage, runWithChatAction } = require('../utils/telegramUtils');
const { 
  formatRateValue, 
  isMathExpression, 
  extractMathIdentifiers,
  isSingleNumber, 
  isTrc20Address,
  formatTelegramMessage,
  parsePicReplyAction,
  buildPicCommandText
} = require('../utils/formatter');
const { isUserOwner, isUserAdmin, isUserOperator, canManageGroupOperators } = require('../utils/permissions');
const { parseBankTransferMessage } = require('../utils/bankParser');
const messages = require('../src/messages/vi');

const Group = require('../models/Group');
const Transaction = require('../models/Transaction');
const Card = require('../models/Card');
const User = require('../models/User');
const Config = require('../models/Config');
const MessageLog = require('../models/MessageLog');
const { getAVars } = require('../utils/aCalcStore');

const {
  handleCalculateUsdtCommand,
  handleCalculateVndCommand,
  handleSetA1RatioCommand,
  handleCalculateACommand,
  handleSetA2VarCommand,
  handleMathExpression,
  normalizeReportChatIdArg,
  handleReportCommand,
  handleHelpCommand,
  handleHelp3Command,
  handleStartCommand,
  handleFormatCommand
} = require('./utilCommands');

const {
  isFeeCommand,
  handlePerDepositFeeCommand
} = require('./feeCommands');

const {
  isProfitCommand,
  handleProfitCommand
} = require('./profitCommands');

const {
  isOtherBotMessage,
  handleBotNotice,
  isAlreadyAutoBooked,
  isAutoCommand,
  handleAutoCommand
} = require('./autoLedger');

const {
  handleImageBankInfo,
  handleReplyImageBankInfo
} = require('./imageCommands');

const {
  isTransferMessage,
  parseTransferInfo,
  generateQRResponse,
  fetchVietQRImage
} = require('../utils/qrGenerator');

const {
  handlePlusCommand,
  handleMinusCommand,
  handlePercentCommand,
  handleSkipCommand
} = require('./transactionCommands');

const {
  handleClearCommand,
  handleSetLedgerIdCommand,
  handleRateCommand,
  handleExchangeRateCommand,
  handleDualRateCommand,
  handleDualRateCommand2,
  handleDeleteCommand
} = require('./groupCommands');

const {
  isCmCommandSource,
  handleBroadcastCm,
  handleBroadcastG,
  handleBroadcastGlist,
  handleBroadcastCmlist,
  handleBroadcastSend,
  handleBroadcastDm,
  handleBroadcastDg,
  handleBroadcastCs,
  handleBroadcastCslist,
  handleBroadcastDs,
  rememberMediaGroup
} = require('./broadcastCommands');

const {
  handleZ0Command,
  handleZ1Command,
  handleZ2Command
} = require('./p2pPriceCommands');


const {
  handleQROnCommand,
  handleQROffCommand,
  handlePicCommand,
  isPicModeEnabled
} = require('./userCommands');

const {
  handleAddAdminCommand,
  handleRemoveAdminCommand,
  handleListAdminsCommand,
  handleAddOperatorInGroupCommand,
  handleRemoveOperatorInGroupCommand,
  handleListOperatorsCommand,
  handleListUsersCommand,
  handleCurrencyUnitCommand,
  handleSetUsdtAddressCommand,
  handleSetSubscriptionUsdtAddressCommand,
  handleGetUsdtAddressCommand,
  handleSetOwnerCommand,
  handleMigrateDataCommand,
  handleListGroupsCommand,
  handleGroupsCommand,
  handleMessageLogsCommand,
  handleAddInlineCommand,
  handleRemoveInlineCommand,
  displayInlineButtons,
  handleEnableButtonsCommand,
  handleDisableButtonsCommand,
  handleAddInline2Command,
  handleRemoveInline2Command,
  handleButtons2Command,
  handleChatWithButtons2Command,
  handleRemoveCommand
} = require('./userCommands');

const {
  handleHideCardCommand,
  handleShowCardCommand,
  handleListHiddenCardsCommand
} = require('./cardCommands');

const {
  handlePlanCommand,
  handleSubscribeCommand,
  handleMysubCommand,
  handleSetplanCommand,
  handleGrantsubCommand,
  sendSubscriptionIntro,
  sendMainReplyKeyboard,
  handleReplyMenuAction
} = require('./subscriptionCommands');

const { enforceSubscriptionGate } = require('../utils/subscriptionGate');
const { isBdsdCommand, redactBdsdContent } = require('../utils/bdsdParser');
const {
  handleBdsdCommand,
  tryHandleBdsdDocument,
  tryHandleBdsdPhoto
} = require('./bdsdCommands');

const {
  handleReportWebCommand,
  handleReportHCommand
} = require('./reportCommands');

// Hàm xử lý tin nhắn chính
const handleMessage = async (bot, msg, cache) => {
  try {
    try {
      await rememberMediaGroup(msg);
    } catch (error) {
      console.error('Error remembering media group:', error.message);
    }
    // Log message to database
    await logMessage(msg, process.env.TELEGRAM_BOT_TOKEN, MessageLog);
    
    // Log tin nhắn vào console để debug. Mật khẩu /bdsd không ghi ra log.
    const debugMsg = { ...msg };
    if (debugMsg.text) debugMsg.text = redactBdsdContent(debugMsg.text);
    if (debugMsg.caption) debugMsg.caption = redactBdsdContent(debugMsg.caption);
    console.log('Received message:', JSON.stringify(debugMsg, null, 2));
    
    // Tin của bot khác không bao giờ được chạy như lệnh, chỉ dùng để tự ghi sổ
    if (isOtherBotMessage(msg)) {
      await handleBotNotice(bot, msg);
      return;
    }

    // Lấy thông tin cơ bản từ tin nhắn
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const username = msg.from.username || msg.from.first_name || 'unknown';
    const firstName = msg.from.first_name || '';
    const lastName = msg.from.last_name || '';
    const timestamp = new Date();
    // Hỗ trợ caption như văn bản lệnh
    const messageText = msg.text || msg.caption || '';
    
    // Nếu người dùng gửi '开始', chuyển thành '/st' để dùng chung logic
    if (messageText === '开始') {
      const modifiedMsg = { ...msg, text: '/st' };
      await handleStartCommand(bot, chatId);
      return;
    }

    await checkAndRegisterUser(userId, username, firstName, lastName, bot, chatId);
    
    // Xử lý thành viên mới tham gia nhóm
    if (msg.new_chat_members) {
      const newMembers = msg.new_chat_members;
      for (const member of newMembers) {
        await sendWelcomeMessage(bot, chatId, member);
      }
      return;
    }
    
    // Xử lý các lệnh liên quan đến ảnh
    if (msg.photo) {
      if (msg.caption && msg.caption === ('/c')) {
        if (await enforceSubscriptionGate(bot, chatId, userId, msg.caption, msg)) return;
        await handleImageBankInfo(bot, msg);
        return;
      }
      
      // Xử lý các lệnh +, -, % trong caption của ảnh
      if (msg.caption) {
        const caption = msg.caption.trim();
        
        // Kiểm tra lệnh + trong caption
        if (caption.startsWith('+')) {
          if (await enforceSubscriptionGate(bot, chatId, userId, caption, msg)) return;
          // Kiểm tra quyền Operator
          if (await isUserOperator(userId, chatId)) {
            // Tạo tin nhắn giả với caption làm text để xử lý
            const fakeMsg = {
              ...msg,
              text: caption,
              photo: undefined,
              caption: undefined
            };
            await handlePlusCommand(bot, fakeMsg);
          } else {
            bot.sendMessage(chatId, messages.operatorOnly);
          }
          return;
        }
        
        // Kiểm tra lệnh - trong caption
        if (caption.startsWith('-')) {
          if (await enforceSubscriptionGate(bot, chatId, userId, caption, msg)) return;
          // Kiểm tra quyền Operator
          if (await isUserOperator(userId, chatId)) {
            // Tạo tin nhắn giả với caption làm text để xử lý
            const fakeMsg = {
              ...msg,
              text: caption,
              photo: undefined,
              caption: undefined
            };
            await handleMinusCommand(bot, fakeMsg);
          } else {
            bot.sendMessage(chatId, messages.operatorOnly);
          }
          return;
        }
        
        // Kiểm tra lệnh % hoặc 下发 trong caption
        if (caption.startsWith('%') || caption.startsWith('下发')) {
          if (await enforceSubscriptionGate(bot, chatId, userId, caption, msg)) return;
          // Kiểm tra quyền Operator
          if (await isUserOperator(userId, chatId)) {
            // Tạo tin nhắn giả với caption làm text để xử lý
            const fakeMsg = {
              ...msg,
              text: caption,
              photo: undefined,
              caption: undefined
            };
            await handlePercentCommand(bot, fakeMsg);
          } else {
            bot.sendMessage(chatId, messages.operatorOnly);
          }
          return;
        }
      }

      if (!msg.caption || !msg.caption.trim()) {
        if (await tryHandleBdsdPhoto(bot, msg, cache)) return;
      }
    }
    
    // Xử lý khi người dùng reply một tin nhắn có ảnh
    if (msg.reply_to_message && msg.reply_to_message.photo && msg.text && msg.text === ('/c')) {
      if (await enforceSubscriptionGate(bot, chatId, userId, msg.text, msg)) return;
      await handleReplyImageBankInfo(bot, msg);
      return;
    }
    
    // Reply "1" / "3*12" / "1*x/y" vào ảnh bill (pic mode)
    const picReply = parsePicReplyAction(messageText);
    if (msg.reply_to_message && msg.reply_to_message.photo && picReply.ok) {
      if (await enforceSubscriptionGate(bot, chatId, userId, messageText.trim(), msg, { silent: true })) return;
      await handleBillImageReply(bot, msg);
      return;
    }

    // Reply "1" / "3*12" vào tin text hoặc caption (thông báo CK ngân hàng)
    const bankSmsParentBody = msg.reply_to_message && (msg.reply_to_message.text || msg.reply_to_message.caption);
    if (msg.reply_to_message && bankSmsParentBody && picReply.ok) {
      if (await enforceSubscriptionGate(bot, chatId, userId, messageText.trim(), msg)) return;
      await handleBankTransferReply(bot, msg);
      return;
    }
    
    if (msg.document && await tryHandleBdsdDocument(bot, msg, cache)) {
      return;
    }

    // Nếu không có văn bản/caption, không xử lý
    if (!msg.text && !msg.caption) {
      return;
    }

    if (isBdsdCommand(messageText)) {
      await handleBdsdCommand(bot, msg, cache);
      return;
    }

    if (await enforceSubscriptionGate(bot, chatId, userId, messageText, msg)) {
      return;
    }

    // Menu reply keyboard (chỉ DM — bấm nút thay lệnh)
    if (chatId > 0 && await handleReplyMenuAction(bot, msg)) {
      return;
    }
    
    // Xử lý các lệnh tiếng Trung
    if (messageText === '上课' || messageText === 'start' || messageText === 'Start'|| messageText === 'Bắt đầu') {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        await handleClearCommand(bot, msg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }
    
    if (messageText === '结束') {
      // Báo cáo phiên hiện tại trên Telegram (không mở web)
      await handleReportCommand(bot, chatId, firstName);
      return;
    }
    
    if (messageText.startsWith('设置费率')) {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        await handleRateCommand(bot, msg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }
    
    if (messageText.startsWith('设置汇率')) {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        await handleExchangeRateCommand(bot, msg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }
    
    if (messageText.startsWith('下发') || messageText.startsWith('%')) {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        await handlePercentCommand(bot, msg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }
    
    // Kiểm tra lệnh 价格 (chỉ khi nó là từ độc lập, không phải một phần của từ khác)
    if (messageText === '价格' || 
        messageText.startsWith('价格 ') || 
        messageText.startsWith('价格/') || 
        messageText.startsWith('价格:')) {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        // Chuyển đổi tin nhắn để sử dụng lệnh /d
        const modifiedMsg = { ...msg };
        if (messageText === '价格') {
          modifiedMsg.text = '/d';
        } else {
          modifiedMsg.text = '/d' + messageText.substring(2);
        }
        await handleDualRateCommand(bot, modifiedMsg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }

    // 出款 — alias /d2 (phí rút / tỷ giá xuất); thiếu y → 1
    if (messageText === '出款' ||
        messageText.startsWith('出款 ') ||
        messageText.startsWith('出款/') ||
        messageText.startsWith('出款:') ||
        messageText.startsWith('出款：')) {
      if (await isUserOperator(userId, chatId)) {
        let rest = messageText.slice(2);
        if (rest.startsWith(':') || rest.startsWith('：') || rest.startsWith('/')) {
          rest = rest.slice(1);
        }
        rest = rest.trim();
        const modifiedMsg = { ...msg, text: rest ? `/d2 ${rest}` : '/d2' };
        await handleDualRateCommand2(bot, modifiedMsg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }

    // 定时 — alias /cs
    if (messageText === '定时' ||
        messageText.startsWith('定时 ') ||
        messageText.startsWith('定时/') ||
        messageText.startsWith('定时:') ||
        messageText.startsWith('定时：')) {
      if (await isUserOperator(userId, chatId)) {
        let rest = messageText.slice(2);
        if (rest.startsWith(':') || rest.startsWith('：') || rest.startsWith('/')) {
          rest = rest.slice(1);
        }
        rest = rest.trim();
        const modifiedMsg = { ...msg, text: rest ? `/cs ${rest}` : '/cs' };
        await handleBroadcastCs(bot, modifiedMsg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }

    // /cm từ text hoặc caption
    const textOrCaption = (msg.text || msg.caption || '').trim();
    if (textOrCaption && isCmCommandSource(textOrCaption)) {
      if (await isUserOperator(userId, chatId)) {
        await handleBroadcastCm(bot, msg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }
    
    // Lệnh 撤销账单 (tương đương /skip)
    if (messageText.startsWith('撤回')) {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        // Chuyển đổi tin nhắn để sử dụng lệnh /skip
        const modifiedMsg = { ...msg };
        if (messageText === '撤回') {
          bot.sendMessage(chatId, messages.invalidCommand.replace('{format}', '撤回 [ID] 例如: 撤回 3 或 撤回 !2'));
          return;
        } else {
          modifiedMsg.text = '/skip' + messageText.substring(2);
        }
        await handleSkipCommand(bot, modifiedMsg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }
    
    // Lệnh quản lý operators
    if (messageText.startsWith('设置操作')) {
      if (await canManageGroupOperators(userId)) {
        // Chuyển đổi tin nhắn để sử dụng lệnh /op
        const modifiedMsg = { ...msg };
        const prefixLength = messageText.startsWith('设置操作') ? 4 : 5;
        // Đảm bảo luôn có một dấu cách sau /op
        modifiedMsg.text = '/op ' + messageText.substring(prefixLength).trim();
        await handleAddOperatorInGroupCommand(bot, modifiedMsg);
      } else {
        bot.sendMessage(chatId, messages.adminOnly);
      }
      return;
    }
    
    if (messageText.startsWith('删除操作')) {
      if (await canManageGroupOperators(userId)) {
        // Chuyển đổi tin nhắn để sử dụng lệnh /removeop
        const modifiedMsg = { ...msg };
        // Xác định độ dài prefix
        const prefixLength = messageText.startsWith('删除操作') ? 4 : 5;
        // Đảm bảo luôn có một dấu cách sau /removeop
        modifiedMsg.text = '/removeop ' + messageText.substring(prefixLength).trim();
        await handleRemoveOperatorInGroupCommand(bot, modifiedMsg);
      } else {
        bot.sendMessage(chatId, messages.adminOnly);
      }
      return;
    }
    
    // Xử lý các lệnh bắt đầu bằng "/"
    if (messageText.startsWith('/')) {
      if (messageText === '/start') {
        bot.sendMessage(chatId, "Chào mừng bạn đến với bot！");
        if (chatId > 0) {
          await sendMainReplyKeyboard(bot, chatId);
        }
        return;
      }
      
      if (messageText === '/help') {
        await handleHelpCommand(bot, chatId);
        return;
      }

      if (messageText === '/help3') {
        await handleHelp3Command(bot, chatId);
        return;
      }

      if (messageText === '/plan' || messageText === '/goi') {
        await handlePlanCommand(bot, msg);
        return;
      }

      if (messageText.startsWith('/subscribe')) {
        await handleSubscribeCommand(bot, msg);
        return;
      }

      if (messageText === '/mysub') {
        await handleMysubCommand(bot, msg);
        return;
      }

      if (messageText.startsWith('/setplan ')) {
        await handleSetplanCommand(bot, msg);
        return;
      }

      if (messageText.startsWith('/grantsub ')) {
        await handleGrantsubCommand(bot, msg);
        return;
      }
      
      if (messageText === '/off') {
        bot.sendMessage(chatId, messages.endOfWork);
        return;
      }
      
      // Các lệnh quản lý admin - chỉ owner
      if (messageText.startsWith('/ad ')) {
        await handleAddAdminCommand(bot, msg);
        return;
      }
      
      if (messageText.startsWith('/removead ')) {
        await handleRemoveAdminCommand(bot, msg);
        return;
      }
      
      if (messageText === '/admins') {
        await handleListAdminsCommand(bot, msg);
        return;
      }
      
      // Lệnh liệt kê danh sách nhóm
      if (messageText === '/listgroups') {
        await handleListGroupsCommand(bot, msg);
        return;
      }
      
      if (messageText === '/groups') {
        await handleGroupsCommand(bot, msg);
        return;
      }
      
      if (messageText === '/messagelogs') {
        await handleMessageLogsCommand(bot, msg);
        return;
      }
      
      // Lệnh QR code
      if (messageText === '/qr on') {
        await handleQROnCommand(bot, msg);
        return;
      }
      
      if (messageText === '/qr off') {
        await handleQROffCommand(bot, msg);
        return;
      }
      
      // Lệnh xử lý ảnh bill
      if (messageText.startsWith('/pic ')) {
        await handlePicCommand(bot, msg);
        return;
      }

      // Các lệnh quản lý operator - admin và owner
      if (messageText.startsWith('/op ')) {
        await handleAddOperatorInGroupCommand(bot, msg);
        return;
      }
      
      if (messageText.startsWith('/removeop ')) {
        await handleRemoveOperatorInGroupCommand(bot, msg);
        return;
      }
      
      if (messageText === '/ops') {
        await handleListOperatorsCommand(bot, msg);
        return;
      }
      
      if (messageText.startsWith('/m ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleCurrencyUnitCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      // Lệnh chuyển đổi tiền tệ - tất cả user
      if (messageText.startsWith('/t ')) {
        await handleCalculateUsdtCommand(bot, msg);
        return;
      }
      
      if (messageText.startsWith('/v ')) {
        await handleCalculateVndCommand(bot, msg);
        return;
      }

      if (messageText === '/a1' || messageText.startsWith('/a1 ')) {
        if (await isUserOperator(userId, chatId)) {
          await handleSetA1RatioCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }

      if (messageText === '/a2' || messageText.startsWith('/a2 ')) {
        if (await isUserOperator(userId, chatId)) {
          await handleSetA2VarCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }

      if (messageText.startsWith('/a ')) {
        await handleCalculateACommand(bot, msg);
        return;
      }
      
      if (messageText.startsWith('/format')) {
        await handleFormatCommand(bot, msg);
        return;
      }
      
      if (messageText === '/nid' || messageText.startsWith('/nid ') || messageText.startsWith('/nid@')) {
        await handleSetLedgerIdCommand(bot, msg);
        return;
      }

      if (messageText.startsWith('/skip ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleSkipCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      if (messageText.startsWith('/d ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleDualRateCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      if (isFeeCommand(messageText)) {
        await handlePerDepositFeeCommand(bot, msg);
        return;
      }

      if (isAutoCommand(messageText)) {
        await handleAutoCommand(bot, msg);
        return;
      }

      if (isProfitCommand(messageText)) {
        await handleProfitCommand(bot, msg);
        return;
      }

      if (messageText.startsWith('/d2 ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleDualRateCommand2(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }

      const slashFirst = messageText.trim().split(/\s+/)[0].split('@')[0];

      if (slashFirst === '/glist') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastGlist(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/cmlist') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastCmlist(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/send') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastSend(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/g') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastG(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/dm') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastDm(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/dg') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastDg(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/cs') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastCs(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/cslist') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastCslist(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }
      if (slashFirst === '/ds') {
        if (await isUserOperator(userId, chatId)) await handleBroadcastDs(bot, msg);
        else bot.sendMessage(chatId, messages.operatorOnly);
        return;
      }

      // Giá P2P USDT/VND cột mua mức 100tr, bỏ qua thương nhân đầu
      if (slashFirst === '/z0') {
        await handleZ0Command(bot, msg);
        return;
      }
      if (slashFirst === '/z1') {
        await handleZ1Command(bot, msg);
        return;
      }
      if (slashFirst === '/z2') {
        await handleZ2Command(bot, msg);
        return;
      }

      
      if (messageText.startsWith('/x ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleHideCardCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      if (messageText.startsWith('/sx ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleShowCardCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      if (messageText === '/hiddenCards') {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleListHiddenCardsCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      if (messageText.startsWith('/delete')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleDeleteCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      // Lệnh quản lý inline buttons
      if (messageText.startsWith('/inline ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleAddInlineCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      if (messageText.startsWith('/removeinline ')) {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleRemoveInlineCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      if (messageText === '/buttons') {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await displayInlineButtons(bot, chatId);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }
      
      // Lệnh thiết lập địa chỉ USDT - chỉ admin và owner
      if (messageText.startsWith('/usdt ')) {
        if (await isUserAdmin(userId)) {
          await handleSetUsdtAddressCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.adminOnly);
        }
        return;
      }

      if (messageText.startsWith('/usdt2 ')) {
        await handleSetSubscriptionUsdtAddressCommand(bot, msg);
        return;
      }
      
      if (messageText === '/u') {
        await handleGetUsdtAddressCommand(bot, msg);
        return;
      }
      
      if (messageText === '/users') {
        await handleListUsersCommand(bot, msg);
        return;
      }
      
      // Lệnh repeat - lặp lại text
      if (messageText.startsWith('/repeat ')) {
        const textToRepeat = messageText.substring(8).trim(); // Lấy text sau "/repeat "
        if (textToRepeat) {
          bot.sendMessage(chatId, textToRepeat);
        } else {
          bot.sendMessage(chatId, "Vui lòng nhập text cần lặp lại. Ví dụ: /repeat Hello World");
        }
        return;
      }
      
      // /report h [chatId] — lịch sử Excel; /report [chatId] — web dashboard; /report1 alias
      if (
        messageText === '/report h' ||
        messageText.startsWith('/report h ') ||
        messageText === '/report1 h' ||
        messageText.startsWith('/report1 h ')
      ) {
        const parts = messageText.trim().split(/\s+/);
        const idArg = parts.length >= 3 ? normalizeReportChatIdArg(parts[2]) : null;
        await handleReportHCommand(bot, msg, idArg ? { reportChatId: idArg } : {});
        return;
      }

      if (
        messageText === '/report' ||
        messageText === '/report1' ||
        messageText.startsWith('/report ') ||
        messageText.startsWith('/report1 ')
      ) {
        const parts = messageText.trim().split(/\s+/);
        const idArg = parts.length >= 2 ? normalizeReportChatIdArg(parts[1]) : null;
        await handleReportWebCommand(bot, msg, idArg ? { reportChatId: idArg } : {});
        return;
      }
      
      // Lệnh thiết lập owner - chỉ owner
      if (messageText.startsWith('/setowner')) {
        if (await isUserOwner(userId)) {
          await handleSetOwnerCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.adminOnly);
        }
        return;
      }
      
      // Lệnh xóa operator - chỉ owner bảo trì
      if (messageText.startsWith('/remove ')) {
        if (await isUserOwner(userId)) {
          await handleRemoveCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.adminOnly);
        }
        return;
      }
      
      // Lệnh migrate data - chỉ owner bảo trì
      if (messageText === '/migrate') {
        if (await isUserOwner(userId)) {
          await handleMigrateDataCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.adminOnly);
        }
        return;
      }

      // Thêm xử lý cho lệnh /onbut và /offbut
      if (messageText === '/onbut') {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleEnableButtonsCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }

      if (messageText === '/offbut') {
        // Kiểm tra quyền Operator
        if (await isUserOperator(userId, chatId)) {
          await handleDisableButtonsCommand(bot, msg);
        } else {
          bot.sendMessage(chatId, messages.operatorOnly);
        }
        return;
      }

      if (messageText === '/st') {
        await handleStartCommand(bot, chatId);
        return;
      }

      // Xử lý lệnh /chat
      if (messageText.startsWith('/chat')) {
        await handleChatWithButtons2Command(bot, msg);
        return;
      }
    }
    
    // Xử lý lệnh /inline2
    if (messageText.startsWith('/inline2 ')) {
      await handleAddInline2Command(bot, msg);
      return;
    }
    // Xử lý lệnh /removeinline2
    if (messageText.startsWith('/removeinline2 ')) {
      await handleRemoveInline2Command(bot, msg);
      return;
    }
    // Xử lý lệnh /buttons2
    if (messageText === '/buttons2') {
      await handleButtons2Command(bot, msg);
      return;
    }
    
    // Xử lý tin nhắn + và -
    if (messageText.startsWith('+')) {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        await handlePlusCommand(bot, msg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }
    
    if (messageText.startsWith('-')) {
      // Kiểm tra quyền Operator
      if (await isUserOperator(userId, chatId)) {
        await handleMinusCommand(bot, msg);
      } else {
        bot.sendMessage(chatId, messages.operatorOnly);
      }
      return;
    }

    
    // Xử lý biểu thức toán học (số hoặc biến /a2 toàn bot)
    if (isMathExpression(messageText) && !isSingleNumber(messageText)) {
      const identifiers = extractMathIdentifiers(messageText);
      if (identifiers.length > 0) {
        const vars = await getAVars();
        const unknown = identifiers.filter((name) => vars[name] === undefined);
        if (unknown.length === 0) {
          await handleMathExpression(bot, chatId, messageText, firstName);
          return;
        }
      } else {
        await handleMathExpression(bot, chatId, messageText, firstName);
        return;
      }
    }
    
    
    // Alias cho lệnh admin/operator tiếng Trung
    if (messageText.startsWith('添加管理员')) {
      // Chuyển thành /ad
      const modifiedMsg = { ...msg };
      const prefixLength = messageText.startsWith('添加管理员') ? 5 : 6;
      
      // Đảm bảo luôn có một dấu cách sau /ad
      modifiedMsg.text = '/ad ' + messageText.substring(prefixLength).trim();
      await handleAddAdminCommand(bot, modifiedMsg);
      return;
    }
    if (messageText.startsWith('删除管理员')) {
      // Chuyển thành /removead
      const modifiedMsg = { ...msg };
      const prefixLength = messageText.startsWith('删除管理员') ? 5 : 6;
      // Đảm bảo luôn có một dấu cách sau /removead
      modifiedMsg.text = '/removead ' + messageText.substring(prefixLength).trim();
      await handleRemoveAdminCommand(bot, modifiedMsg);
      return;
    }
    if (messageText === '操作人') {
      // Chuyển thành /ops
      const modifiedMsg = { ...msg, text: '/ops' };
      await handleListOperatorsCommand(bot, modifiedMsg);
      return;
    }
    
    // Kiểm tra tin nhắn chuyển khoản và tạo QR code tự động
    if (isTransferMessage(messageText)) {
      await handleAutoQRGeneration(bot, msg);
      return;
    }
  } catch (error) {
    console.error('Error in handleMessage:', error);
  }
};

/**
 * Reply "1" / "2" / "3" vào tin text (hoặc caption) thông báo CK — giống flow pic bill: reply vào tin được reply, xóa tin lệnh.
 */
const handleBankTransferReply = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const repliedMsg = msg.reply_to_message;
    const repliedBody = (repliedMsg.text || repliedMsg.caption || '').trim();
    const picReply = parsePicReplyAction(msg.text);
    if (!picReply.ok) return;

    if (!(await isUserOperator(userId, chatId))) {
      bot.sendMessage(chatId, messages.operatorOnly);
      return;
    }

    // Tin đã tự ghi sổ: không ghi thêm lần nữa
    if (picReply.digit !== '2' && (await isAlreadyAutoBooked(msg))) {
      bot.sendMessage(chatId, 'Giao dịch này đã được tự ghi sổ. Muốn ghi lại thì /skip giao dịch đó trước.');
      return;
    }

    const bankInfo = parseBankTransferMessage(repliedBody);
    if (!bankInfo) {
      bot.sendMessage(chatId, '❌ Không đọc được số tiền từ tin nhắn này.', {
        reply_to_message_id: repliedMsg.message_id
      });
      return;
    }

    const threadId = repliedMsg.message_id;
    const fakeMsg = {
      ...msg,
      text: buildPicCommandText(picReply.digit, bankInfo.amount, picReply.rateSuffix),
      reply_to_message: undefined,
      replyToMessageId: threadId
    };

    if (picReply.digit === '1') {
      await handlePlusCommand(bot, fakeMsg);
    } else if (picReply.digit === '2') {
      await handlePercentCommand(bot, fakeMsg);
    } else {
      await handleMinusCommand(bot, fakeMsg);
    }

    bot.deleteMessage(chatId, msg.message_id).catch(() => {});
  } catch (error) {
    console.error('Error in handleBankTransferReply:', error);
    const rid = msg.reply_to_message && msg.reply_to_message.message_id;
    bot.sendMessage(msg.chat.id, '❌ Lỗi xử lý tin nhắn ngân hàng.', rid ? { reply_to_message_id: rid } : {}).catch(() => {});
  }
};

// Hàm kiểm tra và đăng ký người dùng mới + phát hiện đổi tên/username theo userId
const checkAndRegisterUser = async (userId, username, firstName, lastName, bot, chatId) => {
  try {
    let user = await User.findOne({ userId: userId.toString() });
    
    if (!user) {
      // Kiểm tra xem đã có owner chưa
      const ownerExists = await User.findOne({ isOwner: true });
      
      // Nếu chưa có owner, user đầu tiên sẽ là owner và admin
      const isFirstUser = !ownerExists;
      
      user = new User({
        userId: userId.toString(),
        username,
        firstName,
        lastName,
        isOwner: isFirstUser,
        isAdmin: isFirstUser,
        groupPermissions: []
      });
      
      await user.save();
      
      if (isFirstUser) {
        console.log(`User ${username} (ID: ${userId}) is now the bot owner and admin`);
      }
    }
    
    // Nếu đã tồn tại, kiểm tra thay đổi tên/username
    if (user) {
      const oldUsername = user.username || '';
      const oldFirst = user.firstName || '';
      const oldLast = user.lastName || '';
      const hasUsernameChanged = (username || '') !== oldUsername;
      const hasFirstChanged = (firstName || '') !== oldFirst;
      const hasLastChanged = (lastName || '') !== oldLast;
      
      if (hasUsernameChanged || hasLastChanged || hasFirstChanged) {
        user.username = username;
        user.firstName = firstName;
        user.lastName = lastName;
        await user.save();
        
        // Thông báo trong nhóm (nếu có chatId & bot)
        if (bot && chatId && chatId < 0) {
          const oldName = `${oldFirst} ${oldLast}`.trim() || '(Không tên)';
          const newName = `${firstName || ''} ${lastName || ''}`.trim() || '(Không tên)';
          const oldU = oldUsername ? `@${oldUsername}` : '(không username)';
          const newU = username ? `@${username}` : '(không username)';
          
          let notice = `🔄 *Người dùng đã thay đổi tên*: `;
          notice += `\`${userId}\`\n`;
          
          if (hasFirstChanged || hasLastChanged) {
            notice += `📝 *Tên:*\n`;
            notice += `\`${oldName}\`=>`;
            notice += `\`${newName}\`\n`;
          }
          
          if (hasUsernameChanged) {
            notice += `🏷️ *Username:*\n`;
            notice += `\`${oldU}\`=>`;
            notice += `\`${newU}\``;
          }
          
          try {
            await bot.sendMessage(chatId, notice, { parse_mode: 'Markdown' });
          } catch (_) {
            // ignore send errors
          }
        }
      }

      // Giới thiệu gói subscription lần đầu nhắn bot (chỉ DM, bỏ qua Owner/Admin)
      if (
        bot &&
        chatId > 0 &&
        !user.subscriptionIntroSent &&
        !user.isOwner &&
        !user.isAdmin
      ) {
        try {
          await sendSubscriptionIntro(bot, chatId);
          user.subscriptionIntroSent = true;
          await user.save();
        } catch (introErr) {
          console.warn('Could not send subscription intro:', introErr.message);
        }
      }
    }
    
    return user;
  } catch (error) {
    console.error('Error in checkAndRegisterUser:', error);
    return null;
  }
};

// Hàm gửi tin nhắn chào mừng
const sendWelcomeMessage = async (bot, chatId, member) => {
  const welcomeName = member.first_name;
  const welcomeMessage = messages.welcome.replace('{name}', welcomeName);
  bot.sendMessage(chatId, welcomeMessage);
};

// Hàm tự động tạo QR code khi nhận tin nhắn chuyển khoản
const handleAutoQRGeneration = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const messageText = msg.text;
    
    // Kiểm tra xem group có bật QR không
    const group = await Group.findOne({ chatId: chatId.toString() });
    if (!group || !group.qrEnabled) {
      return; // Không làm gì nếu QR không được bật
    }
    
    // Parse thông tin chuyển khoản
    const transferInfo = parseTransferInfo(messageText);
    if (!transferInfo) {
      return; // Không parse được thông tin
    }
    
    // Tạo thông tin QR code rồi tự tải PNG (VietQR trả SVG, Telegram không fetch được URL)
    const qrResponse = generateQRResponse(transferInfo);
    const photo = await fetchVietQRImage(qrResponse.photo);
    const photoOptions = { reply_to_message_id: msg.message_id };
    if (qrResponse.caption) photoOptions.caption = qrResponse.caption;

    await bot.sendPhoto(chatId, photo, photoOptions, {
      filename: 'vietqr.png',
      contentType: 'image/png'
    });
    
    console.log(`QR code generated for transfer: ${transferInfo.accountNumber} - ${transferInfo.bankName} - ${transferInfo.amount}`);
    
  } catch (error) {
    console.error('Error in handleAutoQRGeneration:', error);
    bot.sendMessage(msg.chat.id, '❌ Không tạo được QR. Thử gửi lại tin chuyển khoản.', {
      reply_to_message_id: msg.message_id
    }).catch(() => {});
  }
};



/**
 * Xử lý reply "1" hoặc "2" vào ảnh bill
 */
const handleBillImageReply = async (bot, msg) => {
  try {
    const chatId = msg.chat.id;
    const userId = msg.from.id;
    const picReply = parsePicReplyAction(msg.text);
    if (!picReply.ok) return;
    
    // Kiểm tra quyền Operator
    if (!(await isUserOperator(userId, chatId))) {
      bot.sendMessage(chatId, messages.operatorOnly);
      return;
    }
    
    // Kiểm tra xem chế độ pic có bật không
    if (!(await isPicModeEnabled(chatId))) {
      bot.sendMessage(chatId, "");
      return;
    }
    
    // Kiểm tra tin nhắn được reply có ảnh không
    const repliedMsg = msg.reply_to_message;
    if (!repliedMsg || !repliedMsg.photo) {
      bot.sendMessage(chatId, "❌ Vui lòng reply \"1\", \"2\" hoặc \"3\" (vd 1*12) vào tin nhắn có ảnh!");
      return;
    }
    
    const { listPicAlbumPhotos, claimAlbumPicPhoto, releaseAlbumPicPhoto } = require('../utils/broadcastAlbum');
    const albumPhotos = await listPicAlbumPhotos(repliedMsg);
    if (!albumPhotos.length) {
      bot.sendMessage(chatId, '❌ Không thể tải ảnh!');
      return;
    }
    const albumKey = repliedMsg.media_group_id
      ? [chatId, repliedMsg.media_group_id, userId, picReply.digit, picReply.rateSuffix || ''].join(':')
      : '';

    await runWithChatAction(bot, chatId, async () => {
      let booked = 0;
      let skippedDup = 0;
      for (const item of albumPhotos) {
        const claimKey = albumKey ? `${albumKey}:${item.messageId}` : '';
        if (claimKey && !claimAlbumPicPhoto(claimKey)) {
          skippedDup += 1;
          continue;
        }
        let keepClaim = false;
        try {
          const fileLink = await getDownloadLink(item.fileId, process.env.TELEGRAM_BOT_TOKEN);
          if (!fileLink) continue;
          const imageResponse = await axios.get(fileLink, { responseType: 'arraybuffer' });
          const billInfo = await extractAmountFromBill(Buffer.from(imageResponse.data));
          if (!billInfo || !billInfo.amount) continue;
          keepClaim = true;

          const fakeMsg = {
            ...msg,
            text: buildPicCommandText(picReply.digit, billInfo.amount, picReply.rateSuffix),
            reply_to_message: undefined,
            replyToMessageId: item.messageId
          };

          if (picReply.digit === '1') {
            await handlePlusCommand(bot, fakeMsg);
          } else if (picReply.digit === '2') {
            await handlePercentCommand(bot, fakeMsg);
          } else {
            await handleMinusCommand(bot, fakeMsg);
          }
          booked += 1;
        } catch (itemError) {
          keepClaim = false;
          console.error('Pic album item failed:', item.messageId, itemError.message);
        } finally {
          if (claimKey && !keepClaim) releaseAlbumPicPhoto(claimKey);
        }
      }
      if (!booked && !skippedDup) {
        bot.sendMessage(
          chatId,
          '❌ Không thể trích xuất số tiền từ ảnh! Vui lòng thử lại hoặc nhập thủ công.'
        );
      }
    });

    bot.deleteMessage(chatId, msg.message_id).catch(() => {});
    
  } catch (error) {
    console.error('Error in handleBillImageReply:', error);
    bot.sendMessage(chatId, "❌ Lỗi khi xử lý ảnh bill!");
  }
};

module.exports = {
  handleMessage,
  handleBillImageReply
}; 