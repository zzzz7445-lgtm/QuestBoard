const express = require('express');
const path = require('path');
const cron = require('node-cron');
const notifier = require('node-notifier');

const app = express();
const PORT = 3456;

// --- DB & helpers ---
const { db, stmts, noteStmts, holidayStmts, routineStmts } = require('./deadline/db');
const { seedHolidays } = require('./deadline/holidays-kr');
seedHolidays(holidayStmts);
const { parseKoreanDate, parseSlackMessage } = require('./deadline/date-parser');
const config = require('./deadline/config');
const { parseWithGpt, parseWithGemini } = require('./deadline/ai-parser');

// JSON body parser
app.use(express.json());

// --- API Routes ---

app.get('/api/items', (req, res) => {
  const { status } = req.query;
  res.json(status ? stmts.getByStatus.all(status) : stmts.getAll.all());
});

app.get('/api/stats', (_req, res) => {
  res.json(stmts.stats.get());
});

app.post('/api/items', (req, res) => {
  const { raw_text, suggested_date, confirmed_date, status, title, priority, tags } = req.body;
  if (!raw_text) return res.status(400).json({ error: 'raw_text required' });
  const info = stmts.insert.run({
    slack_msg_ts: null, slack_channel: null, slack_permalink: null,
    raw_text,
    suggested_date: suggested_date || null,
    confirmed_date: confirmed_date || null,
    status: status || null,
    title: title || raw_text.substring(0, 50),
    priority: priority || 'normal',
    tags: tags ? JSON.stringify(tags) : '[]',
  });
  res.json(stmts.getById.get(info.lastInsertRowid));
});

app.patch('/api/items/:id', (req, res) => {
  const existing = stmts.getById.get(+req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const { confirmed_date, status, title, note, priority, tags, notified_d2, notified_d1 } = req.body;
  stmts.update.run({
    id: +req.params.id,
    confirmed_date: confirmed_date !== undefined ? confirmed_date : null,
    status: status || null,
    title: title || null,
    note: note !== undefined ? note : null,
    priority: priority || null,
    tags: tags !== undefined ? JSON.stringify(tags) : null,
    notified_d2: notified_d2 !== undefined ? notified_d2 : null,
    notified_d1: notified_d1 !== undefined ? notified_d1 : null,
  });
  res.json(stmts.getById.get(+req.params.id));
});

app.delete('/api/items/:id', (req, res) => {
  const existing = stmts.getById.get(+req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  stmts.dismiss.run(+req.params.id);
  res.json({ ok: true });
});

app.put('/api/items/:id/raw', (req, res) => {
  const { raw_text } = req.body;
  if (!raw_text) return res.status(400).json({ error: 'raw_text required' });
  db.prepare('UPDATE items SET raw_text = ?, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?').run(raw_text, +req.params.id);
  res.json(stmts.getById.get(+req.params.id));
});

app.post('/api/parse-date', (req, res) => {
  const { text } = req.body;
  res.json(parseKoreanDate(text || ''));
});

app.post('/api/parse-slack', async (req, res) => {
  const { text } = req.body;
  if (!text) return res.status(400).json({ error: 'text required' });

  const cfg = config.load();
  const provider = cfg.ai.provider;

  // AI 파싱 시도
  if (provider === 'gpt' && cfg.ai.gptKey) {
    try {
      const result = await parseWithGpt(text, cfg.ai.gptKey);
      if (result) return res.json({ ...result, cleaned_text: text, provider: 'gpt' });
    } catch (e) { console.error('[AI/GPT]', e.message); }
  }
  if (provider === 'gemini' && cfg.ai.geminiKey) {
    try {
      const result = await parseWithGemini(text, cfg.ai.geminiKey);
      if (result) return res.json({ ...result, cleaned_text: text, provider: 'gemini' });
    } catch (e) { console.error('[AI/Gemini]', e.message); }
  }

  // 폴백: 정규식 파서
  res.json({ ...parseSlackMessage(text), provider: 'regex' });
});

// --- Quick Add (단축키용) ---
app.post('/api/quick-add', (req, res) => {
  const { text } = req.body;
  if (!text || !text.trim()) return res.status(400).json({ error: 'text required' });

  // 즉시 등록 (AI 요약 전 임시 제목)
  const cfg = config.load();
  const useAI = (cfg.ai.provider === 'gpt' && cfg.ai.gptKey) || (cfg.ai.provider === 'gemini' && cfg.ai.geminiKey);
  const tempTitle = useAI ? 'AI 요약 중...' : parseSlackMessage(text.trim()).title || text.trim().substring(0, 50);
  const info = stmts.insert.run({
    slack_msg_ts: null, slack_channel: null, slack_permalink: null,
    raw_text: text.trim(),
    suggested_date: null,
    confirmed_date: null,
    status: 'pending',
    title: tempTitle,
    priority: 'normal',
    tags: '[]',
  });
  const item = stmts.getById.get(info.lastInsertRowid);
  notifyPending(item);
  res.json(item);

  // 백그라운드로 AI 파싱 → 제목 업데이트
  if (useAI) {
    (async () => {
      let aiResult = null;
      try {
        if (cfg.ai.provider === 'gpt' && cfg.ai.gptKey)
          aiResult = await parseWithGpt(text.trim(), cfg.ai.gptKey);
        if (!aiResult && cfg.ai.provider === 'gemini' && cfg.ai.geminiKey)
          aiResult = await parseWithGemini(text.trim(), cfg.ai.geminiKey);
      } catch (_) {}
      // AI 실패 시 정규식 폴백
      if (!aiResult) aiResult = parseSlackMessage(text.trim());
      stmts.update.run({
        id: item.id,
        title: aiResult.title || text.trim().substring(0, 50),
        confirmed_date: aiResult.suggested_date || null,
        status: null,
        note: null,
        priority: aiResult.priority || null,
        tags: null,
        notified_d2: null,
        notified_d1: null,
      });
    })();
  }
});

// --- Notes ---
app.get('/api/notes', (_req, res) => {
  res.json(noteStmts.getAll.all());
});
app.post('/api/notes', (req, res) => {
  const { content, color } = req.body;
  if (!content) return res.status(400).json({ error: 'content required' });
  const info = noteStmts.insert.run({ content, color: color || 'y' });
  res.json(noteStmts.getById.get(info.lastInsertRowid));
});
app.patch('/api/notes/:id', (req, res) => {
  const { content, color } = req.body;
  noteStmts.update.run({ id: +req.params.id, content: content || null, color: color || null });
  res.json(noteStmts.getById.get(+req.params.id));
});
app.delete('/api/notes/:id', (req, res) => {
  noteStmts.delete.run(+req.params.id);
  res.json({ ok: true });
});
app.put('/api/notes/reorder', (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids)) return res.status(400).json({ error: 'ids required' });
  ids.forEach((id, i) => noteStmts.updateOrder.run({ id: +id, sort_order: i }));
  res.json({ ok: true });
});

// --- AI Config ---
app.get('/api/ai/status', (_req, res) => {
  const cfg = config.load();
  res.json({
    provider: cfg.ai.provider,
    hasGpt: !!cfg.ai.gptKey,
    hasGemini: !!cfg.ai.geminiKey,
  });
});

app.put('/api/ai/config', (req, res) => {
  const { provider, gptKey, geminiKey } = req.body;
  const cfg = config.load();
  cfg.ai.provider = provider || 'none';
  if (gptKey !== undefined) cfg.ai.gptKey = gptKey;
  if (geminiKey !== undefined) cfg.ai.geminiKey = geminiKey;
  config.save(cfg);
  res.json({ provider: cfg.ai.provider, hasGpt: !!cfg.ai.gptKey, hasGemini: !!cfg.ai.geminiKey });
});

app.post('/api/ai/test', async (req, res) => {
  const cfg = config.load();
  const testText = '4월 10일까지 QA 리뷰 부탁드립니다';
  try {
    let result;
    if (cfg.ai.provider === 'gpt' && cfg.ai.gptKey) {
      result = await parseWithGpt(testText, cfg.ai.gptKey);
    } else if (cfg.ai.provider === 'gemini' && cfg.ai.geminiKey) {
      result = await parseWithGemini(testText, cfg.ai.geminiKey);
    } else {
      return res.json({ ok: false, error: 'AI 미설정' });
    }
    res.json({ ok: !!result, result });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

// --- Holidays ---
app.get('/api/holidays', (req, res) => {
  const { month } = req.query;
  res.json(month ? holidayStmts.getByMonth.all({ month }) : holidayStmts.getAll.all());
});
app.post('/api/holidays', (req, res) => {
  const { date, name } = req.body;
  if (!date) return res.status(400).json({ error: 'date required' });
  holidayStmts.insert.run({ date, name: name || '휴일', custom: 1 });
  res.json({ ok: true });
});
app.delete('/api/holidays/:date', (req, res) => {
  holidayStmts.delete.run(req.params.date);
  res.json({ ok: true });
});

// --- Hotkey ---
app.get('/api/hotkey', (_req, res) => {
  const cfg = config.load();
  res.json(cfg.hotkey);
});
app.put('/api/hotkey', (req, res) => {
  const { mod, key } = req.body;
  const cfg = config.load();
  if (mod) cfg.hotkey.mod = mod;
  if (key) cfg.hotkey.key = key.toUpperCase();
  config.save(cfg);
  res.json(cfg.hotkey);
});

// --- Font ---
app.get('/api/font', (_req, res) => {
  const cfg = config.load();
  res.json({ font: cfg.font || 'Jua', cardStyle: cfg.cardStyle || 'A' });
});
app.put('/api/font', (req, res) => {
  const { font, cardStyle } = req.body;
  const cfg = config.load();
  if (font) cfg.font = font;
  if (cardStyle) cfg.cardStyle = cardStyle;
  config.save(cfg);
  res.json({ font: cfg.font, cardStyle: cfg.cardStyle });
});

// --- Routines ---
app.get('/api/routines', (_req, res) => res.json(routineStmts.getAll.all()));
app.post('/api/routines', (req, res) => {
  const { title, repeat_type, repeat_value, priority } = req.body;
  if (!title) return res.status(400).json({ error: 'title required' });
  const info = routineStmts.insert.run({
    title, repeat_type: repeat_type || 'weekly',
    repeat_value: JSON.stringify(repeat_value || []), priority: priority || 'normal'
  });
  res.json(routineStmts.getById.get(info.lastInsertRowid));
});
app.patch('/api/routines/:id', (req, res) => {
  const { title, repeat_type, repeat_value, priority } = req.body;
  routineStmts.update.run({
    id: +req.params.id, title: title||null,
    repeat_type: repeat_type||null,
    repeat_value: repeat_value ? JSON.stringify(repeat_value) : null,
    priority: priority||null
  });
  res.json(routineStmts.getById.get(+req.params.id));
});
app.delete('/api/routines/:id', (req, res) => {
  routineStmts.delete.run(+req.params.id);
  res.json({ ok: true });
});

// 루틴 자동 생성: 오늘 해당하는 루틴이 아직 등록 안 됐으면 생성
function generateRoutines() {
  const today = new Date();
  const dayOfWeek = today.getDay(); // 0=일 ~ 6=토
  const dayOfMonth = today.getDate();
  const todayStr = today.toISOString().split('T')[0];
  const routines = routineStmts.getAll.all();

  for (const r of routines) {
    let shouldCreate = false;
    const vals = JSON.parse(r.repeat_value || '[]');

    if (r.repeat_type === 'daily') shouldCreate = true;
    else if (r.repeat_type === 'weekly') shouldCreate = vals.includes(dayOfWeek);
    else if (r.repeat_type === 'monthly') shouldCreate = vals.includes(dayOfMonth);
    else if (r.repeat_type === 'weekday') shouldCreate = dayOfWeek >= 1 && dayOfWeek <= 5;

    if (!shouldCreate) continue;

    // 이미 오늘 생성됐는지 확인
    const existing = db.prepare("SELECT id FROM items WHERE title=? AND confirmed_date=? AND status!='dismissed'").get(r.title, todayStr);
    if (existing) continue;

    stmts.insert.run({
      slack_msg_ts: null, slack_channel: null, slack_permalink: null,
      raw_text: '[루틴] ' + r.title,
      suggested_date: todayStr, confirmed_date: todayStr,
      status: 'registered', title: r.title,
      priority: r.priority || 'normal', tags: '[]'
    });
  }
}

// Static files
app.use(express.static(path.join(__dirname)));

// --- Windows Notifications ---

function openApp(hash) {
  try {
    const url = 'http://localhost:3456' + (hash ? '?action=' + hash : '');
    require('child_process').exec('start "" "' + url + '"');
  } catch (_) {}
}

function notify(title, body, hash) {
  const n = notifier.notify({
    title,
    message: body,
    sound: true,
    wait: true,
    appID: "Quest Board",
  });
  n.on('click', () => openApp(hash || ''));
}

function notifyPending(item) {
  notify('Quest 대기 등록', `${item.title}\n검토 후 등록해주세요`, 'pending');
}

function runDailyNotifications() {
  console.log('[Scheduler] 알림 체크 실행');

  const d2Items = stmts.needsD2.all();
  for (const item of d2Items) {
    notify('D-2 마감 임박', `${item.title || '(제목 없음)'}\n마감: ${item.confirmed_date}`, 'upcoming');
    stmts.update.run({ id: item.id, confirmed_date: null, status: null, title: null, note: null, priority: null, tags: null, notified_d2: 1, notified_d1: null });
  }

  const d1Items = stmts.needsD1.all();
  for (const item of d1Items) {
    notify('D-1 내일 마감!', `${item.title || '(제목 없음)'}\n마감: ${item.confirmed_date}`, 'upcoming');
    stmts.update.run({ id: item.id, confirmed_date: null, status: null, title: null, note: null, priority: null, tags: null, notified_d2: null, notified_d1: 1 });
  }

  const upcoming = stmts.upcomingWeek.all();
  const overdue = stmts.overdue.all();
  if (upcoming.length > 0 || overdue.length > 0) {
    const lines = [];
    if (overdue.length > 0) lines.push(`지연: ${overdue.length}건`);
    if (upcoming.length > 0) lines.push(`이번 주: ${upcoming.length}건`);
    notify('오늘의 마감 요약', lines.join(' | '), 'upcoming');
  }
}

// --- Start ---

app.listen(PORT, async () => {
  console.log(`Quest Board 실행 중: http://localhost:${PORT}`);

  // Schedule daily at 10:00 KST
  cron.schedule('0 10 * * *', runDailyNotifications, { timezone: 'Asia/Seoul' });
  cron.schedule('0 0 * * *', generateRoutines, { timezone: 'Asia/Seoul' });
  generateRoutines(); // 시작 시 오늘꺼 생성
  console.log('[Scheduler] 매일 10:00 KST 알림 등록됨');

  console.log(`Quest Board API 준비 완료 → http://localhost:${PORT}`);
});
