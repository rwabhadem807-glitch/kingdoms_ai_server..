
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");

const API_KEY = process.env.AI_API_KEY || "";
const AI_MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

const SUPABASE_URL = (process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const SUPABASE_KEY = (process.env.SUPABASE_SECRET_KEY || "").trim();

const SYSTEM_INSTRUCTION = `
أنت Kingdoms AI ALL، مساعد ذكاء اصطناعي متقدم.
تحدث بلغة المستخدم.
ساعد في البرمجة والتطبيقات وقواعد البيانات والألعاب.
اشرح الحلول بوضوح ولا تدّع تنفيذ عمليات لم تنفذها.
لا تكشف الأسرار أو مفاتيح API.
مشروع ممالك الأساطير لعبة عالم مفتوح ثلاثية الأبعاد واقعية.
`;

function sendJSON(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", chunk => {
      data += chunk;
      if (data.length > 15 * 1024 * 1024) {
        reject(new Error("Request too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function memoryConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

async function supabaseRequest(endpoint, options = {}) {
  if (!memoryConfigured()) {
    throw new Error("Supabase is not configured");
  }

  const response = await fetch(
    SUPABASE_URL + "/rest/v1/" + endpoint,
    {
      ...options,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + SUPABASE_KEY,
        "Content-Type": "application/json",
        ...(options.headers || {})
      },
      signal: AbortSignal.timeout(15000)
    }
  );

  const text = await response.text();

  if (!response.ok) {
    throw new Error("Supabase HTTP " + response.status);
  }

  return text ? JSON.parse(text) : null;
}

async function loadMemory(id) {
  const params = new URLSearchParams({
    select: "role,content",
    conversation_id: "eq." + id,
    order: "created_at.desc,id.desc",
    limit: "30"
  });

  const rows = await supabaseRequest("chat_memory?" + params);

  return rows.reverse().map(row => ({
    role: row.role === "assistant" ? "model" : "user",
    parts: [{ text: row.content }]
  }));
}

async function saveMemory(id, question, answer) {
  await supabaseRequest("chat_memory", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify([
      {
        conversation_id: id,
        role: "user",
        content: question.slice(0, 30000)
      },
      {
        conversation_id: id,
        role: "assistant",
        content: answer.slice(0, 30000)
      }
    ])
  });
}

async function callGemini(history, instruction = "") {
  if (!API_KEY) {
    throw new Error("AI_API_KEY is missing");
  }

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(AI_MODEL) +
    ":generateContent?key=" + encodeURIComponent(API_KEY),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text: SYSTEM_INSTRUCTION + "\n" + instruction
          }]
        },
        contents: history,
        generationConfig: {
          temperature: 0.65,
          maxOutputTokens: 8192
        }
      }),
      signal: AbortSignal.timeout(120000)
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error?.message || "Gemini API error");
  }

  const answer = data.candidates?.[0]?.content?.parts
    ?.map(part => part.text || "")
    .join("") || "";

  if (!answer.trim()) {
    throw new Error("Gemini returned an empty response");
  }

  return answer;
}

async function handleChat(req, res) {
  let body;

  try {
    body = await readBody(req);
  } catch (error) {
    return sendJSON(res, 400, {
      error: error.message
    });
  }

  const message = typeof body.message === "string"
    ? body.message.trim()
    : "";

  if (!message) {
    return sendJSON(res, 400, {
      error: "اكتب رسالة أولاً"
    });
  }

  const id = typeof body.conversationId === "string" &&
    /^[a-zA-Z0-9_-]{1,100}$/.test(body.conversationId)
    ? body.conversationId
    : "default";

  try {
    let history = [];

    if (memoryConfigured()) {
      try {
        history = await loadMemory(id);
      } catch (error) {
        console.error("MEMORY LOAD:", error.message);
      }
    }

    history.push({
      role: "user",
      parts: [{ text: message }]
    });

    const mode = body.mode || "chat";

    let reply;

    if (mode === "manus") {
      const plan = await callGemini(history,
        "حلل المهمة وأنشئ خطة عملية من خطوات واضحة. لا تدّع تنفيذ عمليات خارجية."
      );
      reply = "## MANUS MODE\n\n" + plan;
    } else {
      reply = await callGemini(history);
    }

    if (memoryConfigured()) {
      try {
        await saveMemory(id, message, reply);
      } catch (error) {
        console.error("MEMORY SAVE:", error.message);
      }
    }

    return sendJSON(res, 200, {
      success: true,
      reply,
      conversationId: id,
      model: AI_MODEL,
      memory: memoryConfigured() ? "enabled" : "disabled",
      mode
    });

  } catch (error) {
    console.error("CHAT ERROR:", error);
    return sendJSON(res, 500, {
      error: "تعذر الحصول على إجابة",
      details: error.message
    });
  }
}

async function handleHealth(res) {
  let memory = "disabled";

  if (memoryConfigured()) {
    try {
      await supabaseRequest("chat_memory?select=id&limit=1");
      memory = "connected";
    } catch {
      memory = "error";
    }
  }

  sendJSON(res, 200, {
    status: "online",
    name: "Kingdoms AI ALL",
    version: "8.0-stable",
    model: AI_MODEL,
    gemini: API_KEY ? "configured" : "missing",
    memory
  });
}

function serveStatic(req, res) {
  let pathname;

  try {
    pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname
    );
  } catch {
    return sendJSON(res, 400, { error: "Invalid URL" });
  }

  if (pathname === "/") pathname = "/index.html";

  const filePath = path.resolve(PUBLIC_DIR, "." + pathname);

  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJSON(res, 403, { error: "Forbidden" });
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      return sendJSON(res, 404, { error: "Not found" });
    }

    const ext = path.extname(filePath).toLowerCase();

    const types = {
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

    res.writeHead(200, {
      "Content-Type": types[ext] || "application/octet-stream"
    });

    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    return handleHealth(res);
  }

  if (req.method === "GET" && req.url === "/api/status") {
    return sendJSON(res, 200, {
      name: "Kingdoms AI ALL",
      version: "8.0-stable",
      providers: {
        gemini: API_KEY ? "configured" : "missing"
      },
      memory: memoryConfigured()
    });
  }

  if (req.method === "POST" && req.url === "/api/chat") {
    return handleChat(req, res);
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJSON(res, 405, { error: "Method not allowed" });
  }

  return serveStatic(req, res);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Kingdoms AI ALL running on port " + PORT);
});

server.on("error", error => {
  console.error("SERVER ERROR:", error);
  process.exit(1);
});
        
