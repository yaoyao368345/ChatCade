import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  loadBestTimes,
  loadPersistedState,
  loadSudokuState,
  recordBestTime,
  saveMinesweeperState,
  saveMinesweeperTimer,
  savePersistedState,
  savePreferences,
  saveSudokuState,
  saveSudokuTimer,
  type PersistedState,
  type StorageLike,
} from "../../src/app/storage";
import { resolveSudokuMove } from "../../src/app/sudokuMove";
import { createMinesweeperGame, revealCell, toggleFlag } from "../../src/engines/minesweeper";
import { createSudokuGame, getConflictIndices, redoSudoku, setCellValue, toggleCellNote, undoSudoku } from "../../src/engines/sudoku";

const keys = {
  prefs: "chatcade.prefs.v1",
  minesweeper: "chatcade.minesweeper.v1",
  timer: "chatcade.minesweeper.timer.v1",
  sudoku: "chatcade.sudoku.v1",
  sudokuTimer: "chatcade.sudoku.timer.v1",
  best: "chatcade.best.v1",
} as const;

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: vi.fn((name: string) => data.get(name) ?? null),
    setItem: vi.fn((name: string, value: string) => { data.set(name, value); }),
    removeItem: vi.fn((name: string) => { data.delete(name); }),
  } satisfies StorageLike;
}

function createPlayedState() {
  const revealed = revealCell(createMinesweeperGame("medium", 42), 0, 0);
  const flagged = revealed.cells.find((cell) => cell.isMine)!;
  const minesweeper = { ...toggleFlag(revealed, flagged.row, flagged.col), elapsedSeconds: 17 };
  const puzzle = createSudokuGame("hard", 42);
  const index = puzzle.cells.findIndex((cell) => !cell.given);
  const digit = puzzle.solution[index];
  const noted = toggleCellNote(puzzle, index, digit);
  const sudoku = { ...undoSudoku(setCellValue(noted, index, digit)), elapsedSeconds: 29 };
  const state = {
    version: 1,
    activeGame: "sudoku",
    minesweeperDifficulty: "medium",
    sudokuDifficulty: "hard",
    minesweeper,
    sudoku,
    bestTimes: { minesweeper: { easy: 15, medium: 43 }, sudoku: { hard: 240, medium: 105 } },
  } satisfies PersistedState;
  return { state, flagged, index, digit };
}

const defaultState = {
  version: 1,
  activeGame: "minesweeper",
  minesweeperDifficulty: "easy",
  sudokuDifficulty: "easy",
  minesweeper: null,
  sudoku: null,
  bestTimes: { minesweeper: {}, sudoku: {} },
} satisfies PersistedState;

describe("persisted state", () => {
  const { state, flagged, index, digit } = createPlayedState();
  let storage: ReturnType<typeof createMemoryStorage>;
  let logError: MockInstance<typeof console.error>;

  beforeEach(() => {
    storage = createMemoryStorage();
    logError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("returns fresh defaults without logging or writing when storage is empty", () => {
    const loaded = loadPersistedState(storage);
    expect(loaded).toEqual(defaultState);
    expect(loaded.bestTimes.minesweeper).not.toBe(loadPersistedState(storage).bestTimes.minesweeper);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it("changes only preferences when an old instance switches tabs", () => {
    const idle = createMinesweeperGame("medium", 42);
    savePreferences({ ...defaultState, minesweeperDifficulty: "medium" }, storage);
    saveMinesweeperState(idle, storage);
    const stale = loadPersistedState(storage);
    expect(stale.minesweeper?.status).toBe("idle");

    const playing = revealCell(idle, 0, 0);
    const revealedCount = playing.cells.filter((cell) => cell.revealed).length;
    expect(revealedCount).toBeGreaterThan(1);
    saveMinesweeperState(playing, storage);
    saveMinesweeperTimer({ ...playing, elapsedSeconds: 12 }, storage);
    storage.setItem.mockClear();
    savePreferences({ ...stale, activeGame: "sudoku" }, storage);

    const loaded = loadPersistedState(storage);
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(keys.prefs, JSON.stringify({
      version: 1, activeGame: "sudoku", minesweeperDifficulty: "medium", sudokuDifficulty: "easy",
    }));
    expect(loaded.activeGame).toBe("sudoku");
    expect(loaded.minesweeper).toEqual({ ...playing, elapsedSeconds: 12 });
    expect(loaded.minesweeper?.cells.filter((cell) => cell.revealed)).toHaveLength(revealedCount);
  });

  it("persists an explicit flag synchronously before returning", () => {
    const board = toggleFlag(createMinesweeperGame("easy", 42), 0, 1);
    saveMinesweeperState(board, storage);
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(keys.minesweeper, JSON.stringify({ version: 1, board }));
    expect(loadPersistedState(storage).minesweeper?.cells[1].flagged).toBe(true);
  });

  it.each(["flag", "restart", "new playing board"])("keeps a player %s between a timer read and write", (action) => {
    const board = state.minesweeper;
    saveMinesweeperState(board, storage);
    saveMinesweeperTimer(board, storage);
    const newBoard = createMinesweeperGame(board.difficulty, board.seed + 1);
    const playerBoard = action === "flag"
      ? { ...toggleFlag(board, flagged.row, flagged.col), elapsedSeconds: 25 }
      : action === "restart" ? newBoard : revealCell(newBoard, 0, 0);
    const get = storage.getItem.getMockImplementation()!;
    storage.getItem.mockImplementationOnce((key) => {
      const raw = get(key);
      saveMinesweeperState(playerBoard, storage);
      return raw;
    });
    storage.setItem.mockClear();
    saveMinesweeperTimer({ ...board, elapsedSeconds: 20 }, storage);
    expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual([keys.minesweeper, keys.timer]);
    expect(loadPersistedState(storage).minesweeper).toEqual(playerBoard);
  });

  it("merges only a matching, higher timer and preserves it through flag saves", () => {
    const board = state.minesweeper;
    saveMinesweeperState(board, storage);
    saveMinesweeperTimer({ ...board, elapsedSeconds: 23 }, storage);
    expect(storage.setItem).toHaveBeenLastCalledWith(keys.timer, JSON.stringify({
      version: 1, seed: board.seed, difficulty: board.difficulty, elapsedSeconds: 23,
    }));
    const flaggedBoard = toggleFlag(board, flagged.row, flagged.col);
    saveMinesweeperState(flaggedBoard, storage);
    saveMinesweeperTimer({ ...board, elapsedSeconds: 19 }, storage);
    expect(loadPersistedState(storage).minesweeper).toEqual({ ...flaggedBoard, elapsedSeconds: 23 });
    saveMinesweeperTimer({ ...board, difficulty: "hard", elapsedSeconds: 99 }, storage);
    expect(loadPersistedState(storage).minesweeper).toEqual(flaggedBoard);
  });

  it("clears the timer on a finished board and ignores a late timer write", () => {
    const board = state.minesweeper;
    saveMinesweeperTimer({ ...board, elapsedSeconds: 25 }, storage);
    const mine = board.cells.find((cell) => cell.isMine && !cell.flagged)!;
    const lost = revealCell(board, mine.row, mine.col);
    saveMinesweeperState(lost, storage);
    expect(storage.getItem(keys.timer)).toBeNull();
    storage.setItem.mockClear();
    saveMinesweeperTimer(lost, storage);
    expect(storage.setItem).not.toHaveBeenCalled();
    saveMinesweeperTimer({ ...board, elapsedSeconds: 25 }, storage);
    expect(loadPersistedState(storage).minesweeper).toEqual(lost);
  });

  it("clears board and timer partitions when the saved snapshot has no boards", () => {
    savePersistedState(state, storage);
    savePersistedState(defaultState, storage);
    for (const key of [keys.minesweeper, keys.timer, keys.sudoku, keys.sudokuTimer]) expect(storage.getItem(key)).toBeNull();
    expect(loadPersistedState(storage)).toEqual(defaultState);
  });

  it("writes only the sudoku partition when saving its board", () => {
    saveSudokuState(state.sudoku, storage);
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(keys.sudoku, JSON.stringify({ version: 1, board: state.sudoku }));
  });

  it("reports a Sudoku board write failure without removing the timer or overwriting the save", () => {
    const saved = state.sudoku;
    expect(saveSudokuState(saved, storage)).toBe(true);
    saveSudokuTimer(saved, storage);
    const timer = storage.getItem(keys.sudokuTimer);
    const error = new Error("quota exceeded");
    storage.setItem.mockImplementationOnce(() => { throw error; });
    expect(saveSudokuState(createSudokuGame(saved.difficulty, saved.seed + 1), storage)).toBe(false);
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`failed to save ${keys.sudoku}`), error);
    expect(storage.getItem(keys.sudokuTimer)).toBe(timer);
    expect(loadSudokuState(storage)).toEqual(saved);
  });

  it("loads the shared best-times partition and reports read errors distinctly", () => {
    expect(loadBestTimes(storage)).toEqual(defaultState.bestTimes);
    const { bestTimes } = recordBestTime("sudoku", "easy", 12, storage);
    expect(loadBestTimes(storage)).toEqual(bestTimes);
    const error = new Error("best-time read blocked");
    storage.getItem.mockImplementationOnce(() => { throw error; });
    expect(loadBestTimes(storage)).toBeUndefined();
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`failed to read ${keys.best}`), error);
    expect(loadPersistedState(storage).bestTimes).toEqual(bestTimes);
  });

  it("distinguishes an absent Sudoku save from unavailable storage", () => {
    expect(loadSudokuState(storage)).toBeNull();
    vi.stubGlobal("localStorage", undefined);
    expect(loadSudokuState()).toBeUndefined();
  });

  it.each([keys.sudoku, keys.sudokuTimer])("blocks moves when reading %s fails", (key) => {
    savePersistedState(state, storage);
    storage.setItem.mockClear();
    const get = storage.getItem.getMockImplementation()!;
    const fail = new Error("storage access denied");
    storage.getItem.mockImplementation((name) => {
      if (name === key) throw fail;
      return get(name);
    });
    const latest = loadSudokuState(storage);
    expect(latest).toBeUndefined();
    const move = vi.fn(redoSudoku);
    const { game, changed } = resolveSudokuMove(state.sudoku, latest, move);
    expect(game).toBe(state.sudoku);
    expect(changed).toBe(false);
    expect(move).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`failed to read ${key}`), fail);
    expect(loadPersistedState(storage).sudoku).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    storage.getItem.mockImplementation(get);
    expect(loadSudokuState(storage)).toEqual(state.sudoku);
  });

  it("keeps another panel's finished Sudoku time instead of the stale panel's larger time", () => {
    const puzzle = createSudokuGame("easy", 61);
    const index = puzzle.cells.findIndex((cell) => !cell.given);
    const local = { ...setCellValue(puzzle, index, puzzle.solution[index]), elapsedSeconds: 30 };
    const won = { ...puzzle.solution.reduce((game, digit, index) => setCellValue(game, index, digit), local), elapsedSeconds: 12 };
    expect(won.status).toBe("won");
    saveSudokuState(won, storage);
    const latest = loadSudokuState(storage);
    const move = vi.fn(undoSudoku);
    const { game, changed } = resolveSudokuMove(local, latest, move);
    expect(game).toBe(latest);
    expect(game).toMatchObject({ status: "won", elapsedSeconds: 12 });
    expect(changed).toBe(false);
    expect(move).not.toHaveBeenCalled();
  });

  it("does not carry a stale panel's time into an idle save when editing it", () => {
    const idle = createSudokuGame("easy", 42);
    const index = idle.cells.findIndex((cell) => !cell.given);
    const local = { ...setCellValue(idle, index, idle.solution[index]), elapsedSeconds: 30 };
    const { game } = resolveSudokuMove(local, idle, (board) => setCellValue(board, index, idle.solution[index]));
    expect(game.elapsedSeconds).toBe(0);
  });

  it("replays a stale panel's move against the saved Sudoku board and retains both undo entries", () => {
    const puzzle = createSudokuGame("easy", 83);
    saveSudokuState(puzzle, storage);
    const stalePanel = loadSudokuState(storage)!;
    const [first, second] = puzzle.cells.flatMap((cell, index) => cell.given ? [] : [index]);
    const firstMove = setCellValue(puzzle, first, puzzle.solution[first]);
    saveSudokuState(firstMove, storage);
    saveSudokuTimer({ ...firstMove, elapsedSeconds: 12 }, storage);

    const update = (move: typeof undoSudoku) => {
      const { game, changed } = resolveSudokuMove(stalePanel, loadSudokuState(storage), move);
      expect(changed).toBe(true);
      saveSudokuState(game, storage);
      return loadSudokuState(storage)!;
    };
    const played = update((game) => setCellValue(game, second, puzzle.solution[second]));
    expect(played.cells[first].value).toBe(puzzle.solution[first]);
    expect(played.cells[second].value).toBe(puzzle.solution[second]);
    expect(played.undoStack).toHaveLength(2);
    expect(played.elapsedSeconds).toBe(12);
    const undone = update(undoSudoku);
    expect(undone.cells[first].value).toBe(puzzle.solution[first]);
    expect(undone.cells[second].value).toBe(0);
    expect(update(undoSudoku).cells).toEqual(puzzle.cells);
  });

  it("adopts a replacement Sudoku board without applying a stale panel's move or writing storage", () => {
    const stale = state.sudoku;
    const fresh = createSudokuGame("easy", stale.seed);
    const playing = toggleCellNote(fresh, fresh.cells.findIndex((cell) => !cell.given), 1);
    saveSudokuState(playing, storage);
    saveSudokuTimer({ ...playing, elapsedSeconds: 12 }, storage);
    storage.setItem.mockClear();
    const move = vi.fn(undoSudoku);
    const { game, changed } = resolveSudokuMove(stale, loadSudokuState(storage), move);
    if (changed) saveSudokuState(game, storage);
    expect(move).not.toHaveBeenCalled();
    expect(changed).toBe(false);
    expect(game).toEqual({ ...playing, elapsedSeconds: 12 });
    expect(loadPersistedState(storage).sudoku).toEqual(game);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("retains the greater local Sudoku time when the persisted time is behind", () => {
    const latest = state.sudoku;
    const local = { ...latest, elapsedSeconds: latest.elapsedSeconds + 3 };
    const { game, changed } = resolveSudokuMove(local, latest, redoSudoku);
    expect(changed).toBe(true);
    expect(game).toEqual(redoSudoku({ ...latest, elapsedSeconds: local.elapsedSeconds }));
  });

  it("merges a newer Sudoku timer without rewriting the board or history", () => {
    const board = state.sudoku;
    savePersistedState(state, storage);
    const storedBoard = storage.getItem(keys.sudoku);
    storage.setItem.mockClear();
    saveSudokuTimer({ ...board, elapsedSeconds: 41 }, storage);
    saveSudokuTimer({ ...board, elapsedSeconds: 38 }, storage);
    expect(storage.setItem).toHaveBeenCalledExactlyOnceWith(keys.sudokuTimer, JSON.stringify({
      version: 1, seed: board.seed, difficulty: board.difficulty, elapsedSeconds: 41,
    }));
    expect(storage.getItem(keys.sudoku)).toBe(storedBoard);
    expect(loadPersistedState(storage)).toEqual({ ...state, sudoku: { ...board, elapsedSeconds: 41 } });
    saveSudokuState({ ...board, elapsedSeconds: 50 }, storage);
    expect(loadPersistedState(storage).sudoku?.elapsedSeconds).toBe(50);
  });

  it.each([{ seed: 55 }, { difficulty: "easy" }] as const)("ignores a Sudoku timer with mismatched identity %j", (identity) => {
    const board = state.sudoku;
    saveSudokuState(board, storage);
    storage.setItem(keys.sudokuTimer, JSON.stringify({
      version: 1, seed: board.seed, difficulty: board.difficulty, elapsedSeconds: 99, ...identity,
    }));
    expect(loadPersistedState(storage).sudoku).toEqual(board);
  });

  it("keeps the current Sudoku timer when an old panel attempts to save a late tick", () => {
    const old = state.sudoku;
    const fresh = createSudokuGame(old.difficulty, old.seed + 1);
    const current = toggleCellNote(fresh, fresh.cells.findIndex((cell) => !cell.given), 1);
    saveSudokuState(current, storage);
    saveSudokuTimer({ ...current, elapsedSeconds: 12 }, storage);
    storage.setItem.mockClear();
    saveSudokuTimer({ ...old, elapsedSeconds: 20 }, storage);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(loadPersistedState(storage).sudoku).toEqual({ ...current, elapsedSeconds: 12 });
  });

  it.each(["idle", "won"] as const)("clears the Sudoku timer on a %s save and ignores late ticks", (status) => {
    const puzzle = createSudokuGame("easy", 52);
    const playing = toggleCellNote(puzzle, puzzle.cells.findIndex((cell) => !cell.given), 1);
    const board = status === "idle" ? puzzle : puzzle.solution.reduce(
      (game, digit, index) => setCellValue(game, index, digit), playing,
    );
    expect(board.status).toBe(status);
    saveSudokuTimer({ ...playing, elapsedSeconds: 15 }, storage);
    saveSudokuState(board, storage);
    expect(storage.getItem(keys.sudokuTimer)).toBeNull();
    storage.setItem.mockClear();
    saveSudokuTimer(board, storage);
    expect(storage.setItem).not.toHaveBeenCalled();
    saveSudokuTimer({ ...playing, elapsedSeconds: 20 }, storage);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(loadPersistedState(storage).sudoku).toEqual(board);
  });

  it("round-trips both played games, history, elapsed times, choices and records", () => {
    savePersistedState(state, storage);
    expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual(Object.values(keys));
    const loaded = loadPersistedState(storage);
    expect(loaded).toEqual(state);
    if (!loaded.minesweeper || !loaded.sudoku) throw new Error("Expected both games to be restored");

    const flagIndex = flagged.row * loaded.minesweeper.cols + flagged.col;
    expect(loaded.minesweeper.cells[flagIndex].flagged).toBe(true);
    const unflagged = toggleFlag(loaded.minesweeper, flagged.row, flagged.col);
    expect(unflagged.cells[flagIndex].flagged).toBe(false);
    expect(revealCell(unflagged, flagged.row, flagged.col).status).toBe("lost");

    expect(loaded.sudoku.cells[index].notes).toEqual([digit]);
    expect(loaded.sudoku.undoStack).toHaveLength(1);
    expect(loaded.sudoku.redoStack).toHaveLength(1);
    expect(undoSudoku(loaded.sudoku).cells[index].notes).toEqual([]);
    const redone = redoSudoku(loaded.sudoku);
    expect(redone.cells[index]).toMatchObject({ value: digit, notes: [] });
    expect(undoSudoku(redone)).toEqual(loaded.sudoku);
    expect(logError).not.toHaveBeenCalled();
  });

  it("uses global localStorage when no storage is injected", () => {
    vi.stubGlobal("localStorage", storage);
    savePersistedState(state);
    expect(loadPersistedState()).toEqual(state);
    expect(logError).not.toHaveBeenCalled();
  });

  it("handles an environment with no localStorage", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(loadPersistedState()).toEqual(defaultState);
    expect(logError).not.toHaveBeenCalled();
    expect(() => savePersistedState(state)).not.toThrow();
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("failed to save"), expect.any(Error));
  });

  it("restores a playing sudoku with a conflicting player digit", () => {
    const { sudoku } = state;
    const row = Math.floor(index / 9);
    const given = sudoku.cells.find((cell, i) => cell.given && Math.floor(i / 9) === row);
    if (!given) throw new Error("Expected a given in the same row");
    const conflicting = setCellValue(sudoku, index, given.value);
    expect(conflicting.status).toBe("playing");
    expect(getConflictIndices(conflicting.cells)).toContain(index);
    const saved = { ...state, sudoku: conflicting };
    savePersistedState(saved, storage);
    expect(loadPersistedState(storage)).toEqual(saved);
    expect(logError).not.toHaveBeenCalled();
  });

  it("restores undo and redo stacks with multiple edits of the same sudoku cell", () => {
    let sudoku = createSudokuGame("easy", 42);
    const editable = sudoku.cells.findIndex((cell) => !cell.given);
    for (const note of [3, 1, 4, 2]) sudoku = toggleCellNote(sudoku, editable, note);
    const saved = { ...state, sudoku: undoSudoku(undoSudoku(sudoku)) };
    expect(saved.sudoku.undoStack).toHaveLength(2);
    expect(saved.sudoku.redoStack).toHaveLength(2);
    savePersistedState(saved, storage);
    const restored = loadPersistedState(storage);
    expect(restored).toEqual(saved);
    if (!restored.sudoku) throw new Error("Expected a restored sudoku");
    expect(redoSudoku(redoSudoku(restored.sudoku))).toEqual(sudoku);
    expect(logError).not.toHaveBeenCalled();
  });

  const { minesweeper, sudoku } = state;
  const idleMinesweeper = toggleFlag(createMinesweeperGame("medium", 42), 0, 1);
  const mineToReveal = minesweeper.cells.find((cell) => cell.isMine && !cell.flagged)!;
  const hiddenSafe = minesweeper.cells.find((cell) => !cell.isMine && !cell.revealed)!;
  const withWrongFlag = toggleFlag(minesweeper, hiddenSafe.row, hiddenSafe.col);
  const lostMinesweeper = revealCell(withWrongFlag, mineToReveal.row, mineToReveal.col);
  const otherMineIndex = lostMinesweeper.cells.findIndex((cell) => cell.isMine && !cell.exploded && !cell.flagged);

  it("restores real idle, won and lost minesweeper boards", () => {
    let won = minesweeper;
    for (const cell of won.cells) {
      if (!cell.isMine) won = revealCell(won, cell.row, cell.col);
    }
    expect(idleMinesweeper).toMatchObject({ status: "idle", elapsedSeconds: 0 });
    expect(idleMinesweeper.cells[1].flagged).toBe(true);
    expect(won.status).toBe("won");
    expect(lostMinesweeper.status).toBe("lost");
    const retainedFlag = lostMinesweeper.cells[flagged.row * lostMinesweeper.cols + flagged.col];
    expect(retainedFlag).toMatchObject({ isMine: true, revealed: true, flagged: true });
    expect(retainedFlag.exploded).not.toBe(true);
    expect(lostMinesweeper.cells[hiddenSafe.row * lostMinesweeper.cols + hiddenSafe.col].wrongFlag).toBe(true);
    for (const minesweeper of [idleMinesweeper, won, lostMinesweeper]) {
      const saved = { ...state, minesweeper };
      savePersistedState(saved, storage);
      expect(loadPersistedState(storage)).toEqual(saved);
    }
    expect(logError).not.toHaveBeenCalled();
  });

  const idleSudoku = createSudokuGame("hard", 42);
  const solvedSudoku = sudoku.solution.reduce((board, value, i) => setCellValue(board, i, value), sudoku);
  const twoNoteSudoku = toggleCellNote(sudoku, index, digit % 9 + 1);
  const easySudoku = createSudokuGame("easy", 42);
  const secondEditable = idleSudoku.cells.findIndex((cell, i) => !cell.given && i !== index);
  const independentFills = setCellValue(setCellValue(idleSudoku, index, digit), secondEditable, idleSudoku.solution[secondEditable]);
  const finish = solvedSudoku.undoStack.at(-1)!;
  const lastIndex = finish.changes[0].index;
  const almostSolved = sudoku.solution.reduce((board, value, i) => i === lastIndex ? board : setCellValue(board, i, value), sudoku);
  const lastFilled = solvedSudoku.cells[lastIndex];
  const eraseAfterWin = { changes: [{ index: lastIndex, before: lastFilled, after: { ...lastFilled, value: 0 } }] };
  const undoChange = sudoku.undoStack.at(-1)!.changes[0];
  const redoChange = sudoku.redoStack.at(-1)!.changes[0];
  it("restores a sudoku legitimately won through the engine", () => {
    expect(solvedSudoku.status).toBe("won");
    const saved = { ...state, sudoku: solvedSudoku };
    savePersistedState(saved, storage);
    expect(loadPersistedState(storage)).toEqual(saved);
    expect(logError).not.toHaveBeenCalled();
  });

  it("restores a playing sudoku undone to its initial puzzle with only redo history", () => {
    const undone = undoSudoku(sudoku);
    expect(undone.status).toBe("playing");
    expect(undone.cells).toEqual(idleSudoku.cells);
    expect(undone.undoStack).toHaveLength(0);
    expect(undone.redoStack).toHaveLength(2);
    const saved = { ...state, sudoku: undone };
    savePersistedState(saved, storage);
    expect(loadPersistedState(storage)).toEqual(saved);
    expect(logError).not.toHaveBeenCalled();
  });

  it("restores fills that clear notes in the same row, column and box, including repeat fills", () => {
    const row = (i: number) => Math.floor(i / 9);
    const col = (i: number) => i % 9;
    const box = (i: number) => Math.floor(row(i) / 3) * 3 + Math.floor(col(i) / 3);
    const peers = [
      idleSudoku.cells.findIndex((cell, i) => !cell.given && row(i) === row(index) && box(i) !== box(index)),
      idleSudoku.cells.findIndex((cell, i) => !cell.given && col(i) === col(index) && box(i) !== box(index)),
      idleSudoku.cells.findIndex((cell, i) => !cell.given && box(i) === box(index) && row(i) !== row(index) && col(i) !== col(index)),
    ];
    expect(peers.every((i) => i >= 0)).toBe(true);
    const otherDigit = digit % 9 + 1;
    const notePeers = (board: typeof idleSudoku) => peers.reduce((noted, i) =>
      toggleCellNote(toggleCellNote(noted, i, otherDigit), i, digit), board);

    const filled = setCellValue(notePeers(idleSudoku), index, digit);
    const notedAgain = peers.reduce((board, i) => toggleCellNote(board, i, digit), filled);
    const repeated = setCellValue(notedAgain, index, digit);
    const sortedPeers = [...peers].sort((a, b) => a - b);
    expect(filled.undoStack.at(-1)?.changes.map((change) => change.index)).toEqual([index, ...sortedPeers]);
    expect(repeated.undoStack.at(-1)?.changes.map((change) => change.index)).toEqual(sortedPeers);
    expect(peers.map((i) => repeated.cells[i].notes)).toEqual(peers.map(() => [otherDigit]));
    for (const played of [filled, repeated]) {
      for (const board of [played, undoSudoku(played)]) {
        const saved = { ...state, sudoku: board };
        savePersistedState(saved, storage);
        const restored = loadPersistedState(storage);
        expect(restored).toEqual(saved);
        if (board.redoStack.length > 0 && restored.sudoku) expect(redoSudoku(restored.sudoku)).toEqual(played);
      }
    }
    expect(logError).not.toHaveBeenCalled();
  });

  it("restores a history with note toggling, note clearing and digit erasure", () => {
    const noted = toggleCellNote(idleSudoku, index, digit);
    const toggledOff = toggleCellNote(noted, index, digit);
    const notedAgain = toggleCellNote(toggleCellNote(toggledOff, index, digit), index, digit % 9 + 1);
    const cleared = setCellValue(notedAgain, index, 0);
    const filled = setCellValue(cleared, index, digit);
    const erased = setCellValue(filled, index, 0);
    expect(erased.undoStack).toHaveLength(7);
    const saved = { ...state, sudoku: erased };
    savePersistedState(saved, storage);
    expect(loadPersistedState(storage)).toEqual(saved);
    expect(logError).not.toHaveBeenCalled();
  });

  it.each([
    ["empty string", keys.prefs, ""],
    ["broken JSON", keys.prefs, "{"],
    ["non-object", keys.prefs, "null"],
    ["array at the root", keys.prefs, "[]"],
    ["wrong version", keys.prefs, JSON.stringify({ version: 99, activeGame: "sudoku", minesweeperDifficulty: "medium", sudokuDifficulty: "hard" })],
    ["invalid game", keys.prefs, JSON.stringify({ version: 1, activeGame: "chess", minesweeperDifficulty: "medium", sudokuDifficulty: "hard" })],
    ["invalid difficulty", keys.prefs, JSON.stringify({ version: 1, activeGame: "sudoku", minesweeperDifficulty: "toString", sudokuDifficulty: "hard" })],
    ["wrong minesweeper dimensions", keys.minesweeper, JSON.stringify({ version: 1, board: { ...minesweeper, rows: 9 } })],
    ["wrong minesweeper cell count", keys.minesweeper, JSON.stringify({ version: 1, board: { ...minesweeper, cells: minesweeper.cells.slice(1) } })],
    ["invalid minesweeper cell", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...minesweeper, cells: [{ ...minesweeper.cells[0], exploded: "yes" }, ...minesweeper.cells.slice(1)],
    } })],
    ["impossible corner mine count", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...minesweeper, cells: [{ ...minesweeper.cells[0], adjacentMines: 8 }, ...minesweeper.cells.slice(1)],
    } })],
    ["won minesweeper with unrevealed safe cells", keys.minesweeper, JSON.stringify({ version: 1, board: { ...minesweeper, status: "won" } })],
    ["idle minesweeper with a revealed cell", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...idleMinesweeper, cells: [{ ...idleMinesweeper.cells[0], revealed: true }, ...idleMinesweeper.cells.slice(1)],
    } })],
    ["idle minesweeper with elapsed time", keys.minesweeper, JSON.stringify({ version: 1, board: { ...idleMinesweeper, elapsedSeconds: 15 } })],
    ["playing minesweeper with no revealed zero", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...minesweeper, cells: minesweeper.cells.map((cell) => ({ ...cell, revealed: false })),
    } })],
    ["lost minesweeper with two exploded mines", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...lostMinesweeper, cells: lostMinesweeper.cells.map((cell, i) => i === otherMineIndex ? { ...cell, exploded: true } : cell),
    } })],
    ["lost minesweeper with a flagged exploded mine", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...lostMinesweeper, cells: lostMinesweeper.cells.map((cell) => cell.exploded ? { ...cell, flagged: true } : cell),
    } })],
    ["lost minesweeper with every safe cell revealed", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...lostMinesweeper, cells: lostMinesweeper.cells.map((cell) => cell.isMine
        ? cell : { ...cell, revealed: true, flagged: false, wrongFlag: false }),
    } })],
    ["lost minesweeper with no exploded mine", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...minesweeper, status: "lost", cells: minesweeper.cells.map((cell) => cell.isMine ? { ...cell, revealed: true } : cell),
    } })],
    ["playing minesweeper with a revealed mine", keys.minesweeper, JSON.stringify({ version: 1, board: {
      ...minesweeper, cells: minesweeper.cells.map((cell) => cell.isMine ? { ...cell, revealed: true } : cell),
    } })],
    ["easy sudoku mislabeled hard", keys.sudoku, JSON.stringify({ version: 1, board: { ...easySudoku, difficulty: "hard" } })],
    ["two independent sudoku fills merged into one history entry", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...independentFills, undoStack: [{ changes: independentFills.undoStack.flatMap((entry) => entry.changes) }],
    } })],
    ["sudoku with only the winning move in redo history", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...almostSolved, redoStack: [finish],
    } })],
    ["sudoku redo edits after the winning move", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...almostSolved, redoStack: [eraseAfterWin, finish],
    } })],
    ["wrong sudoku cell count", keys.sudoku, JSON.stringify({ version: 1, board: { ...sudoku, cells: sudoku.cells.slice(1) } })],
    ["idle sudoku with elapsed time", keys.sudoku, JSON.stringify({ version: 1, board: { ...idleSudoku, elapsedSeconds: 15 } })],
    ["playing sudoku with truncated undo history", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...twoNoteSudoku, undoStack: twoNoteSudoku.undoStack.slice(1),
    } })],
    ["playing sudoku with both history stacks empty", keys.sudoku, JSON.stringify({ version: 1, board: { ...idleSudoku, status: "playing" } })],
    ["won sudoku with redo history", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...solvedSudoku, redoStack: [{ changes: [{
        index, before: solvedSudoku.cells[index], after: { ...solvedSudoku.cells[index], value: 0 },
      }] }],
    } })],
    ["sudoku undo history containing a no-op", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...sudoku, undoStack: [...sudoku.undoStack, { changes: [{
        index, before: sudoku.cells[index], after: { ...sudoku.cells[index] },
      }] }],
    } })],
    ["invalid sudoku notes", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...sudoku, cells: sudoku.cells.map((cell, i) => i === index ? { ...cell, notes: [10] } : cell),
    } })],
    ["invalid sudoku solution", keys.sudoku, JSON.stringify({ version: 1, board: { ...sudoku, solution: Array(81).fill(1) } })],
    ["unsorted sudoku notes", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...sudoku, cells: sudoku.cells.map((cell, i) => i === index ? { ...cell, notes: [2, 1] } : cell),
      undoStack: [], redoStack: [],
    } })],
    ["won sudoku with empty cells", keys.sudoku, JSON.stringify({ version: 1, board: { ...sudoku, status: "won" } })],
    ["solved sudoku labeled playing", keys.sudoku, JSON.stringify({ version: 1, board: { ...solvedSudoku, status: "playing" } })],
    ["idle sudoku with player notes and history", keys.sudoku, JSON.stringify({ version: 1, board: { ...sudoku, status: "idle" } })],
    ["sudoku with no givens and multiple solutions", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...sudoku, cells: sudoku.cells.map(() => ({ value: 0, given: false, notes: [] })), undoStack: [], redoStack: [],
    } })],
    ["disconnected sudoku undo stack", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...sudoku, undoStack: [{ changes: [{ ...undoChange, after: { ...undoChange.after, notes: [digit % 9 + 1] } }] }],
    } })],
    ["disconnected sudoku redo stack", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...sudoku, redoStack: [{ changes: [{ ...redoChange, before: { ...redoChange.before, notes: [] } }] }],
    } })],
    ["invalid undo stack", keys.sudoku, JSON.stringify({ version: 1, board: {
      ...sudoku, undoStack: [{ changes: [{ ...sudoku.undoStack[0].changes[0], index: 81 }] }],
    } })],
    ["invalid redo stack", keys.sudoku, JSON.stringify({ version: 1, board: { ...sudoku, redoStack: {} } })],
    ["unsafe minesweeper elapsed time", keys.minesweeper, JSON.stringify({ version: 1, board: { ...minesweeper, elapsedSeconds: 1e30 } })],
    ["unsafe sudoku elapsed time", keys.sudoku, JSON.stringify({ version: 1, board: { ...sudoku, elapsedSeconds: 1e30 } })],
    ["unsafe best time", keys.best, JSON.stringify({ version: 1, ...state.bestTimes, sudoku: { hard: 1e30 } })],
    ["negative best time", keys.best, JSON.stringify({ version: 1, ...state.bestTimes, sudoku: { hard: -1 } })],
    ["fractional best time", keys.best, JSON.stringify({ version: 1, ...state.bestTimes, sudoku: { hard: 1.5 } })],
    ["non-finite best time", keys.best, JSON.stringify({ version: 1, ...state.bestTimes }).replace('"hard":240', '"hard":1e400')],
    ["invalid best time difficulty", keys.best, JSON.stringify({ version: 1, ...state.bestTimes, sudoku: { expert: 20 } })],
    ["invalid Sudoku timer", keys.sudokuTimer, JSON.stringify({ version: 1, seed: 42, difficulty: "hard", elapsedSeconds: -1 })],
    ["empty timer", keys.timer, ""],
    ["wrong timer version", keys.timer, JSON.stringify({ version: 2, seed: 42, difficulty: "medium", elapsedSeconds: 21 })],
    ["invalid timer difficulty", keys.timer, JSON.stringify({ version: 1, seed: 42, difficulty: "expert", elapsedSeconds: 21 })],
    ["invalid timer seed", keys.timer, JSON.stringify({ version: 1, seed: "42", difficulty: "medium", elapsedSeconds: 21 })],
    ["unsafe timer elapsed time", keys.timer, JSON.stringify({ version: 1, seed: 42, difficulty: "medium", elapsedSeconds: 1e30 })],
  ])("logs and clears %s without resetting unrelated partitions", (_label, key, raw) => {
    savePersistedState(state, storage);
    storage.setItem(key, raw);
    const expected: PersistedState = { ...state };
    if (key === keys.prefs) {
      expected.activeGame = defaultState.activeGame;
      expected.minesweeperDifficulty = defaultState.minesweeperDifficulty;
      expected.sudokuDifficulty = defaultState.sudokuDifficulty;
    }
    if (key === keys.minesweeper) expected.minesweeper = null;
    if (key === keys.sudoku) expected.sudoku = null;
    if (key === keys.best) expected.bestTimes = defaultState.bestTimes;
    expect(loadPersistedState(storage)).toEqual(expected);
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(
      `failed to load ${key}; resetting to defaults`,
    ), expect.any(Error));
    const removed = key === keys.minesweeper ? [key, keys.timer] : key === keys.sudoku ? [key, keys.sudokuTimer] : [key];
    expect(storage.removeItem.mock.calls).toEqual(removed.map((key) => [key]));
    expect(logError.mock.invocationCallOrder[0]).toBeLessThan(storage.removeItem.mock.invocationCallOrder[0]);
    for (const key of removed) expect(storage.getItem(key)).toBeNull();
  });

  it("preserves a valid save when getItem fails once and restores it on retry", () => {
    savePersistedState(state, storage);
    const failure = new Error("storage access denied");
    const get = storage.getItem.getMockImplementation()!;
    storage.getItem.mockImplementation((key) => {
      if (key !== keys.minesweeper) return get(key);
      storage.getItem.mockImplementation(get);
      throw failure;
    });
    expect(loadPersistedState(storage)).toEqual({ ...state, minesweeper: null });
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("failed to read"), failure);
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(loadPersistedState(storage)).toEqual(state);
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it("logs a throwing global localStorage getter without attempting cleanup", () => {
    savePersistedState(state, storage);
    vi.stubGlobal("localStorage", storage);
    const failure = new Error("localStorage blocked");
    const getStorage = vi.fn<() => StorageLike>(() => storage).mockImplementationOnce(() => { throw failure; });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get: getStorage });
    expect(loadPersistedState()).toEqual(defaultState);
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("failed to read"), failure);
    expect(getStorage).toHaveBeenCalledTimes(1);
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(loadPersistedState()).toEqual(state);
  });

  it("reports a cleanup failure separately and still returns defaults", () => {
    storage.setItem(keys.prefs, "{");
    const failure = new Error("storage removal denied");
    storage.removeItem.mockImplementationOnce(() => { throw failure; });
    expect(loadPersistedState(storage)).toEqual(defaultState);
    expect(logError).toHaveBeenCalledTimes(2);
    expect(logError).toHaveBeenNthCalledWith(2, expect.stringContaining("failed to remove"), failure);
    expect(storage.getItem(keys.prefs)).toBe("{");
  });

  it("logs a write failure without throwing", () => {
    const failure = new Error("storage quota exceeded");
    storage.setItem.mockImplementationOnce(() => { throw failure; });
    expect(() => savePersistedState(state, storage)).not.toThrow();
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("failed to save"), failure);
    expect(storage.removeItem).not.toHaveBeenCalled();
  });
});

describe("recordBestTime", () => {
  it("preserves another instance's record on a tab switch and compares against the newest value", () => {
    const storage = createMemoryStorage();
    const instanceB = loadPersistedState(storage);
    const win = (elapsed: number) => recordBestTime("minesweeper", "easy", elapsed, storage);
    const first = win(28);
    expect(first).toEqual({ bestTimes: { minesweeper: { easy: 28 }, sudoku: {} }, improved: true, saved: true });
    savePreferences({ ...instanceB, activeGame: "sudoku" }, storage);
    expect(loadPersistedState(storage)).toMatchObject({ activeGame: "sudoku", bestTimes: first.bestTimes });
    storage.setItem.mockClear();
    expect(win(35)).toEqual({ bestTimes: first.bestTimes, improved: false, saved: true });
    expect(win(28)).toEqual({ bestTimes: first.bestTimes, improved: false, saved: true });
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(win(20)).toEqual({ bestTimes: { minesweeper: { easy: 20 }, sudoku: {} }, improved: true, saved: true });
    expect(loadPersistedState(storage).bestTimes.minesweeper.easy).toBe(20);
  });

  it("records zero and does not mutate earlier results", () => {
    const storage = createMemoryStorage();
    const first = recordBestTime("minesweeper", "easy", 12, storage);
    const improved = recordBestTime("minesweeper", "easy", 0, storage);
    expect(first.bestTimes.minesweeper).toEqual({ easy: 12 });
    expect(improved).toEqual({ bestTimes: { minesweeper: { easy: 0 }, sudoku: {} }, improved: true, saved: true });
    expect(recordBestTime("minesweeper", "easy", 0, storage).improved).toBe(false);
    expect(recordBestTime("minesweeper", "easy", 13, storage).improved).toBe(false);
  });

  it("keeps the games and difficulties independent", () => {
    const storage = createMemoryStorage();
    recordBestTime("minesweeper", "easy", 20, storage);
    recordBestTime("sudoku", "easy", 30, storage);
    const recorded = recordBestTime("minesweeper", "medium", 40, storage);
    expect(recorded.bestTimes).toEqual({ minesweeper: { easy: 20, medium: 40 }, sudoku: { easy: 30 } });
    expect(loadPersistedState(storage).bestTimes).toEqual(recorded.bestTimes);
  });

  it("reports a best-time write failure and preserves the previous record", () => {
    const storage = createMemoryStorage();
    const first = recordBestTime("sudoku", "easy", 20, storage);
    const error = new Error("best-time write blocked");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      storage.setItem.mockImplementationOnce(() => { throw error; });
      expect(recordBestTime("sudoku", "easy", 12, storage)).toEqual({ bestTimes: first.bestTimes, improved: false, saved: false });
      expect(loadBestTimes(storage)).toEqual(first.bestTimes);
      expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(`failed to save ${keys.best}`), error);
    } finally {
      log.mockRestore();
    }
  });

  it("reports a best-time read failure and does not write over the existing record", () => {
    const storage = createMemoryStorage();
    const first = recordBestTime("sudoku", "easy", 20, storage);
    const error = new Error("best-time read blocked");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      storage.setItem.mockClear();
      storage.getItem.mockImplementationOnce(() => { throw error; });
      expect(recordBestTime("sudoku", "easy", 12, storage)).toEqual({ bestTimes: defaultState.bestTimes, improved: false, saved: false });
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(loadBestTimes(storage)).toEqual(first.bestTimes);
    } finally {
      log.mockRestore();
    }
  });

  it.each([-1, 1.5, 1e30, Infinity, -Infinity, NaN])("ignores invalid time %s", (seconds) => {
    const storage = createMemoryStorage();
    expect(recordBestTime("sudoku", "hard", seconds, storage)).toEqual({ bestTimes: defaultState.bestTimes, improved: false, saved: false });
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
