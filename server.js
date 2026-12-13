
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.AI_API_KEY;
const MODEL = process.env.AI_MODEL || "gemini-2.5-flash";

const HTML_FILE = path.join(__dirname, "public", "index.html");

const rateLimits = new Map();
const RATE_WINDOW = 60 * 1000;
const MAX_REQUESTS = 12;

function sendJSON(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8"
  });
  res.end(JSON.stringify(data));
}

function checkRateLimit(ip) {
  const now = Date.now();
  let entry = rateLimits.get(ip);

  if (!entry || now - entry.start > RATE_WINDOW) {
    entry = { start: now, count: 0 };
  }

  entry.count++;
  rateLimits.set(ip, entry);

  return entry.count <= MAX_REQUESTS;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    let tooLarge = false;

    req.on("data", chunk => {
      if (tooLarge) return;

      body += chunk.toString();

      if (body.length > 100000) {
        tooLarge = true;
        reject(new Error("BODY_TOO_LARGE"));
      }
    });

    req.on("end", () => {
      if (!tooLarge) resolve(body);
    });

    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type"
  );

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const pathname = new URL(
    req.url,
    "http://localhost"
  ).pathname;

  // Health check
  if (req.method === "GET" && pathname === "/health") {
    return sendJSON(res, 200, {
      status: "online",
      name: "Kingdoms AI Core",
      version: "3.0.0"
    });
  }

  // Website interface
  if (
    req.method === "GET" &&
    (pathname === "/" || pathname === "/index.html")
  ) {
    try {
      const html = await fs.promises.readFile(
        HTML_FILE,
        "utf8"
      );

      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8"
      });

      return res.end(html);
    } catch (error) {
      return sendJSON(res, 404, {
        error: "Website interface not found"
      });
    }
  }

  // AI chat
  if (req.method === "POST" && pathname === "/api/chat") {
    if (!API_KEY) {
      return sendJSON(res, 503, {
        error: "AI_API_KEY is not configured"
      });
    }

    const ip = (
      req.headers["x-forwarded-for"] || "unknown"
    ).split(",")[0].trim();

    if (!checkRateLimit(ip)) {
      return sendJSON(res, 429, {
        error: "Too many requests. Please wait."
      });
    }

    try {
      const rawBody = await readBody(req);
      const data = JSON.parse(rawBody);
      const message = data.message;

      if (
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 10000
      ) {
        return sendJSON(res, 400, {
          error: "Please send a valid message."
        });
      }

      const endpoint =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(MODEL) +
        ":generateContent";

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": API_KEY
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text:
                "You are Kingdoms AI Core, an assistant for " +
                "the Kingdoms of Legends game project. " +
                "Help with programming, Godot, game design, " +
                "world building and general questions. " +
                "Respond clearly and helpfully."
            }]
          },
          contents: [{
            role: "user",
            parts: [{ text: message }]
          }],
          generationConfig: {
            maxOutputTokens: 1024
          }
        }),
        signal: AbortSignal.timeout(30000)
      });

      const result = await response.json();

      if (!response.ok) {
        console.error(
          "Gemini error:",
          response.status,
          result.error?.message || "Unknown error"
        );

        return sendJSON(res, 502, {
          error: "Gemini request failed",
          status: response.status
        });
      }

      const reply = (
        result.candidates?.[0]?.content?.parts || []
      )
        .map(part => part.text || "")
        .join("")
        .trim();

      if (!reply) {
        return sendJSON(res, 502, {
          error: "Gemini returned no text."
        });
      }

      return sendJSON(res, 200, {
        success: true,
        reply: reply,
        model: MODEL
      });

    } catch (error) {
      console.error("Chat error:", error.message);

      if (error.message === "BODY_TOO_LARGE") {
        return sendJSON(res, 413, {
          error: "Message is too large."
        });
      }

      if (error.name === "TimeoutError") {
        return sendJSON(res, 504, {
          error: "AI request timed out."
        });
      }

      return sendJSON(res, 500, {
        error: "Internal server error."
      });
    }
  }

  return sendJSON(res, 404, {
    error: "Not found"
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(
    "Kingdoms AI Core v3.0 is running on port " + PORT
  );
});
