const { App } = require('@slack/bolt');
const { stmts } = require('./db');
const { parseSlackMessage } = require('./date-parser');

let slackApp = null;
let connected = false;
let notifyFn = null;

async function startSlackBot(config, onNewItem) {
  if (!config.botToken || !config.appToken) {
    console.log('[Slack] 토큰 미설정 — 슬랙 연동 비활성');
    return false;
  }

  await stopSlackBot();
  notifyFn = onNewItem;

  try {
    slackApp = new App({
      token: config.botToken,
      appToken: config.appToken,
      socketMode: true,
      logLevel: 'error',
    });

    // ── Message Shortcut: 봇이 채널에 없어도 동작 ──
    // 슬랙에서 메시지 → ... → "Quest 등록" 클릭하면 발동
    slackApp.shortcut('register_quest', async ({ shortcut, ack }) => {
      await ack();

      const msg = shortcut.message;
      const channelId = shortcut.channel.id;
      const messageTs = msg.ts;
      const rawText = msg.text || '';

      // 이미 등록된 메시지인지 확인
      const existing = stmts.getBySlackMsg.get(messageTs, channelId);
      if (existing) {
        console.log('[Slack] 이미 등록된 메시지 — 건너뜀');
        return;
      }

      // 메시지 파싱
      const parsed = parseSlackMessage(rawText);

      // DB에 등록
      const info = stmts.insert.run({
        slack_msg_ts: messageTs,
        slack_channel: channelId,
        slack_permalink: null,
        raw_text: rawText,
        suggested_date: parsed.suggested_date,
        confirmed_date: parsed.suggested_date,
        status: parsed.suggested_date ? 'registered' : 'pending',
        title: parsed.title || rawText.substring(0, 50),
        priority: parsed.priority || 'normal',
        tags: '[]',
      });

      const item = stmts.getById.get(info.lastInsertRowid);
      console.log(`[Slack] 새 일정 등록: "${parsed.title}" (${parsed.suggested_date || '날짜 미정'})`);

      // 콜백 (Windows 알림 등)
      if (notifyFn) notifyFn(item);
    });

    await slackApp.start();
    connected = true;
    console.log('[Slack] 연동 활성화 — Message Shortcut 대기 중');
    return true;
  } catch (err) {
    console.error('[Slack] 연동 실패:', err.message);
    connected = false;
    slackApp = null;
    return false;
  }
}

async function stopSlackBot() {
  if (slackApp) {
    try { await slackApp.stop(); } catch (_) {}
    slackApp = null;
    connected = false;
    console.log('[Slack] 연동 해제됨');
  }
}

function isConnected() {
  return connected;
}

module.exports = { startSlackBot, stopSlackBot, isConnected };
