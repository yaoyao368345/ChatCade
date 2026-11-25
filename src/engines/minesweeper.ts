import { MINESWEEPER_CONFIGS, type MinesweeperDifficulty } from "../shared";

type MinesweeperStatus = "idle" | "playing" | "won" | "lost";

type MinesweeperCell = {
  row: number;
  col: number;
  isMine: boolean;
  adjacentMines: number;
  revealed: boolean;
  flagged: boolean;
  exploded?: boolean;
  wrongFlag?: boolean;
};

export type MinesweeperState = {
  difficulty: MinesweeperDifficulty;
  rows: number;
  cols: number;
  mineCount: number;
  status: MinesweeperStatus;
  generated: boolean;
  cells: MinesweeperCell[];
  elapsedSeconds: number;
  seed: number;
};

export function createMinesweeperGame(
  difficulty: MinesweeperDifficulty,
  seed = Math.floor(Math.random() * 2 ** 32),
): MinesweeperState {
  if (!Number.isFinite(seed)) throw new RangeError("Minesweeper seed must be finite");

  const { rows, cols, mines } = MINESWEEPER_CONFIGS[difficulty];
  const cells = Array.from({ length: rows * cols }, (_, index) => ({
    row: Math.floor(index / cols),
    col: index % cols,
    isMine: false,
    adjacentMines: 0,
    revealed: false,
    flagged: false,
  }));

  return {
    difficulty, rows, cols, mineCount: mines, cells,
    status: "idle", generated: false, elapsedSeconds: 0, seed: seed === 0 ? 0 : seed,
  };
}

function cellIndex(state: MinesweeperState, row: number, col: number): number {
  if (!Number.isInteger(row) || !Number.isInteger(col) ||
      row < 0 || row >= state.rows || col < 0 || col >= state.cols) return -1;
  return row * state.cols + col;
}

function neighbors(state: MinesweeperState, index: number): number[] {
  const { row, col } = state.cells[index];
  const result: number[] = [];
  for (let r = Math.max(0, row - 1); r <= Math.min(state.rows - 1, row + 1); r++) {
    for (let c = Math.max(0, col - 1); c <= Math.min(state.cols - 1, col + 1); c++) {
      if (r !== row || c !== col) result.push(r * state.cols + c);
    }
  }
  return result;
}

function isFinished(state: MinesweeperState): boolean {
  return state.status === "won" || state.status === "lost";
}

function generateMines(state: MinesweeperState, first: number): MinesweeperCell[] {
  const safeNeighbors = neighbors(state, first);
  const protectNeighbors = state.cells.length - safeNeighbors.length - 1 >= state.mineCount;
  const candidates = state.cells.flatMap((_, index) => (
    index !== first && (!protectNeighbors || !safeNeighbors.includes(index)) ? [index] : []
  ));
  if (candidates.length < state.mineCount) throw new RangeError("Too many mines for a safe first click");

  const cells = state.cells.slice();
  let random = state.seed >>> 0;
  for (let i = 0; i < state.mineCount; i++) {
    random = (Math.imul(1664525, random) + 1013904223) >>> 0;
    const pick = i + Math.floor((random / 2 ** 32) * (candidates.length - i));
    const mine = candidates[pick];
    candidates[pick] = candidates[i];
    cells[mine] = { ...cells[mine], isMine: true };
  }
  return cells.map((cell, index) => ({
    ...cell,
    adjacentMines: neighbors(state, index).filter((neighbor) => cells[neighbor].isMine).length,
  }));
}

function floodReveal(state: MinesweeperState, cells: MinesweeperCell[], first: number): void {
  const queue: number[] = [first];
  cells[first] = { ...cells[first], revealed: true };

  for (let head = 0; head < queue.length; head++) {
    const index = queue[head];
    if (cells[index].adjacentMines !== 0) continue;

    for (const neighbor of neighbors(state, index)) {
      const cell = cells[neighbor];
      if (cell.isMine || cell.revealed || cell.flagged) continue;
      cells[neighbor] = { ...cell, revealed: true };
      if (cell.adjacentMines === 0) queue.push(neighbor);
    }
  }
}

function resolveReveal(state: MinesweeperState, cells: MinesweeperCell[], targets: number[]): MinesweeperState {
  for (const index of targets) {
    const cell = cells[index];
    if (cell.revealed || cell.flagged) continue;
    if (cell.isMine) {
      return {
        ...state,
        status: "lost",
        cells: cells.map((current, i) => {
          if (i === index) return { ...current, revealed: true, exploded: true };
          if (current.isMine) return { ...current, revealed: true };
          if (current.flagged) return { ...current, wrongFlag: true };
          return current;
        }),
      };
    }
    floodReveal(state, cells, index);
  }

  if (cells.every((cell) => cell.isMine || cell.revealed)) {
    return {
      ...state,
      status: "won",
      cells: cells.map((cell) => cell.isMine && !cell.flagged ? { ...cell, flagged: true } : cell),
    };
  }
  return { ...state, cells };
}

export function revealCell(state: MinesweeperState, row: number, col: number): MinesweeperState {
  const index = cellIndex(state, row, col);
  if (isFinished(state) || index === -1) return state;
  const cell = state.cells[index];
  if (cell.revealed || cell.flagged) return state;

  if (state.generated) return resolveReveal(state, state.cells.slice(), [index]);
  const playing: MinesweeperState = { ...state, status: "playing", generated: true };
  return resolveReveal(playing, generateMines(state, index), [index]);
}

export function toggleFlag(state: MinesweeperState, row: number, col: number): MinesweeperState {
  const index = cellIndex(state, row, col);
  if (isFinished(state) || index === -1 || state.cells[index].revealed) return state;

  const cells = state.cells.slice();
  cells[index] = { ...cells[index], flagged: !cells[index].flagged };
  return { ...state, cells };
}

export function chordCell(state: MinesweeperState, row: number, col: number): MinesweeperState {
  const index = cellIndex(state, row, col);
  if (state.status !== "playing" || index === -1) return state;
  const cell = state.cells[index];
  if (!cell.revealed || cell.adjacentMines === 0) return state;

  const adjacent = neighbors(state, index);
  if (adjacent.filter((neighbor) => state.cells[neighbor].flagged).length !== cell.adjacentMines) return state;
  const targets = adjacent.filter((neighbor) => !state.cells[neighbor].revealed && !state.cells[neighbor].flagged);
  return targets.length ? resolveReveal(state, state.cells.slice(), targets) : state;
}

export function getRemainingMines(state: MinesweeperState): number {
  return state.mineCount - state.cells.filter((cell) => cell.flagged).length;
}
