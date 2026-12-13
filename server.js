
const http = require("http");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.AI_API_KEY;
const AI_URL = process.env.AI_API_URL;
const AI_MODEL = process.env.AI_MODEL;

const server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  if (req.url === "/health" && req.method === "GET") {
    res.writeHead(200);
    return res.end(JSON.stringify({
      status: "online",
      name: "Kingdoms AI Core",
      version: "1.0.0"
    }));
  }

  if (req.url === "/api/chat" && req.method === "POST") {
    if (!API_KEY || !AI_URL || !AI_MODEL) {
      res.writeHead(503);
      return res.end(JSON.stringify({
        error: "AI provider is not configured yet."
      }));
    }

    try {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 100000) {
          res.writeHead(413);
          return res.end(JSON.stringify({ error: "Request too large" }));
        }
      }

      const data = JSON.parse(body);
      if (typeof data.message !== "string" || !data.message.trim()) {
        res.writeHead(400);
        return res.end(JSON.stringify({ error: "Message is required" }));
      }

      const response = await fetch(AI_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${API_KEY}`
        },
        body: JSON.stringify({
          model: AI_MODEL,
          messages: [
            {
              role: "system",
              content: "You are Kingdoms AI Core, an intelligent assistant for a fantasy world and its game development."
            },
            {
              role: "user",
              content: data.message
            }
          ]
        })
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error("AI provider request failed");
      }

      res.writeHead(200);
      return res.end(JSON.stringify({
        success: true,
        reply: result.choices?.[0]?.message?.content || ""
      }));

    } catch (error) {
      res.writeHead(500);
      return res.end(JSON.stringify({
        error: "AI request failed"
      }));
    }
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("Kingdoms AI Core is running on port " + PORT);
});
        
