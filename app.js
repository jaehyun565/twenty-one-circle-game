const Game = window.TriangleGame;

const labels = {
  local: "같은 기기",
  solo: "솔로",
  multi: "멀티",
  pink: "분홍",
  blue: "파랑",
  spectator: "관전",
};

const boardElement = document.querySelector("#board");
const modeTabs = [...document.querySelectorAll(".mode-tab")];
const modeLabel = document.querySelector("#modeLabel");
const statusTitle = document.querySelector("#statusTitle");
const statusText = document.querySelector("#statusText");
const pinkNext = document.querySelector("#pinkNext");
const blueNext = document.querySelector("#blueNext");
const resultPanel = document.querySelector("#resultPanel");
const resultScore = document.querySelector("#resultScore");
const resultText = document.querySelector("#resultText");
const newGameButton = document.querySelector("#newGameButton");
const rulesButton = document.querySelector("#rulesButton");
const rulesPanel = document.querySelector("#rulesPanel");
const multiplayerPanel = document.querySelector("#multiplayerPanel");
const roomInput = document.querySelector("#roomInput");
const joinRoomButton = document.querySelector("#joinRoomButton");
const createRoomButton = document.querySelector("#createRoomButton");
const copyLinkButton = document.querySelector("#copyLinkButton");
const roomNote = document.querySelector("#roomNote");

const app = {
  mode: "local",
  localState: Game.createState(),
  soloState: Game.createState(),
  aiThinking: false,
  ws: null,
  roomId: "",
  role: "spectator",
  multiState: Game.createState(),
  playersPresent: { pink: false, blue: false },
};

function currentState() {
  if (app.mode === "solo") return app.soloState;
  if (app.mode === "multi") return app.multiState;
  return app.localState;
}

function setMode(mode) {
  app.mode = mode;
  modeTabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.mode === mode);
  });
  multiplayerPanel.hidden = mode !== "multi";
  modeLabel.textContent = labels[mode];

  if (mode === "multi") {
    const roomFromUrl = new URLSearchParams(window.location.search).get("room");
    if (roomFromUrl && !app.roomId) {
      roomInput.value = roomFromUrl;
      connectRoom(roomFromUrl);
    }
  }

  render();
}

function renderBoard() {
  const state = currentState();
  boardElement.innerHTML = "";

  for (let row = 0; row < Game.ROWS; row += 1) {
    const rowElement = document.createElement("div");
    rowElement.className = "board-row";

    for (let col = 0; col <= row; col += 1) {
      const index = (row * (row + 1)) / 2 + col;
      const cell = state.cells[index];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cell";
      button.dataset.index = String(index);
      button.setAttribute("aria-label", cell ? `${labels[cell.player]} ${cell.value}` : "빈 동그라미");

      if (cell) {
        button.textContent = String(cell.value);
        button.classList.add(cell.player);
      } else {
        button.classList.add("empty");
      }

      if (state.lastMove && state.lastMove.index === index) {
        button.classList.add("last");
      }
      if (state.status === "finished" && state.emptyIndex === index) {
        button.classList.add("final-empty");
        button.setAttribute("aria-label", "마지막 빈 동그라미");
      }
      if (
        state.status === "finished" &&
        Game.getNeighbors(state.emptyIndex).includes(index)
      ) {
        button.classList.add("neighbor");
      }

      const canPlay = canCurrentUserPlay(index);
      button.disabled = !canPlay;
      button.classList.toggle("can-play", canPlay);
      button.addEventListener("click", () => handleCellClick(index));
      rowElement.appendChild(button);
    }

    boardElement.appendChild(rowElement);
  }
}

function canCurrentUserPlay(index) {
  const state = currentState();
  if (state.status !== "playing") return false;
  if (state.cells[index]) return false;
  if (app.mode === "solo") return state.turn === "pink" && !app.aiThinking;
  if (app.mode === "multi") return app.role === state.turn && isConnected();
  return true;
}

function handleCellClick(index) {
  if (!canCurrentUserPlay(index)) return;

  if (app.mode === "multi") {
    app.ws.send(JSON.stringify({ type: "move", index }));
    return;
  }

  const state = currentState();
  Game.applyMove(state, state.turn, index);
  render();

  if (app.mode === "solo" && state.status === "playing" && state.turn === "blue") {
    app.aiThinking = true;
    render();
    window.setTimeout(playAiMove, 520);
  }
}

function playAiMove() {
  const state = app.soloState;
  if (app.mode !== "solo" || state.status !== "playing" || state.turn !== "blue") {
    app.aiThinking = false;
    render();
    return;
  }

  const index = chooseAiMove(state);
  Game.applyMove(state, "blue", index);
  app.aiThinking = false;
  render();
}

function chooseAiMove(state) {
  const candidates = Game.emptyIndexes(state);
  let bestIndex = candidates[0];
  let bestScore = Number.NEGATIVE_INFINITY;

  candidates.forEach((index) => {
    const testState = Game.cloneState(state);
    Game.applyMove(testState, "blue", index);
    const score = evaluateAiState(testState, index);
    const jitter = Math.random() * 0.2;
    if (score + jitter > bestScore) {
      bestScore = score + jitter;
      bestIndex = index;
    }
  });

  return bestIndex;
}

function evaluateAiState(state, placedIndex) {
  if (state.status === "finished") {
    if (state.winner === "blue") return 1000 + state.scores.blue - state.scores.pink;
    if (state.winner === "pink") return -1000 + state.scores.blue - state.scores.pink;
    return 0;
  }

  const nearbyOpenings = Game.emptyIndexes(state).map((emptyIndex) => {
    const scores = Game.scoreEmpty(state, emptyIndex);
    return scores.blue - scores.pink;
  });
  const strongestFuture = Math.max(...nearbyOpenings);
  const weakestFuture = Math.min(...nearbyOpenings);
  const neighborCount = Game.getNeighbors(placedIndex).length;

  return strongestFuture * 0.8 + weakestFuture * 0.35 + neighborCount * 0.6;
}

function renderStatus() {
  const state = currentState();
  pinkNext.textContent = state.moveCounts.pink >= 10 ? "-" : String(Game.nextValue(state, "pink"));
  blueNext.textContent = state.moveCounts.blue >= 10 ? "-" : String(Game.nextValue(state, "blue"));
  resultPanel.hidden = state.status !== "finished";

  if (state.status === "finished") {
    const scoreText = `${state.scores.pink} : ${state.scores.blue}`;
    resultScore.textContent = scoreText;
    statusTitle.textContent =
      state.winner === "draw" ? "무승부" : `${labels[state.winner]} 승리`;
    statusText.textContent = "강조된 숫자들이 마지막 빈 칸과 맞닿아 있습니다.";
    resultText.textContent =
      state.winner === "draw"
        ? "두 색의 주변 합이 같습니다."
        : `${labels[state.winner]}이 더 높은 합을 만들었습니다.`;
    return;
  }

  if (app.mode === "solo" && app.aiThinking) {
    statusTitle.textContent = "AI가 두는 중";
    statusText.textContent = "파랑이 다음 자리를 고르고 있습니다.";
    return;
  }

  if (app.mode === "multi") {
    renderMultiplayerStatus(state);
    return;
  }

  statusTitle.textContent = `${labels[state.turn]} 차례`;
  statusText.textContent = `${labels[state.turn]}의 ${Game.nextValue(state, state.turn)}번 숫자를 놓으세요.`;
}

function renderMultiplayerStatus(state) {
  const roleText = labels[app.role] || "관전";
  const presentCount =
    Number(app.playersPresent.pink) + Number(app.playersPresent.blue);

  copyLinkButton.disabled = !app.roomId;
  roomInput.value = app.roomId || roomInput.value;

  if (!app.roomId) {
    statusTitle.textContent = "멀티플레이";
    statusText.textContent = "방을 만들거나 초대받은 방 ID로 입장하세요.";
    roomNote.textContent = "방을 만들면 초대 링크가 준비됩니다.";
    return;
  }

  if (!isConnected()) {
    statusTitle.textContent = "연결 대기";
    statusText.textContent = "서버 연결을 확인하고 있습니다.";
    roomNote.textContent = `방 ${app.roomId}에 다시 연결하는 중입니다.`;
    return;
  }

  if (state.status === "waiting") {
    statusTitle.textContent = "상대를 기다리는 중";
    statusText.textContent = `${roleText}으로 입장했습니다. 현재 ${presentCount}/2명입니다.`;
    roomNote.textContent = `방 ${app.roomId} 초대 링크를 상대에게 보내세요.`;
    return;
  }

  if (app.role === "spectator") {
    statusTitle.textContent = `${labels[state.turn]} 차례`;
    statusText.textContent = "이 방은 이미 두 명이 플레이 중이라 관전으로 입장했습니다.";
    roomNote.textContent = `방 ${app.roomId} 관전 중입니다.`;
    return;
  }

  statusTitle.textContent =
    app.role === state.turn ? "내 차례" : `${labels[state.turn]} 차례`;
  statusText.textContent =
    app.role === state.turn
      ? `${labels[state.turn]}의 ${Game.nextValue(state, state.turn)}번 숫자를 놓으세요.`
      : "상대가 둘 차례입니다.";
  roomNote.textContent = `방 ${app.roomId}에서 ${roleText}으로 플레이 중입니다.`;
}

function render() {
  renderBoard();
  renderStatus();
}

function resetCurrentGame() {
  if (app.mode === "multi") {
    if (isConnected()) app.ws.send(JSON.stringify({ type: "reset" }));
    return;
  }

  if (app.mode === "solo") {
    app.soloState = Game.createState();
    app.aiThinking = false;
  } else {
    app.localState = Game.createState();
  }
  render();
}

function isConnected() {
  return app.ws && app.ws.readyState === WebSocket.OPEN;
}

function randomRoomId() {
  const first = ["rose", "mint", "coral", "navy", "lime", "pearl"];
  const second = ["circle", "summit", "bridge", "orbit", "stone", "ripple"];
  const number = Math.floor(100 + Math.random() * 900);
  return `${first[Math.floor(Math.random() * first.length)]}-${second[Math.floor(Math.random() * second.length)]}-${number}`;
}

function createRoom() {
  connectRoom(randomRoomId());
}

function connectRoom(roomId) {
  const normalized = roomId.trim().replace(/[^a-zA-Z0-9-]/g, "").slice(0, 32);
  if (!normalized) return;

  if (location.protocol === "file:") {
    app.roomId = normalized;
    roomNote.textContent = "멀티플레이는 로컬 서버로 열었을 때 사용할 수 있습니다.";
    render();
    return;
  }

  if (app.ws) app.ws.close();

  app.roomId = normalized;
  app.role = "spectator";
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set("room", normalized);
  window.history.replaceState({}, "", nextUrl);

  const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
  app.ws = new WebSocket(`${wsProtocol}//${location.host}/ws`);

  app.ws.addEventListener("open", () => {
    app.ws.send(JSON.stringify({ type: "join", roomId: normalized }));
    render();
  });

  app.ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "room") {
      app.roomId = message.roomId;
      app.role = message.role;
      app.multiState = message.state;
      app.playersPresent = message.playersPresent;
    }
    if (message.type === "state") {
      app.multiState = message.state;
      app.playersPresent = message.playersPresent;
    }
    if (message.type === "error") {
      roomNote.textContent = message.message;
    }
    render();
  });

  app.ws.addEventListener("close", () => {
    render();
  });

  app.ws.addEventListener("error", () => {
    roomNote.textContent = "멀티플레이 서버에 연결하지 못했습니다.";
    render();
  });

  render();
}

async function copyInviteLink() {
  if (!app.roomId) return;
  const inviteUrl = new URL(window.location.href);
  inviteUrl.searchParams.set("room", app.roomId);

  try {
    await navigator.clipboard.writeText(inviteUrl.toString());
    roomNote.textContent = "초대 링크를 복사했습니다.";
  } catch (error) {
    roomNote.textContent = inviteUrl.toString();
  }
}

modeTabs.forEach((tab) => {
  tab.addEventListener("click", () => setMode(tab.dataset.mode));
});

newGameButton.addEventListener("click", resetCurrentGame);
rulesButton.addEventListener("click", () => {
  rulesPanel.hidden = !rulesPanel.hidden;
  rulesButton.setAttribute("aria-expanded", String(!rulesPanel.hidden));
});
createRoomButton.addEventListener("click", createRoom);
joinRoomButton.addEventListener("click", () => connectRoom(roomInput.value));
copyLinkButton.addEventListener("click", copyInviteLink);
roomInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") connectRoom(roomInput.value);
});

const initialRoom = new URLSearchParams(window.location.search).get("room");
if (initialRoom) {
  setMode("multi");
} else {
  render();
}
