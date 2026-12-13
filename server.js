
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.AI_API_KEY;
const AI_MODEL = "gemini-3.5-flash-lite";

const PUBLIC_DIR = path.join(__dirname, "public");

function sendJSON(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8"
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/health") {
    return sendJSON(res, 200, {
      status: "online",
      name: "Kingdoms AI Core",
      version: "3.0.0",
      model: AI_MODEL
    });
  }

  if (url.pathname === "/api/chat" && req.method === "POST") {
    if (!API_KEY) {
      return sendJSON(res, 500, {
        error: "AI_API_KEY is missing"
      });
    }

    try {
      let body = "";

      for await (const chunk of req) {
        body += chunk;

        if (body.length > 100000) {
          return sendJSON(res, 413, {
            error: "Message too large"
          });
        }
      }

      let data;

      try {
        data = JSON.parse(body);
      } catch {
        return sendJSON(res, 400, {
          error: "Invalid JSON"
        });
      }

      const message = String(data.message || "").trim();

      if (!message) {
        return sendJSON(res, 400, {
          error: "Message is required"
        });
      }

      const response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": API_KEY
          },
          body: JSON.stringify({
            model: AI_MODEL,
            input: message,
            store: false
          })
        }
      );

      const result = await response.json();

      if (!response.ok) {
        console.error("Gemini API error:", result);

        return sendJSON(res, response.status, {
          error: "Gemini request failed",
          details:
            result.error?.message ||
            result.message ||
            JSON.stringify(result)
        });
      }

      const reply =
        (result.steps || [])
          .filter(step => step.type === "model_output")
          .flatMap(step => step.content || [])
          .filter(item => item.type === "text")
          .map(item => item.text || "")
          .join("\n") ||
        result.output_text ||
        "";

      if (!reply) {
        console.error("Empty Gemini response:", result);

        return sendJSON(res, 502, {
          error: "Gemini returned an empty response",
          details: JSON.stringify(result)
        });
      }

      return sendJSON(res, 200, {
        reply,
        model: AI_MODEL
      });

    } catch (error) {
      console.error("Server error:", error);

      return sendJSON(res, 500, {
        error: "Server error",
        details: error.message
      });
    }
  }

  if (req.method === "GET") {
    let relativePath;

    try {
      relativePath = url.pathname === "/"
        ? "index.html"
        : decodeURIComponent(url.pathname).replace(/^\/+/, "");
    } catch {
      return sendJSON(res, 400, {
        error: "Invalid URL"
      });
    }

    const filePath = path.resolve(PUBLIC_DIR, relativePath);

    if (
      !filePath.startsWith(PUBLIC_DIR + path.sep) &&
      filePath !== path.join(PUBLIC_DIR, "index.html")
    ) {
      res.writeHead(403);
      return res.end("Forbidden");
    }

    fs.readFile(filePath, (error, content) => {
      if (error) {
        res.writeHead(404, {
          "Content-Type": "text/plain; charset=utf-8"
        });
        return res.end("Not found");
      }

      const ext = path.extname(filePath).toLowerCase();

      const types = {
        ".html": "text/html; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".json": "application/json",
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

    return;
  }

  return sendJSON(res, 404, {
    error: "Not found"
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Kingdoms AI Core running on port " + PORT);
  console.log("Version: 3.0.0");
  console.log("Gemini model: " + AI_MODEL);
});
            
