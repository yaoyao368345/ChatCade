import { describe, expect, it } from "vitest";
import {
  chordCell,
  createMinesweeperGame,
  getRemainingMines,
  revealCell,
  toggleFlag,
  type MinesweeperState,
} from "../../src/engines/minesweeper";

function layout(...lines: string[]): MinesweeperState {
  const rows = lines.length;
  const cols = lines[0].length;
  const mines = lines.flatMap((line, row) => Array.from(line, (value, col) => ({ row, col, value })))
    .filter(({ value }) => value === "*");
  const cells = lines.flatMap((line, row) => Array.from(line, (value, col) => ({
    row,
    col,
    isMine: value === "*",
    adjacentMines: mines.filter((mine) => {
      const distance = Math.max(Math.abs(mine.row - row), Math.abs(mine.col - col));
      return distance === 1;
    }).length,
    revealed: false,
    flagged: false,
  })));
  return { ...createMinesweeperGame("easy", 0), rows, cols, mineCount: mines.length, cells, status: "playing", generated: true };
}

function expectLocked(state: MinesweeperState, hiddenRow: number, hiddenCol: number): void {
  expect(revealCell(state, hiddenRow, hiddenCol)).toBe(state);
  expect(toggleFlag(state, hiddenRow, hiddenCol)).toBe(state);
  const openedNumber = state.cells.find((cell) => cell.revealed && !cell.isMine && cell.adjacentMines > 0)!;
  expect(chordCell(state, openedNumber.row, openedNumber.col)).toBe(state);
}

const difficulties = [
  ["easy", 9, 9, 10],
  ["medium", 16, 16, 40],
  ["hard", 16, 30, 99],
] as const;

const seeds = [0, 42, 0xffffffff];

describe("minesweeper generation", () => {
  it.each(difficulties)("creates an empty %s board with %i rows, %i columns and %i reserved mines", (difficulty, rows, cols, mineCount) => {
    const state = createMinesweeperGame(difficulty, 42);
    expect(state).toMatchObject({ difficulty, rows, cols, mineCount, status: "idle", generated: false, elapsedSeconds: 0, seed: 42 });
    expect(state.cells).toHaveLength(rows * cols);
    state.cells.forEach((cell, index) => {
      expect(cell).toEqual({ row: Math.floor(index / cols), col: index % cols, isMine: false, adjacentMines: 0, revealed: false, flagged: false });
    });
  });

  it.each(difficulties.flatMap(([difficulty, rows, cols, mineCount]) => seeds.flatMap((seed) => [
    { difficulty, seed, mineCount, row: 0, col: 0 },
    { difficulty, seed, mineCount, row: 0, col: Math.floor(cols / 2) },
    { difficulty, seed, mineCount, row: Math.floor(rows / 2), col: Math.floor(cols / 2) },
  ])))("protects the first click and its neighbors ($difficulty, seed $seed, [$row,$col])", ({ difficulty, seed, mineCount, row, col }) => {
    const state = revealCell(createMinesweeperGame(difficulty, seed), row, col);
    const mines = state.cells.filter((cell) => cell.isMine);
    expect(state.generated).toBe(true);
    expect(mines).toHaveLength(mineCount);
    expect(state.cells[row * state.cols + col]).toMatchObject({ revealed: true, adjacentMines: 0 });
    expect(mines.every((mine) => Math.max(Math.abs(mine.row - row), Math.abs(mine.col - col)) > 1)).toBe(true);
    const wrongCounts = state.cells.filter((cell) => cell.adjacentMines !== mines.filter((mine) =>
      Math.max(Math.abs(mine.row - cell.row), Math.abs(mine.col - cell.col)) === 1,
    ).length);
    expect(wrongCounts).toEqual([]);
  });

  it("protects only the clicked cell if the neighborhood cannot fit", () => {
    const state = layout("..", "..");
    const opened = revealCell({ ...state, status: "idle", generated: false, mineCount: 2 }, 0, 0);
    expect(opened.status).toBe("playing");
    expect(opened.cells[0]).toMatchObject({ isMine: false, revealed: true, adjacentMines: 2 });
    expect(opened.cells.filter((cell) => cell.isMine)).toHaveLength(2);
  });

  it("reproduces a board by seed and preserves subsequent play after a JSON round trip", () => {
    const initial = createMinesweeperGame("hard", 42);
    const first = revealCell(initial, 8, 15);
    expect(revealCell(createMinesweeperGame("hard", 42), 8, 15)).toEqual(first);
    expect(revealCell(createMinesweeperGame("hard", 43), 8, 15).cells.map((cell) => cell.isMine))
      .not.toEqual(first.cells.map((cell) => cell.isMine));

    const pending = toggleFlag(initial, 0, 0);
    const restoredPending: MinesweeperState = JSON.parse(JSON.stringify(pending));
    expect(restoredPending).toEqual(pending);
    const board = revealCell(restoredPending, 8, 15);
    expect(board.cells[0]).toMatchObject({ flagged: true, revealed: false });
    const restored: MinesweeperState = JSON.parse(JSON.stringify(board));
    expect(restored).toEqual(board);
    const mine = board.cells.find((cell) => cell.isMine && !cell.flagged)!;
    expect(revealCell(restored, mine.row, mine.col)).toEqual(revealCell(board, mine.row, mine.col));
  });

  it.each([NaN, Infinity, -Infinity])("rejects non-serializable seed %s", (seed) => {
    expect(() => createMinesweeperGame("easy", seed)).toThrow(RangeError);
  });
});

describe("minesweeper moves", () => {
  it("opens the connected zero region and its number boundary without crossing the mine wall", () => {
    const state = toggleFlag(layout("..*..", "..*..", "..*..", "..*..", "..*.."), 4, 1);
    const opened = revealCell(state, 0, 0);
    expect(opened.status).toBe("playing");
    expect(opened.cells.filter((cell) => cell.revealed).map(({ row, col }) => [row, col])).toEqual([
      [0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1], [3, 0], [3, 1], [4, 0],
    ]);
    expect(opened.cells[21]).toMatchObject({ flagged: true, revealed: false });
  });

  it("does not flood through a flagged zero cell", () => {
    const state = toggleFlag(layout("....*"), 0, 1);
    const opened = revealCell(state, 0, 0);
    expect(opened.cells.map((cell) => cell.revealed)).toEqual([true, false, false, false, false]);
  });

  it("honors flag protection and allows a negative remaining mine count", () => {
    const initial = createMinesweeperGame("easy", 0);
    const flagged = toggleFlag(initial, 0, 0);
    expect(getRemainingMines(initial)).toBe(10);
    expect(getRemainingMines(flagged)).toBe(9);
    expect(revealCell(flagged, 0, 0)).toBe(flagged);
    expect(flagged.generated).toBe(false);
    const cleared = toggleFlag(flagged, 0, 0);
    expect(getRemainingMines(cleared)).toBe(10);
    const opened = revealCell(cleared, 0, 0);
    expect(opened.cells[0].revealed).toBe(true);
    expect(toggleFlag(opened, 0, 0)).toBe(opened);
    expect(revealCell(opened, 0, 0)).toBe(opened);

    let overflagged = initial;
    for (let index = 0; index < 11; index++) {
      overflagged = toggleFlag(overflagged, Math.floor(index / initial.cols), index % initial.cols);
    }
    expect(getRemainingMines(overflagged)).toBe(-1);
  });

  it.each([[-1, 0], [0, -1], [1, 0], [0, 5], [0, 0.5], [NaN, 0]])("ignores invalid coordinates (%s,%s)", (row, col) => {
    const state = layout("*....");
    expect(revealCell(state, row, col)).toBe(state);
    expect(toggleFlag(state, row, col)).toBe(state);
    expect(chordCell(state, row, col)).toBe(state);
  });

  it("does not mutate earlier states during generation, flood, flagging or chord", () => {
    const initial = createMinesweeperGame("easy", 42);
    const state = revealCell(initial, 0, 0);
    expect(initial.generated).toBe(false);
    expect(initial.cells.every((cell) => !cell.isMine && !cell.revealed)).toBe(true);

    const numbered = revealCell(layout("*...*...."), 0, 1);
    const flagged = toggleFlag(numbered, 0, 0);
    expect(numbered.cells[0].flagged).toBe(false);
    const snapshot = JSON.stringify(flagged);
    flagged.cells.forEach((cell) => Object.freeze(cell));
    Object.freeze(flagged.cells);
    Object.freeze(flagged);
    expect(chordCell(flagged, 0, 1).cells[2].revealed).toBe(true);
    expect(JSON.stringify(flagged)).toBe(snapshot);
    expect(state.generated).toBe(true);
  });
});

describe("minesweeper chord and end states", () => {
  it("ignores closed cells, zero cells, idle boards and mismatched flag counts", () => {
    const idle = createMinesweeperGame("easy", 0);
    expect(chordCell(idle, 0, 0)).toBe(idle);
    const state = revealCell(layout("*...*...."), 0, 1);
    expect(chordCell(state, 0, 1)).toBe(state);
    expect(chordCell(state, 0, 3)).toBe(state);
    const zeroOpened = revealCell(state, 0, 7);
    expect(chordCell(zeroOpened, 0, 7)).toBe(zeroOpened);
    const overflagged = toggleFlag(toggleFlag(state, 0, 0), 0, 2);
    expect(chordCell(overflagged, 0, 1)).toBe(overflagged);
  });

  it("opens unflagged neighbors and floods from a zero while leaving disconnected cells closed", () => {
    const state = toggleFlag(revealCell(layout("*...*...."), 0, 1), 0, 0);
    const opened = chordCell(state, 0, 1);
    expect(opened.status).toBe("playing");
    expect(opened.cells.map((cell) => cell.revealed)).toEqual([false, true, true, true, false, false, false, false, false]);
    expect(chordCell(opened, 0, 1)).toBe(opened);
  });

  it("wins by chord and marks mines that were not manually flagged", () => {
    const layoutState = layout("*...*");
    const state = toggleFlag(revealCell(layoutState, 0, 1), 0, 0);
    const won = chordCell(state, 0, 1);
    expect(won.status).toBe("won");
    expect(won.cells.map((cell) => cell.flagged)).toEqual([true, false, false, false, true]);
    expect(getRemainingMines(won)).toBe(0);
    expectLocked(won, 0, 4);
  });

  it("loses by chord when the correct count comes from a wrong flag", () => {
    const state = toggleFlag(revealCell(layout("*...*...."), 0, 1), 0, 2);
    const lost = chordCell(state, 0, 1);
    expect(lost.status).toBe("lost");
    expect(lost.cells[0]).toMatchObject({ isMine: true, revealed: true, exploded: true });
    expect(lost.cells[4]).toMatchObject({ isMine: true, revealed: true });
    expect(lost.cells[2]).toMatchObject({ flagged: true, wrongFlag: true, revealed: false });
    expect(lost.cells.filter((cell) => cell.exploded)).toHaveLength(1);
    expectLocked(lost, 0, 3);
  });

  it("wins only after opening every safe cell and locks unrevealed mines", () => {
    const state = revealCell(layout("*...*"), 0, 1);
    expect(state.status).toBe("playing");
    const won = revealCell(state, 0, 2);
    expect(won.status).toBe("won");
    expect(won.cells.map((cell) => cell.revealed)).toEqual([false, true, true, true, false]);
    expect(won.cells.map((cell) => cell.flagged)).toEqual([true, false, false, false, true]);
    expectLocked(won, 0, 4);
  });

  it("reveals every mine, distinguishes correct and wrong flags, and locks the board after a direct loss", () => {
    let state = revealCell(layout("*...*...."), 0, 1);
    state = toggleFlag(toggleFlag(toggleFlag(state, 0, 2), 0, 3), 0, 4);
    const lost = revealCell(state, 0, 0);
    expect(lost.status).toBe("lost");
    expect(lost.cells.filter((cell) => cell.exploded).map((cell) => cell.col)).toEqual([0]);
    expect(lost.cells.filter((cell) => cell.isMine && cell.revealed).map((cell) => cell.col)).toEqual([0, 4]);
    expect(lost.cells.filter((cell) => cell.wrongFlag).map((cell) => cell.col)).toEqual([2, 3]);
    expect(lost.cells[4].flagged).toBe(true);
    expectLocked(lost, 0, 5);
  });
});
