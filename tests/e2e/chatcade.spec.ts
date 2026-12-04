import { expect, test as base, type Locator, type Page } from "@playwright/test";

const previewOrigin = "http://127.0.0.1:4173";
const test = base.extend<{ runtimeChecks: void }>({
  runtimeChecks: [async ({ page }, use) => {
    const externalRequests: string[] = [];
    const pageErrors: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin !== previewOrigin && url.protocol !== "data:" && url.protocol !== "blob:") {
        externalRequests.push(url.href);
      }
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await use();

    expect.soft(externalRequests, "外部资源请求").toEqual([]);
    expect.soft(pageErrors, "页面未捕获异常").toEqual([]);
  }, { auto: true }],
});

function mineCells(page: Page) {
  return page.getByTestId("minesweeper-board").locator(".mine-cell");
}

function sudokuCells(page: Page) {
  return page.getByRole("group", { name: "数独棋盘" }).locator(".sudoku-cell");
}

function cellsInState(cells: Locator, state: string) {
  return cells.and(cells.page().locator(`[data-state="${state}"]`));
}

function coordinates(cells: Locator) {
  return cells.evaluateAll((elements) => elements.map((cell) => [cell.getAttribute("data-row"), cell.getAttribute("data-col")]));
}

test("AC-06：扫雷首击、标旗保护、刷新恢复和新局", async ({ page }) => {
  // 固定首局种子，避免随机首击直接获胜而锁住棋盘。
  await page.addInitScript(() => { Math.random = () => 0.25; });
  await page.goto("/app.html");

  const cells = mineCells(page);
  const hidden = cellsInState(cells, "hidden");
  const revealed = cellsInState(cells, "revealed");
  const flagged = cellsInState(cells, "flagged");
  const status = page.getByTestId("game-status");
  await expect(page.getByTestId("tab-minesweeper")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("difficulty")).toHaveValue("easy");
  await expect(cells).toHaveCount(81);
  await expect(hidden).toHaveCount(81);
  await expect(status).toHaveText("剩余雷数 10");

  const center = cells.and(page.locator('[data-row="4"][data-col="4"]'));
  await center.click();
  await expect(center).toHaveAttribute("data-state", "revealed");
  await expect(cellsInState(cells, "exploded")).toHaveCount(0);
  await expect(status).toHaveText("剩余雷数 10");
  await expect(revealed.first()).toBeVisible();

  const [[row, col]] = await coordinates(hidden.first());
  const target = cells.and(page.locator(`[data-row="${row}"][data-col="${col}"]`));
  const initialRevealedCount = await revealed.count();
  await target.click({ button: "right" });
  await expect(target).toHaveAttribute("data-state", "flagged");
  await expect(status).toHaveText("剩余雷数 9");
  await target.click();
  await expect(target).toHaveAttribute("data-state", "flagged");
  await expect(revealed).toHaveCount(initialRevealedCount);
  await expect(status).toHaveText("剩余雷数 9");
  await target.click({ button: "right" });
  await expect(target).toHaveAttribute("data-state", "hidden");
  await expect(status).toHaveText("剩余雷数 10");

  await target.click({ modifiers: ["Shift"] });
  await expect(target).toHaveAttribute("data-state", "flagged");
  await expect(status).toHaveText("剩余雷数 9");
  await target.click({ modifiers: ["Shift"] });
  await expect(target).toHaveAttribute("data-state", "hidden");
  await expect(status).toHaveText("剩余雷数 10");

  const flagMode = page.getByRole("button", { name: "标旗", exact: true });
  const revealMode = page.getByRole("button", { name: "挖开", exact: true });
  await flagMode.click();
  await expect(flagMode).toHaveAttribute("aria-pressed", "true");
  await target.click();
  await expect(target).toHaveAttribute("data-state", "flagged");
  await expect(status).toHaveText("剩余雷数 9");
  await revealMode.click();
  await expect(revealMode).toHaveAttribute("aria-pressed", "true");
  await target.click();
  await expect(target).toHaveAttribute("data-state", "flagged");
  await expect(revealed).toHaveCount(initialRevealedCount);
  await expect(status).toHaveText("剩余雷数 9");

  const safeHidden = cells.and(page.locator('[data-row="4"][data-col="0"]'));
  await expect(safeHidden).toHaveAttribute("data-state", "hidden");
  await safeHidden.click();
  await expect(safeHidden).toHaveAttribute("data-state", "revealed");
  await expect(cellsInState(cells, "exploded")).toHaveCount(0);
  await expect(revealed).toHaveCount(initialRevealedCount + 1);
  await expect(status).toHaveText("剩余雷数 9");

  const revealedBeforeReload = await coordinates(revealed);
  const flaggedBeforeReload = await coordinates(flagged);
  const statusBeforeReload = await status.innerText();
  await page.reload();
  await expect(revealed).toHaveCount(revealedBeforeReload.length);
  await expect.poll(() => coordinates(revealed)).toEqual(revealedBeforeReload);
  await expect.poll(() => coordinates(flagged)).toEqual(flaggedBeforeReload);
  await expect(status).toHaveText(statusBeforeReload);

  await page.getByTestId("new-game").click();
  await expect(cells).toHaveCount(81);
  await expect(hidden).toHaveCount(81);
  await expect(status).toHaveText("剩余雷数 10");
});

test("AC-07：数独填数、笔记、冲突、撤销重做和刷新恢复", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/app.html");
  const tab = page.getByTestId("tab-sudoku");
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");

  const cells = sudokuCells(page);
  const givens = cells.and(page.locator('[data-given="true"]'));
  const editable = cells.and(page.locator('[data-given="false"]'));
  await expect(cells).toHaveCount(81);
  await expect(givens.first()).toBeVisible();
  await expect(editable.first()).toBeVisible();

  const given = givens.first();
  const givenDigit = await given.innerText();
  const otherDigit = givenDigit === "1" ? "2" : "1";
  await given.click();
  await expect(given).toHaveAttribute("data-selected", "true");
  await page.getByTestId(`sudoku-pad-${otherDigit}`).click();
  await expect(given).toHaveText(givenDigit);
  await expect(page.getByTestId("sudoku-erase")).toBeDisabled();
  await page.keyboard.press("Backspace");
  await expect(given).toHaveText(givenDigit);

  const board = await cells.evaluateAll((elements) => elements.map((cell) => ({
    index: Number(cell.getAttribute("data-index")),
    row: Number(cell.getAttribute("data-row")),
    col: Number(cell.getAttribute("data-col")),
    given: cell.getAttribute("data-given") === "true",
    value: Number(cell.textContent?.trim()),
  })));
  const blanks = board.filter((cell) => !cell.given);
  const input = blanks.find((cell) => blanks.some((peer) => peer.row === cell.row && peer.index !== cell.index));
  const note = blanks.find((cell) => cell.row === input?.row && cell.index !== input.index);
  if (!input || !note) throw new Error("数独需要同行的两个可编辑格");

  const box = (row: number, col: number) => Math.floor(row / 3) * 3 + Math.floor(col / 3);
  const usedDigits = new Set(board.filter((cell) => cell.given && (
    cell.row === input.row || cell.col === input.col || box(cell.row, cell.col) === box(input.row, input.col)
  )).map((cell) => cell.value));
  const digit = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((candidate) => !usedDigits.has(candidate));
  if (digit === undefined) throw new Error("可编辑格没有不冲突的候选数");

  const retainedDigit = digit === 1 ? 2 : 1;
  const bothNotes = [digit, retainedDigit].sort((a, b) => a - b).map(String);
  const inputCell = page.getByTestId(`sudoku-cell-${input.index}`);
  const noteCell = page.getByTestId(`sudoku-cell-${note.index}`);
  const notes = noteCell.locator(".sudoku-notes > span").filter({ hasText: /\d/ });
  const notesToggle = page.getByTestId("sudoku-notes-toggle");
  const status = page.getByTestId("game-status");
  const undo = page.getByTestId("sudoku-undo");
  const redo = page.getByTestId("sudoku-redo");
  const pad = page.getByTestId(`sudoku-pad-${digit}`);

  await noteCell.click();
  await page.keyboard.press("n");
  await expect(notesToggle).toHaveAttribute("aria-pressed", "true");
  await expect(notesToggle).toHaveCSS("color", "rgb(18, 72, 173)");
  const layoutMetrics = await page.evaluate(() => {
    const boardBox = document.querySelector(".sudoku-board")!.getBoundingClientRect();
    const padBoxes = [...document.querySelectorAll(".sudoku-pad .btn")].map((el) => el.getBoundingClientRect());
    const toolBoxes = [...document.querySelectorAll(".sudoku-tools .btn")].map((el) => el.getBoundingClientRect());
    return {
      minPadWidth: Math.min(...padBoxes.map((b) => b.width)),
      padRightGap: Math.abs(boardBox.right - padBoxes.at(-1)!.right),
      toolRightGap: Math.abs(boardBox.right - toolBoxes.at(-1)!.right),
    };
  });
  expect(layoutMetrics.minPadWidth).toBeGreaterThanOrEqual(24);
  expect(layoutMetrics.padRightGap).toBeLessThanOrEqual(2);
  expect(layoutMetrics.toolRightGap).toBeLessThanOrEqual(2);
  await pad.click();
  await page.getByTestId(`sudoku-pad-${retainedDigit}`).click();
  await expect(notes).toHaveText(bothNotes);

  await notesToggle.click();
  await expect(notesToggle).toHaveAttribute("aria-pressed", "false");
  await inputCell.click();
  await pad.click();
  await expect(inputCell).toHaveText(String(digit));
  await expect(notes).toHaveText([String(retainedDigit)]);
  await expect(status).toHaveText("无冲突");

  await expect(inputCell).toHaveCSS("color", "rgb(18, 72, 173)");

  async function expectConflict() {
    await expect(status).toHaveText(/^冲突 \d+ 格$/);
    for (const cell of [inputCell, noteCell]) {
      await expect(cell).toHaveAttribute("data-conflict", "true");
      await expect(cell).toHaveCSS("color", "rgb(139, 16, 41)");
      await expect(cell).toHaveCSS("background-color", "rgb(255, 212, 217)");
    }
  }

  async function expectNoConflict() {
    await expect(cells.and(page.locator('[data-conflict="true"]'))).toHaveCount(0);
    await expect(status).toHaveText("无冲突");
  }

  await noteCell.click();
  await pad.click();
  await expectConflict();
  await undo.click();
  await expectNoConflict();
  await redo.click();
  await expectConflict();
  await undo.click();
  await expectNoConflict();
  await expect(notes).toHaveText([String(retainedDigit)]);
  await expect(undo).toBeEnabled();
  await expect(redo).toBeEnabled();

  await page.reload();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(inputCell).toHaveText(String(digit));
  await expect(notes).toHaveText([String(retainedDigit)]);
  await expectNoConflict();
  await expect(undo).toBeEnabled();
  await expect(redo).toBeEnabled();

  await undo.click();
  await expect(inputCell).toBeEmpty();
  await expect(notes).toHaveText(bothNotes);
  await expectNoConflict();

  await redo.click();
  await expect(inputCell).toHaveText(String(digit));
  await expect(notes).toHaveText([String(retainedDigit)]);
  await expectNoConflict();

  await redo.click();
  await expect(noteCell).toHaveText(String(digit));
  await expectConflict();
});

async function expectNoPageOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => ({
    documentFits: document.documentElement.scrollWidth <= window.innerWidth,
    bodyFits: document.body.scrollWidth <= window.innerWidth,
  }))).toEqual({ documentFits: true, bodyFits: true });
}

for (const [width, height] of [[320, 700], [360, 700], [1280, 800]]) {
  test(`AC-08：${width}px 下棋盘不撑破页面`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/app.html");
    const difficulty = page.getByTestId("difficulty");
    await expect(difficulty).toHaveValue("easy");
    await expect(mineCells(page)).toHaveCount(81);
    await expectNoPageOverflow(page);

    await difficulty.selectOption("hard");
    await expect(difficulty).toHaveValue("hard");
    await expect(mineCells(page)).toHaveCount(16 * 30);
    await expectNoPageOverflow(page);
    if (width <= 360) {
      const scroll = page.locator(".board-scroll");
      await expect(scroll).toHaveCSS("overflow-x", /^(auto|scroll)$/);
      await expect.poll(() => scroll.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0);
      await scroll.scrollIntoViewIfNeeded();
      await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBe(0);
      const bounds = await scroll.boundingBox();
      if (!bounds) throw new Error("扫雷滚动容器不可见");
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.wheel(120, 0);
      await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
      await expectNoPageOverflow(page);
    }

    await page.getByTestId("tab-sudoku").click();
    await expect(sudokuCells(page)).toHaveCount(81);
    await expectNoPageOverflow(page);
  });
}
