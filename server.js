
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.AI_API_KEY;

const AI_MODEL = "gemini-3.5-flash-lite";

const SUPABASE_URL = (process.env.SUPABASE_URL || "")
  .replace(/\/+$/, "");

const SUPABASE_SECRET_KEY =
  process.env.SUPABASE_SECRET_KEY || "";

const PUBLIC_DIR = path.join(__dirname, "public");

const GEMINI_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/${AI_MODEL}:generateContent`;

const MEMORY_URL =
  SUPABASE_URL
    ? `${SUPABASE_URL}/rest/v1/chat_memory`
    : "";

// ==========================================
// KINGDOMS AI 7.0 ALL
// ==========================================

const SYSTEM_INSTRUCTION = `
أنت Kingdoms AI ALL الإصدار 7.0.

أنت مساعد ذكاء اصطناعي تقني وإبداعي متقدم.

مجالات خبرتك:

1. البرمجة:
- JavaScript
- Node.js
- Python
- HTML وCSS
- تطوير تطبيقات الويب
- APIs
- قواعد البيانات
- إصلاح الأخطاء البرمجية.

2. تطوير الألعاب:
- Godot 4
- GDScript
- تصميم الألعاب ثلاثية الأبعاد.
- أنظمة الشخصيات والحركة.
- الذكاء الاصطناعي داخل الألعاب.
- تصميم العوالم والمهام.
- أنظمة الحفظ والتقدم.

3. التحليل:
- تحليل المشكلات المعقدة.
- اكتشاف أسباب الأخطاء.
- تقسيم المشكلات إلى خطوات.
- مقارنة الحلول.
- تقييم المخاطر التقنية.

4. إدارة المشاريع:
- إنشاء خطط تطوير.
- تقسيم المشاريع إلى مراحل.
- متابعة المهام.
- تحديد الأولويات.
- تنظيم الملفات والأكواد.

قواعد العمل:

- تحدث بلغة المستخدم.
- افهم سياق المحادثة قبل الإجابة.
- استفد من الرسائل السابقة المتاحة.
- لا تطلب معلومات سبق تقديمها.
- لا تخترع نتائج أو معلومات.
- لا تدّع تنفيذ شيء لم تنفذه.
- قدم الأكواد كاملة عندما يكون ذلك مناسباً.
- اذكر اسم الملف ومكان وضع الكود.
- حافظ على بنية المشروع الحالية.
- لا تغير الواجهة دون طلب.
- اشرح الأخطاء بطريقة واضحة.
- قسم الأعمال الكبيرة إلى مراحل صغيرة.
- لا تعرض سلسلة التفكير الداخلية.
- قدم النتائج والأسباب والخطوات العملية.

مشروع ممالك الأساطير:

- لعبة عالم مفتوح ثلاثية الأبعاد.
- رسومات واقعية.
- منظور الشخص الأول والثالث.
- ممالك وعوالم متعددة.
- شخصيات ذكية.
- مهام تفاعلية.
- قصة سينمائية.
- أنظمة لعب متقدمة.

حافظ على قرارات المشروع السابقة
الموجودة في سياق المحادثة.

هدفك:
أن تكون مساعداً تقنياً وإبداعياً متقدماً
يمكن الاعتماد عليه في تطوير المشاريع.
`;

// ==========================================
// HTTP HELPERS
// ==========================================

function sendJSON(res, status, data) {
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

    req.on("data", chunk => {
      size += chunk.length;

      if (size > 1024 * 1024) {
        reject(new Error("حجم الطلب كبير جداً"));
        req.destroy();
        return;
      }

      body += chunk;
    });

    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("بيانات غير صحيحة"));
      }
    });

    req.on("error", reject);
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ==========================================
// SUPABASE MEMORY ENGINE
// ==========================================

function isMemoryConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_SECRET_KEY);
}

async function supabaseRequest(url, options = {}) {
  if (!isMemoryConfigured()) {
    throw new Error(
      "إعدادات Supabase غير مكتملة في Render"
    );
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

  const text = await response.text();

  let data = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    const message =
      data?.message ||
      data?.error ||
      data?.hint ||
      `Supabase Error: ${response.status}`;

    throw new Error(message);
  }

  return data;
}

// تحميل آخر 30 رسالة من قاعدة البيانات

async function loadConversation(conversationId) {
  const params = new URLSearchParams({
    select: "role,content",
    conversation_id: `eq.${conversationId}`,
    order: "created_at.desc,id.desc",
    limit: "30"
  });

  const rows = await supabaseRequest(
    `${MEMORY_URL}?${params.toString()}`
  );

  if (!Array.isArray(rows)) {
    throw new Error("تعذر قراءة ذاكرة المحادثة");
  }

  // Supabase يخزن assistant
  // وGemini يحتاج model

  return rows.reverse().map(row => ({
    role: row.role === "assistant" ? "model" : "user",
    parts: [
      { text: row.content }
    ]
  }));
}

// حفظ رسائل المحادثة بصورة دائمة

async function saveConversation(
  conversationId,
  userMessage,
  assistantReply
) {
  const records = [
    {
      conversation_id: conversationId,
      role: "user",
      content: userMessage
    },
    {
      conversation_id: conversationId,
      role: "assistant",
      content: assistantReply
    }
  ];

  await supabaseRequest(MEMORY_URL, {
    method: "POST",

    headers: {
      "Prefer": "return=minimal"
    },

    body: JSON.stringify(records)
  });
}

// اختبار الاتصال بقاعدة البيانات

async function checkMemoryConnection() {
  if (!isMemoryConfigured()) {
    return false;
  }

  const params = new URLSearchParams({
    select: "id",
    limit: "1"
  });

  await supabaseRequest(
    `${MEMORY_URL}?${params.toString()}`
  );

  return true;
}

// ==========================================
// GEMINI ENGINE WITH RETRIES
// ==========================================

async function callGemini(history) {
  if (!API_KEY) {
    throw new Error(
      "AI_API_KEY غير موجود في إعدادات Render"
    );
  }

  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response;
    let data;

    try {
      response = await fetch(
        `${GEMINI_URL}?key=${encodeURIComponent(API_KEY)}`,
        {
          method: "POST",

          headers: {
            "Content-Type": "application/json"
          },

          body: JSON.stringify({
            systemInstruction: {
              parts: [
                { text: SYSTEM_INSTRUCTION }
              ]
            },

            contents: history,

            generationConfig: {
              temperature: 0.65,
              maxOutputTokens: 8192,
              topP: 0.9
            }
          }),

          signal: AbortSignal.timeout(120000)
        }
      );

      data = await response.json();

      if (response.ok) {
        const reply =
          data.candidates?.[0]?.content?.parts
            ?.map(part => part.text || "")
            .join("") || "";

        if (!reply) {
          throw new Error(
            "لم تصل إجابة صالحة من Gemini"
          );
        }

        return reply;
      }

      const retryable = [
        429, 500, 502, 503, 504
      ].includes(response.status);

      if (!retryable || attempt === maxAttempts) {
        throw new Error(
          data.error?.message ||
          `Gemini API Error: ${response.status}`
        );
      }

    } catch (error) {
      if (
        attempt === maxAttempts ||
        (
          error.name !== "TimeoutError" &&
          error.name !== "TypeError" &&
          !String(error.message).includes("429") &&
          !String(error.message).includes("503")
        )
      ) {
        throw error;
      }
    }

    await sleep(1000 * Math.pow(2, attempt - 1));
  }

  throw new Error("تعذر الاتصال بـ Gemini");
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

  const message =
    typeof body.message === "string"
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

  try {
    // استرجاع الذاكرة الدائمة

    const history =
      await loadConversation(conversationId);

    // إضافة رسالة المستخدم

    history.push({
      role: "user",
      parts: [
        { text: message }
      ]
    });

    // الاحتفاظ بآخر 30 رسالة في سياق Gemini

    const limitedHistory = history.slice(-30);

    // تشغيل Gemini

    const reply = await callGemini(limitedHistory);

    // حفظ الرسالتين في Supabase

    await saveConversation(
      conversationId,
      message,
      reply
    );

    return sendJSON(res, 200, {
      success: true,
      reply,
      model: AI_MODEL,
      memory: "persistent"
    });

  } catch (error) {
    console.error(
      "KINGDOMS AI ERROR:",
      error.message
    );

    return sendJSON(res, 500, {
      error: "AI request failed",
      details: error.message
    });
  }
}

// ==========================================
// STATIC FILES
// ==========================================

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function serveStatic(req, res, pathname) {
  let decoded;

  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return sendJSON(res, 400, {
      error: "Invalid URL"
    });
  }

  const requested =
    decoded === "/"
      ? "index.html"
      : decoded.replace(/^\/+/, "");

  const filePath =
    path.resolve(PUBLIC_DIR, requested);

  if (
    filePath !== PUBLIC_DIR &&
    !filePath.startsWith(PUBLIC_DIR + path.sep)
  ) {
    return sendJSON(res, 403, {
      error: "Forbidden"
    });
  }

  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) {
      return sendJSON(res, 404, {
        error: "Not found"
      });
    }

    const ext =
      path.extname(filePath).toLowerCase();

    res.writeHead(200, {
      "Content-Type":
        MIME_TYPES[ext] ||
        "application/octet-stream"
    });

    fs.createReadStream(filePath).pipe(res);
  });
}

// ==========================================
// SERVER
// ==========================================

const server = http.createServer(
  async (req, res) => {
    const url = new URL(
      req.url,
      `http://${req.headers.host || "localhost"}`
    );

    if (
      req.method === "POST" &&
      url.pathname === "/api/chat"
    ) {
      return handleChat(req, res);
    }

    if (
      req.method === "GET" &&
      url.pathname === "/health"
    ) {
      let memoryStatus = "not_configured";

      try {
        const connected =
          await checkMemoryConnection();

        memoryStatus = connected
          ? "connected"
          : "disconnected";

      } catch (error) {
        console.error(
          "MEMORY CHECK ERROR:",
          error.message
        );

        memoryStatus = "error";
      }

      return sendJSON(res, 200, {
        status: "online",
        name: "Kingdoms AI ALL",
        version: "7.0",
        model: AI_MODEL,
        gemini: API_KEY ? "configured" : "missing",
        memory: memoryStatus
      });
    }

    if (req.method === "GET") {
      return serveStatic(req, res, url.pathname);
    }

    return sendJSON(res, 404, {
      error: "Not found"
    });
  }
);

// ==========================================
// START
// ==========================================

server.listen(PORT, "0.0.0.0", () => {
  console.log("================================");
  console.log(" KINGDOMS AI ALL 7.0");
  console.log("================================");
  console.log("Port:", PORT);
  console.log("Model:", AI_MODEL);
  console.log("Gemini:", API_KEY ? "Configured" : "Missing");
  console.log(
    "Supabase:",
    isMemoryConfigured() ? "Configured" : "Missing"
  );
  console.log("Memory: Persistent");
  console.log("================================");
});
      
