import type { SudokuState } from "../engines/sudoku";

type BoardIdentity = Pick<SudokuState, "seed" | "difficulty">;

export function isSameSudokuBoard(a: BoardIdentity, b: BoardIdentity): boolean {
  return a.seed === b.seed && a.difficulty === b.difficulty;
}

export function mergeSudokuElapsed(local: SudokuState | null, latest: SudokuState): SudokuState {
  return local?.status === "playing" && latest.status === "playing" && isSameSudokuBoard(local, latest) &&
    local.elapsedSeconds > latest.elapsedSeconds ? { ...latest, elapsedSeconds: local.elapsedSeconds } : latest;
}

export function resolveSudokuMove(
  local: SudokuState, latest: SudokuState | null | undefined, move: (game: SudokuState) => SudokuState,
): { game: SudokuState; changed: boolean; reset?: true } {
  if (latest === undefined) return { game: local, changed: false };
  if (latest === null && local.status !== "idle") return { game: local, changed: false, reset: true };
  if (latest && (!isSameSudokuBoard(local, latest) || latest.status === "won")) return { game: latest, changed: false };
  const base = latest ? mergeSudokuElapsed(local, latest) : local;
  const game = move(base);
  return { game, changed: game !== base };
}
