import type { SudokuDifficulty } from "../shared";

type SudokuStatus = "idle" | "playing" | "won";

type SudokuCell = {
  value: number;
  given: boolean;
  notes: number[];
};

type SudokuHistoryEntry = {
  changes: { index: number; before: SudokuCell; after: SudokuCell }[];
};

export type SudokuState = {
  difficulty: SudokuDifficulty;
  status: SudokuStatus;
  cells: SudokuCell[];
  solution: number[];
  undoStack: SudokuHistoryEntry[];
  redoStack: SudokuHistoryEntry[];
  elapsedSeconds: number;
  seed: number;
};

const SIZE = 9;
const CELL_COUNT = SIZE * SIZE;
const ALL_DIGITS = (1 << SIZE) - 1;
export const SUDOKU_EMPTY_COUNTS: Readonly<Record<SudokuDifficulty, number>> = { easy: 38, medium: 48, hard: 55 };
const POSITIONS = Array.from({ length: CELL_COUNT }, (_, index) => {
  const row = Math.floor(index / SIZE);
  const col = index % SIZE;
  const box = Math.floor(row / 3) * 3 + Math.floor(col / 3);
  return { row, col, box };
});
const BIT_COUNTS = Array.from({ length: ALL_DIGITS + 1 }, (_, mask) => {
  let count = 0;
  for (; mask; mask &= mask - 1) count++;
  return count;
});

function createRandom(seed: number): () => number {
  let word = (seed | 0) ^ Math.imul(Math.floor(seed / 2 ** 32), 0x9e3779b9);
  return () => {
    word = (word + 0x6d2b79f5) | 0;
    let mixed = Math.imul(word ^ (word >>> 15), word | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function searchSudoku(input: readonly number[], limit: number, random?: () => number) {
  if (input.length !== CELL_COUNT) return { count: 0 };
  const board = [...input];
  const rows = Array<number>(SIZE).fill(0);
  const cols = Array<number>(SIZE).fill(0);
  const boxes = Array<number>(SIZE).fill(0);
  const empty: number[] = [];
  let solution: number[] | undefined;

  for (let index = 0; index < CELL_COUNT; index++) {
    const value = board[index];
    if (!Number.isInteger(value) || value < 0 || value > SIZE) return { count: 0 };
    if (value === 0) {
      empty.push(index);
      continue;
    }
    const { row, col, box } = POSITIONS[index];
    const bit = 1 << (value - 1);
    if ((rows[row] | cols[col] | boxes[box]) & bit) return { count: 0 };
    rows[row] |= bit;
    cols[col] |= bit;
    boxes[box] |= bit;
  }

  let count = 0;
  function visit(depth: number): void {
    if (depth === empty.length) {
      count++;
      if (random) solution = [...board];
      return;
    }

    let best = depth;
    let candidates = 0;
    let fewest = SIZE + 1;
    for (let i = depth; i < empty.length; i++) {
      const { row, col, box } = POSITIONS[empty[i]];
      const mask = ALL_DIGITS & ~(rows[row] | cols[col] | boxes[box]);
      const size = BIT_COUNTS[mask];
      if (size === 0) return;
      if (size < fewest) {
        best = i;
        candidates = mask;
        fewest = size;
        if (size === 1) break;
      }
    }

    const index = empty[best];
    const { row, col, box } = POSITIONS[index];
    empty[best] = empty[depth];
    empty[depth] = index;
    while (candidates && count < limit) {
      let choices = candidates;
      if (random && BIT_COUNTS[choices] > 1) {
        let pick = Math.floor(random() * BIT_COUNTS[choices]);
        while (pick-- > 0) choices &= choices - 1;
      }
      const bit = choices & -choices;
      candidates ^= bit;
      if (random) board[index] = 32 - Math.clz32(bit);
      rows[row] |= bit;
      cols[col] |= bit;
      boxes[box] |= bit;
      visit(depth + 1);
      rows[row] ^= bit;
      cols[col] ^= bit;
      boxes[box] ^= bit;
    }
    empty[depth] = empty[best];
    empty[best] = index;
  }

  visit(0);
  return { count, solution };
}

export function countSudokuSolutions(board: readonly number[], limit = 2): number {
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError("Sudoku solution limit must be a non-negative safe integer");
  }
  return limit === 0 ? 0 : searchSudoku(board, limit).count;
}

export function createSudokuGame(
  difficulty: SudokuDifficulty,
  seed = Math.floor(Math.random() * 2 ** 32),
): SudokuState {
  if (!Number.isFinite(seed)) throw new RangeError("Sudoku seed must be finite");
  seed = Math.trunc(seed) || 0;
  const random = createRandom(seed);
  const target = SUDOKU_EMPTY_COUNTS[difficulty];
  if (!Number.isInteger(target)) throw new RangeError("Unknown Sudoku difficulty");
  const blank = Array<number>(CELL_COUNT).fill(0);
  while (true) {
    const { solution } = searchSudoku(blank, 1, random);
    if (!solution) throw new Error("Could not generate a complete Sudoku board");
    const puzzle = [...solution];
    const order = POSITIONS.map((_, index) => index);
    let removed = 0;
    for (let i = order.length - 1; i >= 0; i--) {
      const pick = Math.floor(random() * (i + 1));
      const index = order[pick];
      order[pick] = order[i];
      puzzle[index] = 0;
      if (countSudokuSolutions(puzzle) !== 1) {
        puzzle[index] = solution[index];
      } else if (++removed === target) {
        return {
          difficulty,
          status: "idle",
          cells: puzzle.map((value) => ({ value, given: value !== 0, notes: [] })),
          solution,
          undoStack: [],
          redoStack: [],
          elapsedSeconds: 0,
          seed,
        };
      }
    }
  }
}

export function getConflictIndices(cells: readonly Pick<SudokuCell, "value">[]): number[] {
  const conflicts: number[] = [];
  const seen = Array.from({ length: 3 * SIZE }, () => Array<number>(SIZE + 1).fill(-1));
  const duplicates = Array<boolean>(cells.length).fill(false);
  for (let index = 0; index < cells.length; index++) {
    const { value } = cells[index];
    if (!value) continue;
    const { row, col, box } = POSITIONS[index];
    for (const unit of [row, SIZE + col, 2 * SIZE + box]) {
      const first = seen[unit][value];
      if (first === -1) {
        seen[unit][value] = index;
      } else {
        duplicates[first] = duplicates[index] = true;
      }
    }
  }
  for (let index = 0; index < duplicates.length; index++) {
    if (duplicates[index]) conflicts.push(index);
  }
  return conflicts;
}

function getStatus(cells: readonly SudokuCell[]): SudokuStatus {
  return cells.every(({ value }) => value !== 0) && getConflictIndices(cells).length === 0
    ? "won"
    : "playing";
}

function getEditableCell(state: SudokuState, index: number): SudokuCell | undefined {
  if (state.status === "won" || !Number.isInteger(index) || index < 0 || index >= CELL_COUNT) {
    return undefined;
  }
  const cell = state.cells[index];
  return cell.given ? undefined : cell;
}

function applyEntry(cells: SudokuCell[], entry: SudokuHistoryEntry, side: "before" | "after"): SudokuCell[] {
  const next = [...cells];
  for (const change of entry.changes) next[change.index] = change[side];
  return next;
}

function recordMove(state: SudokuState, changes: SudokuHistoryEntry["changes"]): SudokuState {
  if (changes.length === 0) return state;
  const entry = { changes };
  const cells = applyEntry(state.cells, entry, "after");
  return { ...state, cells, status: getStatus(cells), undoStack: [...state.undoStack, entry], redoStack: [] };
}

export function setCellValue(state: SudokuState, index: number, value: number): SudokuState {
  const cell = getEditableCell(state, index);
  if (!cell || !Number.isInteger(value) || value < 0 || value > SIZE) return state;

  const changes: SudokuHistoryEntry["changes"] = [];
  if (cell.value !== value || cell.notes.length > 0) {
    changes.push({ index, before: cell, after: { ...cell, value, notes: [] } });
  }
  if (value !== 0) {
    const { row, col, box } = POSITIONS[index];
    for (let peer = 0; peer < CELL_COUNT; peer++) {
      if (peer === index) continue;
      const position = POSITIONS[peer];
      if (position.row !== row && position.col !== col && position.box !== box) continue;
      const before = state.cells[peer];
      if (!before.notes.includes(value)) continue;
      changes.push({ index: peer, before, after: { ...before, notes: before.notes.filter((note) => note !== value) } });
    }
  }
  return recordMove(state, changes);
}

export function toggleCellNote(state: SudokuState, index: number, digit: number): SudokuState {
  const cell = getEditableCell(state, index);
  if (!cell || cell.value !== 0 || !Number.isInteger(digit) || digit < 1 || digit > SIZE) return state;
  const notes = cell.notes.includes(digit)
    ? cell.notes.filter((note) => note !== digit)
    : [...cell.notes, digit].sort((a, b) => a - b);
  return recordMove(state, [{ index, before: cell, after: { ...cell, notes } }]);
}

export function undoSudoku(state: SudokuState): SudokuState {
  const entry = state.undoStack.at(-1);
  if (state.status === "won" || !entry) return state;
  return {
    ...state,
    cells: applyEntry(state.cells, entry, "before"),
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [...state.redoStack, entry],
  };
}

export function redoSudoku(state: SudokuState): SudokuState {
  const entry = state.redoStack.at(-1);
  if (state.status === "won" || !entry) return state;
  const cells = applyEntry(state.cells, entry, "after");
  return {
    ...state,
    cells,
    status: getStatus(cells),
    undoStack: [...state.undoStack, entry],
    redoStack: state.redoStack.slice(0, -1),
  };
}
