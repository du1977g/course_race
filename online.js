'use strict';

function setupOnline({onRoom, onFrames, onCountdown, onConnection, onLeave}) {
  const panel = document.getElementById('onlinePanel');
  const form = document.getElementById('roomForm');
  const name = document.getElementById('playerName');
  const code = document.getElementById('roomCode');
  const status = document.getElementById('roomStatus');
  const lobby = document.getElementById('roomLobby');
  const players = document.getElementById('roomPlayers');
  const ready = document.getElementById('roomReady');
  const start = document.getElementById('roomStart');
  const invitation = document.getElementById('inviteLink');
  const storageKey = 'course-race-room';
  let socket, session, room, retry, pending, connected = false;

  function saveSession(value) {
    session = value;
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
      else sessionStorage.removeItem(storageKey);
    } catch {}
  }

  function inviteUrl(roomCode) {
    const url = new URL(location.href);
    url.searchParams.set('room', roomCode);
    return url;
  }

  function send(message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  function render() {
    lobby.hidden = !session;
    form.hidden = Boolean(session);
    for (const button of form.querySelectorAll('button')) button.disabled = Boolean(pending);
    if (!room) return;
    const me = room.players.find(player => player.slot === room.slot);
    const waiting = room.phase === 'lobby' || room.phase === 'results';
    ready.hidden = !waiting;
    ready.disabled = !connected || !me;
    ready.textContent = me?.ready ? '準備を取り消す' : '準備完了';
    start.hidden = !waiting || !me?.host;
    start.disabled = !connected || room.players.length < 2 ||
      room.players.some(player => !player.ready || !player.connected);
    start.textContent = room.phase === 'results' ? '再戦開始' : 'レース開始';

    invitation.value = inviteUrl(room.code).href;
    document.getElementById('roomTitle').textContent = 'ルーム ' + room.code;
    players.replaceChildren(...room.players.map(player => {
      const item = document.createElement('li');
      const flags = [
        player.slot === room.slot && '自分',
        player.host && 'ホスト',
        !player.connected ? '再接続待ち' : waiting && (player.ready ? '準備完了' : '準備中'),
      ].filter(Boolean);
      item.textContent = player.name + (flags.length ? '（' + flags.join('・') + '）' : '');
      return item;
    }));
    if (waiting && room.players.length < 5) {
      const item = document.createElement('li');
      item.textContent = 'CPU ' + (5 - room.players.length) + '艇';
      players.append(item);
    }
  }

  function refreshStatus() {
    if (!room || !connected) return;
    const phase = room.phase;
    const seconds = Math.max(1, Math.ceil((room.countdownUntil - performance.now()) / 1000));
    const message = phase === 'countdown' ? 'スタートまで ' + seconds + ' 秒' :
      phase === 'racing' ? 'レース中' :
      phase === 'results' ? 'レース終了。準備完了を押すと再戦できます。' :
      '2人以上が参加し、全員の準備が完了すると開始できます。';
    if (status.textContent !== message) {
      status.textContent = message;
      if (phase === 'countdown') onCountdown(seconds);
    }
  }

  function closeRoom(message) {
    clearTimeout(retry);
    if (socket) {
      const previous = socket;
      socket = null;
      previous.close();
    }
    const wasInRoom = Boolean(session);
    pending = null;
    room = null;
    connected = false;
    saveSession(null);
    if (wasInRoom) {
      const url = new URL(location.href);
      url.searchParams.delete('room');
      history.replaceState(null, '', url);
      onLeave();
    }
    status.textContent = message;
    render();
  }

  function connect(request) {
    if (!['http:', 'https:'].includes(location.protocol)) {
      status.textContent = 'オンライン対戦は、対戦サーバーのURLから開いてください。';
      return;
    }
    pending = request;
    render();
    status.textContent = session ? '再接続中…' : '対戦サーバーに接続中…';
    const url = new URL('/race-socket', location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const current = new WebSocket(url);
    socket = current;
    const timeout = setTimeout(() => {
      if (current === socket && !connected) current.close();
    }, 5000);
    current.addEventListener('open', () => {
      if (current === socket) send(request);
    });
    current.addEventListener('message', event => {
      if (current !== socket) return;
      const message = JSON.parse(event.data);
      if (message.type === 'joined') {
        clearTimeout(timeout);
        pending = null;
        connected = true;
        saveSession({code: message.code, token: message.token});
        history.replaceState(null, '', inviteUrl(session.code));
      } else if (message.type === 'room') {
        const initial = !room;
        room = {...message, countdownUntil: performance.now() + message.countdownMs};
        onRoom(room, initial);
        onConnection(true);
        render();
        refreshStatus();
      } else if (message.type === 'frames') {
        onFrames(message);
      } else if (message.type === 'expired') {
        closeRoom('復帰期限が切れたか、ルームが終了しました。');
      } else if (message.type === 'error') {
        closeRoom(message.message);
      }
    });
    current.addEventListener('close', event => {
      clearTimeout(timeout);
      if (current !== socket) return;
      if (event.code === 4001) {
        closeRoom('この艇は別の画面で接続されました。');
        return;
      }
      connected = false;
      pending = null;
      render();
      if (session) {
        onConnection(false);
        status.textContent = '接続が切れました。再接続中…';
        retry = setTimeout(() => connect({type: 'resume', ...session}), 1000);
      } else {
        status.textContent = '対戦サーバーに接続できませんでした。';
      }
    });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const type = event.submitter?.value ?? (code.value.trim() ? 'join' : 'create');
    if (!name.value.trim() || (type === 'join' && !/^[\da-f]{8}$/i.test(code.value.trim()))) {
      status.textContent = '表示名と、参加する場合は8桁のルームコードを入力してください。';
      return;
    }
    connect({type, name: name.value.trim(), code: code.value.trim()});
  });
  ready.addEventListener('click', () => {
    const me = room.players.find(player => player.slot === room.slot);
    if (me) send({type: 'ready', ready: !me.ready});
  });
  start.addEventListener('click', () => send({type: 'start'}));
  document.getElementById('roomLeave').addEventListener('click', () => {
    send({type: 'leave'});
    closeRoom('ルームから退出しました。');
  });
  document.getElementById('copyInvite').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(invitation.value);
      status.textContent = '招待リンクをコピーしました。';
    } catch {
      invitation.focus();
      invitation.select();
      status.textContent = '選択した招待リンクをコピーしてください。';
    }
  });
  let previousPhase;
  setInterval(() => {
    if (room?.phase === 'countdown' || room?.phase !== previousPhase) refreshStatus();
    previousPhase = room?.phase;
  }, 200);

  const invited = new URL(location.href).searchParams.get('room')?.toUpperCase();
  if (/^[\dA-F]{8}$/.test(invited ?? '')) {
    panel.open = true;
    code.value = invited;
  }
  try {
    const stored = JSON.parse(sessionStorage.getItem(storageKey));
    if (stored?.code === invited && stored?.token) {
      panel.open = true;
      saveSession(stored);
      connect({type: 'resume', ...stored});
    }
  } catch {}
  return {maneuver: raceId => send({type: 'maneuver', raceId})};
}
