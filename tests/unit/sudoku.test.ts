import { describe, expect, it } from "vitest";
import {
  countSudokuSolutions,
  createSudokuGame,
  getConflictIndices,
  redoSudoku,
  setCellValue,
  toggleCellNote,
  undoSudoku,
  type SudokuState,
} from "../../src/engines/sudoku";
import { SUDOKU_DIFFICULTIES } from "../../src/shared";

const DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9];

function values(state: SudokuState): number[] {
  return state.cells.map(({ value }) => value);
}

function layout(...editable: number[]): SudokuState {
  const state = createSudokuGame("easy", 17);
  const cells = state.solution.map((value, index) =>
    editable.includes(index) ? { value: 0, given: false, notes: [] } : { value, given: true, notes: [] },
  );
  return { ...state, cells };
}

describe("Sudoku generation and solution counting", () => {
  it.each([0, 1, 17, -27, 123456789, 0xffffffff, 2 ** 32])("generates a valid unique puzzle per difficulty for seed %s", (seed) => {
    const ranges = [[36, 40], [46, 50], [53, 57]];
    let previousRemoved = 0;
    for (const [index, difficulty] of SUDOKU_DIFFICULTIES.entries()) {
      const state = createSudokuGame(difficulty, seed);
      const puzzle = values(state);
      const removed = puzzle.filter((value) => value === 0).length;
      expect(state).toMatchObject({ difficulty, seed, status: "idle", elapsedSeconds: 0, undoStack: [], redoStack: [] });
      expect(puzzle).toHaveLength(81);
      expect(state.solution).toHaveLength(81);
      expect(removed).toBeGreaterThan(previousRemoved);
      expect(removed).toBeGreaterThanOrEqual(ranges[index][0]);
      expect(removed).toBeLessThanOrEqual(ranges[index][1]);
      previousRemoved = removed;

      for (let group = 0; group < 9; group++) {
        const row = DIGITS.map((digit) => state.solution[group * 9 + digit - 1]);
        const col = DIGITS.map((digit) => state.solution[(digit - 1) * 9 + group]);
        const boxStart = Math.floor(group / 3) * 27 + (group % 3) * 3;
        const box = DIGITS.map((digit) => state.solution[boxStart + Math.floor((digit - 1) / 3) * 9 + (digit - 1) % 3]);
        for (const unit of [row, col, box]) expect(unit.sort((a, b) => a - b)).toEqual(DIGITS);
      }
      for (const [cellIndex, cell] of state.cells.entries()) {
        expect(cell).toEqual({ value: cell.given ? state.solution[cellIndex] : 0, given: cell.value !== 0, notes: [] });
      }
      expect(countSudokuSolutions(puzzle, 2)).toBe(1);
      expect(createSudokuGame(difficulty, seed)).toEqual(state);
    }
  });

  it.each(SUDOKU_DIFFICULTIES)("does not produce a fixed %s puzzle", (difficulty) => {
    const first = createSudokuGame(difficulty, 0);
    for (const seed of [1, 0xffffffff, 2 ** 32]) {
      expect(values(createSudokuGame(difficulty, seed))).not.toEqual(values(first));
    }
  });

  it("uses a replayable integer default seed and rejects non-finite seeds", () => {
    const state = createSudokuGame("easy");
    expect(Number.isSafeInteger(state.seed)).toBe(true);
    expect(createSudokuGame("easy", state.seed)).toEqual(state);
    for (const seed of [NaN, Infinity, -Infinity]) {
      expect(() => createSudokuGame("easy", seed)).toThrow(RangeError);
    }
  });

  it("counts zero-solution, solved and ambiguous boards without changing the input", () => {
    const { solution } = createSudokuGame("easy", 1);
    const ambiguous = Object.freeze(Array<number>(81).fill(0));
    const duplicate = [...solution];
    duplicate[0] = duplicate[1];
    const blocked = [...DIGITS.slice(0, 8), 0, ...Array<number>(8).fill(0), 9, ...Array<number>(63).fill(0)];
    expect(getConflictIndices(blocked.map((value) => ({ value })))).toEqual([]);
    expect(countSudokuSolutions(blocked)).toBe(0);
    expect(countSudokuSolutions(duplicate)).toBe(0);
    expect(countSudokuSolutions(Object.freeze(solution))).toBe(1);
    expect(countSudokuSolutions(ambiguous)).toBe(2);
    expect(countSudokuSolutions(ambiguous, 3)).toBe(3);
    expect(countSudokuSolutions(ambiguous, 0)).toBe(0);
    expect(countSudokuSolutions([])).toBe(0);
    expect(() => countSudokuSolutions(ambiguous, Infinity)).toThrow(RangeError);
  });
});

describe("Sudoku moves and history", () => {
  it("locks givens, ignores invalid moves and lets players set, replace and erase numbers", () => {
    const idle = layout(0, 1);
    expect(setCellValue(idle, 2, 0)).toBe(idle);
    expect(setCellValue(idle, 2, 9)).toBe(idle);
    expect(toggleCellNote(idle, 2, 9)).toBe(idle);
    expect(setCellValue(idle, 0, 0)).toBe(idle);
    expect(undoSudoku(idle)).toBe(idle);
    expect(redoSudoku(idle)).toBe(idle);
    for (const index of [-1, 81, 0.5, NaN]) {
      expect(setCellValue(idle, index, 1)).toBe(idle);
      expect(toggleCellNote(idle, index, 1)).toBe(idle);
    }
    for (const digit of [-1, 10, 1.5, NaN, Infinity]) {
      expect(setCellValue(idle, 0, digit)).toBe(idle);
      expect(toggleCellNote(idle, 0, digit)).toBe(idle);
    }
    expect(toggleCellNote(idle, 0, 0)).toBe(idle);
    const filled = setCellValue(idle, 0, 1);
    expect(filled.status).toBe("playing");
    expect(idle.cells[0].value).toBe(0);
    expect(filled.cells[0].value).toBe(1);
    expect(setCellValue(filled, 0, 1)).toBe(filled);
    expect(toggleCellNote(filled, 0, 1)).toBe(filled);
    const replaced = setCellValue(filled, 0, 2);
    expect(replaced.cells[0].value).toBe(2);
    expect(setCellValue(replaced, 0, 0).cells[0].value).toBe(0);
  });

  it("atomically clears only matching peer notes and undoes and redoes the entire move", () => {
    const peers = [4, 27, 10];
    const unrelated = 31;
    let noted = layout(0, ...peers, unrelated);
    const digit = noted.solution[0];
    const other = (digit % 9) + 1;
    for (const index of [0, ...peers, unrelated]) {
      noted = toggleCellNote(toggleCellNote(noted, index, digit), index, other);
    }
    const filled = setCellValue(noted, 0, digit);
    expect(filled.cells[0]).toEqual({ value: digit, given: false, notes: [] });
    for (const index of peers) {
      expect(filled.cells[index].notes).toEqual([other]);
      expect(noted.cells[index].notes).toEqual([digit, other].sort((a, b) => a - b));
    }
    expect(filled.cells[unrelated]).toBe(noted.cells[unrelated]);
    expect(noted.cells[0].notes).toEqual([digit, other].sort((a, b) => a - b));
    expect(filled.undoStack).toHaveLength(noted.undoStack.length + 1);

    const undone = undoSudoku(JSON.parse(JSON.stringify(filled)));
    expect(undone.cells).toEqual(noted.cells);
    expect(undone.undoStack).toEqual(noted.undoStack);
    expect(undone.redoStack).toHaveLength(1);
    expect(redoSudoku(JSON.parse(JSON.stringify(undone)))).toEqual(filled);
  });

  it("restores note, value and erase moves after JSON round-tripping both stacks", () => {
    const history = [layout(0, 1)];
    history.push(toggleCellNote(history.at(-1)!, 0, 9));
    expect(history[1].status).toBe("playing");
    history.push(toggleCellNote(history.at(-1)!, 0, 2));
    expect(history[2].cells[0].notes).toEqual([2, 9]);
    history.push(toggleCellNote(history.at(-1)!, 0, 9));
    expect(history[3].cells[0].notes).toEqual([2]);
    history.push(setCellValue(history.at(-1)!, 0, 0));
    expect(history[4].cells[0].notes).toEqual([]);
    history.push(setCellValue(history.at(-1)!, 0, 4));
    history.push(setCellValue(history.at(-1)!, 0, 0));

    const final = { ...history.at(-1)!, elapsedSeconds: 12 };
    const checkpoint = undoSudoku(final);
    let state: SudokuState = JSON.parse(JSON.stringify(checkpoint));
    expect(state).toEqual(checkpoint);
    expect(redoSudoku(state)).toEqual(final);
    expect(setCellValue(state, 0, 4)).toBe(state);
    const replacement = setCellValue(state, 0, 8);
    expect(replacement.redoStack).toEqual([]);
    expect(redoSudoku(replacement)).toBe(replacement);

    for (let index = history.length - 3; index >= 0; index--) {
      state = undoSudoku(state);
      expect(state.cells).toEqual(history[index].cells);
      expect(state.undoStack).toEqual(history[index].undoStack);
      expect(state.elapsedSeconds).toBe(12);
      expect(state.status).toBe("playing");
    }
    expect(undoSudoku(state)).toBe(state);
    for (const expected of history.slice(1)) {
      state = redoSudoku(state);
      expect(state.cells).toEqual(expected.cells);
      expect(state.undoStack).toEqual(expected.undoStack);
    }
    expect(state).toEqual(final);
  });
});

describe("Sudoku conflicts and winning", () => {
  it("reports sorted, deduplicated row, column and box conflicts, and clears them after correction", () => {
    const cells = Array.from({ length: 81 }, () => ({ value: 0 }));
    for (const index of [41, 10, 4, 0]) cells[index].value = 2;
    cells[27].value = 2;
    expect(getConflictIndices(cells)).toEqual([0, 4, 10, 27]);
    cells[4].value = 3;
    cells[10].value = 4;
    cells[27].value = 5;
    expect(getConflictIndices(cells)).toEqual([]);
  });

  it("does not win on a full conflicting board, then wins on correction and locks every move", () => {
    const idle = layout(0, 1);
    const almost = setCellValue(idle, 0, idle.solution[0]);
    const conflicting = setCellValue(almost, 1, idle.solution[0]);
    expect(values(conflicting)).not.toContain(0);
    expect(getConflictIndices(conflicting.cells)).toContain(1);
    expect(conflicting.status).toBe("playing");
    const won = setCellValue(conflicting, 1, idle.solution[1]);
    expect(values(won)).toEqual(idle.solution);
    expect(getConflictIndices(won.cells)).toEqual([]);
    expect(won.status).toBe("won");
    expect(setCellValue(won, 1, 0)).toBe(won);
    expect(setCellValue(won, 1, 9)).toBe(won);
    expect(toggleCellNote(won, 1, 9)).toBe(won);
    expect(undoSudoku(won)).toBe(won);

    const redoStack = won.undoStack.slice(-1);
    const lockedWithRedo = { ...won, redoStack };
    expect(redoSudoku(lockedWithRedo)).toBe(lockedWithRedo);
    expect(redoSudoku({ ...conflicting, redoStack })).toEqual(won);
  });
});
