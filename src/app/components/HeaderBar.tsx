import type { KeyboardEvent } from "react";
import type { Difficulty, GameType } from "../../shared";

const tabs = { minesweeper: "扫雷", sudoku: "数独" } as const;
const difficulties: Record<GameType, Record<Difficulty, string>> = {
  minesweeper: { easy: "初级 (9×9)", medium: "中级 (16×16)", hard: "高级 (16×30)" },
  sudoku: { easy: "简单", medium: "中等", hard: "困难" },
};

export function formatTime(seconds: number): string {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

type StatusTone = "neutral" | "danger" | "success";

type Props = {
  game: GameType;
  difficulty: Difficulty;
  status: string;
  statusTone?: StatusTone;
  elapsedSeconds: number;
  bestTime?: number;
  onGameChange: (game: GameType) => void;
  onDifficultyChange: (difficulty: Difficulty) => void;
  onRestart: () => void;
};

export function HeaderBar({
  game, difficulty, status, statusTone = "neutral", elapsedSeconds, bestTime, onGameChange, onDifficultyChange, onRestart,
}: Props) {
  function navigateTabs(event: KeyboardEvent<HTMLDivElement>) {
    let next: GameType;
    if (event.key === "Home") next = "minesweeper";
    else if (event.key === "End") next = "sudoku";
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      next = game === "minesweeper" ? "sudoku" : "minesweeper";
    } else return;
    event.preventDefault();
    event.currentTarget.querySelector<HTMLButtonElement>(`#tab-${next}`)?.focus();
    onGameChange(next);
  }

  return (
    <header className="header card">
      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="游戏" onKeyDown={navigateTabs}>
          {(Object.keys(tabs) as GameType[]).map((tab) => (
            <button
              key={tab} id={`tab-${tab}`} type="button" className="btn btn-ghost cursor-interaction"
              role="tab" aria-selected={game === tab} aria-controls={`panel-${tab}`}
              tabIndex={game === tab ? 0 : -1} data-testid={`tab-${tab}`}
              onClick={() => onGameChange(tab)}
            >{tabs[tab]}</button>
          ))}
        </div>
        <div className="game-options">
          <select
            className="form-select cursor-interaction" aria-label="难度" data-testid="difficulty"
            value={difficulty} onChange={(event) => onDifficultyChange(event.currentTarget.value as Difficulty)}
          >
            {Object.entries(difficulties[game]).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <button type="button" className="btn btn-primary cursor-interaction" data-testid="new-game" onClick={onRestart}>
            新开一局
          </button>
        </div>
      </div>
      <div className="game-status">
        <span role="status" data-testid="game-status" data-tone={statusTone}>{status}</span>
        <span className="status-metrics">
          <span className="timing" data-testid="timer">用时 {formatTime(elapsedSeconds)}</span>
          {bestTime !== undefined && <span className="timing">最佳 {formatTime(bestTime)}</span>}
        </span>
      </div>
    </header>
  );
}
