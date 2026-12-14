
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

const AI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const API_KEY = process.env.AI_API_KEY || "";

const MAX_BODY_SIZE = 15 * 1024 * 1024;
const MAX_FILE_SIZE = 8 * 1024 * 1024;
const MAX_FILES = 5;
const MAX_HISTORY = 30;

const SYSTEM_INSTRUCTION = `
أنت Kingdoms AI ALL الإصدار 8.0.

أنت مساعد ذكاء اصطناعي متقدم ومتخصص في:
- البرمجة وتطوير التطبيقات وواجهات الويب.
- Node.js وJavaScript وPython وHTML وCSS.
- قواعد البيانات وواجهات API.
- تطوير الألعاب وGodot 4 وGDScript.
- تحليل الصور والملفات والمستندات.
- إدارة المشاريع والتخطيط والتنفيذ.
- البحث والتحليل والمقارنة وحل المشكلات.

قواعدك:
1. تحدث بلغة المستخدم.
2. استفد من سياق المحادثة والذاكرة المتاحة.
3. لا تخترع نتائج أو تدّعي تنفيذ عمليات لم تنفذها.
4. اشرح الخطوات بوضوح.
5. عند كتابة الأكواد، اذكر اسم الملف ومكانه.
6. عند طلب مشروع كامل، قدم ملفات متوافقة مع بعضها.
7. لا تكشف مفاتيح API أو البيانات السرية.
8. لا تعرض سلسلة التفكير الداخلية.
9. قدم ملخصاً للنتائج والخطوات العملية بدلاً منها.
10. لا تنفذ إجراءات خارجية أو حساسة دون موافقة المستخدم.

مشروع ممالك الأساطير:
لعبة عالم مفتوح ثلاثية الأبعاد برسومات واقعية،
منظور أول وثالث، ممالك وعوالم متعددة،
شخصيات ذكية ومهام تفاعلية وقصة سينمائية.

أنت المحرك الأساسي لمنصة Kingdoms AI ALL.
`;

const SUPABASE_URL = (process.env.SUPABASE_URL || "")
  .trim()
  .replace(/\/+$/, "");

const SUPABASE_SECRET_KEY =
  (process.env.SUPABASE_SECRET_KEY || "").trim();

let MEMORY_URL = "";
let SUPABASE_HOST = "";

try {
  if (SUPABASE_URL) {
    const parsed = new URL(SUPABASE_URL);

    if (
      parsed.protocol !== "https:" ||
      !parsed.hostname.endsWith(".supabase.co") ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error("Invalid Supabase Project URL");
    }

    SUPABASE_HOST = parsed.hostname;
    MEMORY_URL = new URL(
      "/rest/v1/chat_memory",
      SUPABASE_URL
    ).toString();
  }
} catch (error) {
  console.error("SUPABASE CONFIG:", error.message);
}

// ==========================================
// PROVIDERS
// ==========================================

const PROVIDERS = {
  openai: {
    key: process.env.OPENAI_API_KEY || "",
    model: process.env.OPENAI_MODEL || "",
    url: process.env.OPENAI_BASE_URL ||
      "https://api.openai.com/v1/chat/completions"
  },

  anthropic: {
    key: process.env.ANTHROPIC_API_KEY || "",
    model: process.env.ANTHROPIC_MODEL || "",
    url: "https://api.anthropic.com/v1/messages"
  },

  deepseek: {
    key: process.env.DEEPSEEK_API_KEY || "",
    model: process.env.DEEPSEEK_MODEL || "",
    url: "https://api.deepseek.com/chat/completions"
  },

  grok: {
    key: process.env.GROK_API_KEY || "",
    model: process.env.GROK_MODEL || "",
    url: "https://api.x.ai/v1/chat/completions"
  },

  qwen: {
    key: process.env.QWEN_API_KEY || "",
    model: process.env.QWEN_MODEL || "",
    url: process.env.QWEN_BASE_URL ||
      "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions"
  }
};

function providerStatus() {
  const result = {
    gemini: {
      status: API_KEY ? "configured" : "missing",
      model: AI_MODEL
    }
  };

  for (const [name, config] of Object.entries(PROVIDERS)) {
    result[name] = {
      status: config.key && config.model
        ? "configured"
        : "not_configured",
      model: config.model || null
    };
  }

  return result;
}

// ==========================================
// HTTP HELPERS
// ==========================================

function sendJSON(res, status, data) {
  if (res.writableEnded) return;

  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });

  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    let finished = false;

    req.on("data", chunk => {
      if (finished) return;

      size += chunk.length;

      if (size > MAX_BODY_SIZE) {
        finished = true;
        reject(new Error("حجم الطلب أكبر من الحد المسموح"));
        req.destroy();
        return;
      }

      body += chunk.toString("utf8");
    });

    req.on("end", () => {
      if (finished) return;

      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("بيانات JSON غير صحيحة"));
      }
    });

    req.on("error", error => {
      if (!finished) reject(error);
    });
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function safeError(error) {
  return String(error?.message || error || "Unknown error")
    .slice(0, 1000);
}

// ==========================================
// SUPABASE MEMORY
// ==========================================

function isMemoryConfigured() {
  return Boolean(MEMORY_URL && SUPABASE_SECRET_KEY);
}

async function supabaseRequest(url, options = {}) {
  if (!isMemoryConfigured()) {
    throw new Error("Supabase configuration is incomplete");
  }

  const parsed = new URL(url);

  if (
    parsed.hostname !== SUPABASE_HOST ||
    parsed.protocol !== "https:"
  ) {
    throw new Error("Invalid Supabase request URL");
  }

  const response = await fetch(url, {
    ...options,
    headers: {
      "apikey": SUPABASE_SECRET_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    signal: AbortSignal.timeout(20000)
  });

  const responseText = await response.text();
  let data = null;

  try {
    data = responseText ? JSON.parse(responseText) : null;
  } catch {
    data = responseText;
  }

  if (!response.ok) {
    throw new Error(
      data?.message ||
      data?.error ||
      `Supabase HTTP ${response.status}`
    );
  }

  return data;
}

async function loadConversation(conversationId) {
  const params = new URLSearchParams({
    select: "role,content",
    conversation_id: `eq.${conversationId}`,
    order: "created_at.desc,id.desc",
    limit: String(MAX_HISTORY)
  });

  const rows = await supabaseRequest(
    `${MEMORY_URL}?${params.toString()}`
  );

  if (!Array.isArray(rows)) {
    throw new Error("Invalid memory response");
  }

  return rows.reverse().map(row => ({
    role: row.role === "assistant" ? "model" : "user",
    parts: [{ text: row.content }]
  }));
}

async function saveConversation(
  conversationId,
  userMessage,
  assistantReply
) {
  const records = [
    {
      conversation_id: conversationId,
      role: "user",
      content: userMessage.slice(0, 30000)
    },
    {
      conversation_id: conversationId,
      role: "assistant",
      content: assistantReply.slice(0, 30000)
    }
  ];

  await supabaseRequest(MEMORY_URL, {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(records)
  });
}

async function checkMemoryConnection() {
  if (!isMemoryConfigured()) {
    throw new Error("Supabase URL or Secret Key is missing");
  }

  const params = new URLSearchParams({
    select: "id",
    limit: "1"
  });

  await supabaseRequest(`${MEMORY_URL}?${params.toString()}`);
  return true;
}

// ==========================================
// FILE PROCESSING
// ==========================================

function decodeBase64(value) {
  if (typeof value !== "string") {
    throw new Error("بيانات الملف غير صحيحة");
  }

  const cleaned = value.replace(/^data:[^,]*;base64,/, "");

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)) {
    throw new Error("صيغة الملف غير صحيحة");
  }

  const buffer = Buffer.from(cleaned, "base64");

  if (!buffer.length || buffer.length > MAX_FILE_SIZE) {
    throw new Error("حجم الملف غير مسموح");
  }

  return buffer;
}

async function extractFileText(file) {
  const name = String(file.name || "file").slice(0, 180);
  const mime = String(file.mimeType || "").toLowerCase();
  const buffer = decodeBase64(file.data);

  if (
    mime.startsWith("image/") &&
    ["image/png", "image/jpeg", "image/webp"].includes(mime)
  ) {
    return {
      name,
      mime,
      buffer,
      image: true,
      text: ""
    };
  }

  if (
    mime === "application/pdf" ||
    name.toLowerCase().endsWith(".pdf")
  ) {
    const pdfParse = require("pdf-parse");
    const result = await pdfParse(buffer);

    return {
      name,
      mime: "application/pdf",
      image: false,
      text: String(result.text || "").slice(0, 25000)
    };
  }

  if (
    mime.includes("wordprocessingml") ||
    name.toLowerCase().endsWith(".docx")
  ) {
    const mammoth = require("mammoth");
    const result = await mammoth.extractRawText({ buffer });

    return {
      name,
      mime,
      image: false,
      text: String(result.value || "").slice(0, 25000)
    };
  }

  const textExtensions = [
    ".txt", ".md", ".js", ".jsx", ".ts", ".tsx",
    ".json", ".html", ".css", ".py", ".java",
    ".c", ".cpp", ".cs", ".gd", ".sql", ".xml",
    ".yaml", ".yml", ".sh", ".csv", ".log"
  ];

  const ext = path.extname(name).toLowerCase();

  if (
    mime.startsWith("text/") ||
    textExtensions.includes(ext) ||
    mime === "application/json"
  ) {
    return {
      name,
      mime,
      image: false,
      text: buffer.toString("utf8").slice(0, 25000)
    };
  }

  throw new Error(`نوع الملف غير مدعوم: ${name}`);
}

async function processAttachments(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return { parts: [], descriptions: [] };
  }

  if (files.length > MAX_FILES) {
    throw new Error(`الحد الأقصى ${MAX_FILES} ملفات`);
  }

  const parts = [];
  const descriptions = [];

  for (const file of files) {
    const result = await extractFileText(file);

    descriptions.push(result.name);

    if (result.image) {
      parts.push({
        inlineData: {
          mimeType: result.mime,
          data: result.buffer.toString("base64")
        }
      });
    } else {
      parts.push({
        text:
          `\n\n--- محتوى الملف: ${result.name} ---\n` +
          result.text +
          "\n--- نهاية الملف ---\n"
      });
    }
  }

  return { parts, descriptions };
}

// ==========================================
// GEMINI ENGINE
// ==========================================

async function callGemini(history, extraInstruction = "") {
  if (!API_KEY) {
    throw new Error("AI_API_KEY is missing");
  }

  const contents = history.map(item => ({
    role: item.role,
    parts: item.parts
  }));

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${AI_MODEL}:generateContent?key=${encodeURIComponent(API_KEY)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{
                text: SYSTEM_INSTRUCTION +
                  (extraInstruction ? "\n\n" + extraInstruction : "")
              }]
            },
            contents,
            generationConfig: {
              temperature: 0.65,
              maxOutputTokens: 8192,
              topP: 0.9
            }
          }),
          signal: AbortSignal.timeout(120000)
        }
      );

      const data = await response.json();

      if (response.ok) {
        const reply = data.candidates?.[0]?.content?.parts
          ?.map(part => part.text || "")
          .join("") || "";

        if (!reply) {
          throw new Error("Gemini returned an empty response");
        }

        return reply;
      }

      const retryable = [429, 500, 502, 503, 504]
        .includes(response.status);

      if (!retryable || attempt === 3) {
        throw new Error(
          data.error?.message || `Gemini API Error: ${response.status}`
        );
      }
    } catch (error) {
      const retryable =
        error.name === "TimeoutError" ||
        error.name === "TypeError" ||
        String(error.message).includes("429") ||
        String(error.message).includes("503");

      if (!retryable || attempt === 3) throw error;
    }

    await sleep(1000 * Math.pow(2, attempt - 1));
  }

  throw new Error("Gemini connection failed");
}

// ==========================================
// OTHER AI PROVIDERS
// ==========================================

async function callOpenAICompatible(name, message, history) {
  const config = PROVIDERS[name];

  if (!config?.key || !config?.model) {
    throw new Error(`${name} is not configured`);
  }

  const messages = [
    { role: "system", content: SYSTEM_INSTRUCTION },
    ...history.map(item => ({
      role: item.role === "model" ? "assistant" : "user",
      content: item.parts.map(p => p.text || "").join("\n")
    })),
    { role: "user", content: message }
  ];

  const response = await fetch(config.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: 0.6
    }),
    signal: AbortSignal.timeout(120000)
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.error?.message || `${name} HTTP ${response.status}`
    );
  }

  const reply = data.choices?.[0]?.message?.content;

  if (typeof reply !== "string" || !reply.trim()) {
    throw new Error(`${name} returned an empty response`);
  }

  return reply;
}

async function callAnthropic(message, history) {
  const config = PROVIDERS.anthropic;

  if (!config.key || !config.model) {
    throw new Error("Anthropic is not configured");
  }

  const messages = history.map(item => ({
    role: item.role === "model" ? "assistant" : "user",
    content: item.parts.map(p => p.text || "").join("\n")
  }));

  messages.push({ role: "user", content: message });

  const response = await fetch(config.url, {
    method: "POST",
    headers: {
      "x-api-key": config.key,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 4096,
      system: SYSTEM_INSTRUCTION,
      messages
    }),
    signal: AbortSignal.timeout(120000)
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.error?.message || `Anthropic HTTP ${response.status}`
    );
  }

  const reply = (data.content || [])
    .filter(item => item.type === "text")
    .map(item => item.text)
    .join("\n");

  if (!reply.trim()) {
    throw new Error("Anthropic returned an empty response");
  }

  return reply;
}

async function callProvider(name, message, history) {
  if (name === "anthropic") {
    return callAnthropic(message, history);
  }

  return callOpenAICompatible(name, message, history);
}

// ==========================================
// ALL AI COLLABORATION
// ==========================================

async function runAllAI(message, history) {
  const names = Object.keys(PROVIDERS).filter(name => {
    const config = PROVIDERS[name];
    return Boolean(config.key && config.model);
  });

  const jobs = [
    (async () => ({
      provider: "gemini",
      reply: await callGemini(history)
    }))()
  ];

  for (const name of names) {
    jobs.push(
      (async () => ({
        provider: name,
        reply: await callProvider(name, message, history)
      }))()
    );
  }

  const results = await Promise.allSettled(jobs);

  const successful = [];
  const failures = [];

  for (const result of results) {
    if (result.status === "fulfilled") {
      successful.push(result.value);
    } else {
      failures.push(safeError(result.reason));
    }
  }

  if (!successful.length) {
    throw new Error("لم يتمكن أي نموذج من الإجابة");
  }

  if (successful.length === 1) {
    return {
      reply: successful[0].reply,
      providers: successful.map(item => item.provider),
      failures
    };
  }

  const combined = successful.map(item =>
    `### إجابة ${item.provider}\n${item.reply}`
  ).join("\n\n");

  const synthesisHistory = [{
    role: "user",
    parts: [{
      text:
        "قارن إجابات النماذج التالية، واكتشف نقاط الاتفاق والاختلاف، " +
        "ثم قدم إجابة نهائية دقيقة ومتكاملة بلغة المستخدم.\n\n" +
        combined
    }]
  }];

  let finalReply;

  try {
    finalReply = await callGemini(
      synthesisHistory,
      "أنت منسق فريق متعدد النماذج. لا تنسب معلومة إلى مصدر لم يقدمها."
    );
  } catch {
    finalReply = combined;
  }

  return {
    reply: finalReply,
    providers: successful.map(item => item.provider),
    failures
  };
}

// ==========================================
// MANUS MODE
// ==========================================

async function runManus(message, history) {
  const planningPrompt = [
    "أنت MANUS MODE في Kingdoms AI.",
    "حلل المهمة وأنشئ خطة تنفيذ عملية.",
    "أعد JSON فقط بهذا الشكل:",
    '{"goal":"...","steps":["...","..."]}',
    "اجعل عدد الخطوات بين 2 و5.",
    "لا تقترح إجراءً خارجياً غير متاح.",
    "المهمة:",
    message
  ].join("\n");

  const planText = await callGemini([
    { role: "user", parts: [{ text: planningPrompt }] }
  ]);

  let plan;

  try {
    const cleaned = planText
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();

    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");

    plan = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return {
      reply:
        "## خطة MANUS\n\n" +
        planText +
        "\n\nتعذر تحويل الخطة إلى خطوات منظمة. لم يتم تنفيذ أي إجراء خارجي.",
      steps: []
    };
  }

  if (!Array.isArray(plan.steps)) {
    throw new Error("MANUS returned an invalid plan");
  }

  const steps = plan.steps.slice(0, 5);
  const results = [];

  for (let i = 0; i < steps.length; i++) {
    const stepPrompt = [
      `المهمة الأصلية: ${message}`,
      `الهدف: ${plan.goal || message}`,
      `الخطوة ${i + 1} من ${steps.length}: ${steps[i]}`,
      "نفذ هذه الخطوة معرفياً باستخدام قدراتك الحالية.",
      "إذا كانت تتطلب أداة خارجية غير متاحة، اذكر ذلك بوضوح.",
      "قدم نتيجة عملية مختصرة."
    ].join("\n");

    const result = await callGemini([
      { role: "user", parts: [{ text: stepPrompt }] }
    ]);

    results.push({
      step: steps[i],
      result
    });
  }

  const finalPrompt = [
    "أنت مدير تنفيذ MANUS.",
    "لخص النتائج التالية في تقرير نهائي.",
    "افصل بين ما تم إنجازه فعلياً وما يحتاج أدوات خارجية.",
    "لا تدّع تنفيذ عمليات لم تحدث.",
    JSON.stringify({
      goal: plan.goal,
      results
    })
  ].join("\n");

  const finalReply = await callGemini([
    { role: "user", parts: [{ text: finalPrompt }] }
  ]);

  return {
    reply:
      "## MANUS MODE\n\n" +
      `**الهدف:** ${plan.goal || message}\n\n` +
      "### مراحل التنفيذ\n\n" +
      steps.map((step, i) =>
        `${i + 1}. ${step}`
      ).join("\n") +
      "\n\n### التقرير النهائي\n\n" +
      finalReply,
    steps
  };
}

// ==========================================
// CHAT API
// ==========================================

async function handleChat(req, res) {
  let body;

  try {
    body = await readBody(req);
  } catch (error) {
    return sendJSON(res, 400, {
      error: "Invalid request",
      details: error.message
    });
  }

  const message = typeof body.message === "string"
    ? body.message.trim()
    : "";

  if (!message) {
    return sendJSON(res, 400, {
      error: "Empty message",
      details: "اكتب رسالة أولاً"
    });
  }

  if (message.length > 30000) {
    return sendJSON(res, 413, {
      error: "Message too long"
    });
  }

  const conversationId =
    typeof body.conversationId === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(body.conversationId)
      ? body.conversationId
      : "default";

  const mode = ["chat", "manus", "all"].includes(body.mode)
    ? body.mode
    : "chat";

  try {
    const history = await loa
