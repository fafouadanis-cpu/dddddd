require('dotenv').config();
const http = require('http');
const mineflayer = require('mineflayer');
const Groq = require('groq-sdk');

// سيرفر صغير لإبقاء الخدمة شغالة على Render
const PORT = process.env.PORT || 10000;
http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Snickers bot is running!');
  })
  .listen(PORT, () => {
    console.log(`Health check on ${PORT}`);
  });

const BOT_TRIGGER = 'سنيكرز';
const SYSTEM_PROMPT =
  'أنت بوت ذكاء اصطناعي داخل ماين كرافت اسمك "سنيكرز". مهمتك الدردشة فقط. أجب بالعربية بأسلوب لطيف ومختصر جداً في سطر واحد (أقل من 200 حرف).';

const GROQ_MODELS = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
];

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
];

const groq = process.env.GROQ_API_KEY
  ? new Groq({ apiKey: process.env.GROQ_API_KEY })
  : null;

const isBusy = new Set();

function cleanReply(text) {
  return (text || '').replace(/\s+/g, ' ').trim().slice(0, 230);
}

async function askGroq(username, prompt) {
  if (!groq) return null;

  for (const model of GROQ_MODELS) {
    try {
      const completion = await groq.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `${username} يقول: ${prompt}` },
        ],
        max_tokens: 150,
        temperature: 0.7,
      });

      const reply = cleanReply(completion.choices[0]?.message?.content);
      if (reply) return reply;
    } catch (err) {
      if (err.status === 429 || err.status === 404) {
        console.log(`⚠️ Groq (${model}) متوقف/وصل الحد (${err.status})، جاري تجربة البديل...`);
        continue;
      }
      console.error(`❌ خطأ Groq (${model}):`, err.message);
      continue;
    }
  }
  return null;
}

async function askGemini(username, prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  for (const model of GEMINI_MODELS) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
            contents: [{ parts: [{ text: `${username} يقول: ${prompt}` }] }],
            generationConfig: { maxOutputTokens: 150, temperature: 0.7 },
          }),
        }
      );

      if (!res.ok) {
        console.log(`⚠️ Gemini (${model}) خطأ ${res.status}، جاري تجربة البديل...`);
        continue;
      }

      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      const reply = cleanReply(text);
      if (reply) return reply;
    } catch (err) {
      console.error(`❌ خطأ Gemini (${model}):`, err.message);
      continue;
    }
  }
  return null;
}

async function askAI(username, prompt) {
  // 1) جرّب Groq أولاً
  const groqReply = await askGroq(username, prompt);
  if (groqReply) return groqReply;

  // 2) إذا خلص Groq، انتقل تلقائياً إلى Gemini
  console.log('🔁 تم التحويل إلى Gemini API...');
  const geminiReply = await askGemini(username, prompt);
  if (geminiReply) return geminiReply;

  return 'خلصت طاقتي اليوم يا صاحبي، كلمني بكرة!';
}

function createBot() {
  const host = process.env.MC_HOST || 'MuXRz.aternos.me';
  const port = Number(process.env.MC_PORT) || 25565;

  console.log(`🔄 محاولة الاتصال بالسيرفر: ${host}`);

  const bot = mineflayer.createBot({
    host,
    port,
    username: process.env.MC_USERNAME || 'Snickers',
    version: process.env.MC_VERSION || undefined,
  });

  bot.on('spawn', () => {
    console.log('✅ البوت دخل السيرفر بنجاح');
  });

  bot.on('chat', async (username, message) => {
    if (username === bot.username) return;

    const trimmed = message.trim();
    if (!trimmed.startsWith(BOT_TRIGGER)) return;

    console.log(`💬 ${username}: ${trimmed}`);

    const prompt = trimmed.slice(BOT_TRIGGER.length).trim();
    if (!prompt) {
      bot.chat(`هلا ${username}، آمرني؟`);
      return;
    }

    if (isBusy.has(username)) return;
    isBusy.add(username);

    try {
      const reply = await askAI(username, prompt);
      if (reply) bot.chat(reply);
    } catch (err) {
      console.error('❌ خطأ عام:', err.message);
    } finally {
      isBusy.delete(username);
    }
  });

  bot.on('kicked', (reason) => console.log('⚠️ تم طرد البوت:', reason));
  bot.on('error', (err) => console.log('❌ خطأ:', err.message));
  bot.on('end', () => {
    console.log('🔌 انقطع الاتصال، إعادة المحاولة بعد 10 ثواني...');
    setTimeout(createBot, 10000);
  });
}

createBot();