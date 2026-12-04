import { useState, type CSSProperties } from "react";
import { chordCell, revealCell, toggleFlag, type MinesweeperState } from "../../engines/minesweeper";
import { formatTime } from "./HeaderBar";

type Move = typeof revealCell;
type Props = {
  game: MinesweeperState;
  newRecord: boolean;
  onMove: (move: Move, row: number, col: number) => void;
  onRestart: () => void;
};

function CellIcon({ kind }: { kind: "flag" | "mine" | "wrong-flag" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      {kind === "mine" ? (
        <>
          <path d="M10 2v16M2 10h16M4.5 4.5l11 11m0-11-11 11" />
          <circle cx="10" cy="10" r="4.6" fill="currentColor" />
        </>
      ) : (
        <>
          <path d="M5 17h9M7 17V3m0 0 9 2.8L7 9Z" fill="currentColor" strokeLinejoin="round" />
          {kind === "wrong-flag" && <path d="m10 10 7 7m0-7-7 7" strokeWidth="2" />}
        </>
      )}
    </svg>
  );
}

export function MinesweeperView({ game, newRecord, onMove, onRestart }: Props) {
  const [flagMode, setFlagMode] = useState(false);
  const finished = game.status === "won" || game.status === "lost";

  return (
    <>
      <div className="board-controls">
        <div className="segmented" role="group" aria-label="扫雷操作模式">
          <button type="button" className="btn btn-ghost cursor-interaction" aria-pressed={!flagMode} onClick={() => setFlagMode(false)}>挖开</button>
          <button type="button" className="btn btn-ghost cursor-interaction" aria-pressed={flagMode} onClick={() => setFlagMode(true)}>标旗</button>
        </div>
        <span className="text-muted text-small">右键或 Shift / Alt + 点击标旗</span>
      </div>
      {game.status === "won" && (
        <div className="game-notice win-notice">
          <span role="status">恭喜，你赢了！用时 {formatTime(game.elapsedSeconds)}{newRecord && " · 新纪录"}</span>
          <button type="button" className="btn btn-primary cursor-interaction" onClick={onRestart}>再来一局</button>
        </div>
      )}
      {game.status === "lost" && (
        <div className="game-notice loss-notice">
          <span role="status">踩到地雷了！</span>
          <button type="button" className="btn cursor-interaction" onClick={onRestart}>再来一局</button>
        </div>
      )}
      <div className="board-scroll" data-testid="minesweeper-scroll" onContextMenu={(event) => event.preventDefault()}>
        <div className="mine-board" style={{ "--columns": game.cols } as CSSProperties} data-testid="minesweeper-board">
          {game.cells.map((cell) => {
            const { row, col, revealed, flagged, wrongFlag, exploded, isMine, adjacentMines } = cell;
            const state = exploded ? "exploded" : wrongFlag ? "wrong-flag" : flagged ? "flagged"
              : revealed && isMine ? "mine" : revealed ? "revealed" : "hidden";
            const label = {
              exploded: "踩中的地雷", "wrong-flag": "标错旗", flagged: "已标旗", mine: "地雷",
              revealed: adjacentMines ? `周围有 ${adjacentMines} 颗雷` : "空白", hidden: "未翻开",
            }[state];
            const disabled = finished || (revealed && adjacentMines === 0);
            const number = state === "revealed" && adjacentMines > 0 ? adjacentMines : undefined;
            return (
              <button
                type="button" key={`${row}-${col}`} className={`mine-cell${disabled ? "" : " cursor-interaction"}`}
                aria-label={`第 ${row + 1} 行第 ${col + 1} 列：${label}`}
                data-row={row} data-col={col} data-state={state} data-number={number} disabled={disabled}
                onClick={(event) => {
                  if (flagMode || event.shiftKey || event.altKey) {
                    if (revealed) return;
                    onMove(toggleFlag, row, col);
                    return;
                  }
                  onMove(revealed ? chordCell : revealCell, row, col);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  if (!disabled && !revealed) onMove(toggleFlag, row, col);
                }}
              >
                {state === "mine" || state === "exploded" ? <CellIcon kind="mine" />
                  : state === "flagged" || state === "wrong-flag" ? <CellIcon kind={wrongFlag ? "wrong-flag" : "flag"} />
                  : number}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
