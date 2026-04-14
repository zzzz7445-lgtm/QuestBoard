/**
 * Korean date parser - extracts dates from Korean text
 * Returns { suggested_date: 'YYYY-MM-DD' | null, confidence: 'high'|'medium'|'low'|'none', matched_text: string }
 */

function parseKoreanDate(text, baseDate = new Date()) {
  const today = new Date(baseDate);
  today.setHours(0, 0, 0, 0);

  // Try each pattern in priority order
  const patterns = [
    parseISODate,
    parseDotDate,
    parseSlashDate,
    parseKoreanAbsoluteDate,
    parseRelativeDay,
    parseRelativeWeekday,
    parseRelativeWeek,
  ];

  for (const parser of patterns) {
    const result = parser(text, today);
    if (result) return result;
  }

  return { suggested_date: null, confidence: 'none', matched_text: '' };
}

// 2026-03-16, 2026.03.16
function parseISODate(text) {
  const m = text.match(/(\d{4})[-.](\d{1,2})[-.](\d{1,2})/);
  if (!m) return null;
  return {
    suggested_date: formatDate(+m[1], +m[2], +m[3]),
    confidence: 'high',
    matched_text: m[0],
  };
}

// 3.16, 03.16
function parseDotDate(text, today) {
  const m = text.match(/(?<!\d)(\d{1,2})\.(\d{1,2})(?!\d)/);
  if (!m || +m[1] > 12 || +m[2] > 31) return null;
  const year = inferYear(+m[1], +m[2], today);
  return {
    suggested_date: formatDate(year, +m[1], +m[2]),
    confidence: 'medium',
    matched_text: m[0],
  };
}

// 3/16, 03/16
function parseSlashDate(text, today) {
  const m = text.match(/(?<!\d)(\d{1,2})\/(\d{1,2})(?!\d)/);
  if (!m || +m[1] > 12 || +m[2] > 31) return null;
  const year = inferYear(+m[1], +m[2], today);
  return {
    suggested_date: formatDate(year, +m[1], +m[2]),
    confidence: 'medium',
    matched_text: m[0],
  };
}

// 3월 16일, 3월16일, 12월 5일
function parseKoreanAbsoluteDate(text, today) {
  const m = text.match(/(\d{1,2})월\s*(\d{1,2})일/);
  if (!m) return null;
  const month = +m[1], day = +m[2];
  if (month > 12 || day > 31) return null;
  const year = inferYear(month, day, today);
  return {
    suggested_date: formatDate(year, month, day),
    confidence: 'high',
    matched_text: m[0],
  };
}

// 내일, 모레, 오늘
function parseRelativeDay(text, today) {
  const map = { '오늘': 0, '내일': 1, '모레': 2, '글피': 3 };
  for (const [word, offset] of Object.entries(map)) {
    if (text.includes(word)) {
      const d = new Date(today);
      d.setDate(d.getDate() + offset);
      return {
        suggested_date: dateToISO(d),
        confidence: 'high',
        matched_text: word,
      };
    }
  }
  return null;
}

// 이번 주 금요일, 다음 주 월요일
function parseRelativeWeekday(text, today) {
  const dayNames = { '월요일': 1, '화요일': 2, '수요일': 3, '목요일': 4, '금요일': 5, '토요일': 6, '일요일': 0 };
  const m = text.match(/(이번|다음|차주)\s*주?\s*(월|화|수|목|금|토|일)요일/);
  if (!m) return null;

  const prefix = m[1];
  const targetDay = dayNames[m[2] + '요일'];
  const currentDay = today.getDay();
  let diff = targetDay - currentDay;

  if (prefix === '이번') {
    if (diff <= 0) diff += 7;
  } else {
    // 다음 주 or 차주
    diff += 7;
    if (diff <= 7) diff += 7;
  }

  const d = new Date(today);
  d.setDate(d.getDate() + diff);
  return {
    suggested_date: dateToISO(d),
    confidence: 'medium',
    matched_text: m[0],
  };
}

// 다음 주, 이번 주 (without specific day → default to Friday)
function parseRelativeWeek(text, today) {
  const m = text.match(/(이번|다음|차주)\s*주/);
  if (!m) return null;

  const prefix = m[1];
  const currentDay = today.getDay();
  // Default to Friday (5)
  let diff = 5 - currentDay;

  if (prefix === '이번') {
    if (diff <= 0) diff += 7;
  } else {
    diff += 7;
    if (diff <= 7) diff += 7;
  }

  const d = new Date(today);
  d.setDate(d.getDate() + diff);
  return {
    suggested_date: dateToISO(d),
    confidence: 'low',
    matched_text: m[0],
  };
}

// --- Helpers ---

function inferYear(month, day, today) {
  const thisYear = today.getFullYear();
  const candidate = new Date(thisYear, month - 1, day);
  // If date is more than 30 days in the past, assume next year
  const diff = candidate - today;
  if (diff < -30 * 24 * 60 * 60 * 1000) return thisYear + 1;
  return thisYear;
}

function formatDate(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function dateToISO(d) {
  return formatDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/**
 * Extract a short title from raw text (first meaningful line, max 50 chars)
 */
function extractTitle(text) {
  const line = text.split('\n').find(l => l.trim().length > 0) || text;
  const clean = line.replace(/https?:\/\/\S+/g, '').trim();
  if (clean.length <= 50) return clean;
  return clean.substring(0, 47) + '...';
}

/**
 * Parse pasted Slack message: clean up, extract title + date + priority
 * Uses context-aware scoring for date/title extraction
 */
function parseSlackMessage(raw) {
  let text = raw.trim();

  // Remove Slack formatting noise
  text = text
    .replace(/<@[A-Z0-9]+>/g, '')
    .replace(/<#C[A-Z0-9]+\|([^>]+)>/g, '#$1')
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, '$2')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/:[\w+-]+:/g, '')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~([^~]+)~/g, '$1')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1');

  text = text.replace(/\n{3,}/g, '\n\n').trim();

  // ── Smart date extraction with context scoring ──
  const dateResult = findBestDate(text);

  // ── Smart title extraction ──
  const title = findBestTitle(text);

  // ── Priority ──
  let priority = 'normal';
  if (/긴급|ASAP|즉시|핫픽스|hotfix|블로커|blocker|장애/i.test(text)) priority = 'urgent';
  else if (/중요|우선|먼저|빠른|요청|부탁/i.test(text)) priority = 'high';

  return {
    title: title.substring(0, 80),
    cleaned_text: text,
    suggested_date: dateResult.date,
    date_matched: dateResult.matched,
    date_confidence: dateResult.confidence,
    priority,
  };
}

/**
 * Find the best deadline date by scoring all date candidates in context
 */
function findBestDate(text) {
  const today = new Date(); today.setHours(0,0,0,0);
  const candidates = [];

  // All date patterns with their positions
  const patterns = [
    // 4/3, 4/3(금)
    { re: /(\d{1,2})\/(\d{1,2})(?:\s*\([월화수목금토일]\))?/g, parse: (m) => {
      const month = +m[1], day = +m[2];
      if (month > 12 || day > 31) return null;
      return { date: formatDate(inferYear(month, day, today), month, day), matched: m[0] };
    }},
    // 4.3, 4.3(금)
    { re: /(?<!\d)(\d{1,2})\.(\d{1,2})(?:\s*\([월화수목금토일]\))?(?!\d)/g, parse: (m) => {
      const month = +m[1], day = +m[2];
      if (month > 12 || day > 31) return null;
      return { date: formatDate(inferYear(month, day, today), month, day), matched: m[0] };
    }},
    // 4월 3일
    { re: /(\d{1,2})월\s*(\d{1,2})일/g, parse: (m) => {
      const month = +m[1], day = +m[2];
      if (month > 12 || day > 31) return null;
      return { date: formatDate(inferYear(month, day, today), month, day), matched: m[0] };
    }},
    // 2026-04-03, 2026.04.03
    { re: /(\d{4})[-.](\d{1,2})[-.](\d{1,2})/g, parse: (m) => {
      return { date: formatDate(+m[1], +m[2], +m[3]), matched: m[0] };
    }},
    // 이번주, 다음주, 내일 etc
    { re: /(오늘|내일|모레|글피)/g, parse: (m) => {
      const map = { '오늘': 0, '내일': 1, '모레': 2, '글피': 3 };
      const d = new Date(today); d.setDate(d.getDate() + map[m[0]]);
      return { date: dateToISO(d), matched: m[0] };
    }},
    // 이번 주 금요일
    { re: /(이번|다음|차주)\s*주?\s*(월|화|수|목|금|토|일)요일/g, parse: (m) => {
      const dayNames = { '월':1,'화':2,'수':3,'목':4,'금':5,'토':6,'일':0 };
      const target = dayNames[m[2]];
      const cur = today.getDay();
      let diff = target - cur;
      if (m[1] === '이번') { if (diff <= 0) diff += 7; }
      else { diff += 7; if (diff <= 7) diff += 7; }
      const d = new Date(today); d.setDate(d.getDate() + diff);
      return { date: dateToISO(d), matched: m[0] };
    }},
  ];

  for (const p of patterns) {
    let m;
    while ((m = p.re.exec(text)) !== null) {
      const result = p.parse(m);
      if (!result) continue;

      const pos = m.index;
      const nearby = text.substring(Math.max(0, pos - 40), Math.min(text.length, pos + m[0].length + 40));

      let score = 0;

      // ── Action keywords nearby → likely a deadline ──
      if (/진행|패치|배포|릴리즈|완료|마감|까지|예정|일정|반영|적용|출시|오픈|런칭|제출/i.test(nearby)) score += 15;
      if (/부탁|확인|요청|필요|준비/i.test(nearby)) score += 8;

      // ── Data/technical context → probably NOT a deadline ──
      if (/Period|값|~|설정|데이터|범위|기간이|로\s*되어/i.test(nearby)) score -= 20;
      if (/\d{4}[-.]?\d{2}[-.]?\d{2}\s*~\s*\d{4}/.test(nearby)) score -= 25; // date range like 2024-04-01 ~ 2027-11-01

      // ── Future dates preferred ──
      const dateObj = new Date(result.date + 'T00:00:00');
      const daysFromNow = Math.round((dateObj - today) / 86400000);
      if (daysFromNow >= 0 && daysFromNow <= 30) score += 10;  // near future
      else if (daysFromNow > 30 && daysFromNow <= 90) score += 5;
      else if (daysFromNow < 0) score -= 10;  // past
      if (daysFromNow < -365 || daysFromNow > 365) score -= 30; // way off

      // ── Position: later in conversation = more likely conclusion/decision ──
      const posRatio = pos / text.length;
      if (posRatio > 0.6) score += 5;

      // ── Year in date (2024-xx-xx) that's clearly old → penalize ──
      if (/^\d{4}/.test(result.matched)) {
        const year = +result.matched.substring(0,4);
        if (year < today.getFullYear()) score -= 20;
      }

      candidates.push({ ...result, score, pos });
    }
  }

  if (candidates.length === 0) {
    return { date: null, matched: '', confidence: 'none' };
  }

  // Pick highest score
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const confidence = best.score >= 15 ? 'high' : best.score >= 5 ? 'medium' : 'low';

  return { date: best.date, matched: best.matched, confidence };
}

/**
 * Find the best title from a Slack thread
 */
function findBestTitle(text) {
  const lines = text.split('\n').filter(l => l.trim().length > 0);
  const candidates = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    let score = 0;

    // Skip metadata lines
    if (isSlackMeta(raw)) continue;

    // Clean the line
    let clean = raw
      .replace(/https?:\/\/\S+/g, '')
      .replace(/@\S+/g, '')
      .replace(/cc\.?/gi, '')
      .replace(/image\.\w+/g, '')
      .replace(/\d+개의?\s*(댓글|파일)/g, '')
      .trim();

    if (clean.length < 5) continue;

    // ── Subject/topic pattern [Tag] description ──
    if (/^\[.+\]/.test(clean)) score += 25;

    // ── Ends with topic-indicating suffixes ──
    if (/(?:관련|문의|요청|건|이슈|확인|공유|안내|요약)\s*$/.test(clean)) score += 20;

    // ── Contains action/decision keywords ──
    if (/진행|패치|배포|수정|작업|일정|마감/i.test(clean)) score += 10;

    // ── Reasonable length for a title (not too short, not too long) ──
    if (clean.length >= 15 && clean.length <= 80) score += 8;
    else if (clean.length > 80) score -= 5;

    // ── Greeting/filler lines ──
    if (/^(안녕하세요|넵|네|감사|확인|ㅋ|ㅎ|다행|화이팅)/i.test(clean)) score -= 15;

    // ── Lines with technical data ──
    if (/Period|값|설정|0x[0-9a-f]|\.png|\.jpg/i.test(clean)) score -= 10;

    // ── Earlier in conversation = more likely to be the topic ──
    const posRatio = i / lines.length;
    if (posRatio < 0.2) score += 8;
    else if (posRatio < 0.5) score += 3;

    // ── First non-metadata content line gets a bonus ──
    if (candidates.length === 0) score += 5;

    candidates.push({ text: clean.substring(0, 80), score, line: i });
  }

  if (candidates.length === 0) {
    return lines[0] ? lines[0].trim().substring(0, 60) : '';
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].text;
}

function isSlackMeta(line) {
  const l = line.trim();
  // "이름  오후 12:00" or "이름  3월 16일 오후 12:00"
  if (/^.{1,10}\s{2,}\d{1,2}월\s*\d{1,2}일/.test(l)) return true;
  if (/^.{1,10}\s{2,}(오전|오후)\s*\d{1,2}:\d{2}/.test(l)) return true;
  // "이름  [오후 3:59]"
  if (/^.{1,10}\s{2,}\[(오전|오후)\s*\d{1,2}:\d{2}\]/.test(l)) return true;
  // "이름  [시간]" with single space
  if (/^[가-힣a-zA-Z]{1,10}\s+\[(오전|오후)/.test(l)) return true;
  // Just a name
  if (/^[가-힣]{2,5}$/.test(l)) return true;
  // Timestamp only
  if (/^[\[(]?(오전|오후)?\s*\d{1,2}:\d{2}[\])]?\s*$/.test(l)) return true;
  // "N개의 댓글", "댓글 남기기"
  if (/^\d+개의?\s*(댓글|파일)|^댓글\s*남기기/.test(l)) return true;
  // "나중을 위해 저장됨"
  if (/나중을?\s*위해|저장됨/.test(l)) return true;
  // Mostly @mentions
  if (l.replace(/@\S+/g, '').replace(/cc\.?/gi, '').trim().length < 3) return true;
  // Emoji-only
  if (/^[\s:+\d👍🎉😊🔥💯]+$/.test(l)) return true;
  return false;
}

module.exports = { parseKoreanDate, extractTitle, parseSlackMessage };
