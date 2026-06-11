const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const url = require("url");
const Game = require("./game-core");

const PORT = Number(process.env.PORT || 4173);
const PUBLIC_DIR = __dirname;
const rooms = new Map();

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const server = http.createServer((req, res) => {
  const parsed = url.parse(req.url);
  const pathname = decodeURIComponent(parsed.pathname);
  const safePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.resolve(PUBLIC_DIR, safePath);
  const relativePath = path.relative(PUBLIC_DIR, filePath);

  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    res.writeHead(200, {
      "Content-Type":
        contentTypes[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
});

server.on("upgrade", (req, socket) => {
  if (!req.url.startsWith("/ws")) {
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.destroy();
    return;
  }

  const accept = crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
    .digest("base64");

  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n")
  );

  attachSocket(socket);
});

function attachSocket(socket) {
  const client = {
    socket,
    buffer: Buffer.alloc(0),
    roomId: null,
    role: "spectator",
    send(payload) {
      if (socket.destroyed) return;
      socket.write(encodeFrame(JSON.stringify(payload)));
    },
  };

  socket.on("data", (chunk) => {
    client.buffer = Buffer.concat([client.buffer, chunk]);
    readFrames(client);
  });

  socket.on("close", () => leaveRoom(client));
  socket.on("error", () => leaveRoom(client));
}

function readFrames(client) {
  while (client.buffer.length >= 2) {
    const first = client.buffer[0];
    const second = client.buffer[1];
    const opcode = first & 0x0f;
    const masked = Boolean(second & 0x80);
    let length = second & 0x7f;
    let offset = 2;

    if (length === 126) {
      if (client.buffer.length < offset + 2) return;
      length = client.buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      if (client.buffer.length < offset + 8) return;
      const high = client.buffer.readUInt32BE(offset);
      const low = client.buffer.readUInt32BE(offset + 4);
      length = high * 2 ** 32 + low;
      offset += 8;
    }

    const maskLength = masked ? 4 : 0;
    if (client.buffer.length < offset + maskLength + length) return;

    const mask = masked ? client.buffer.slice(offset, offset + 4) : null;
    offset += maskLength;
    const payload = client.buffer.slice(offset, offset + length);
    client.buffer = client.buffer.slice(offset + length);

    if (opcode === 0x8) {
      client.socket.end();
      return;
    }
    if (opcode !== 0x1) continue;

    const decoded = Buffer.alloc(payload.length);
    for (let index = 0; index < payload.length; index += 1) {
      decoded[index] = masked ? payload[index] ^ mask[index % 4] : payload[index];
    }

    try {
      handleMessage(client, JSON.parse(decoded.toString("utf8")));
    } catch (error) {
      client.send({ type: "error", message: "메시지를 처리하지 못했습니다." });
    }
  }
}

function encodeFrame(text) {
  const payload = Buffer.from(text, "utf8");
  if (payload.length < 126) {
    return Buffer.concat([
      Buffer.from([0x81, payload.length]),
      payload,
    ]);
  }
  if (payload.length < 65536) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
  }

  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, payload]);
}

function handleMessage(client, message) {
  if (message.type === "join") {
    const roomId = normalizeRoomId(message.roomId);
    if (!roomId) {
      client.send({ type: "error", message: "방 ID가 올바르지 않습니다." });
      return;
    }
    joinRoom(client, roomId);
    return;
  }

  if (!client.roomId) {
    client.send({ type: "error", message: "먼저 방에 입장해야 합니다." });
    return;
  }

  if (message.type === "move") {
    playMove(client, Number(message.index));
    return;
  }

  if (message.type === "reset") {
    resetRoom(client);
  }
}

function normalizeRoomId(roomId) {
  if (typeof roomId !== "string") return "";
  return roomId.trim().replace(/[^a-zA-Z0-9-]/g, "").slice(0, 32);
}

function createRoom(roomId) {
  return {
    id: roomId,
    state: Game.createState(),
    clients: new Set(),
    players: { pink: null, blue: null },
  };
}

function joinRoom(client, roomId) {
  leaveRoom(client);

  const room = rooms.get(roomId) || createRoom(roomId);
  rooms.set(roomId, room);

  client.roomId = roomId;
  client.role = assignRole(room);
  room.clients.add(client);
  if (client.role !== "spectator") room.players[client.role] = client;

  syncRoomStatus(room);
  client.send({
    type: "room",
    roomId,
    role: client.role,
    state: Game.cloneState(room.state),
    playersPresent: playersPresent(room),
  });
  broadcast(room);
}

function assignRole(room) {
  if (!room.players.pink) return "pink";
  if (!room.players.blue) return "blue";
  return "spectator";
}

function leaveRoom(client) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  if (!room) return;

  room.clients.delete(client);
  if (room.players.pink === client) room.players.pink = null;
  if (room.players.blue === client) room.players.blue = null;

  client.roomId = null;
  client.role = "spectator";

  if (room.clients.size === 0) {
    rooms.delete(room.id);
    return;
  }

  syncRoomStatus(room);
  broadcast(room);
}

function playersPresent(room) {
  return {
    pink: Boolean(room.players.pink),
    blue: Boolean(room.players.blue),
  };
}

function syncRoomStatus(room) {
  if (room.state.status === "finished") return;
  room.state.status =
    room.players.pink && room.players.blue ? "playing" : "waiting";
}

function playMove(client, index) {
  const room = rooms.get(client.roomId);
  if (!room) return;
  syncRoomStatus(room);

  if (client.role !== "pink" && client.role !== "blue") {
    client.send({ type: "error", message: "관전자는 둘 수 없습니다." });
    return;
  }

  const result = Game.applyMove(room.state, client.role, index);
  if (!result.ok) {
    client.send({ type: "error", message: result.reason });
    return;
  }

  syncRoomStatus(room);
  broadcast(room);
}

function resetRoom(client) {
  const room = rooms.get(client.roomId);
  if (!room) return;
  if (client.role !== "pink" && client.role !== "blue") {
    client.send({ type: "error", message: "관전자는 새 게임을 시작할 수 없습니다." });
    return;
  }

  room.state = Game.createState();
  syncRoomStatus(room);
  broadcast(room);
}

function broadcast(room) {
  const payload = {
    type: "state",
    roomId: room.id,
    state: Game.cloneState(room.state),
    playersPresent: playersPresent(room),
  };
  room.clients.forEach((client) => client.send(payload));
}

server.listen(PORT, () => {
  console.log(`Triangle board game running at http://localhost:${PORT}`);
});
