import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Difficulty, GameType } from "../../shared";

const tabs = { minesweeper: "扫雷", sudoku: "数独" } as const;
const difficulties: Record<GameType, Record<Difficulty, string>> = {
  minesweeper: { easy: "初级 (9×9)", medium: "中级 (16×16)", hard: "高级 (16×30)" },
  sudoku: { easy: "简单", medium: "中等", hard: "困难" },
};

type RuleGuide = {
  title: string;
  sections: ReadonlyArray<{ heading: string; items: readonly string[] }>;
};

const rules: Record<GameType, RuleGuide> = {
  minesweeper: {
    title: "扫雷怎么玩",
    sections: [
      {
        heading: "游戏目标",
        items: [
          "把所有没埋雷的安全格子都翻开就赢了，点到雷就输了。",
          "第一下随便点都安全，放心开局。",
        ],
      },
      {
        heading: "数字是什么意思",
        items: [
          "每个数字代表：以它为中心的 3×3 九宫格（周围 8 格）里一共有几颗雷。比如看到 1，说明紧挨着它的 8 格里只有 1 颗雷。",
          "翻开是空白说明周围一圈都没雷，系统会自动连片展开安全区。",
        ],
      },
      {
        heading: "怎么操作",
        items: [
          "左键翻开格子；右键（或 Shift / Alt + 左键）插红旗标记地雷、防止误点，再按一次取消。",
          "快速排雷：当一个数字周围插好的红旗数等于这个数字时，直接左键点它，就能自动翻开其余安全邻格。",
        ],
      },
    ],
  },
  sudoku: {
    title: "数独怎么玩",
    sections: [
      {
        heading: "游戏目标",
        items: [
          "棋盘共 9 行 × 9 列，粗线分成 9 个 3×3「小九宫格」。",
          "把全部空格填满 1–9 且没有任何重复冲突就赢了（每题唯一解）。",
        ],
      },
      {
        heading: "三条不重复规则",
        items: [
          "每一横行：1–9 每个数字只能出现一次。",
          "每一竖列：1–9 每个数字只能出现一次。",
          "每个 3×3 粗线小九宫格：1–9 也只能各出现一次。",
          "加粗黑字是题目固定数字不可修改；填重时会实时标红提醒。",
        ],
      },
      {
        heading: "怎么操作",
        items: [
          "选中空格后点底部 1–9 或按键盘数字键填数；按 Backspace / Delete / 0 或橡皮擦清除。",
          "不确定填几时，点铅笔图标（或按 N）开启笔记记候选数；填定数字后同行/列/宫多余笔记会自动清掉。",
          "支持方向键移动，Ctrl/Cmd+Z 撤销，Ctrl/Cmd+Shift+Z 重做。",
        ],
      },
    ],
  },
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
  const [rulesPinned, setRulesPinned] = useState(false);
  const rulesRef = useRef<HTMLDivElement>(null);
  const guide = rules[game];

  useEffect(() => {
    setRulesPinned(false);
  }, [game]);

  useEffect(() => {
    if (!rulesPinned) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !rulesRef.current?.contains(event.target)) {
        setRulesPinned(false);
      }
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setRulesPinned(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [rulesPinned]);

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
          <span className="rules-anchor" ref={rulesRef} data-open={rulesPinned || undefined}>
            <button
              type="button" className="rules-trigger cursor-interaction" data-testid="rules-trigger"
              aria-label={guide.title} aria-expanded={rulesPinned} aria-controls="game-rules-popover"
              onClick={() => setRulesPinned((open) => !open)}
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="10" cy="10" r="7.5" />
                <path d="M7.9 7.8a2.2 2.2 0 1 1 3.3 1.9c-.8.4-1.2.9-1.2 1.8" />
                <circle cx="10" cy="14.2" r="0.7" fill="currentColor" stroke="none" />
              </svg>
            </button>
            <div className="rules-popover" id="game-rules-popover" role="tooltip" data-testid="rules-popover">
              <div className="rules-title">{guide.title}</div>
              {guide.sections.map((section) => (
                <div className="rules-section" key={section.heading}>
                  <div className="rules-heading">{section.heading}</div>
                  <ul className="rules-list">
                    {section.items.map((item) => <li key={item}>{item}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          </span>
        </span>
      </div>
    </header>
  );
}
