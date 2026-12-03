'use strict';

const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {randomBytes} = require('node:crypto');
const {join} = require('node:path');
const {WebSocket, WebSocketServer} = require('ws');
const {createRace, onlineCourse} = require('./race-engine');

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/version.js', ['version.js', 'text/javascript; charset=utf-8']],
  ['/race-engine.js', ['race-engine.js', 'text/javascript; charset=utf-8']],
  ['/online.js', ['online.js', 'text/javascript; charset=utf-8']],
  ['/icon.png', ['icon.png', 'image/png']],
]);
const rooms = new Map();
const seatCount = 5;
const graceMs = 30_000;
const tickMs = 50;
const raceLimit = 300;

const server = createServer(async (request, response) => {
  const asset = assets.get(request.url.split('?')[0]);
  if (!asset || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(join(__dirname, asset[0]));
    response.writeHead(200, {
      'Content-Type': asset[1],
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    }).end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(500).end();
  }
});

const sockets = new WebSocketServer({
  noServer: true,
  maxPayload: 1024,
});
server.on('upgrade', (request, socket, head) => {
  let sameOrigin = false;
  try {
    const origin = new URL(request.headers.origin);
    sameOrigin = ['http:', 'https:'].includes(origin.protocol) && origin.host === request.headers.host;
  } catch {}
  if (!sameOrigin || request.url !== '/race-socket' || sockets.clients.size >= 300) {
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(request, socket, head, client => sockets.emit('connection', client));
});

function send(socket, message) {
  if (socket?.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 8_000_000) {
    socket.terminate();
    return;
  }
  socket.send(JSON.stringify(message));
}

function members(room) {
  return room.seats.flatMap((player, slot) => player ? [[player, slot]] : []);
}

function publishRoom(room) {
  const players = members(room).map(([player, slot]) => ({
    slot, name: player.name, ready: player.ready,
    connected: Boolean(player.socket), host: player.slot === room.host,
  }));
  for (const [player] of members(room)) {
    send(player.socket, {
      type: 'room', code: room.code, slot: player.slot, phase: room.phase,
      players, raceId: room.raceId, inRace: player.raceId === room.raceId, countdownMs: Math.max(0, (room.startAt ?? 0) - Date.now()),
    });
  }
}

function snapshot(race) {
  return {
    time: race.time, wind: race.wind, speed: race.speed,
    order: race.rankedBoats().map(boat => race.boats.indexOf(boat)),
    boats: race.boats.map(boat => ({
      x: boat.x, y: boat.y, side: boat.side, heading: boat.heading,
      displayHeading: boat.displayHeading, leg: boat.leg, turning: boat.turning,
      markRoute: Boolean(boat.markRoute), finishAssist: boat.finishAssist,
      jibeAvailableAt: boat.jibeAvailableAt, starboardCall: boat.starboardCall,
      finishAt: boat.finishAt, missedFinish: boat.missedFinish, retired: boat.retired,
    })),
  };
}

function sendFrames(room, socket, from) {
  send(socket, {
    type: 'frames', raceId: room.raceId, from,
    mark: room.race.markApproach.left, names: room.names,
    frames: room.frames.slice(from),
  });
}

function removePlayer(room, player) {
  room.seats[player.slot] = null;
  if (room.host === player.slot) {
    const remaining = members(room);
    room.host = (remaining.find(([member]) => member.socket) ?? remaining[0])?.[1];
  }
}

function disconnect(socket, leaving = false) {
  const {room, player} = socket;
  if (!player || player.socket !== socket) return;
  player.socket = null;
  player.ready = false;
  player.expires = Date.now() + graceMs;
  if (leaving) {
    if (room.phase === 'countdown' || room.phase === 'racing') {
      const boat = room.race.boats[player.slot];
      if (!room.race.raceEnded(boat)) boat.retired = true;
    }
    removePlayer(room, player);
  }
  if (!members(room).length) rooms.delete(room.code);
  else publishRoom(room);
}

function joinRoom(socket, message) {
  const code = typeof message.code === 'string' ? message.code.toUpperCase() : '';
  if (message.type === 'resume') {
    const room = rooms.get(code);
    const player = room && members(room).find(([seat]) => seat.token === message.token)?.[0];
    if (!player || (!player.socket && player.expires <= Date.now())) {
      return send(socket, {type: 'expired'});
    }
    const previous = player.socket;
    player.socket = socket;
    previous?.close(4001);
    attach(socket, room, player);
    return;
  }

  const name = typeof message.name === 'string' ? message.name.trim() : '';
  if (!name || [...name].length > 16 || /[\p{Cc}\p{Cf}]/u.test(name)) {
    return send(socket, {type: 'error', message: '表示名を1〜16文字で入力してください。'});
  }

  let room = rooms.get(code);
  if (message.type === 'create') {
    if (rooms.size >= 50) return send(socket, {type: 'error', message: '現在ルームが満室です。'});
    let newCode;
    do {
      newCode = randomBytes(4).toString('hex').toUpperCase();
    } while (rooms.has(newCode));
    room = {code: newCode, seats: Array(seatCount).fill(null), host: 0, phase: 'lobby', raceId: 0};
    rooms.set(newCode, room);
  }
  if (!room) return send(socket, {type: 'error', message: 'ルームが見つかりません。'});
  if (room.phase !== 'lobby' && room.phase !== 'results') {
    return send(socket, {type: 'error', message: 'レース中です。終了後に参加できます。'});
  }
  const slot = room.seats.indexOf(null);
  if (slot < 0) return send(socket, {type: 'error', message: 'このルームは満員です。'});
  const player = {slot, socket, name, token: randomBytes(24).toString('hex'), ready: false};
  room.seats[slot] = player;
  attach(socket, room, player);
}

function attach(socket, room, player) {
  socket.room = room;
  socket.player = player;
  send(socket, {type: 'joined', code: room.code, token: player.token});
  publishRoom(room);
  if (room.race) sendFrames(room, socket, 0);
}

function startRace(room) {
  const players = members(room);
  if (players.length < 2 || players.some(([player]) => !player.ready || !player.socket)) return;

  const race = createRace();
  room.race = race;
  room.raceId++;
  room.names = race.boats.map((boat, slot) => room.seats[slot]?.name ?? boat.name);
  for (const [player, slot] of players) {
    player.ready = false;
    player.raceId = room.raceId;
    race.boats[slot].human = true;
  }
  race.boats[0].human = Boolean(room.seats[0]);
  race.randomizeStartPositions();
  race.prepare(onlineCourse.height / onlineCourse.width);
  room.phase = 'countdown';
  room.startAt = Date.now() + 3000;
  room.tick = 0;
  room.frames = [snapshot(race)];
  publishRoom(room);
  for (const [player] of players) sendFrames(room, player.socket, 0);
}

sockets.on('connection', socket => {
  socket.alive = true;
  socket.connectedAt = Date.now();
  socket.on('pong', () => { socket.alive = true; });
  socket.on('error', () => socket.terminate());
  socket.on('close', () => disconnect(socket));
  socket.on('message', data => {
    const now = Date.now();
    if (now - (socket.windowStart ?? 0) >= 1000) {
      socket.windowStart = now;
      socket.messageCount = 0;
    }
    if (++socket.messageCount > 30) return socket.close(1008);
    let message;
    try { message = JSON.parse(data); } catch { return; }
    if (!message || typeof message !== 'object') return;
    const {room, player} = socket;
    if (!player) {
      if (['create', 'join', 'resume'].includes(message.type)) joinRoom(socket, message);
      return;
    }
    if (player.socket !== socket) return;
    if (message.type === 'leave') {
      disconnect(socket, true);
      socket.close();
    } else if (message.type === 'maneuver' && room.phase === 'racing' && message.raceId === room.raceId) {
      room.race.maneuver(room.race.boats[player.slot]);
    } else if (room.phase === 'lobby' || room.phase === 'results') {
      if (message.type === 'ready' && typeof message.ready === 'boolean') {
        player.ready = message.ready;
        publishRoom(room);
      } else if (message.type === 'start' && room.host === player.slot) {
        startRace(room);
      }
    }
  });
});

setInterval(() => {
  for (const socket of sockets.clients) {
    if (!socket.alive || (!socket.player && Date.now() - socket.connectedAt >= 10_000)) socket.terminate();
    else {
      socket.alive = false;
      socket.ping();
    }
  }
}, 10_000).unref();

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    let changed = false;
    const active = room.phase === 'countdown' || room.phase === 'racing';
    for (const [player, slot] of members(room)) {
      if (player.socket || player.expires > now) continue;
      if (active && !room.race.raceEnded(room.race.boats[slot])) room.race.boats[slot].retired = true;
      removePlayer(room, player);
      changed = true;
    }
    if (!members(room).length) {
      rooms.delete(room.code);
      continue;
    }
    if (room.phase === 'countdown' && now >= room.startAt) {
      room.phase = 'racing';
      changed = true;
    }
    if (changed) publishRoom(room);
    if (room.phase !== 'racing') continue;

    const {race} = room;
    const target = Math.min(room.tick + 5, Math.floor((now - room.startAt) / tickMs));
    while (room.tick < target && !race.boats.every(race.raceEnded)) {
      room.tick++;
      race.step(room.tick * tickMs / 1000, tickMs / 1000, onlineCourse.width, onlineCourse.height);
    }
    if (race.time >= raceLimit) {
      for (const boat of race.boats) if (!race.raceEnded(boat)) boat.retired = true;
    }
    const complete = race.boats.every(race.raceEnded);
    if (complete || (room.tick % 2 === 0 && race.time > room.frames.at(-1).time)) {
      const from = room.frames.length;
      room.frames.push(snapshot(race));
      for (const [player] of members(room)) sendFrames(room, player.socket, from);
    }
    if (complete) {
      room.phase = 'results';
      publishRoom(room);
    }
  }
}, tickMs).unref();

const port = Number(process.env.PORT ?? 8080);
server.listen(port, process.env.HOST ?? '0.0.0.0', () => {
  console.log('Course Race listening on port %s', server.address().port);
});
