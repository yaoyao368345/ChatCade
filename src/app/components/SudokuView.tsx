import { useEffect, useRef, useState } from "react";
import { redoSudoku, setCellValue, toggleCellNote, undoSudoku, type SudokuState } from "../../engines/sudoku";
import { formatTime } from "./HeaderBar";

const SIZE = 9;
const digits = Array.from({ length: SIZE }, (_, index) => index + 1);
const directions: Record<string, readonly [number, number]> = {
  ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
};
const clamp = (position: number) => Math.max(0, Math.min(SIZE - 1, position));
const box = (row: number, col: number) => Math.floor(row / 3) * 3 + Math.floor(col / 3);

function ToolIcon({ kind }: { kind: "notes" | "erase" | "undo" | "redo" }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      {kind === "notes" && (
        <>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
        </>
      )}
      {kind === "erase" && (
        <>
          <path d="m7 21-4.3-4.3a2.4 2.4 0 0 1 0-3.4l9.6-9.6a2.4 2.4 0 0 1 3.4 0l5.6 5.6a2.4 2.4 0 0 1 0 3.4L13 21" />
          <path d="M22 21H7" />
          <path d="m5 11 9 9" />
        </>
      )}
      {kind === "undo" && (
        <>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11" />
        </>
      )}
      {kind === "redo" && (
        <>
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13" />
        </>
      )}
    </svg>
  );
}

type Props = {
  game: SudokuState;
  conflicts: ReadonlySet<number>;
  newRecord: boolean;
  saveError?: string | null;
  onRetryBest?: () => void;
  onMove: (move: (game: SudokuState) => SudokuState) => void;
  onRestart: () => void;
};

export function SudokuView({ game, conflicts, newRecord, saveError, onRetryBest, onMove, onRestart }: Props) {
  const board = useRef<HTMLDivElement>(null);
  const [selectedIndex, setSelectedIndex] = useState(() => game.cells.findIndex((cell) => !cell.given));
  const [notesMode, setNotesMode] = useState(false);
  const selectedRow = Math.floor(selectedIndex / SIZE);
  const selectedCol = selectedIndex % SIZE;
  const selectedCell = game.cells[selectedIndex];
  const won = game.status === "won";
  const canErase = !won && selectedCell && !selectedCell.given && (selectedCell.value !== 0 || selectedCell.notes.length > 0);
  const digitCounts = new Array<number>(SIZE + 1).fill(0);
  const digitConflicted = new Array<boolean>(SIZE + 1).fill(false);
  game.cells.forEach((cell, index) => {
    if (cell.value > 0) {
      digitCounts[cell.value] += 1;
      if (conflicts.has(index)) digitConflicted[cell.value] = true;
    }
  });

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || target instanceof HTMLSelectElement ||
          target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
          (target instanceof HTMLElement && target.isContentEditable)) return;

      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        if (won || event.altKey || (key !== "z" && key !== "y")) return;
        event.preventDefault();
        onMove(key === "y" || event.shiftKey ? redoSudoku : undoSudoku);
        return;
      }
      if (event.altKey) return;

      if (Object.hasOwn(directions, event.key)) {
        event.preventDefault();
        const [dr, dc] = directions[event.key];
        const next = clamp(selectedRow + dr) * SIZE + clamp(selectedCol + dc);
        setSelectedIndex(next);
        if (target instanceof Node && board.current?.contains(target)) {
          board.current.querySelector<HTMLButtonElement>(`[data-index="${next}"]`)?.focus({ preventScroll: true });
        }
      } else if (!won && key === "n") {
        event.preventDefault();
        if (!event.repeat) setNotesMode((mode) => !mode);
      } else if (!won && /^[1-9]$/.test(key)) {
        event.preventDefault();
        if (event.repeat) return;
        onMove((state) => (notesMode ? toggleCellNote : setCellValue)(state, selectedIndex, Number(key)));
      } else if (!won && (key === "backspace" || key === "delete" || key === "0")) {
        event.preventDefault();
        if (event.repeat) return;
        onMove((state) => setCellValue(state, selectedIndex, 0));
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [notesMode, onMove, selectedCol, selectedIndex, selectedRow, won]);

  return (
    <div className="sudoku-layout">
      <div className="sudoku-board" ref={board} role="group" aria-label="数独棋盘">
        {game.cells.map(({ value, given, notes }, index) => {
          const row = Math.floor(index / SIZE);
          const col = index % SIZE;
          const selected = selectedIndex === index;
          const related = row === selectedRow || col === selectedCol || box(row, col) === box(selectedRow, selectedCol);
          const match = value !== 0 && value === selectedCell?.value;
          const conflict = conflicts.has(index);
          const content = value || (notes.length ? `笔记 ${notes.join("、")}` : "空格");
          return (
            <button key={index} type="button" className="sudoku-cell cursor-interaction"
              data-testid={`sudoku-cell-${index}`} data-index={index} data-row={row} data-col={col}
              data-given={given} data-conflict={conflict} data-selected={selected} data-related={related} data-match={match}
              tabIndex={selected ? 0 : -1} aria-pressed={selected}
              aria-label={`第 ${row + 1} 行第 ${col + 1} 列，${content}${given ? "，题目格" : ""}${conflict ? "，冲突" : ""}`}
              onFocus={() => setSelectedIndex(index)} onClick={() => setSelectedIndex(index)}
            >
              {value || (notes.length > 0 && (
                <span className="sudoku-notes" aria-hidden="true">
                  {digits.map((digit) => (
                    <span key={digit} data-match={notes.includes(digit) && selectedCell?.value === digit ? "true" : undefined}>
                      {notes.includes(digit) ? digit : null}
                    </span>
                  ))}
                </span>
              ))}
            </button>
          );
        })}
      </div>
      <div className="sudoku-tools" role="group" aria-label="数独操作">
        <button type="button" className="btn sudoku-tool-btn cursor-interaction" data-testid="sudoku-notes-toggle"
          aria-label={notesMode ? "笔记：开 (N)" : "笔记：关 (N)"}
          data-tooltip={notesMode ? "笔记：开 (N)" : "笔记：关 (N)"}
          aria-pressed={notesMode} disabled={won} onClick={() => setNotesMode(!notesMode)}
        >
          <ToolIcon kind="notes" />
          {notesMode && <span className="tool-active-dot" aria-hidden="true" />}
        </button>
        <button type="button" className="btn sudoku-tool-btn cursor-interaction" data-testid="sudoku-erase"
          aria-label="擦除 (Backspace)" data-tooltip="擦除 (Backspace)"
          disabled={!canErase} onClick={() => onMove((state) => setCellValue(state, selectedIndex, 0))}
        ><ToolIcon kind="erase" /></button>
        <button type="button" className="btn sudoku-tool-btn cursor-interaction" data-testid="sudoku-undo"
          aria-label="撤销 (Ctrl/Cmd+Z)" data-tooltip="撤销 (Ctrl/Cmd+Z)"
          disabled={won || game.undoStack.length === 0} onClick={() => onMove(undoSudoku)}
        ><ToolIcon kind="undo" /></button>
        <button type="button" className="btn sudoku-tool-btn cursor-interaction" data-testid="sudoku-redo"
          aria-label="重做 (Ctrl/Cmd+Shift+Z)" data-tooltip="重做 (Ctrl/Cmd+Shift+Z)"
          disabled={won || game.redoStack.length === 0} onClick={() => onMove(redoSudoku)}
        ><ToolIcon kind="redo" /></button>
      </div>
      <div className="sudoku-pad" role="group" aria-label="数字键盘" data-notes={notesMode}>
        {digits.map((digit) => {
          const completed = digitCounts[digit] >= SIZE && !digitConflicted[digit];
          return (
            <button key={digit} type="button" className="btn sudoku-key cursor-interaction"
              data-testid={`sudoku-pad-${digit}`} data-completed={completed || undefined} disabled={won}
              onClick={() => onMove((state) => (notesMode ? toggleCellNote : setCellValue)(state, selectedIndex, digit))}
            >{digit}</button>
          );
        })}
      </div>
      {saveError && (
        <div className="game-notice loss-notice">
          <span role="alert">{saveError}</span>
          {onRetryBest && (
            <button type="button" className="btn btn-ghost cursor-interaction" onClick={onRetryBest}>重试保存纪录</button>
          )}
        </div>
      )}
      {won && (
        <div className="game-notice win-notice">
          <span role="status">解题成功！用时 {formatTime(game.elapsedSeconds)}{newRecord && " · 新纪录"}</span>
          <button type="button" className="btn btn-primary cursor-interaction" onClick={onRestart}>再来一局</button>
        </div>
      )}
    </div>
  );
}
