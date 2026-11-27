import type { ComponentProps, ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { HeaderBar } from "../../src/app/components/HeaderBar";
import type { SudokuView } from "../../src/app/components/SudokuView";
import { loadSudokuState, recordBestTime, savePreferences, saveSudokuState } from "../../src/app/storage";
import { createSudokuGame, setCellValue, type SudokuState } from "../../src/engines/sudoku";

const hooks = vi.hoisted(() => ({ useState: vi.fn(), useRef: vi.fn(), useEffect: vi.fn(), useCallback: vi.fn() }));
vi.mock("react", () => hooks);
vi.mock("../../src/app/bridge", () => ({ connectBridge: vi.fn() }));

const boardKey = "chatcade.sudoku.v1";
const prefsKey = "chatcade.prefs.v1";
const bestKey = "chatcade.best.v1";
const puzzle = createSudokuGame("easy", 244);
const editable = puzzle.cells.flatMap((cell, index) => cell.given ? [] : [index]);
const apply = (game: SudokuState, index: number) => setCellValue(game, index, game.solution[index]);
const playing = apply(puzzle, editable[0]);
const almostWon = editable.slice(0, -1).reduce(apply, puzzle);

type Header = ReactElement<ComponentProps<typeof HeaderBar>>;
type View = ReactElement<ComponentProps<typeof SudokuView>>;

type TestElement = ReactElement<{ children?: unknown; role?: string; onClick?: () => void }>;

function findElement(node: unknown, match: (element: TestElement) => boolean): TestElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, match);
      if (found) return found;
    }
  } else if (node && typeof node === "object" && "props" in node) {
    const element = node as TestElement;
    return match(element) ? element : findElement(element.props.children, match);
  }
  return undefined;
}

async function mount(board: SudokuState = puzzle) {
  const items = new Map<string, string>();
  const blockedWrites = new Set<string>();
  const storage = {
    getItem: vi.fn((key: string) => items.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      if (blockedWrites.has(key)) throw new Error("quota exceeded");
      items.set(key, value);
    }),
    removeItem: vi.fn((key: string) => { items.delete(key); }),
  };
  const clocks = { clearTimeout: vi.fn(), setTimeout: vi.fn(() => 1) };
  vi.stubGlobal("window", clocks);
  vi.stubGlobal("document", { visibilityState: "visible" });
  vi.stubGlobal("localStorage", storage);
  vi.spyOn(console, "error").mockImplementation(() => {});
  savePreferences({ activeGame: "sudoku", sudokuDifficulty: board.difficulty, minesweeperDifficulty: "easy" }, storage);
  expect(saveSudokuState(board, storage)).toBe(true);

  const values: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let stateIndex = 0;
  let refIndex = 0;
  hooks.useState.mockImplementation((initial: unknown) => {
    const i = stateIndex++;
    if (i >= values.length) values[i] = typeof initial === "function" ? initial() : initial;
    return [values[i], (next: unknown) => { values[i] = next; }];
  });
  hooks.useRef.mockImplementation((initial: unknown) => {
    const i = refIndex++;
    return refs[i] ?? (refs[i] = { current: initial });
  });
  hooks.useCallback.mockImplementation((callback: unknown) => callback);
  vi.resetModules();
  const { App } = await import("../../src/app/App");

  function render() {
    stateIndex = refIndex = 0;
    const { children: [header, , panel] } = App().props as {
      children: [Header, ReactElement, ReactElement<{ children?: View }>];
    };
    return { header: header.props, view: panel.props.children?.props };
  }
  function failWrites(fail: boolean, key = boardKey) {
    if (fail) blockedWrites.add(key);
    else blockedWrites.delete(key);
  }
  const { SudokuView } = await import("../../src/app/components/SudokuView");
  function findInView(match: (element: TestElement) => boolean) {
    const view = render().view;
    return view ? findElement(SudokuView(view), match) : undefined;
  }
  return { storage, clocks, render, failWrites, findInView };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("starts a clean Sudoku after a damaged save is found on returning to the tab", async () => {
  const { storage, render } = await mount();
  render().view!.onMove((game) => apply(game, editable[0]));
  expect(render().view!.game.undoStack).toHaveLength(1);
  render().header.onGameChange("minesweeper");
  storage.setItem(boardKey, "broken");
  render().header.onGameChange("sudoku");
  const fresh = render().view!.game;
  expect(fresh).toMatchObject({ difficulty: puzzle.difficulty, status: "idle", undoStack: [], redoStack: [], elapsedSeconds: 0 });
  expect(fresh.seed).not.toBe(puzzle.seed);
  expect(fresh.cells.every((cell) => cell.given || cell.value === 0)).toBe(true);
  expect(loadSudokuState(storage)).toEqual(fresh);
  const open = fresh.cells.findIndex((cell) => !cell.given);
  render().view!.onMove((game) => apply(game, open));
  expect(loadSudokuState(storage)).toEqual(apply(fresh, open));
});

it("discards the triggering move if the current played save has disappeared", async () => {
  const { storage, render } = await mount(playing);
  storage.removeItem(boardKey);
  const move = vi.fn((game: SudokuState) => apply(game, editable[1]));
  render().view!.onMove(move);
  expect(move).not.toHaveBeenCalled();
  const fresh = render().view!.game;
  expect(fresh.seed).not.toBe(playing.seed);
  expect(fresh).toMatchObject({ status: "idle", undoStack: [], redoStack: [] });
  expect(loadSudokuState(storage)).toEqual(fresh);
});

it("does not commit an unsaved winning move or best time and retries from the same board", async () => {
  const { storage, clocks, render, failWrites } = await mount(almostWon);
  const last = editable.at(-1)!;
  failWrites(true);
  render().view!.onMove((game) => apply(game, last));
  expect(render().view!.game).toEqual(almostWon);
  expect(render().view!.saveError).toContain("本次操作未生效");
  expect(render().view!.newRecord).toBe(false);
  expect(render().header.bestTime).toBeUndefined();
  expect(storage.getItem(bestKey)).toBeNull();
  expect(clocks.clearTimeout).not.toHaveBeenCalled();
  expect(loadSudokuState(storage)).toEqual(almostWon);

  failWrites(false);
  render().view!.onMove((game) => apply(game, last));
  const won = render().view!.game;
  expect(won.status).toBe("won");
  expect(won.undoStack).toHaveLength(almostWon.undoStack.length + 1);
  expect(render().view!.saveError).toBeNull();
  expect(render().view!.newRecord).toBe(true);
  expect(render().header.bestTime).toBe(won.elapsedSeconds);
  expect(loadSudokuState(storage)).toEqual(won);
});

it.each(["tab", "move"] as const)("shows the external best time without a local new-record badge on %s sync", async (path) => {
  const { storage, render } = await mount(playing);
  if (path === "tab") render().header.onGameChange("minesweeper");
  const won = { ...apply(almostWon, editable.at(-1)!), elapsedSeconds: 12 };
  expect(saveSudokuState(won, storage)).toBe(true);
  expect(recordBestTime("sudoku", puzzle.difficulty, 12, storage).improved).toBe(true);
  storage.setItem.mockClear();
  const move = vi.fn((game: SudokuState) => apply(game, editable[1]));
  if (path === "tab") render().header.onGameChange("sudoku");
  else render().view!.onMove(move);
  expect(move).not.toHaveBeenCalled();
  expect(render().view!.game).toEqual(won);
  expect(render().header.bestTime).toBe(12);
  expect(render().view!.newRecord).toBe(false);
  expect(render().view!.onRetryBest).toBeUndefined();
  const keys = storage.setItem.mock.calls.map(([key]) => key);
  expect(keys).not.toContain(boardKey);
  expect(keys).not.toContain(bestKey);
});

const saveAlert = (element: TestElement) => element.props.role === "alert";
const retryButton = (element: TestElement) => element.type === "button" && element.props.children === "重试保存纪录";

it.each(["restart", "difficulty"] as const)("keeps the original board and preferences after a failed %s save", async (action) => {
  const { storage, render, failWrites, findInView } = await mount(playing);
  const prefs = storage.getItem(prefsKey);
  storage.setItem.mockClear();
  failWrites(true);
  if (action === "restart") render().header.onRestart();
  else render().header.onDifficultyChange("medium");
  expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual([boardKey]);
  expect(render().header.difficulty).toBe(playing.difficulty);
  expect(render().view!.game).toEqual(playing);
  expect(storage.getItem(prefsKey)).toBe(prefs);
  expect(loadSudokuState(storage)).toEqual(playing);
  expect(findInView(saveAlert)?.props.children).toContain("本次操作未生效");
  failWrites(false);
  render().view!.onMove((game) => apply(game, editable[1]));
  expect(render().view!.game).toEqual(apply(playing, editable[1]));
  expect(loadSudokuState(storage)).toEqual(apply(playing, editable[1]));
  expect(findInView(saveAlert)).toBeUndefined();
});

it("persists a successful difficulty change only after saving its new Sudoku board", async () => {
  const { storage, render } = await mount(playing);
  storage.setItem.mockClear();
  render().header.onDifficultyChange("medium");
  expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual([boardKey, prefsKey]);
  expect(render().view!.game).toMatchObject({ difficulty: "medium", status: "idle" });
  expect(render().header.difficulty).toBe("medium");
});

it.each(["button", "tab"] as const)("retries an unsaved local Sudoku record via %s without replaying the winning move", async (path) => {
  const { storage, render, failWrites, findInView } = await mount(almostWon);
  failWrites(true, bestKey);
  render().view!.onMove((game) => apply(game, editable.at(-1)!));
  const won = render().view!.game;
  expect(won.status).toBe("won");
  expect(loadSudokuState(storage)).toEqual(won);
  expect(render().header.bestTime).toBeUndefined();
  expect(storage.getItem(bestKey)).toBeNull();
  expect(render().view!.newRecord).toBe(false);
  expect(findInView(saveAlert)?.props.children).toContain("最佳用时保存失败");
  expect(findInView(retryButton)?.props.onClick).toBeTypeOf("function");

  failWrites(false, bestKey);
  storage.setItem.mockClear();
  if (path === "button") findInView(retryButton)!.props.onClick!();
  else {
    render().header.onGameChange("minesweeper");
    render().header.onGameChange("sudoku");
  }
  expect(storage.setItem.mock.calls.filter(([key]) => key === bestKey)).toHaveLength(1);
  expect(storage.setItem.mock.calls.map(([key]) => key)).not.toContain(boardKey);
  expect(render().view!.game).toEqual(won);
  expect(render().header.bestTime).toBe(won.elapsedSeconds);
  expect(render().view!.newRecord).toBe(true);
  expect(findInView(saveAlert)).toBeUndefined();
  expect(findInView(retryButton)).toBeUndefined();
});

it("clears a pending record without a badge when retry finds a faster persisted time", async () => {
  const { storage, render, failWrites, findInView } = await mount({ ...almostWon, elapsedSeconds: 12 });
  failWrites(true, bestKey);
  render().view!.onMove((game) => apply(game, editable.at(-1)!));
  failWrites(false, bestKey);
  expect(recordBestTime("sudoku", puzzle.difficulty, 10, storage).saved).toBe(true);
  storage.setItem.mockClear();
  findInView(retryButton)!.props.onClick!();
  expect(storage.setItem).not.toHaveBeenCalled();
  expect(render().header.bestTime).toBe(10);
  expect(render().view!.newRecord).toBe(false);
  expect(findInView(saveAlert)).toBeUndefined();
  expect(findInView(retryButton)).toBeUndefined();
});

it.each(["tab", "move"] as const)("clears a stale save alert after adopting an external Sudoku victory via %s", async (path) => {
  const { storage, render, failWrites, findInView } = await mount(almostWon);
  const finish = (game: SudokuState) => apply(game, editable.at(-1)!);
  failWrites(true);
  render().view!.onMove(finish);
  expect(findInView(saveAlert)).toBeDefined();
  if (path === "tab") render().header.onGameChange("minesweeper");
  failWrites(false);
  const won = { ...finish(almostWon), elapsedSeconds: 12 };
  expect(saveSudokuState(won, storage)).toBe(true);
  expect(recordBestTime("sudoku", won.difficulty, 12, storage).saved).toBe(true);
  if (path === "tab") render().header.onGameChange("sudoku");
  else render().view!.onMove(finish);
  expect(render().view!.game).toEqual(won);
  expect(render().header.bestTime).toBe(12);
  expect(render().view!.newRecord).toBe(false);
  expect(findInView(saveAlert)).toBeUndefined();
  expect(findInView(retryButton)).toBeUndefined();
});

it("discards a pending local record when returning to a different external board", async () => {
  const { storage, render, failWrites, findInView } = await mount(almostWon);
  failWrites(true, bestKey);
  render().view!.onMove((game) => apply(game, editable.at(-1)!));
  expect(findInView(retryButton)).toBeDefined();
  render().header.onGameChange("minesweeper");
  const external = createSudokuGame(puzzle.difficulty, puzzle.seed + 1);
  expect(saveSudokuState(external, storage)).toBe(true);
  failWrites(false, bestKey);
  render().header.onGameChange("sudoku");
  expect(render().view!.game).toEqual(external);
  expect(storage.getItem(bestKey)).toBeNull();
  expect(findInView(saveAlert)).toBeUndefined();
  expect(findInView(retryButton)).toBeUndefined();
});

it.each(["undefined", "throwing"] as const)(
  "supports playing, undoing, changing difficulty, restarting, and winning Sudoku in memory when localStorage is %s",
  async (mode) => {
    const storageSpy = vi.fn();
    const clocks = { clearTimeout: vi.fn(), setTimeout: vi.fn(() => 1) };
    vi.stubGlobal("window", clocks);
    vi.stubGlobal("document", { visibilityState: "visible" });
    if (mode === "undefined") {
      vi.stubGlobal("localStorage", undefined);
    } else {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        get: () => {
          storageSpy();
          throw new DOMException("SecurityError", "SecurityError");
        },
      });
    }
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});

    const values: unknown[] = [];
    const refs: { current: unknown }[] = [];
    let stateIndex = 0;
    let refIndex = 0;
    hooks.useState.mockImplementation((initial: unknown) => {
      const i = stateIndex++;
      if (i >= values.length) values[i] = typeof initial === "function" ? initial() : initial;
      return [values[i], (next: unknown) => { values[i] = next; }];
    });
    hooks.useRef.mockImplementation((initial: unknown) => {
      const i = refIndex++;
      return refs[i] ?? (refs[i] = { current: initial });
    });
    hooks.useCallback.mockImplementation((callback: unknown) => callback);
    vi.resetModules();
    const { App } = await import("../../src/app/App");
    const { SudokuView } = await import("../../src/app/components/SudokuView");
    if (mode === "throwing") {
      expect(logError).toHaveBeenCalledExactlyOnceWith("ChatCade: failed to read localStorage", expect.any(DOMException));
      logError.mockClear();
    } else {
      expect(logError).not.toHaveBeenCalled();
    }

    function render() {
      stateIndex = refIndex = 0;
      const { children: [header, , panel] } = App().props as {
        children: [Header, ReactElement, ReactElement<{ children?: View }>];
      };
      const view = panel.props.children?.props;
      return {
        header: header.props,
        view,
        alert: view ? findElement(SudokuView(view), saveAlert) : undefined,
      };
    }

    render().header.onGameChange("sudoku");
    const initial = render().view!.game;
    expect(initial.status).toBe("idle");
    const open = initial.cells.findIndex((cell) => !cell.given);
    render().view!.onMove((game) => setCellValue(game, open, game.solution[open]));
    expect(render().view!.game.status).toBe("playing");
    expect(render().view!.game.cells[open].value).toBe(initial.solution[open]);
    expect(render().alert).toBeUndefined();

    const { undoSudoku, redoSudoku } = await import("../../src/engines/sudoku");
    render().view!.onMove(undoSudoku);
    expect(render().view!.game.cells[open].value).toBe(0);
    render().view!.onMove(redoSudoku);
    expect(render().view!.game.cells[open].value).toBe(initial.solution[open]);

    render().header.onDifficultyChange("medium");
    expect(render().header.difficulty).toBe("medium");
    expect(render().view!.game.difficulty).toBe("medium");
    expect(render().alert).toBeUndefined();

    const mediumSeed = render().view!.game.seed;
    render().header.onRestart();
    expect(render().view!.game.seed).not.toBe(mediumSeed);
    expect(render().alert).toBeUndefined();

    const board = render().view!.game;
    const missing = board.cells.flatMap((cell, idx) => (cell.given || cell.value !== 0 ? [] : [idx]));
    for (const idx of missing) {
      render().view!.onMove((game) => setCellValue(game, idx, game.solution[idx]));
    }
    const won = render();
    expect(won.view!.game.status).toBe("won");
    expect(won.view!.newRecord).toBe(true);
    expect(won.header.bestTime).toBe(won.view!.game.elapsedSeconds);
    expect(won.alert).toBeUndefined();
    if (mode === "throwing") expect(storageSpy).toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  },
);
