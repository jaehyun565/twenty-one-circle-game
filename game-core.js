(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TriangleGame = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  const ROWS = 6;
  const PLAYERS = ["pink", "blue"];

  function buildPositions() {
    const positions = [];
    let index = 0;
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col <= row; col += 1) {
        positions.push({ index, row, col });
        index += 1;
      }
    }
    return positions;
  }

  const positions = buildPositions();

  function indexOf(row, col) {
    if (row < 0 || row >= ROWS || col < 0 || col > row) return -1;
    return (row * (row + 1)) / 2 + col;
  }

  function getNeighbors(index) {
    const pos = positions[index];
    if (!pos) return [];

    const candidates = [
      [pos.row, pos.col - 1],
      [pos.row, pos.col + 1],
      [pos.row - 1, pos.col - 1],
      [pos.row - 1, pos.col],
      [pos.row + 1, pos.col],
      [pos.row + 1, pos.col + 1],
    ];

    return candidates
      .map(function (candidate) {
        return indexOf(candidate[0], candidate[1]);
      })
      .filter(function (candidateIndex) {
        return candidateIndex >= 0;
      });
  }

  function createState() {
    return {
      cells: positions.map(function () {
        return null;
      }),
      turn: "pink",
      moveCounts: { pink: 0, blue: 0 },
      status: "playing",
      winner: null,
      scores: null,
      emptyIndex: null,
      lastMove: null,
    };
  }

  function cloneState(state) {
    return {
      cells: state.cells.map(function (cell) {
        return cell ? { player: cell.player, value: cell.value } : null;
      }),
      turn: state.turn,
      moveCounts: {
        pink: state.moveCounts.pink,
        blue: state.moveCounts.blue,
      },
      status: state.status,
      winner: state.winner,
      scores: state.scores
        ? { pink: state.scores.pink, blue: state.scores.blue }
        : null,
      emptyIndex:
        typeof state.emptyIndex === "number" ? state.emptyIndex : null,
      lastMove: state.lastMove
        ? {
            index: state.lastMove.index,
            player: state.lastMove.player,
            value: state.lastMove.value,
          }
        : null,
    };
  }

  function totalMoves(state) {
    return state.moveCounts.pink + state.moveCounts.blue;
  }

  function nextValue(state, player) {
    return state.moveCounts[player] + 1;
  }

  function scoreEmpty(state, emptyIndex) {
    const scores = { pink: 0, blue: 0 };
    getNeighbors(emptyIndex).forEach(function (neighborIndex) {
      const cell = state.cells[neighborIndex];
      if (cell) scores[cell.player] += cell.value;
    });
    return scores;
  }

  function finishGame(state) {
    const emptyIndex = state.cells.findIndex(function (cell) {
      return cell === null;
    });
    const scores = scoreEmpty(state, emptyIndex);

    state.status = "finished";
    state.emptyIndex = emptyIndex;
    state.scores = scores;
    state.winner =
      scores.pink === scores.blue
        ? "draw"
        : scores.pink > scores.blue
        ? "pink"
        : "blue";
  }

  function applyMove(state, player, index) {
    if (state.status !== "playing") {
      return { ok: false, reason: "게임이 진행 중이 아닙니다." };
    }
    if (!PLAYERS.includes(player)) {
      return { ok: false, reason: "알 수 없는 플레이어입니다." };
    }
    if (state.turn !== player) {
      return { ok: false, reason: "지금은 상대 차례입니다." };
    }
    if (index < 0 || index >= state.cells.length || state.cells[index]) {
      return { ok: false, reason: "선택할 수 없는 칸입니다." };
    }
    if (state.moveCounts[player] >= 10) {
      return { ok: false, reason: "이미 10개를 모두 놓았습니다." };
    }

    const value = nextValue(state, player);
    state.cells[index] = { player, value };
    state.moveCounts[player] += 1;
    state.lastMove = { index, player, value };

    if (totalMoves(state) === 20) {
      finishGame(state);
    } else {
      state.turn = player === "pink" ? "blue" : "pink";
    }

    return { ok: true };
  }

  function emptyIndexes(state) {
    return state.cells
      .map(function (cell, index) {
        return cell ? null : index;
      })
      .filter(function (index) {
        return index !== null;
      });
  }

  return {
    ROWS,
    PLAYERS,
    positions,
    getNeighbors,
    createState,
    cloneState,
    totalMoves,
    nextValue,
    scoreEmpty,
    applyMove,
    emptyIndexes,
  };
});
