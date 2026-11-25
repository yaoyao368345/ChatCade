import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  createDefaultPersistedState,
  loadPersistedState,
  savePersistedState,
  updateBestTime,
  type PersistedState,
  type StorageLike,
} from "../../src/app/storage";
import { createMinesweeperGame, revealCell, toggleFlag } from "../../src/engines/minesweeper";
import { createSudokuGame, getConflictIndices, redoSudoku, setCellValue, toggleCellNote, undoSudoku } from "../../src/engines/sudoku";

const key = "chatcade.state.v1";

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
    ...createDefaultPersistedState(),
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

  it("round-trips both played games, history, elapsed times, choices and records", () => {
    savePersistedState(state, storage);
    expect(storage.setItem).toHaveBeenCalledWith(key, JSON.stringify(state));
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
    ["empty string", ""],
    ["broken JSON", "{"],
    ["non-object", "null"],
    ["array at the root", "[]"],
    ["wrong version", JSON.stringify({ ...state, version: 99 })],
    ["invalid game", JSON.stringify({ ...state, activeGame: "chess" })],
    ["invalid difficulty", JSON.stringify({ ...state, minesweeperDifficulty: "toString" })],
    ["wrong minesweeper dimensions", JSON.stringify({ ...state, minesweeper: { ...minesweeper, rows: 9 } })],
    ["wrong minesweeper cell count", JSON.stringify({ ...state, minesweeper: { ...minesweeper, cells: minesweeper.cells.slice(1) } })],
    ["invalid minesweeper cell", JSON.stringify({ ...state, minesweeper: {
      ...minesweeper, cells: [{ ...minesweeper.cells[0], exploded: "yes" }, ...minesweeper.cells.slice(1)],
    } })],
    ["impossible corner mine count", JSON.stringify({ ...state, minesweeper: {
      ...minesweeper, cells: [{ ...minesweeper.cells[0], adjacentMines: 8 }, ...minesweeper.cells.slice(1)],
    } })],
    ["won minesweeper with unrevealed safe cells", JSON.stringify({ ...state, minesweeper: { ...minesweeper, status: "won" } })],
    ["idle minesweeper with a revealed cell", JSON.stringify({ ...state, minesweeper: {
      ...idleMinesweeper, cells: [{ ...idleMinesweeper.cells[0], revealed: true }, ...idleMinesweeper.cells.slice(1)],
    } })],
    ["idle minesweeper with elapsed time", JSON.stringify({ ...state, minesweeper: { ...idleMinesweeper, elapsedSeconds: 15 } })],
    ["playing minesweeper with no revealed zero", JSON.stringify({ ...state, minesweeper: {
      ...minesweeper, cells: minesweeper.cells.map((cell) => ({ ...cell, revealed: false })),
    } })],
    ["lost minesweeper with two exploded mines", JSON.stringify({ ...state, minesweeper: {
      ...lostMinesweeper, cells: lostMinesweeper.cells.map((cell, i) => i === otherMineIndex ? { ...cell, exploded: true } : cell),
    } })],
    ["lost minesweeper with a flagged exploded mine", JSON.stringify({ ...state, minesweeper: {
      ...lostMinesweeper, cells: lostMinesweeper.cells.map((cell) => cell.exploded ? { ...cell, flagged: true } : cell),
    } })],
    ["lost minesweeper with every safe cell revealed", JSON.stringify({ ...state, minesweeper: {
      ...lostMinesweeper, cells: lostMinesweeper.cells.map((cell) => cell.isMine
        ? cell : { ...cell, revealed: true, flagged: false, wrongFlag: false }),
    } })],
    ["lost minesweeper with no exploded mine", JSON.stringify({ ...state, minesweeper: {
      ...minesweeper, status: "lost", cells: minesweeper.cells.map((cell) => cell.isMine ? { ...cell, revealed: true } : cell),
    } })],
    ["playing minesweeper with a revealed mine", JSON.stringify({ ...state, minesweeper: {
      ...minesweeper, cells: minesweeper.cells.map((cell) => cell.isMine ? { ...cell, revealed: true } : cell),
    } })],
    ["easy sudoku mislabeled hard", JSON.stringify({ ...state, sudoku: { ...easySudoku, difficulty: "hard" } })],
    ["two independent sudoku fills merged into one history entry", JSON.stringify({ ...state, sudoku: {
      ...independentFills, undoStack: [{ changes: independentFills.undoStack.flatMap((entry) => entry.changes) }],
    } })],
    ["sudoku with only the winning move in redo history", JSON.stringify({ ...state, sudoku: {
      ...almostSolved, redoStack: [finish],
    } })],
    ["sudoku redo edits after the winning move", JSON.stringify({ ...state, sudoku: {
      ...almostSolved, redoStack: [eraseAfterWin, finish],
    } })],
    ["wrong sudoku cell count", JSON.stringify({ ...state, sudoku: { ...sudoku, cells: sudoku.cells.slice(1) } })],
    ["idle sudoku with elapsed time", JSON.stringify({ ...state, sudoku: { ...idleSudoku, elapsedSeconds: 15 } })],
    ["playing sudoku with truncated undo history", JSON.stringify({ ...state, sudoku: {
      ...twoNoteSudoku, undoStack: twoNoteSudoku.undoStack.slice(1),
    } })],
    ["playing sudoku with both history stacks empty", JSON.stringify({ ...state, sudoku: { ...idleSudoku, status: "playing" } })],
    ["won sudoku with redo history", JSON.stringify({ ...state, sudoku: {
      ...solvedSudoku, redoStack: [{ changes: [{
        index, before: solvedSudoku.cells[index], after: { ...solvedSudoku.cells[index], value: 0 },
      }] }],
    } })],
    ["sudoku undo history containing a no-op", JSON.stringify({ ...state, sudoku: {
      ...sudoku, undoStack: [...sudoku.undoStack, { changes: [{
        index, before: sudoku.cells[index], after: { ...sudoku.cells[index] },
      }] }],
    } })],
    ["invalid sudoku notes", JSON.stringify({ ...state, sudoku: {
      ...sudoku, cells: sudoku.cells.map((cell, i) => i === index ? { ...cell, notes: [10] } : cell),
    } })],
    ["invalid sudoku solution", JSON.stringify({ ...state, sudoku: { ...sudoku, solution: Array(81).fill(1) } })],
    ["unsorted sudoku notes", JSON.stringify({ ...state, sudoku: {
      ...sudoku, cells: sudoku.cells.map((cell, i) => i === index ? { ...cell, notes: [2, 1] } : cell),
      undoStack: [], redoStack: [],
    } })],
    ["won sudoku with empty cells", JSON.stringify({ ...state, sudoku: { ...sudoku, status: "won" } })],
    ["solved sudoku labeled playing", JSON.stringify({ ...state, sudoku: { ...solvedSudoku, status: "playing" } })],
    ["idle sudoku with player notes and history", JSON.stringify({ ...state, sudoku: { ...sudoku, status: "idle" } })],
    ["sudoku with no givens and multiple solutions", JSON.stringify({ ...state, sudoku: {
      ...sudoku, cells: sudoku.cells.map(() => ({ value: 0, given: false, notes: [] })), undoStack: [], redoStack: [],
    } })],
    ["disconnected sudoku undo stack", JSON.stringify({ ...state, sudoku: {
      ...sudoku, undoStack: [{ changes: [{ ...undoChange, after: { ...undoChange.after, notes: [digit % 9 + 1] } }] }],
    } })],
    ["disconnected sudoku redo stack", JSON.stringify({ ...state, sudoku: {
      ...sudoku, redoStack: [{ changes: [{ ...redoChange, before: { ...redoChange.before, notes: [] } }] }],
    } })],
    ["invalid undo stack", JSON.stringify({ ...state, sudoku: {
      ...sudoku, undoStack: [{ changes: [{ ...sudoku.undoStack[0].changes[0], index: 81 }] }],
    } })],
    ["invalid redo stack", JSON.stringify({ ...state, sudoku: { ...sudoku, redoStack: {} } })],
    ["unsafe minesweeper elapsed time", JSON.stringify({ ...state, minesweeper: { ...minesweeper, elapsedSeconds: 1e30 } })],
    ["unsafe sudoku elapsed time", JSON.stringify({ ...state, sudoku: { ...sudoku, elapsedSeconds: 1e30 } })],
    ["unsafe best time", JSON.stringify({ ...state, bestTimes: { ...state.bestTimes, sudoku: { hard: 1e30 } } })],
    ["negative best time", JSON.stringify({ ...state, bestTimes: { ...state.bestTimes, sudoku: { hard: -1 } } })],
    ["fractional best time", JSON.stringify({ ...state, bestTimes: { ...state.bestTimes, sudoku: { hard: 1.5 } } })],
    ["non-finite best time", JSON.stringify(state).replace('"hard":240', '"hard":1e400')],
    ["invalid best time difficulty", JSON.stringify({ ...state, bestTimes: { ...state.bestTimes, sudoku: { expert: 20 } } })],
  ])("logs and clears %s before returning defaults", (_label, raw) => {
    storage.setItem(key, raw);
    expect(loadPersistedState(storage)).toEqual(defaultState);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(expect.stringContaining("resetting to defaults"), expect.any(Error));
    expect(storage.removeItem).toHaveBeenCalledExactlyOnceWith(key);
    expect(logError.mock.invocationCallOrder[0]).toBeLessThan(storage.removeItem.mock.invocationCallOrder[0]);
    expect(storage.getItem(key)).toBeNull();
  });

  it("preserves a valid save when getItem fails once and restores it on retry", () => {
    savePersistedState(state, storage);
    const failure = new Error("storage access denied");
    storage.getItem.mockImplementationOnce(() => { throw failure; });
    expect(loadPersistedState(storage)).toEqual(defaultState);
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
    storage.setItem(key, "{");
    const failure = new Error("storage removal denied");
    storage.removeItem.mockImplementationOnce(() => { throw failure; });
    expect(loadPersistedState(storage)).toEqual(defaultState);
    expect(logError).toHaveBeenCalledTimes(2);
    expect(logError).toHaveBeenNthCalledWith(2, expect.stringContaining("failed to remove"), failure);
    expect(storage.getItem(key)).toBe("{");
  });

  it("logs a write failure without throwing", () => {
    const failure = new Error("storage quota exceeded");
    storage.setItem.mockImplementationOnce(() => { throw failure; });
    expect(() => savePersistedState(state, storage)).not.toThrow();
    expect(logError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("failed to save"), failure);
    expect(storage.removeItem).not.toHaveBeenCalled();
  });
});

describe("updateBestTime", () => {
  it("records and improves a time without mutating earlier states", () => {
    const original = createDefaultPersistedState();
    const first = updateBestTime(original, "minesweeper", "easy", 12);
    const improved = updateBestTime(first, "minesweeper", "easy", 0);
    expect(original).toEqual(defaultState);
    expect(first.bestTimes.minesweeper).toEqual({ easy: 12 });
    expect(improved.bestTimes.minesweeper).toEqual({ easy: 0 });
    expect(updateBestTime(improved, "minesweeper", "easy", 0)).toBe(improved);
    expect(updateBestTime(improved, "minesweeper", "easy", 13)).toBe(improved);
  });

  it("keeps the games and difficulties independent", () => {
    const original = createDefaultPersistedState();
    const minesweeperEasy = updateBestTime(original, "minesweeper", "easy", 20);
    const sudokuEasy = updateBestTime(minesweeperEasy, "sudoku", "easy", 30);
    const minesweeperMedium = updateBestTime(sudokuEasy, "minesweeper", "medium", 40);
    expect(minesweeperMedium.bestTimes).toEqual({ minesweeper: { easy: 20, medium: 40 }, sudoku: { easy: 30 } });
    expect(sudokuEasy.bestTimes.minesweeper).toBe(minesweeperEasy.bestTimes.minesweeper);
    expect(minesweeperMedium.bestTimes.sudoku).toBe(sudokuEasy.bestTimes.sudoku);
  });

  it.each([-1, 1.5, 1e30, Infinity, -Infinity, NaN])("ignores invalid time %s", (seconds) => {
    const original = createDefaultPersistedState();
    expect(updateBestTime(original, "sudoku", "hard", seconds)).toBe(original);
  });
});
