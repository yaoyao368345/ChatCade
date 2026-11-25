export type GameType = "minesweeper" | "sudoku";
export type MinesweeperDifficulty = "easy" | "medium" | "hard";
export type SudokuDifficulty = "easy" | "medium" | "hard";
export type Difficulty = MinesweeperDifficulty | SudokuDifficulty;

export const MINESWEEPER_CONFIGS = {
  easy: { rows: 9, cols: 9, mines: 10 },
  medium: { rows: 16, cols: 16, mines: 40 },
  hard: { rows: 16, cols: 30, mines: 99 },
} as const satisfies Record<MinesweeperDifficulty, { rows: number; cols: number; mines: number }>;

export const SUDOKU_DIFFICULTIES = ["easy", "medium", "hard"] as const satisfies readonly SudokuDifficulty[];

export const DEFAULT_GAME: GameType = "minesweeper";
export const DEFAULT_DIFFICULTY: Difficulty = "easy";

export const UI_RESOURCE_URI = "ui://chatcade/app";
export const OPEN_TOOL_NAME = "chatcade.open";

export type OpenToolArgs = {
  game?: GameType;
  difficulty?: string;
};

export type OpenToolResult = {
  game?: GameType;
  difficulty?: Difficulty;
};
