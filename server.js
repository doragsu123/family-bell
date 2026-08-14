const express = require("express");
const http = require("http");
const path = require("path");
const { WebSocketServer } = require("ws");

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 3000;

// 接続中の端末
// clientId -> { ws, name }
const clients = new Map();

app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    users: [...clients.values()].map(client => client.name)
  });
});

wss.on("connection", (ws) => {
  let clientId = null;

  ws.on("message", (raw) => {
    let message;

    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    // =========================
    // 名前を登録
    // =========================
    if (message.type === "register") {
      clientId = String(message.id || "");
      const name = String(message.name || "").trim();

      if (!clientId || !name) {
        return;
      }

      clients.set(clientId, { ws, name });

      ws.send(JSON.stringify({
        type: "registered",
        id: clientId,
        name
      }));

      broadcastUsers();
      return;
    }

    // =========================
    // 特定の人を呼び出す
    // callerId を付与して呼び出し先に転送する
    // =========================
    if (message.type === "call") {
      const targetId = String(message.targetId || "");
      const callerName = String(message.callerName || "家族").trim() || "家族";
      const reason = String(message.reason || "呼び出し").trim() || "呼び出し";

      const target = clients.get(targetId);

      if (target && target.ws.readyState === 1) {
        target.ws.send(JSON.stringify({
          type: "bell",
          callerName,
          callerId: clientId,   // ← 呼び出し元IDを付与
          reason,
          time: new Date().toISOString()
        }));

        ws.send(JSON.stringify({
          type: "callResult",
          ok: true,
          targetId
        }));
      } else {
        ws.send(JSON.stringify({
          type: "callResult",
          ok: false,
          targetId
        }));
      }

      return;
    }

    // =========================
    // 全員を呼び出す
    // =========================
    if (message.type === "callAll") {
      const callerName = String(message.callerName || "家族").trim() || "家族";
      const reason = String(message.reason || "呼び出し").trim() || "呼び出し";

      for (const [id, client] of clients.entries()) {
        if (id === clientId) continue;

        if (client.ws.readyState === 1) {
          client.ws.send(JSON.stringify({
            type: "bell",
            callerName,
            callerId: clientId,   // ← 呼び出し元IDを付与
            reason,
            time: new Date().toISOString()
          }));
        }
      }

      return;
    }

    // =========================
    // ベルを止めた通知
    // 呼び出し元（callerId）に「○○がベルを止めました」を転送
    // =========================
    if (message.type === "bellStopped") {
      const callerId = String(message.callerId || "");
      const stopperName = String(message.stopperName || "").trim() || "家族";

      const caller = clients.get(callerId);

      if (caller && caller.ws.readyState === 1) {
        caller.ws.send(JSON.stringify({
          type: "notifyStopped",
          stopperName
        }));
      }

      return;
    }
  });

  ws.on("close", () => {
    if (clientId && clients.get(clientId)?.ws === ws) {
      clients.delete(clientId);
      broadcastUsers();
    }
  });
});

function broadcastUsers() {
  const users = [...clients.entries()].map(([id, client]) => ({
    id,
    name: client.name
  }));

  const message = JSON.stringify({
    type: "users",
    users
  });

  for (const client of clients.values()) {
    if (client.ws.readyState === 1) {
      client.ws.send(message);
    }
  }
}

server.listen(PORT, "0.0.0.0", () => {
  console.log("");
  console.log("=================================");
  console.log("       家族ベル 起動完了");
  console.log("=================================");
  console.log("");
  console.log(`http://localhost:${PORT}`);
  console.log("");
});