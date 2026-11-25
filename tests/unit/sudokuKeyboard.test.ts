import { useEffect, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SudokuView } from "../../src/app/components/SudokuView";
import { createSudokuGame, setCellValue, type SudokuState } from "../../src/engines/sudoku";

vi.mock("react", () => ({ useEffect: vi.fn(), useRef: vi.fn(), useState: vi.fn() }));

function mountKeyboard(game: SudokuState, selected: number, notesMode: boolean) {
  const keyboard = new EventTarget();
  vi.stubGlobal("window", keyboard);
  for (const name of ["HTMLSelectElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLElement", "Node"]) {
    vi.stubGlobal(name, class {});
  }
  const select = vi.fn();
  const changeMode = vi.fn();
  const moves = vi.fn((move: (state: SudokuState) => SudokuState) => { game = move(game); });
  vi.mocked(useEffect).mockImplementation((effect) => { effect(); });
  vi.mocked(useRef).mockReturnValue({ current: null });
  vi.mocked(useState).mockReturnValueOnce([selected, select]).mockReturnValueOnce([notesMode, changeMode]);
  SudokuView({ game, conflicts: new Set(), newRecord: false, onMove: moves, onRestart: vi.fn() });
  const press = (key: string, repeat = false, modifiers: KeyboardEventInit = {}) => keyboard.dispatchEvent(
    Object.assign(new Event("keydown", { cancelable: true }), { key, repeat, ...modifiers }),
  );
  return { press, moves, select, changeMode, current: () => game };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const puzzle = createSudokuGame("easy", 42);
const index = puzzle.cells.findIndex((cell) => !cell.given);

describe("Sudoku keyboard repeats", () => {
  it("changes a candidate only once per physical press and records only one undo entry", () => {
    const keyboard = mountKeyboard(puzzle, index, true);
    expect(keyboard.press("7")).toBe(false);
    expect(keyboard.press("7", true)).toBe(false);
    keyboard.press("7", true);
    expect(keyboard.moves).toHaveBeenCalledTimes(1);
    expect(keyboard.current().cells[index].notes).toEqual([7]);
    expect(keyboard.current().undoStack).toHaveLength(1);
    keyboard.press("7");
    expect(keyboard.current().cells[index].notes).toEqual([]);
    expect(keyboard.current().undoStack).toHaveLength(2);
  });

  it.each(["Backspace", "Delete", "0"])("ignores repeated %s but allows a fresh erase", (key) => {
    const game = setCellValue(puzzle, index, 1);
    const keyboard = mountKeyboard(game, index, false);
    expect(keyboard.press(key, true)).toBe(false);
    expect(keyboard.current()).toBe(game);
    keyboard.press(key);
    expect(keyboard.current().cells[index].value).toBe(0);
  });

  it("ignores repeated fill and mode changes but still handles repeated arrows", () => {
    const keyboard = mountKeyboard(puzzle, 40, false);
    keyboard.press("1", true);
    keyboard.press("n", true);
    expect(keyboard.moves).not.toHaveBeenCalled();
    expect(keyboard.changeMode).not.toHaveBeenCalled();
    keyboard.press("N");
    expect(keyboard.changeMode).toHaveBeenCalledTimes(1);
    for (const [key, expected] of [["ArrowUp", 31], ["ArrowDown", 49], ["ArrowLeft", 39], ["ArrowRight", 41]] as const) {
      expect(keyboard.press(key, true)).toBe(false);
      expect(keyboard.select).toHaveBeenLastCalledWith(expected);
    }
    expect(keyboard.select).toHaveBeenCalledTimes(4);
  });
});

it("ignores editing shortcuts after winning but keeps keyboard navigation", () => {
  const won = puzzle.solution.reduce((game, digit, index) => setCellValue(game, index, digit), puzzle);
  expect(won.status).toBe("won");
  const keyboard = mountKeyboard(won, 40, false);
  for (const modifiers of [{ ctrlKey: true }, { metaKey: true }]) {
    expect(keyboard.press("z", false, modifiers)).toBe(true);
    expect(keyboard.press("Z", false, { ...modifiers, shiftKey: true })).toBe(true);
    expect(keyboard.press("y", false, modifiers)).toBe(true);
  }
  for (const key of ["1", "Backspace", "Delete", "0", "n"]) expect(keyboard.press(key)).toBe(true);
  expect(keyboard.moves).not.toHaveBeenCalled();
  expect(keyboard.changeMode).not.toHaveBeenCalled();
  expect(keyboard.press("ArrowRight")).toBe(false);
  expect(keyboard.select).toHaveBeenCalledWith(41);
});
