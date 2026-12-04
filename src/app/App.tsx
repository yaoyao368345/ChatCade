import { useCallback, useEffect, useRef, useState } from "react";
import { createMinesweeperGame, getRemainingMines, type MinesweeperState } from "../engines/minesweeper";
import { createSudokuGame, getConflictIndices, type SudokuState } from "../engines/sudoku";
import type { Difficulty, GameType, OpenToolResult } from "../shared";
import { connectBridge } from "./bridge";
import { HeaderBar } from "./components/HeaderBar";
import { MinesweeperView } from "./components/MinesweeperView";
import { SudokuView } from "./components/SudokuView";
import {
  isStorageAvailable, loadBestTimes, loadPersistedState, loadSudokuState, recordBestTime, saveMinesweeperState, saveMinesweeperTimer, savePreferences, saveSudokuState, saveSudokuTimer,
  type PersistedState,
} from "./storage";
import { isSameSudokuBoard, mergeSudokuElapsed, resolveSudokuMove } from "./sudokuMove";

type PendingSudokuBest = Pick<SudokuState, "seed" | "difficulty" | "elapsedSeconds">;
type AppState = PersistedState & { minesweeper: MinesweeperState; pendingSudokuBest: PendingSudokuBest | null };
type GameWrite = "move" | "new";
type GameClock = { startedAt: number | null; remainderMs: number; timeoutId?: number };

const BOARD_SAVE_ERROR = "保存失败，本次操作未生效，请检查浏览器存储空间";
const BEST_SAVE_ERROR = "棋局已保存，但最佳用时保存失败，请重试";

// Read once per page, outside StrictMode's render cycle.
const initial = loadPersistedState();

function restoreState(): AppState {
  return {
    ...initial, minesweeper: initial.minesweeper ?? createMinesweeperGame(initial.minesweeperDifficulty), pendingSudokuBest: null,
  };
}

function matchesSudokuWin(candidate: PendingSudokuBest, board: SudokuState | null): boolean {
  return board?.status === "won" && isSameSudokuBoard(candidate, board) && candidate.elapsedSeconds === board.elapsedSeconds;
}

function updateInMemoryBestTime(
  bestTimes: PersistedState["bestTimes"],
  game: GameType,
  difficulty: Difficulty,
  elapsedSeconds: number,
): { bestTimes: PersistedState["bestTimes"]; improved: boolean } {
  const previous = bestTimes[game][difficulty];
  if (previous !== undefined && elapsedSeconds >= previous) return { bestTimes, improved: false };
  return {
    bestTimes: { ...bestTimes, [game]: { ...bestTimes[game], [difficulty]: elapsedSeconds } },
    improved: true,
  };
}

function nextSeed(previous?: number): number {
  const seed = Math.floor(Math.random() * 2 ** 32);
  return seed === previous ? (seed + 1) >>> 0 : seed;
}

function sampleClock(clock: GameClock, now: number, reset: boolean): number {
  return reset ? 0 : clock.remainderMs + (clock.startedAt === null ? 0 : now - clock.startedAt);
}

function updateClock(
  clock: GameClock, now: number, playing: boolean, running: boolean, elapsedMs: number, tick: () => void,
): void {
  window.clearTimeout(clock.timeoutId);
  clock.remainderMs = playing ? elapsedMs % 1000 : 0;
  clock.startedAt = running ? now : null;
  clock.timeoutId = running ? window.setTimeout(tick, Math.ceil(1000 - clock.remainderMs)) : undefined;
}

export function App() {
  const [state, setState] = useState(restoreState);
  const [mineRecord, setMineRecord] = useState<MinesweeperState | null>(null);
  const [sudokuRecord, setSudokuRecord] = useState<Pick<SudokuState, "seed" | "difficulty"> | null>(null);
  const [sudokuSaveError, setSudokuSaveError] = useState<string | null>(null);
  const current = useRef(state);
  const mineClock = useRef<GameClock>({ startedAt: null, remainderMs: 0 });
  const sudokuClock = useRef<GameClock>({ startedAt: null, remainderMs: 0 });
  const { activeGame, minesweeper, sudoku } = state;
  const difficulty = activeGame === "minesweeper" ? state.minesweeperDifficulty : state.sudokuDifficulty;

  const saveSudokuBest = useCallback((next: AppState, candidate: PendingSudokuBest): AppState => {
    const { seed, difficulty, elapsedSeconds } = candidate;
    const { bestTimes, improved, saved } = recordBestTime("sudoku", difficulty, elapsedSeconds);
    if (!saved) {
      setSudokuSaveError(BEST_SAVE_ERROR);
      return next.pendingSudokuBest === candidate ? next : { ...next, pendingSudokuBest: candidate };
    }
    setSudokuSaveError(null);
    setSudokuRecord(improved ? { seed, difficulty } : null);
    return { ...next, bestTimes, pendingSudokuBest: null };
  }, []);

  const commit = useCallback((next: AppState, write?: { game: GameType; kind: GameWrite }): boolean => {
    const previous = current.current;
    const now = performance.now();
    const visible = document.visibilityState === "visible";
    const storageAvailable = isStorageAvailable();
    const tick = () => commit(current.current);
    const mineWrite = write?.game === "minesweeper" ? write.kind : undefined;
    const sudokuWrite = write?.game === "sudoku" ? write.kind : undefined;
    const minePlaying = next.minesweeper.status === "playing";
    const sudokuPlaying = next.sudoku?.status === "playing";
    const sudokuReset = sudokuWrite === "new" ||
      Boolean(previous.sudoku && next.sudoku && !isSameSudokuBoard(previous.sudoku, next.sudoku));
    const mineElapsedMs = sampleClock(mineClock.current, now, mineWrite === "new");
    const sudokuElapsedMs = sampleClock(sudokuClock.current, now, sudokuReset);
    const mineSeconds = Math.floor(mineElapsedMs / 1000);
    const sudokuSeconds = Math.floor(sudokuElapsedMs / 1000);

    if (mineSeconds > 0) {
      next = { ...next, minesweeper: { ...next.minesweeper, elapsedSeconds: next.minesweeper.elapsedSeconds + mineSeconds } };
    }
    if (mineWrite) {
      const game = next.minesweeper;
      if (storageAvailable) saveMinesweeperState(game);
      if (mineWrite === "new") setMineRecord(null);
      if (game.status === "won" && previous.minesweeper.status !== "won") {
        const { bestTimes, improved } = storageAvailable
          ? recordBestTime("minesweeper", game.difficulty, game.elapsedSeconds)
          : updateInMemoryBestTime(next.bestTimes, "minesweeper", game.difficulty, game.elapsedSeconds);
        next = { ...next, bestTimes };
        setMineRecord(improved ? game : null);
      }
    } else if (mineSeconds > 0 && storageAvailable) {
      saveMinesweeperTimer(next.minesweeper);
    }

    if (next.sudoku) {
      const board = next.sudoku;
      const elapsedSeconds = sudokuSeconds > 0 && previous.sudoku?.status === "playing" &&
        (board.status === "playing" || (sudokuWrite === "move" && board.status === "won"))
        ? Math.max(board.elapsedSeconds, previous.sudoku.elapsedSeconds + sudokuSeconds) : board.elapsedSeconds;
      const game = elapsedSeconds === board.elapsedSeconds ? board : { ...board, elapsedSeconds };
      if (game !== board) next = { ...next, sudoku: game };
      if (sudokuWrite) {
        if (storageAvailable) {
          if (!saveSudokuState(game)) {
            setSudokuSaveError(BOARD_SAVE_ERROR);
            return false;
          }
          setSudokuSaveError(null);
          next = { ...next, pendingSudokuBest: null };
          if (sudokuWrite === "move" && game.status === "won") {
            next = saveSudokuBest(next, { seed: game.seed, difficulty: game.difficulty, elapsedSeconds: game.elapsedSeconds });
          }
        } else {
          setSudokuSaveError(null);
          next = { ...next, pendingSudokuBest: null };
          if (sudokuWrite === "move" && game.status === "won") {
            const { bestTimes, improved } = updateInMemoryBestTime(next.bestTimes, "sudoku", game.difficulty, game.elapsedSeconds);
            next = { ...next, bestTimes };
            setSudokuRecord(improved ? { seed: game.seed, difficulty: game.difficulty } : null);
          }
        }
      } else if (board !== previous.sudoku) {
        const pending = next.pendingSudokuBest;
        if (pending && matchesSudokuWin(pending, board)) {
          setSudokuSaveError(BEST_SAVE_ERROR);
        } else {
          setSudokuSaveError(null);
          if (pending) next = { ...next, pendingSudokuBest: null };
        }
      } else if (sudokuSeconds > 0 && storageAvailable) {
        saveSudokuTimer(game);
      }
    }
    if (sudokuReset) setSudokuRecord(null);
    updateClock(mineClock.current, now, minePlaying,
      visible && next.activeGame === "minesweeper" && minePlaying, mineElapsedMs, tick);
    updateClock(sudokuClock.current, now, sudokuPlaying,
      visible && next.activeGame === "sudoku" && sudokuPlaying, sudokuElapsedMs, tick);

    if (next !== previous) {
      current.current = next;
      setState(next);
    }
    return true;
  }, [saveSudokuBest]);

  const retrySudokuBestTime = useCallback(() => {
    const previous = current.current;
    const pending = previous.pendingSudokuBest;
    if (pending && matchesSudokuWin(pending, previous.sudoku)) {
      const next = saveSudokuBest(previous, pending);
      if (next !== previous) commit(next);
    }
  }, [commit, saveSudokuBest]);

  const openGame = useCallback(({ game, difficulty }: OpenToolResult) => {
    const previous = current.current;
    const storageAvailable = isStorageAvailable();
    const activeGame = game ?? previous.activeGame;
    let next = activeGame === previous.activeGame ? previous : { ...previous, activeGame };
    let newGame = false;
    let adoptedSudoku = false;
    if (activeGame === "minesweeper" && difficulty !== undefined &&
        (difficulty !== next.minesweeperDifficulty || difficulty !== next.minesweeper.difficulty)) {
      next = { ...next, minesweeperDifficulty: difficulty, minesweeper: createMinesweeperGame(difficulty, nextSeed(previous.minesweeper.seed)) };
      newGame = true;
    } else if (activeGame === "sudoku") {
      if (!storageAvailable) {
        if (!next.sudoku || (difficulty !== undefined && difficulty !== next.sudoku.difficulty)) {
          const sudokuDifficulty = difficulty ?? next.sudokuDifficulty;
          next = { ...next, sudokuDifficulty, sudoku: createSudokuGame(sudokuDifficulty, nextSeed(previous.sudoku?.seed)) };
          newGame = true;
        }
      } else {
        const latest = loadSudokuState();
        if (latest) {
          if (difficulty !== undefined && difficulty !== latest.difficulty) {
            next = { ...next, sudokuDifficulty: difficulty, sudoku: createSudokuGame(difficulty, nextSeed(latest.seed)) };
            newGame = true;
          } else {
            next = {
              ...next, sudokuDifficulty: latest.difficulty, sudoku: mergeSudokuElapsed(previous.sudoku, latest),
              bestTimes: loadBestTimes() ?? previous.bestTimes,
            };
            adoptedSudoku = true;
          }
        } else if (latest === null || !next.sudoku) {
          const sudokuDifficulty = difficulty ?? next.sudokuDifficulty;
          next = { ...next, sudokuDifficulty, sudoku: createSudokuGame(sudokuDifficulty, nextSeed(previous.sudoku?.seed)) };
          newGame = latest === null;
        }
      }
    }
    if (next !== previous && commit(next, newGame ? { game: activeGame, kind: "new" } : undefined)) {
      if (storageAvailable && (next.activeGame !== previous.activeGame ||
        next.minesweeperDifficulty !== previous.minesweeperDifficulty ||
        next.sudokuDifficulty !== previous.sudokuDifficulty)) savePreferences(next);
      if (adoptedSudoku && previous.activeGame !== "sudoku") retrySudokuBestTime();
    }
  }, [commit, retrySudokuBestTime]);

  useEffect(() => {
    const clocks = [mineClock.current, sudokuClock.current];
    const syncTimer = () => commit(current.current);
    if (current.current.activeGame === "sudoku" && !current.current.sudoku) openGame({});
    else syncTimer();
    document.addEventListener("visibilitychange", syncTimer);
    return () => {
      for (const clock of clocks) {
        window.clearTimeout(clock.timeoutId);
        clock.startedAt = null;
      }
      document.removeEventListener("visibilitychange", syncTimer);
    };
  }, [commit, openGame]);

  useEffect(() => connectBridge(openGame), [openGame]);

  const moveSudoku = useCallback((move: (game: SudokuState) => SudokuState) => {
    const previous = current.current;
    if (previous.activeGame !== "sudoku" || !previous.sudoku || previous.sudoku.status === "won") return;
    if (!isStorageAvailable()) {
      const sudoku = move(previous.sudoku);
      if (sudoku !== previous.sudoku) commit({ ...previous, sudoku }, { game: "sudoku", kind: "move" });
      return;
    }
    const latest = loadSudokuState();
    const { game: sudoku, changed, reset } = resolveSudokuMove(previous.sudoku, latest, move);
    if (reset) {
      const fresh = createSudokuGame(sudoku.difficulty, nextSeed(sudoku.seed));
      commit({ ...previous, sudoku: fresh }, { game: "sudoku", kind: "new" });
    } else if (sudoku !== previous.sudoku) {
      const bestTimes = latest ? loadBestTimes() ?? previous.bestTimes : previous.bestTimes;
      commit({ ...previous, sudoku, sudokuDifficulty: sudoku.difficulty, bestTimes },
        changed ? { game: "sudoku", kind: "move" } : undefined);
    }
  }, [commit]);

  function moveMinesweeper(move: (game: MinesweeperState, row: number, col: number) => MinesweeperState, row: number, col: number) {
    const previous = current.current;
    const game = move(previous.minesweeper, row, col);
    if (game !== previous.minesweeper) commit({ ...previous, minesweeper: game }, { game: "minesweeper", kind: "move" });
  }

  function restart() {
    const previous = current.current;
    if (previous.activeGame === "minesweeper") {
      const minesweeper = createMinesweeperGame(previous.minesweeperDifficulty, nextSeed(previous.minesweeper.seed));
      commit({ ...previous, minesweeper }, { game: "minesweeper", kind: "new" });
    } else {
      const sudoku = createSudokuGame(previous.sudokuDifficulty, nextSeed(previous.sudoku?.seed));
      commit({ ...previous, sudoku }, { game: "sudoku", kind: "new" });
    }
  }

  const mineStatus = minesweeper.status === "won" ? "胜利" : minesweeper.status === "lost" ? "挑战失败"
    : `剩余雷数 ${getRemainingMines(minesweeper)}`;
  const conflicts = activeGame === "sudoku" && sudoku ? new Set(getConflictIndices(sudoku.cells)) : undefined;
  const sudokuStatus = sudoku?.status === "won" ? "胜利" : conflicts?.size ? `冲突 ${conflicts.size} 格` : "无冲突";
  const layoutSize = activeGame === "minesweeper"
    ? minesweeper.difficulty === "hard" ? "wide" : minesweeper.difficulty === "medium" ? "medium" : "compact"
    : "compact";
  const statusTone = activeGame === "minesweeper"
    ? minesweeper.status === "won" ? "success" : minesweeper.status === "lost" ? "danger" : "neutral"
    : sudoku?.status === "won" ? "success" : conflicts?.size ? "danger" : "neutral";

  return (
    <main className="app-shell" data-layout={layoutSize}>
      <HeaderBar
        game={activeGame} difficulty={difficulty} status={activeGame === "minesweeper" ? mineStatus : sudokuStatus}
        statusTone={statusTone}
        elapsedSeconds={activeGame === "minesweeper" ? minesweeper.elapsedSeconds : (sudoku?.elapsedSeconds ?? 0)}
        bestTime={state.bestTimes[activeGame][difficulty]}
        onGameChange={(game) => openGame({ game })} onDifficultyChange={(difficulty) => openGame({ difficulty })}
        onRestart={restart}
      />
      <section className="game-panel card" id="panel-minesweeper" role="tabpanel" aria-labelledby="tab-minesweeper" hidden={activeGame !== "minesweeper"}>
        {activeGame === "minesweeper" && (
          <MinesweeperView game={minesweeper} newRecord={mineRecord === minesweeper} onMove={moveMinesweeper} onRestart={restart} />
        )}
      </section>
      <section className="game-panel card" id="panel-sudoku" role="tabpanel" aria-labelledby="tab-sudoku" hidden={activeGame !== "sudoku"}>
        {sudoku && conflicts && (
          <SudokuView key={`${sudoku.difficulty}:${sudoku.seed}`} game={sudoku} conflicts={conflicts}
            newRecord={sudoku.status === "won" && sudokuRecord !== null && isSameSudokuBoard(sudoku, sudokuRecord)}
            saveError={sudokuSaveError} onRetryBest={state.pendingSudokuBest ? retrySudokuBestTime : undefined}
            onMove={moveSudoku} onRestart={restart} />
        )}
      </section>
      {!conflicts && sudokuSaveError === BOARD_SAVE_ERROR && (
        <div className="game-notice loss-notice" role="alert">{sudokuSaveError}</div>
      )}
    </main>
  );
}
