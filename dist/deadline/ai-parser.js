const https = require('https');

const SYSTEM_PROMPT = `당신은 한국 게임회사 PM의 일정 관리 비서입니다. 슬랙 대화를 분석해서 "나(PM)가 해야 할 액션 아이템"을 추출합니다.
반드시 아래 JSON 형식만 반환하세요. 다른 텍스트 없이 JSON만 출력하세요.

{
  "title": "내가 해야 할 일을 한 문장으로 요약 (한국어, 최대 60자)",
  "date": "마감일/액션 날짜 YYYY-MM-DD (없으면 null)",
  "date_matched": "원문에서 날짜를 찾은 텍스트",
  "priority": "urgent|high|normal|low",
  "confidence": "high|medium|low"
}

필수 규칙:
1. title은 "내가 무엇을 해야 하는가"에 초점을 맞추세요.
   - 나쁜 예: "하기와 같이 안내를 드리고자합니다" (원문 복사, 할일 아님)
   - 나쁜 예: "통합 계정 관련 대화" (너무 모호)
   - 좋은 예: "Mir4 통합 계정 전환 후 로그인 정상 동작 확인"
   - 좋은 예: "GL M24 신규/복귀 유저 데이터 패치 요청 처리"
   - 좋은 예: "BVT 테스트 데이터 No.75 패치 일정 조율"
2. 대화에서 요청/부탁/확인/검토/공유/안내 등의 맥락을 파악하여 PM이 취해야 할 액션을 추출하세요.
3. 여러 할일이 있으면 가장 중요하거나 마감이 가까운 것 하나만 선택하세요.
4. 사람 이름, 인사말, 시간, 이모지, 슬랙 메타데이터는 제목에 포함하지 마세요.
5. date는 실제 마감일/작업 예정일만 추출하세요. 데이터 값(Period, 설정값)의 날짜는 무시하세요.
6. 날짜가 "4/24", "4월 3일" 같이 연도 없으면 올해(${new Date().getFullYear()})로 가정하세요.
7. 오늘: ${new Date().toISOString().split('T')[0]} (${['일','월','화','수','목','금','토'][new Date().getDay()]}요일)
8. 상대 날짜 계산 규칙:
   - "다음주 월요일" = 오늘 기준 다음 주의 월요일 날짜를 정확히 계산하세요
   - "이번주 금요일" = 오늘 기준 이번 주의 금요일
   - "내일" = 오늘 + 1일
   - 반드시 YYYY-MM-DD 형식으로 정확한 날짜를 계산해서 넣으세요
9. 긴급/ASAP/장애/핫픽스 → urgent, 요청/부탁/확인/검토 → high, 안내/공유/참고 → normal
10. title은 원문을 그대로 복사하지 마세요. 핵심 액션만 간결하게 요약하세요.`;

/**
 * Parse via OpenAI GPT API
 */
async function parseWithGpt(text, apiKey) {
  const body = JSON.stringify({
    model: 'gpt-4o-mini',
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `다음 슬랙 대화에서 할일/마감 정보를 추출하세요:\n\n${text}` }
    ],
    max_tokens: 300,
    temperature: 0.1,
  });

  const data = await httpPost('api.openai.com', '/v1/chat/completions', body, {
    'authorization': 'Bearer ' + apiKey,
    'content-type': 'application/json',
  });

  const content = data.choices?.[0]?.message?.content || '';
  return extractJSON(content);
}

/**
 * Parse via Gemini API
 */
async function parseWithGemini(text, apiKey) {
  const body = JSON.stringify({
    contents: [{
      parts: [{ text: `${SYSTEM_PROMPT}\n\n다음 슬랙 대화에서 할일/마감 정보를 추출하세요:\n\n${text}` }]
    }],
    generationConfig: {
      temperature: 0.1,
      maxOutputTokens: 300,
    }
  });

  const path = `/v1beta/models/gemini-2.5-flash-lite:generateContent?key=${apiKey}`;
  const data = await httpPost('generativelanguage.googleapis.com', path, body, {
    'content-type': 'application/json',
  });

  const content = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return extractJSON(content);
}

/**
 * Extract JSON from AI response text
 */
function extractJSON(text) {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  try {
    const parsed = JSON.parse(jsonMatch[0]);
    return {
      title: parsed.title || '',
      suggested_date: parsed.date || null,
      date_matched: parsed.date_matched || '',
      date_confidence: parsed.confidence || 'medium',
      priority: parsed.priority || 'normal',
    };
  } catch (_) {
    return null;
  }
}

/**
 * Simple HTTPS POST helper (no dependencies)
 */
function httpPost(hostname, path, body, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname, path, method: 'POST', headers: {
      ...headers,
      'content-length': Buffer.byteLength(body),
    }}, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (_) { reject(new Error('Invalid response: ' + data.substring(0, 200))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('Timeout')); });
    req.write(body);
    req.end();
  });
}

module.exports = { parseWithGpt, parseWithGemini };
