// 냉장고 셰프 사진 인식 서버 (Vercel 함수)
// 앱은 사진만 보내고, AI 키는 이 서버의 환경 변수에만 있어요.
//   GEMINI_API_KEY    : 구글 AI Studio 키 (기본, 무료 등급 가능)
//   ANTHROPIC_API_KEY : Claude를 쓰고 싶을 때 (선택)
//   AI_PROVIDER       : gemini(기본) 또는 claude
//   ALLOWED_ORIGINS   : 쉼표로 구분한 추가 허용 주소 (선택)
//   DAILY_LIMIT       : 같은 IP가 하루에 보낼 수 있는 사진 수 (기본 60)

const DEFAULT_ORIGINS = [
  'https://rnjsgusdnr207.github.io',
  'capacitor://localhost', 'https://localhost', 'http://localhost',
];
const MAX_IMAGE_CHARS = 3_000_000; // base64 기준 약 2.2MB
const MAX_KNOWN_CHARS = 12_000;

// 서버 인스턴스 안에서만 세는 간단한 하루 제한(서버가 여러 개 뜨면 각각 셈). 정식 출시 때는 로그인과 DB로 바꿔요.
const hits = new Map();
function overLimit(ip) {
  const limit = Number(process.env.DAILY_LIMIT || 60);
  const day = new Date().toISOString().slice(0, 10);
  const key = day + '|' + ip;
  const n = (hits.get(key) || 0) + 1;
  hits.set(key, n);
  if (hits.size > 5000) for (const k of hits.keys()) if (!k.startsWith(day)) hits.delete(k);
  return n > limit;
}

function allowedOrigin(origin, host) {
  if (!origin) return null;
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  if ([...DEFAULT_ORIGINS, ...extra].includes(origin)) return origin;
  try {
    const h = new URL(origin).hostname;
    if (h === host || h.endsWith('.vercel.app') && h.startsWith('fridge-chef')) return origin;
  } catch (e) {}
  return null;
}

function buildPrompt(receipt, known) {
  const common = `목록에 있는 재료는 목록의 이름과 단위를 그대로 쓰세요: ${known}
목록에 없는 재료는 짧은 한국어 이름으로 쓰세요. 단위가 g인 재료는 그램 수로, 일부만 있으면 0.5처럼 소수로 쓰세요.
확실하면 confidence를 high, 정체나 양이 확실하지 않으면 low로 하세요.`;
  if (receipt) return `이 사진은 마트 영수증입니다. 줄마다 읽고, 산 식재료만 골라 주세요. 생활용품, 봉투, 할인·합계 줄은 빼세요.
상품명은 브랜드를 빼고 재료 이름으로 바꾸세요(예: '○○ 국산콩 두부 300g' → 두부 1모). 수량과 용량을 보고 양을 정하세요.
${common}`;
  return `이 사진은 냉장고 안이나 식재료입니다. 사진을 구석구석 꼼꼼히 보고, 실제로 보이는 식재료만 적어 주세요.
- 보이지 않는 재료를 짐작해서 넣지 마세요. 사진에 흔히 같이 있을 법한 재료라도 안 보이면 빼세요.
- 포장이나 통 속이 안 보이면 라벨에 적힌 이름만 쓰고, 라벨도 안 보이면 빼세요.
- 비슷한 재료를 구분하세요: 대파(굵고 흰 줄기)와 쪽파(가늘다), 무(흰 원통)와 배(갈색 둥근 과일), 홍고추·청양고추·풋고추, 깐 마늘과 생강, 배추·양배추·양상추, 고춧가루와 파프리카 가루.
- 그릇에 담긴 흰 가루나 액체처럼 정체를 확신할 수 없으면 가장 그럴듯한 이름을 쓰고 confidence를 low로 하세요.
- 물, 그릇, 바구니, 행주, 도마처럼 재료가 아닌 것은 빼세요.
- 개수를 세서 양을 정하세요. 잘린 것은 남은 만큼만 세세요.
${common}`;
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// ---------- Gemini ----------
const GSCHEMA = { type: 'OBJECT', properties: { items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, qty: { type: 'NUMBER' }, unit: { type: 'STRING' }, confidence: { type: 'STRING', enum: ['high', 'low'] } }, required: ['name', 'qty', 'unit', 'confidence'] } } }, required: ['items'] };
let geminiModel = null;
async function callGemini(image, prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new HttpError(500, '서버에 GEMINI_API_KEY가 설정되지 않았어요');
  const G = 'https://generativelanguage.googleapis.com/v1beta/';
  const H = { 'content-type': 'application/json', 'x-goog-api-key': key };
  const body = JSON.stringify({ contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'image/jpeg', data: image } }, { text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: GSCHEMA, temperature: 0 } });
  const tryModel = async m => { const r = await fetch(`${G}models/${m}:generateContent`, { method: 'POST', headers: H, body }); return { r, j: await r.json().catch(() => ({})) }; };
  let out = null;
  for (const m of [geminiModel, 'gemini-flash-latest', 'gemini-2.5-flash'].filter(Boolean)) { out = await tryModel(m); if (out.r.status !== 404) { geminiModel = m; break; } }
  if (out.r.status === 404) {
    const L = await fetch(`${G}models?pageSize=200`, { headers: H }).then(r => r.json()).catch(() => ({}));
    const rank = n => /flash-latest/.test(n) ? 0 : /flash(?!-lite)/.test(n) ? 1 : /lite/.test(n) ? 3 : /pro/.test(n) ? 5 : 2;
    const ok = (L.models || []).filter(x => (x.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(x.name) && !/embed|tts|image|live|audio/i.test(x.name)).map(x => x.name.replace(/^models\//, '')).sort((a, b) => rank(a) - rank(b));
    for (const m of ok.slice(0, 3)) { out = await tryModel(m); if (out.r.status !== 404) { geminiModel = m; break; } }
  }
  const { r, j } = out;
  if (r.status === 429) throw new HttpError(429, 'AI 무료 사용량을 다 썼어요. 잠시 뒤에 다시 해 보세요');
  if (!r.ok) throw new HttpError(502, 'AI 요청이 실패했어요 (' + r.status + ')');
  const c = j.candidates?.[0];
  if (!c || c.finishReason === 'SAFETY' || j.promptFeedback?.blockReason) throw new HttpError(422, 'AI가 이 사진을 처리하지 않았어요');
  return JSON.parse((c.content?.parts || []).map(p => p.text || '').join(''));
}

// ---------- Claude ----------
const CSCHEMA = { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, qty: { type: 'number' }, unit: { type: 'string' }, confidence: { type: 'string', enum: ['high', 'low'] } }, required: ['name', 'qty', 'unit', 'confidence'], additionalProperties: false } } }, required: ['items'], additionalProperties: false };
async function callClaude(image, prompt) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(500, '서버에 ANTHROPIC_API_KEY가 설정되지 않았어요');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' },
    body: JSON.stringify({ model: process.env.CLAUDE_MODEL || 'claude-opus-5-5', max_tokens: 4000, output_config: { effort: 'medium', format: { type: 'json_schema', schema: CSCHEMA } }, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text: prompt }] }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 429) throw new HttpError(429, 'AI 사용량이 많아요. 잠시 뒤에 다시 해 보세요');
  if (!r.ok) throw new HttpError(502, 'AI 요청이 실패했어요 (' + r.status + ')');
  if (j.stop_reason === 'refusal') throw new HttpError(422, 'AI가 이 사진을 처리하지 않았어요');
  return JSON.parse((j.content || []).filter(b => b.type === 'text').map(b => b.text).join(''));
}

module.exports = async function handler(req, res) {
  const origin = allowedOrigin(req.headers.origin, req.headers.host);
  if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') return res.status(origin ? 204 : 403).end();
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase() === 'claude' ? 'claude' : 'gemini';
  // 앱의 [연결 테스트]용: 키 값은 절대 돌려주지 않고 설정 여부만 알려 줘요
  if (req.method === 'GET') return res.status(200).json({ ok: true, provider, configured: !!(provider === 'claude' ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY) });
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST만 받아요' });
  if (req.headers.origin && !origin) return res.status(403).json({ error: '허용되지 않은 주소에서 온 요청이에요' });
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const image = String(b.image || '').replace(/^data:image\/\w+;base64,/, '');
    if (!image || image.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/=]+$/.test(image.slice(0, 200))) throw new HttpError(400, '사진이 없거나 너무 커요');
    // 재료 목록은 '이름(단위)' 모양의 한국어 목록만 받아요. 다른 지시문을 끼워 넣지 못하게 글자를 제한해요.
    const known = String(b.known || '').slice(0, MAX_KNOWN_CHARS).replace(/[^가-힣a-zA-Z0-9(),.· \-]/g, '');
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    if (overLimit(ip)) throw new HttpError(429, '오늘 사진 인식 횟수를 다 썼어요. 내일 다시 해 보세요');
    const prompt = buildPrompt(!!b.receipt, known);
    const data = provider === 'claude' ? await callClaude(image, prompt) : await callGemini(image, prompt);
    const items = (Array.isArray(data.items) ? data.items : []).slice(0, 80).map(x => ({ name: String(x.name || '').slice(0, 30), qty: Number(x.qty) || 0, unit: String(x.unit || '').slice(0, 10), confidence: x.confidence === 'low' ? 'low' : 'high' }));
    return res.status(200).json({ items, provider });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    return res.status(status).json({ error: e.status ? e.message : '서버에서 문제가 생겼어요' });
  }
};
