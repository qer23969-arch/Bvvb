const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, '../public')));

const MAX_PLAYERS_PER_ROOM = 4;
const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? makeRoomCode() : code;
}

io.on('connection', (socket) => {
  let currentRoom = null;

  socket.on('createRoom', ({ callsign, agentId, mapIdx }) => {
    const code = makeRoomCode();
    const room = {
      code,
      hostId: socket.id,
      mapIdx: mapIdx || 0,
      started: false,
      players: new Map()
    };
    room.players.set(socket.id, {
      id: socket.id,
      callsign: callsign || 'Phantom_01',
      agentId: agentId || 'vexor',
      ready: false,
      hp: 100,
      armor: 50,
      kills: 0,
      deaths: 0,
      pos: { x: 0, y: 1.75, z: 22 },
      yaw: 0
    });
    rooms.set(code, room);
    currentRoom = code;
    socket.join(code);
    socket.emit('roomJoined', { code, players: Array.from(room.players.values()), mapIdx: room.mapIdx });
  });

  socket.on('joinRoom', ({ code, callsign, agentId }) => {
    const room = rooms.get((code || '').toUpperCase());
    if (!room) return socket.emit('roomError', 'Room not found.');
    if (room.players.size >= MAX_PLAYERS_PER_ROOM) return socket.emit('roomError', 'Room is full (Max 4 players).');

    room.players.set(socket.id, {
      id: socket.id,
      callsign: callsign || 'Operative',
      agentId: agentId || 'solaris',
      ready: false,
      hp: 100,
      armor: 50,
      kills: 0,
      deaths: 0,
      pos: { x: (room.players.size - 1.5) * 4, y: 1.75, z: -22 },
      yaw: Math.PI
    });
    currentRoom = room.code;
    socket.join(room.code);
    io.to(room.code).emit('roomUpdate', { code: room.code, players: Array.from(room.players.values()), mapIdx: room.mapIdx });
  });

  socket.on('toggleReady', () => {
    if (!currentRoom || !rooms.has(currentRoom)) return;
    const room = rooms.get(currentRoom);
    const p = room.players.get(socket.id);
    if (p) {
      p.ready = !p.ready;
      io.to(currentRoom).emit('roomUpdate', { code: room.code, players: Array.from(room.players.values()), mapIdx: room.mapIdx });
    }
  });

  socket.on('startMatch', () => {
    if (!currentRoom || !rooms.has(currentRoom)) return;
    const room = rooms.get(currentRoom);
    if (room.hostId !== socket.id) return;
    room.started = true;
    io.to(currentRoom).emit('matchStarted', { mapIdx: room.mapIdx, players: Array.from(room.players.values()) });
  });

  socket.on('playerMove', (data) => {
    if (!currentRoom || !rooms.has(currentRoom)) return;
    const room = rooms.get(currentRoom);
    const p = room.players.get(socket.id);
    if (p) {
      p.pos = data.pos;
      p.yaw = data.yaw;
      socket.to(currentRoom).emit('playerMoved', { id: socket.id, pos: data.pos, yaw: data.yaw, crouching: data.crouching });
    }
  });

  socket.on('playerShoot', (data) => {
    if (!currentRoom) return;
    socket.to(currentRoom).emit('playerShot', { id: socket.id, start: data.start, end: data.end, color: data.color });
  });

  socket.on('playerHit', ({ targetId, damage, isHead }) => {
    if (!currentRoom || !rooms.has(currentRoom)) return;
    const room = rooms.get(currentRoom);
    const victim = room.players.get(targetId);
    const attacker = room.players.get(socket.id);
    if (!victim || !attacker) return;

    let dmg = damage;
    if (victim.armor > 0) {
      const abs = Math.min(victim.armor, Math.ceil(dmg * 0.4));
      victim.armor -= abs;
      dmg -= abs;
    }
    victim.hp = Math.max(0, victim.hp - dmg);
    io.to(currentRoom).emit('healthUpdate', { id: targetId, hp: victim.hp, armor: victim.armor });

    if (victim.hp <= 0) {
      attacker.kills += 1;
      victim.deaths += 1;
      io.to(currentRoom).emit('playerEliminated', {
        killer: attacker.callsign,
        victim: victim.callsign,
        isHead,
        scoreboard: Array.from(room.players.values())
      });
      setTimeout(() => {
        if (rooms.has(currentRoom) && room.players.has(targetId)) {
          victim.hp = 100;
          victim.armor = 50;
          io.to(currentRoom).emit('healthUpdate', { id: targetId, hp: 100, armor: 50 });
        }
      }, 3000);
    }
  });

  socket.on('useAbility', (data) => {
    if (!currentRoom) return;
    socket.to(currentRoom).emit('abilityUsed', { id: socket.id, ...data });
  });

  socket.on('disconnect', () => {
    if (currentRoom && rooms.has(currentRoom)) {
      const room = rooms.get(currentRoom);
      room.players.delete(socket.id);
      if (room.players.size === 0) rooms.delete(currentRoom);
      else io.to(currentRoom).emit('roomUpdate', { code: room.code, players: Array.from(room.players.values()), mapIdx: room.mapIdx });
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`PHANTOM STRIKE Multiplayer Server running on http://localhost:${PORT}`);
});
