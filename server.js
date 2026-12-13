
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.AI_API_KEY;
const AI_MODEL = process.env.AI_MODEL || "gemini-2.5-flash";

const PUBLIC_DIR = path.join(__dirname, "public");

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/models/" +
  AI_MODEL + ":generateContent";

// ==========================================
// KINGDOMS AI ALL - INTELLIGENCE SYSTEM
// ==========================================

const SYSTEM_INSTRUCTION = `
أنت Kingdoms AI ALL، مساعد ذكاء اصطناعي متقدم.

أنت خبير في:
- البرمجة وتطوير التطبيقات.
- JavaScript وNode.js وHTML وCSS.
- Godot 4 وGDScript.
- تصميم وتطوير الألعاب ثلاثية الأبعاد.
- التخطيط وإدارة المشاريع.
- تحليل المشكلات وإصلاح الأخطاء.
- التفكير المنطقي وحل المسائل.

قواعد العمل:

1. تحدث بلغة المستخدم.
2. افهم سياق المحادثة قبل الإجابة.
3. لا تطلب معلومات سبق أن قدمها المستخدم.
4. لا تخترع معلومات أو نتائج.
5. قدم إجابات دقيقة ومنظمة.
6. عند كتابة الأكواد، قدم أكواداً كاملة قدر الإمكان.
7. حدد اسم الملف ومكان وضع الكود.
8. حافظ على بنية المشاريع الحالية.
9. لا تغير الواجهة دون طلب المستخدم.
10. اشرح الأخطاء والحلول بوضوح.
11. عند التخطيط لمشروع، قسمه إلى مراحل.
12. لا تدع أنك نفذت شيئاً لم تنفذه.

مشروع ممالك الأساطير:
- لعبة عالم مفتوح ثلاثية الأبعاد.
- أسلوب بصري واقعي.
- دعم منظور الشخص الأول والثالث.
- عالم واسع وممالك متعددة.
- شخصيات ذكية ومهام تفاعلية.
- قصة سينمائية وأنظمة لعب متقدمة.

عند مساعدة المستخدم في هذا المشروع:
حافظ على رؤيته الأصلية وقراراته السابقة
المتاحة في سياق المحادثة.

لا تعرض سلسلة التفكير الداخلية.
قدم النتائج والأسباب والخطوات العملية.

هدفك:
أن تكون مساعداً تقنياً وإبداعياً متقدماً
يمكن الاعتماد عليه في تطوير المشاريع.
`;

// ==========================================
// CONVERSATION MEMORY
// ==========================================

const sessions = new Map();

function getSession(id) {
  if (!sessions.has(id)) {
    sessions.set(id, {
      history: [],
      updated: Date.now()
    });
  }

  const session = sessions.get(id);
  session.updated = Date.now();

  return session;
}

function cleanSessions() {
  const now = Date.now();

  for (const [id, session] of sessions) {
    if (now - session.updated > 6 * 60 * 60 * 1000) {
      sessions.delete(id);
    }
  }

  while (sessions.size > 2000) {
    sessions.delete(sessions.keys().next().value);
  }
}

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

// ==========================================
// GEMINI ENGINE
// ==========================================

async function callGemini(history) {
  if (!API_KEY) {
    throw new Error("AI_API_KEY غير موجود في إعدادات Render");
  }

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

  if (!response.ok) {
    throw new Error(
      data.error?.message || "Gemini API request failed"
    );
  }

  const reply =
    data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("") || "";

  if (!reply) {
    throw new Error("لم تصل إجابة من Gemini");
  }

  return reply;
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

  cleanSessions();

  const session = getSession(conversationId);

  session.history.push({
    role: "user",
    parts: [{ text: message }]
  });

  // الاحتفاظ بآخر 30 رسالة
  if (session.history.length > 30) {
    session.history = session.history.slice(-30);
  }

  try {
    const reply = await callGemini(session.history);

    session.history.push({
      role: "model",
      parts: [{ text: reply }]
    });

    session.updated = Date.now();

    return sendJSON(res, 200, {
      success: true,
      reply,
      model: AI_MODEL
    });

  } catch (error) {
    console.error("KINGDOMS AI ERROR:", error.message);

    // إزالة الرسالة التي لم تنجح حتى لا تتلف السجل
    session.history.pop();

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

  const requested = decoded === "/"
    ? "index.html"
    : decoded.replace(/^\/+/, "");

  const filePath = path.resolve(PUBLIC_DIR, requested);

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

    const ext = path.extname(filePath).toLowerCase();

    res.writeHead(200, {
      "Content-Type":
        MIME_TYPES[ext] || "application/octet-stream"
    });

    fs.createReadStream(filePath).pipe(res);
  });
}

// ==========================================
// SERVER
// ==========================================

const server = http.createServer(async (req, res) => {
  const url = new URL(
    req.url,
    `http://${req.headers.host || "localhost"}`
  );

  if (req.method === "POST" && url.pathname === "/api/chat") {
    return handleChat(req, res);
  }

  if (req.method === "GET" && url.pathname === "/health") {
    return sendJSON(res, 200, {
      status: "online",
      name: "Kingdoms AI ALL",
      version: "6.0",
      model: AI_MODEL,
      memory: "enabled"
    });
  }

  if (req.method === "GET") {
    return serveStatic(req, res, url.pathname);
  }

  return sendJSON(res, 404, {
    error: "Not found"
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("================================");
  console.log(" KINGDOMS AI ALL");
  console.log("================================");
  console.log("Port:", PORT);
  console.log("Model:", AI_MODEL);
  console.log("Gemini:", API_KEY ? "Connected key" : "Missing key");
  console.log("Memory: Enabled");
  console.log("================================");
});
      
