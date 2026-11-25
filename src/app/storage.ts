import type { MinesweeperState } from "../engines/minesweeper";
import {
  countSudokuSolutions,
  setCellValue,
  SUDOKU_EMPTY_COUNTS,
  toggleCellNote,
  type SudokuState,
} from "../engines/sudoku";
import {
  DEFAULT_DIFFICULTY,
  DEFAULT_GAME,
  MINESWEEPER_CONFIGS,
  SUDOKU_DIFFICULTIES,
  type Difficulty,
  type GameType,
  type MinesweeperDifficulty,
  type SudokuDifficulty,
} from "../shared";

const STORAGE_VERSION = 1;
const KEYS = {
  prefs: `chatcade.prefs.v${STORAGE_VERSION}`,
  minesweeper: `chatcade.minesweeper.v${STORAGE_VERSION}`,
  timer: `chatcade.minesweeper.timer.v${STORAGE_VERSION}`,
  sudoku: `chatcade.sudoku.v${STORAGE_VERSION}`,
  best: `chatcade.best.v${STORAGE_VERSION}`,
} as const;
const SUDOKU_CELL_COUNT = 81;

type BestTimes<D extends Difficulty> = Partial<Record<D, number>>;

export type PersistedState = {
  version: typeof STORAGE_VERSION;
  activeGame: GameType;
  minesweeperDifficulty: MinesweeperDifficulty;
  sudokuDifficulty: SudokuDifficulty;
  minesweeper: MinesweeperState | null;
  sudoku: SudokuState | null;
  bestTimes: {
    minesweeper: BestTimes<MinesweeperDifficulty>;
    sudoku: BestTimes<SudokuDifficulty>;
  };
};

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Preferences = Pick<PersistedState, "activeGame" | "minesweeperDifficulty" | "sudokuDifficulty">;
type MineTimer = Pick<MinesweeperState, "seed" | "difficulty" | "elapsedSeconds">;

function createDefaultPersistedState(): PersistedState {
  return {
    version: STORAGE_VERSION,
    activeGame: DEFAULT_GAME,
    minesweeperDifficulty: DEFAULT_DIFFICULTY,
    sudokuDifficulty: DEFAULT_DIFFICULTY,
    minesweeper: null,
    sudoku: null,
    bestTimes: { minesweeper: {}, sudoku: {} },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isIntegerInRange(value: unknown, min: number, max = Infinity): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function isMinesweeperDifficulty(value: unknown): value is MinesweeperDifficulty {
  return typeof value === "string" && Object.hasOwn(MINESWEEPER_CONFIGS, value);
}

function isSudokuDifficulty(value: unknown): value is SudokuDifficulty {
  return SUDOKU_DIFFICULTIES.some((difficulty) => difficulty === value);
}

function isMinesweeperCell(value: unknown, index: number, cols: number): value is MinesweeperState["cells"][number] {
  return isRecord(value) && value.row === Math.floor(index / cols) && value.col === index % cols &&
    typeof value.isMine === "boolean" && isIntegerInRange(value.adjacentMines, 0, 8) &&
    typeof value.revealed === "boolean" && typeof value.flagged === "boolean" &&
    (value.exploded === undefined || typeof value.exploded === "boolean") &&
    (value.wrongFlag === undefined || typeof value.wrongFlag === "boolean");
}

function isMinesweeperState(value: unknown): value is MinesweeperState {
  if (!isRecord(value) || !isMinesweeperDifficulty(value.difficulty)) return false;
  const { rows, cols, mines } = MINESWEEPER_CONFIGS[value.difficulty];
  const { cells, generated, status } = value;
  if (value.rows !== rows || value.cols !== cols || value.mineCount !== mines ||
      (status !== "idle" && status !== "playing" && status !== "won" && status !== "lost") ||
      generated !== (status !== "idle") || !isFiniteNumber(value.seed) || !isIntegerInRange(value.elapsedSeconds, 0) ||
      !Array.isArray(cells) || cells.length !== rows * cols ||
      !cells.every((cell, index): cell is MinesweeperState["cells"][number] => isMinesweeperCell(cell, index, cols))) {
    return false;
  }
  if (status === "idle") {
    return value.elapsedSeconds === 0 && cells.every((cell) =>
      !cell.isMine && cell.adjacentMines === 0 && !cell.revealed && !cell.exploded && !cell.wrongFlag);
  }
  if (cells.filter((cell) => cell.isMine).length !== mines ||
      !cells.some((cell) => !cell.isMine && cell.revealed && cell.adjacentMines === 0)) return false;
  if ((status === "playing" || status === "lost") && !cells.some((cell) => !cell.isMine && !cell.revealed)) return false;
  if (status === "lost" && cells.filter((cell) => cell.exploded).length !== 1) return false;

  return cells.every((cell) => {
    let adjacentMines = 0;
    for (let row = Math.max(0, cell.row - 1); row <= Math.min(rows - 1, cell.row + 1); row++) {
      for (let col = Math.max(0, cell.col - 1); col <= Math.min(cols - 1, cell.col + 1); col++) {
        if ((row !== cell.row || col !== cell.col) && cells[row * cols + col].isMine) adjacentMines++;
      }
    }
    if (cell.adjacentMines !== adjacentMines || (!cell.isMine && cell.revealed && cell.flagged)) return false;
    if (status === "lost") {
      return cell.isMine
        ? cell.revealed && !cell.wrongFlag && (!cell.exploded || !cell.flagged)
        : !cell.exploded && Boolean(cell.wrongFlag) === cell.flagged;
    }
    if (cell.exploded || cell.wrongFlag) return false;
    if (status === "won") return cell.isMine ? cell.flagged && !cell.revealed : cell.revealed;
    return !cell.isMine || !cell.revealed;
  });
}

type SudokuCell = SudokuState["cells"][number];
type SudokuHistoryEntry = SudokuState["undoStack"][number];

function isSudokuCell(value: unknown): value is SudokuCell {
  if (!isRecord(value) || typeof value.given !== "boolean" || !isIntegerInRange(value.value, value.given ? 1 : 0, 9)) {
    return false;
  }
  const { notes } = value;
  return Array.isArray(notes) && (value.value === 0 || notes.length === 0) &&
    notes.every((note, index) => isIntegerInRange(note, 1, 9) && (index === 0 || notes[index - 1] < note));
}

function isSameSudokuCell(a: SudokuCell, b: SudokuCell): boolean {
  return a.value === b.value && a.given === b.given && a.notes.length === b.notes.length &&
    a.notes.every((note, index) => note === b.notes[index]);
}

function isSudokuHistoryEntry(value: unknown): value is SudokuHistoryEntry {
  return isRecord(value) && Array.isArray(value.changes) && value.changes.length > 0 &&
    value.changes.every((change: unknown) => isRecord(change) &&
      isIntegerInRange(change.index, 0, SUDOKU_CELL_COUNT - 1) &&
      isSudokuCell(change.before) && isSudokuCell(change.after));
}

function replaySudokuEntry(sim: SudokuState, entry: SudokuHistoryEntry): SudokuState | undefined {
  const { changes } = entry;
  const { index, before, after } = changes[0];
  const matches = (next: SudokuState): boolean => {
    const actual = next.undoStack.at(-1)?.changes;
    return next !== sim && actual !== undefined && actual.length === changes.length &&
      actual.every((change, i) => change.index === changes[i].index &&
        isSameSudokuCell(change.before, changes[i].before) && isSameSudokuCell(change.after, changes[i].after));
  };

  if (after.value !== 0 || before.value !== 0 || (after.notes.length === 0 && before.notes.length > 0)) {
    const next = setCellValue(sim, index, after.value);
    if (matches(next)) return next;
  }
  if (before.value !== 0 || after.value !== 0) return undefined;

  const removed = before.notes.filter((note) => !after.notes.includes(note));
  const added = after.notes.filter((note) => !before.notes.includes(note));
  if (changes.length === 1 && removed.length + added.length === 1) {
    const next = toggleCellNote(sim, index, removed[0] ?? added[0]);
    if (matches(next)) return next;
  }
  if (removed.length === 1 && added.length === 0) {
    const digit = removed[0];
    for (let i = 0; i < sim.cells.length; i++) {
      if (sim.cells[i].given || sim.cells[i].value !== digit) continue;
      const next = setCellValue(sim, i, digit);
      if (matches(next)) return next;
    }
  }
  return undefined;
}

function isSudokuHistory(
  initial: SudokuState,
  cells: SudokuCell[],
  status: SudokuState["status"],
  undoStack: unknown[],
  redoStack: unknown[],
): boolean {
  const timeline = [...undoStack, ...redoStack.slice().reverse()];
  let sim = initial;
  for (let step = 0; step <= timeline.length; step++) {
    if (step === undoStack.length) {
      const expectedStatus = step === 0 && redoStack.length > 0 ? "playing" : sim.status;
      if (status !== expectedStatus || !cells.every((cell, i) => isSameSudokuCell(cell, sim.cells[i]))) return false;
    }
    if (step === timeline.length) break;
    const entry = timeline[step];
    if (sim.status === "won" || !isSudokuHistoryEntry(entry)) return false;
    const next = replaySudokuEntry(sim, entry);
    if (!next) return false;
    if (step >= undoStack.length && next.status === "won") return false;
    // Keep only the snapshot so the engine does not copy a growing history on each step.
    sim = { ...next, undoStack: [] };
  }
  return true;
}

function isSudokuState(value: unknown): value is SudokuState {
  if (!isRecord(value) || !isSudokuDifficulty(value.difficulty)) return false;
  const { cells, solution, status, undoStack, redoStack, difficulty, elapsedSeconds, seed } = value;
  if ((status !== "idle" && status !== "playing" && status !== "won") ||
      !isIntegerInRange(elapsedSeconds, 0) || !isFiniteNumber(seed) || !Number.isInteger(seed) ||
      !Array.isArray(cells) || cells.length !== SUDOKU_CELL_COUNT || !cells.every(isSudokuCell) ||
      !Array.isArray(solution) || solution.length !== SUDOKU_CELL_COUNT ||
      !solution.every((digit): digit is number => isIntegerInRange(digit, 1, 9)) ||
      !Array.isArray(undoStack) || !Array.isArray(redoStack)) return false;

  const givenPuzzle = cells.map((cell) => cell.given ? cell.value : 0);
  if (cells.filter((cell) => !cell.given).length !== SUDOKU_EMPTY_COUNTS[difficulty] ||
      !cells.every((cell, index) => !cell.given || cell.value === solution[index]) ||
      countSudokuSolutions(solution, 1) !== 1 || countSudokuSolutions(givenPuzzle, 2) !== 1) return false;
  if (status === "idle" && (elapsedSeconds !== 0 || undoStack.length !== 0 || redoStack.length !== 0)) return false;
  if (status === "won" && (undoStack.length === 0 || redoStack.length !== 0)) return false;

  const initial: SudokuState = {
    difficulty, solution, seed, elapsedSeconds: 0, status: "idle", undoStack: [], redoStack: [],
    cells: cells.map((cell) => cell.given ? cell : { value: 0, given: false, notes: [] }),
  };
  return isSudokuHistory(initial, cells, status, undoStack, redoStack);
}

function isBestTimes<D extends Difficulty>(value: unknown, isDifficulty: (value: unknown) => value is D): value is BestTimes<D> {
  return isRecord(value) && Object.entries(value).every(([difficulty, seconds]) =>
    isDifficulty(difficulty) && isIntegerInRange(seconds, 0));
}

function parsePreferences(value: Record<string, unknown>): Preferences | null {
  const { activeGame, minesweeperDifficulty, sudokuDifficulty } = value;
  return (activeGame === "minesweeper" || activeGame === "sudoku") &&
    isMinesweeperDifficulty(minesweeperDifficulty) && isSudokuDifficulty(sudokuDifficulty)
    ? { activeGame, minesweeperDifficulty, sudokuDifficulty } : null;
}

function parseTimer(value: Record<string, unknown>): MineTimer | null {
  const { seed, difficulty, elapsedSeconds } = value;
  return isFiniteNumber(seed) && isMinesweeperDifficulty(difficulty) && isIntegerInRange(elapsedSeconds, 0)
    ? { seed, difficulty, elapsedSeconds } : null;
}

function parseBestTimes(value: Record<string, unknown>): PersistedState["bestTimes"] | null {
  const { minesweeper, sudoku } = value;
  return isBestTimes(minesweeper, isMinesweeperDifficulty) && isBestTimes(sudoku, isSudokuDifficulty)
    ? { minesweeper, sudoku } : null;
}

function resolveStorage(storage: StorageLike | undefined, action: "read" | "save"): StorageLike | undefined {
  try {
    const resolved = storage ?? globalThis.localStorage;
    if (!resolved && action === "save") throw new Error("localStorage is unavailable");
    return resolved;
  } catch (error) {
    console.error(`ChatCade: failed to ${action} localStorage`, error);
    return undefined;
  }
}

function removePartition(storage: StorageLike, key: string): void {
  try {
    storage.removeItem(key);
  } catch (error) {
    console.error(`ChatCade: failed to remove ${key} during reset`, error);
  }
}

function readPartition<T>(storage: StorageLike, key: string, parse: (value: Record<string, unknown>) => T | null): T | null | undefined {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch (error) {
    console.error(`ChatCade: failed to read ${key}; keeping the save`, error);
    return undefined;
  }
  if (raw === null) return null;

  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || value.version !== STORAGE_VERSION) throw new Error("Invalid storage object or version");
    const parsed = parse(value);
    if (parsed === null) throw new Error("Invalid storage data");
    return parsed;
  } catch (error) {
    console.error(`ChatCade: failed to load ${key}; resetting to defaults`, error);
    removePartition(storage, key);
    if (key === KEYS.minesweeper) removePartition(storage, KEYS.timer);
    return null;
  }
}

function writePartition(storage: StorageLike, key: string, data: object): boolean {
  try {
    storage.setItem(key, JSON.stringify({ version: STORAGE_VERSION, ...data }));
    return true;
  } catch (error) {
    console.error(`ChatCade: failed to save ${key}`, error);
    return false;
  }
}

function sameMineBoard(a: MineTimer, b: MineTimer): boolean {
  return a.seed === b.seed && a.difficulty === b.difficulty;
}

export function loadPersistedState(storage?: StorageLike): PersistedState {
  const defaults = createDefaultPersistedState();
  storage = resolveStorage(storage, "read");
  if (!storage) return defaults;

  const prefs = readPartition(storage, KEYS.prefs, parsePreferences);
  let minesweeper = readPartition(storage, KEYS.minesweeper, ({ board }) => isMinesweeperState(board) ? board : null) ?? null;
  const timer = readPartition(storage, KEYS.timer, parseTimer);
  if (minesweeper?.status === "playing" && timer && sameMineBoard(minesweeper, timer) && timer.elapsedSeconds > minesweeper.elapsedSeconds) {
    minesweeper = { ...minesweeper, elapsedSeconds: timer.elapsedSeconds };
  }
  const sudoku = readPartition(storage, KEYS.sudoku, ({ board }) => isSudokuState(board) ? board : null) ?? null;
  const bestTimes = readPartition(storage, KEYS.best, parseBestTimes) ?? defaults.bestTimes;
  return { ...defaults, ...prefs, minesweeper, sudoku, bestTimes };
}

export function savePreferences(prefs: Preferences, storage?: StorageLike): void {
  const { activeGame, minesweeperDifficulty, sudokuDifficulty } = prefs;
  storage = resolveStorage(storage, "save");
  if (storage) writePartition(storage, KEYS.prefs, { activeGame, minesweeperDifficulty, sudokuDifficulty });
}

export function saveMinesweeperState(board: MinesweeperState, storage?: StorageLike): void {
  storage = resolveStorage(storage, "save");
  if (storage && writePartition(storage, KEYS.minesweeper, { board }) && board.status !== "playing") {
    removePartition(storage, KEYS.timer);
  }
}

export function saveMinesweeperTimer(board: MineTimer & Pick<MinesweeperState, "status">, storage?: StorageLike): void {
  if (board.status !== "playing") return;
  storage = resolveStorage(storage, "save");
  if (!storage) return;
  const previous = readPartition(storage, KEYS.timer, parseTimer);
  if (previous === undefined || (previous && sameMineBoard(previous, board) && previous.elapsedSeconds >= board.elapsedSeconds)) return;
  const { seed, difficulty, elapsedSeconds } = board;
  writePartition(storage, KEYS.timer, { seed, difficulty, elapsedSeconds });
}

export function saveSudokuState(board: SudokuState, storage?: StorageLike): void {
  storage = resolveStorage(storage, "save");
  if (storage) writePartition(storage, KEYS.sudoku, { board });
}

export function recordBestTime(
  game: GameType, difficulty: Difficulty, elapsedSeconds: number, storage?: StorageLike,
): { bestTimes: PersistedState["bestTimes"]; improved: boolean } {
  storage = resolveStorage(storage, "save");
  const latest = storage ? readPartition(storage, KEYS.best, parseBestTimes) : undefined;
  const bestTimes = latest ?? { minesweeper: {}, sudoku: {} };
  const previous = bestTimes[game][difficulty];
  if (!storage || latest === undefined || !isIntegerInRange(elapsedSeconds, 0) || (previous !== undefined && elapsedSeconds >= previous)) {
    return { bestTimes, improved: false };
  }

  const updated = { ...bestTimes, [game]: { ...bestTimes[game], [difficulty]: elapsedSeconds } };
  return writePartition(storage, KEYS.best, updated)
    ? { bestTimes: updated, improved: true } : { bestTimes, improved: false };
}

export function savePersistedState(state: PersistedState, storage?: StorageLike): void {
  storage = resolveStorage(storage, "save");
  if (!storage) return;
  savePreferences(state, storage);
  if (state.minesweeper) {
    saveMinesweeperState(state.minesweeper, storage);
    saveMinesweeperTimer(state.minesweeper, storage);
  } else {
    removePartition(storage, KEYS.minesweeper);
    removePartition(storage, KEYS.timer);
  }
  if (state.sudoku) saveSudokuState(state.sudoku, storage);
  else removePartition(storage, KEYS.sudoku);
  writePartition(storage, KEYS.best, state.bestTimes);
}
