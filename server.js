
const http = require("http");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.AI_API_KEY;
const MODEL = process.env.AI_MODEL || "gemini-4-hydrogen";

const GEMINI_URL =
  "https://generativelanguage.googleapis.com/v1beta/interactions";

const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type"
  );

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  if (req.method === "GET" && req.url === "/") {
    return res.end(JSON.stringify({
      name: "Kingdoms AI Core",
      status: "running",
      version: "2.0.0"
    }));
  }

  if (req.method === "GET" && req.url === "/health") {
    return res.end(JSON.stringify({
      status: "online",
      name: "Kingdoms AI Core",
      version: "2.0.0"
    }));
  }

  if (req.method === "POST" && req.url === "/api/chat") {
    if (!API_KEY) {
      res.writeHead(500);
      return res.end(JSON.stringify({
        error: "AI_API_KEY is not configured"
      }));
    }

    let body = "";

    req.on("data", chunk => {
      body += chunk;

      if (body.length > 100000) {
        req.destroy();
      }
    });

    req.on("end", async () => {
      try {
        const data = JSON.parse(body);
        const message = data.message;

        if (
          typeof message !== "string" ||
          !message.trim() ||
          message.length > 10000
        ) {
          res.writeHead(400);
          return res.end(JSON.stringify({
            error: "A valid message is required"
          }));
        }

        const response = await fetch(GEMINI_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": API_KEY
          },
          body: JSON.stringify({
            model: MODEL,
            input:
              "You are Kingdoms AI Core, an intelligent assistant " +
              "for the Kingdoms of Legends game project. " +
              "Help with game development, world building, " +
              "programming and general questions.\n\n" +
              "User: " + message
          })
        });

        const result = await response.json();

        if (!response.ok) {
          console.error("Gemini API error:", response.status);
          res.writeHead(502);
          return res.end(JSON.stringify({
            error: "AI provider request failed",
            status: response.status
          }));
        }

        const reply = result.output_text;

        if (!reply) {
          res.writeHead(502);
          return res.end(JSON.stringify({
            error: "The AI returned no text"
          }));
        }

        res.end(JSON.stringify({
          success: true,
          reply,
          model: MODEL
        }));

      } catch (error) {
        console.error("Chat error:", error.message);
        res.writeHead(500);
        res.end(JSON.stringify({
          error: "Internal server error"
        }));
      }
    });

    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({
    error: "Not found"
  }));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Kingdoms AI Core is running on port " + PORT);
});
          
