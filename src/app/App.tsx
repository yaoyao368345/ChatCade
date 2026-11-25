import { useCallback, useEffect, useRef, useState } from "react";
import { createMinesweeperGame, getRemainingMines, type MinesweeperState } from "../engines/minesweeper";
import { createSudokuGame, getConflictIndices } from "../engines/sudoku";
import type { OpenToolResult } from "../shared";
import { connectBridge } from "./bridge";
import { HeaderBar } from "./components/HeaderBar";
import { MinesweeperView } from "./components/MinesweeperView";
import {
  loadPersistedState, recordBestTime, saveMinesweeperState, saveMinesweeperTimer, savePreferences, saveSudokuState,
  type PersistedState,
} from "./storage";

type AppState = PersistedState & { minesweeper: MinesweeperState };
type MineClock = { startedAt: number | null; remainderMs: number; timeoutId?: number };

// Read once per page, outside StrictMode's render cycle.
const initial = loadPersistedState();

function restoreState(): AppState {
  return { ...initial, minesweeper: initial.minesweeper ?? createMinesweeperGame(initial.minesweeperDifficulty) };
}

function nextSeed(previous?: number): number {
  const seed = Math.floor(Math.random() * 2 ** 32);
  return seed === previous ? (seed + 1) >>> 0 : seed;
}

export function App() {
  const [state, setState] = useState(restoreState);
  const [recordGame, setRecordGame] = useState<MinesweeperState | null>(null);
  const current = useRef(state);
  const clock = useRef<MineClock>({ startedAt: null, remainderMs: 0 });
  const { activeGame, minesweeper, sudoku } = state;
  const difficulty = activeGame === "minesweeper" ? state.minesweeperDifficulty : state.sudokuDifficulty;

  const commit = useCallback((next: AppState, mineWrite: "none" | "move" | "new" = "none"): void => {
    const previous = current.current;
    const timer = clock.current;
    const now = performance.now();
    window.clearTimeout(timer.timeoutId);
    const elapsedMs = timer.remainderMs + (timer.startedAt === null ? 0 : now - timer.startedAt);
    const wholeSeconds = mineWrite === "new" ? 0 : Math.floor(elapsedMs / 1000);
    const { status } = next.minesweeper;
    timer.remainderMs = mineWrite === "new" || status !== "playing" ? 0 : elapsedMs % 1000;

    if (wholeSeconds > 0) {
      next = { ...next, minesweeper: { ...next.minesweeper, elapsedSeconds: next.minesweeper.elapsedSeconds + wholeSeconds } };
    }
    if (mineWrite !== "none") {
      saveMinesweeperState(next.minesweeper);
      if (mineWrite === "new") setRecordGame(null);
      if (status === "won" && previous.minesweeper.status !== "won") {
        const game = next.minesweeper;
        const { bestTimes, improved } = recordBestTime("minesweeper", game.difficulty, game.elapsedSeconds);
        next = { ...next, bestTimes };
        setRecordGame(improved ? game : null);
      }
    } else if (wholeSeconds > 0) {
      saveMinesweeperTimer(next.minesweeper);
    }

    const running = next.activeGame === "minesweeper" && status === "playing" && document.visibilityState === "visible";
    timer.startedAt = running ? now : null;
    timer.timeoutId = running
      ? window.setTimeout(() => commit(current.current), Math.ceil(1000 - timer.remainderMs))
      : undefined;

    if (next === previous) return;
    current.current = next;
    setState(next);
  }, []);

  const openGame = useCallback(({ game, difficulty }: OpenToolResult) => {
    const previous = current.current;
    const activeGame = game ?? previous.activeGame;
    let next = activeGame === previous.activeGame ? previous : { ...previous, activeGame };
    if (difficulty !== undefined) {
      if (activeGame === "minesweeper" && (difficulty !== next.minesweeperDifficulty || difficulty !== next.minesweeper.difficulty)) {
        next = { ...next, minesweeperDifficulty: difficulty, minesweeper: createMinesweeperGame(difficulty, nextSeed(previous.minesweeper.seed)) };
        savePreferences(next);
        commit(next, "new");
        return;
      }
      if (activeGame === "sudoku" && (difficulty !== next.sudokuDifficulty || (next.sudoku && difficulty !== next.sudoku.difficulty))) {
        const sudoku = createSudokuGame(difficulty, nextSeed(previous.sudoku?.seed));
        next = { ...next, sudokuDifficulty: difficulty, sudoku };
        saveSudokuState(sudoku);
      }
    }
    if (next !== previous) {
      savePreferences(next);
      commit(next);
    }
  }, [commit]);

  useEffect(() => connectBridge(openGame), [openGame]);

  useEffect(() => {
    const timer = clock.current;
    const syncTimer = () => commit(current.current);
    syncTimer();
    document.addEventListener("visibilitychange", syncTimer);
    return () => {
      window.clearTimeout(timer.timeoutId);
      timer.startedAt = null;
      document.removeEventListener("visibilitychange", syncTimer);
    };
  }, [commit]);

  function moveMinesweeper(move: (game: MinesweeperState, row: number, col: number) => MinesweeperState, row: number, col: number) {
    const previous = current.current;
    const game = move(previous.minesweeper, row, col);
    if (game !== previous.minesweeper) commit({ ...previous, minesweeper: game }, "move");
  }

  function restart() {
    const previous = current.current;
    if (previous.activeGame === "minesweeper") {
      const minesweeper = createMinesweeperGame(previous.minesweeperDifficulty, nextSeed(previous.minesweeper.seed));
      commit({ ...previous, minesweeper }, "new");
    } else {
      const sudoku = createSudokuGame(previous.sudokuDifficulty, nextSeed(previous.sudoku?.seed));
      saveSudokuState(sudoku);
      commit({ ...previous, sudoku });
    }
  }

  const mineStatus = minesweeper.status === "won" ? "胜利" : minesweeper.status === "lost" ? "挑战失败"
    : `剩余雷数 ${getRemainingMines(minesweeper)}`;
  const conflicts = activeGame === "sudoku" && sudoku ? getConflictIndices(sudoku.cells).length : 0;
  const sudokuStatus = sudoku?.status === "won" ? "胜利" : conflicts ? `冲突 ${conflicts} 格` : "无冲突";

  return (
    <main className="app-shell">
      <HeaderBar
        game={activeGame} difficulty={difficulty} status={activeGame === "minesweeper" ? mineStatus : sudokuStatus}
        elapsedSeconds={activeGame === "minesweeper" ? minesweeper.elapsedSeconds : (sudoku?.elapsedSeconds ?? 0)}
        bestTime={state.bestTimes[activeGame][difficulty]}
        onGameChange={(game) => openGame({ game })} onDifficultyChange={(difficulty) => openGame({ difficulty })}
        onRestart={restart}
      />
      <section className="game-panel card" id="panel-minesweeper" role="tabpanel" aria-labelledby="tab-minesweeper" hidden={activeGame !== "minesweeper"}>
        {activeGame === "minesweeper" && (
          <MinesweeperView game={minesweeper} newRecord={recordGame === minesweeper} onMove={moveMinesweeper} onRestart={restart} />
        )}
      </section>
      <section className="game-panel card" id="panel-sudoku" role="tabpanel" aria-labelledby="tab-sudoku" hidden={activeGame !== "sudoku"}>
        <p className="sudoku-placeholder">数独界面将在下一阶段开放。</p>
      </section>
    </main>
  );
}
