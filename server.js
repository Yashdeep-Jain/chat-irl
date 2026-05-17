const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();
const server = http.createServer(app);

const allowedOrigins = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(",")
  : ["http://localhost:3000", "http://localhost:5173"];

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
  },
});

app.use(cors({ origin: allowedOrigins }));
app.use(express.json());

app.get("/", (req, res) => {
  res.json({ status: "ChatApp backend running ✅", connections: io.engine.clientsCount });
});

app.get("/health", (req, res) => res.json({ ok: true }));

const rooms = {};       // roomId -> Set of socket ids
const userNames = {};   // socketId -> username
const roomMessages = {}; // roomId -> last 50 messages

io.on("connection", (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  socket.on("join_room", ({ room, username }) => {
    if (!room || !username) return;

    const previousRoom = socket.currentRoom;
    if (previousRoom) {
      socket.leave(previousRoom);
      if (rooms[previousRoom]) rooms[previousRoom].delete(socket.id);
      io.to(previousRoom).emit("user_left", {
        username: userNames[socket.id],
        users: getUserList(previousRoom),
      });
    }

    socket.join(room);
    socket.currentRoom = room;
    userNames[socket.id] = username;
    if (!rooms[room]) rooms[room] = new Set();
    rooms[room].add(socket.id);

    const history = roomMessages[room] || [];
    socket.emit("room_history", history);

    io.to(room).emit("user_joined", {
      username,
      users: getUserList(room),
    });

    const systemMsg = buildMessage("System", `${username} joined the room`, true);
    broadcastAndStore(room, "receive_message", systemMsg);

    console.log(`[>] ${username} joined room: ${room}`);
  });

  socket.on("send_message", ({ room, username, message }) => {
    if (!room || !message?.trim()) return;
    const msg = buildMessage(username, message.trim());
    broadcastAndStore(room, "receive_message", msg);
  });

  socket.on("typing", ({ room, username }) => {
    socket.to(room).emit("user_typing", { username });
  });

  socket.on("stop_typing", ({ room, username }) => {
    socket.to(room).emit("user_stop_typing", { username });
  });

  socket.on("disconnect", () => {
    const room = socket.currentRoom;
    const username = userNames[socket.id];
    if (room && username) {
      if (rooms[room]) rooms[room].delete(socket.id);
      delete userNames[socket.id];
      io.to(room).emit("user_left", {
        username,
        users: getUserList(room),
      });
      const leaveMsg = buildMessage("System", `${username} left the room`, true);
      broadcastAndStore(room, "receive_message", leaveMsg);
    }
    console.log(`[-] Disconnected: ${socket.id}`);
  });
});

function buildMessage(username, message, isSystem = false) {
  return { username, message, isSystem, time: new Date().toISOString(), id: Date.now() + Math.random() };
}

function broadcastAndStore(room, event, msg) {
  io.to(room).emit(event, msg);
  if (!roomMessages[room]) roomMessages[room] = [];
  roomMessages[room].push(msg);
  if (roomMessages[room].length > 50) roomMessages[room].shift();
}

function getUserList(room) {
  if (!rooms[room]) return [];
  return [...rooms[room]].map((id) => userNames[id]).filter(Boolean);
}

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
