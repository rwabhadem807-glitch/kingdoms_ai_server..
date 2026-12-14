
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.AI_API_KEY;
const AI_MODEL = "gemini-3.5-flash-lite";

const PUBLIC_DIR = path.join(__dirname, "public");

// ==========================================
// SUPABASE CONFIGURATION
// ==========================================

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
  console.error("SUPABASE URL CONFIG ERROR:", error.message);
}

const GEMINI_URL =
  `https://generativelanguage.googleapis.com/v1beta/models/${AI_MODEL}:generateContent`;

// ==========================================
// KINGDOMS AI 7.1 ALL
// ==========================================

const SYSTEM_INSTRUCTION = `
أنت Kingdoms AI ALL الإصدار 7.1.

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
    let finished = false;

    req.on("data", chunk => {
      if (finished) return;

      size += chunk.length;

      if (size > 1024 * 1024) {
        finished = true;
        reject(new Error("حجم الطلب كبير جداً"));
        return;
      }

      body += chunk;
    });

    req.on("end", () => {
      if (finished) return;

      try {
        resolve(JSON.parse(body || "{}"));
      } catch {
        reject(new Error("بيانات غير صحيحة"));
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

// ==========================================
// SUPABASE MEMORY ENGINE
// ==========================================

function isMemoryConfigured() {
  return Boolean(
    MEMORY_URL &&
    SUPABASE_SECRET_KEY
  );
}

async function supabaseRequest(url, options = {}) {
  if (!isMemoryConfigured()) {
    throw new Error(
      "Supabase configuration is incomplete"
    );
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
    data = responseText
      ? JSON.parse(responseText)
      : null;
  } catch {
    data = responseText;
  }

  if (!response.ok) {
    const message =
      data?.message ||
      data?.error ||
      data?.hint ||
      `Supabase HTTP ${response.status}`;

    throw new Error(message);
  }

  return data;
}

// تحميل المحادثة

async function loadConversation(conversationId) {
  const params = new URLSearchParams({
    select: "role,content",
    conversation_id: `eq.${conversationId}`,
    order: "created_at.desc,id.desc",
    limit: "30"
  });

  const url = `${MEMORY_URL}?${params.toString()}`;

  const rows = await supabaseRequest(url);

  if (!Array.isArray(rows)) {
    throw new Error("Supabase returned invalid memory data");
  }

  return rows.reverse().map(row => ({
    role: row.role === "assistant" ? "model" : "user",
    parts: [
      { text: row.content }
    ]
  }));
}

// حفظ المحادثة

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

// اختبار الاتصال

async function checkMemoryConnection() {
  if (!isMemoryConfigured()) {
    throw new Error(
      "Supabase URL or Secret Key is missing"
    );
  }

  const params = new URLSearchParams({
    select: "id",
    limit: "1"
  });

  const url = `${MEMORY_URL}?${params.toString()}`;

  await supabaseRequest(url);

  return true;
}

// ==========================================
// GEMINI ENGINE
// ==========================================

async function callGemini(history) {
  if (!API_KEY) {
    throw new Error("AI_API_KEY is missing");
  }

  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetch(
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

      const data = await response.json();

      if (response.ok) {
        const reply =
          data.candidates?.[0]?.content?.parts
            ?.map(part => part.text || "")
            .join("") || "";

        if (!reply) {
          throw new Error("Gemini returned an empty response");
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
      const retryable =
        error.name === "TimeoutError" ||
        error.name === "TypeError" ||
        String(error.message).includes("429") ||
        String(error.message).includes("503");

      if (!retryable || attempt === maxAttempts) {
        throw error;
      }
    }

    await sleep(1000 * Math.pow(2, attempt - 1));
  }

  throw new Error("Gemini connection failed");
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
    const history =
      await loadConversation(conversationId);

    history.push({
      role: "user",
      parts: [
        { text: message }
      ]
    });

    const limitedHistory = history.slice(-30);

    const reply = await callGemini(limitedHistory);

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
    let url;

    try {
      url = new URL(
        req.url,
        `http://${req.headers.host || "localhost"}`
      );
    } catch {
      return sendJSON(res, 400, {
        error: "Invalid request URL"
      });
    }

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
      let memoryError = null;

      try {
        await checkMemoryConnection();
        memoryStatus = "connected";

      } catch (error) {
        memoryStatus = "error";
        memoryError = error.message;

        console.error(
          "MEMORY CHECK ERROR:",
          error.message
        );
      }

      return sendJSON(res, 200, {
        status: "online",
        name: "Kingdoms AI ALL",
        version: "7.1",
        model: AI_MODEL,
        gemini: API_KEY ? "configured" : "missing",
        memory: memoryStatus,
        memoryError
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
  console.log(" KINGDOMS AI ALL 7.1");
  console.log("================================");

  console.log("Port:", PORT);
  console.log("Model:", AI_MODEL);
  console.log("Gemini:", API_KEY ? "Configured" : "Missing");

  console.log(
    "Supabase:",
    isMemoryConfigured() ? "Configured" : "Missing"
  );

  console.log(
    "Supabase Host:",
    SUPABASE_HOST || "Invalid or missing"
  );

  console.log("Memory: Persistent");
  console.log("================================");
});
            
