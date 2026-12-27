/** @vitest-environment jsdom */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useLocaleStore } from "../../../i18n/localeStore.js";
import MatchCard, { MatchListRow } from "./MatchCard.jsx";

const demo = {
  id: 42,
  filename: "mirage.dem",
  map_name: "de_mirage",
  team_a_score: 13,
  team_b_score: 8,
  total_rounds: 21,
  duration_mins: 30,
  players: [],
  result: {},
};

function baseProps(onLoad) {
  return {
    demo,
    isSelected: false,
    onSelect: vi.fn(),
    onPlay: vi.fn(),
    onOpenFile: vi.fn(),
    onDelete: vi.fn(),
    onEditRemark: vi.fn(),
    onEditFolders: vi.fn(),
    onLoad,
  };
}

describe("Demo library card load shortcut", () => {
  beforeEach(() => {
    useLocaleStore.setState({ locale: "zh", effectiveLocale: "zh", hydrated: true, persistenceError: null });
  });

  it("loads the grid card directly from the note row", () => {
    const onLoad = vi.fn();
    render(<MatchCard {...baseProps(onLoad)} />);

    fireEvent.click(screen.getByRole("button", { name: "载入分析" }));
    expect(onLoad).toHaveBeenCalledWith(42);
  });

  it("opens the grid card in Demo Analysis through the same load path", () => {
    const onLoad = vi.fn();
    const { container } = render(<MatchCard {...baseProps(onLoad)} />);

    fireEvent.click(container.querySelector(".match-card"));
    expect(onLoad).toHaveBeenCalledWith(42);
  });

  it("provides the same shortcut in list mode", () => {
    const onLoad = vi.fn();
    render(<MatchListRow {...baseProps(onLoad)} />);

    fireEvent.click(screen.getByRole("button", { name: "载入分析" }));
    expect(onLoad).toHaveBeenCalledWith(42);
  });

  it.each([MatchCard, MatchListRow])("shows the code and matching clip", Component => {
    const props = baseProps(vi.fn());
    render(<Component {...props} demo={{ ...demo, library_pinned: 1, library_code: "YM-123",
      clip_matches: [{ round: 4, tags: ["四杀", "颗秒"] }] }} />);
    expect(screen.getByText("YM-123")).toBeTruthy();
    expect(screen.getByText("第 4 回合 · 四杀 颗秒")).toBeTruthy();
  });

  it.each([MatchCard, MatchListRow])("keeps editing actions separate from loading", Component => {
    const props = baseProps(vi.fn());
    render(<Component {...props} />);
    fireEvent.click(screen.getByRole("button", { name:"备注" }));
    fireEvent.click(screen.getByRole("button", { name:"收藏与整理" }));
    expect(props.onEditFolders).toHaveBeenCalledWith(demo);
    expect(props.onEditRemark).toHaveBeenCalledWith(demo);
    expect(props.onLoad).not.toHaveBeenCalled();
  });

  it("opens the list row in Demo Analysis through the same load path", () => {
    const onLoad = vi.fn();
    const { container } = render(<MatchListRow {...baseProps(onLoad)} />);

    fireEvent.click(container.querySelector(".match-list-row"));
    expect(onLoad).toHaveBeenCalledWith(42);
  });

  it("shows card-local feedback and blocks duplicate loads while opening", () => {
    const onLoad = vi.fn();
    const { container } = render(
      <MatchCard {...baseProps(onLoad)} isLoading loadDisabled />,
    );

    const card = container.querySelector(".match-card");
    expect(card.getAttribute("aria-busy")).toBe("true");
    expect(card.querySelector(".animate-spin")).toBeNull();
    expect(card.className).toContain("ring-1");
    fireEvent.click(card);
    expect(onLoad).not.toHaveBeenCalled();
  });

  it("shows complete player IDs in both grid and list views", () => {
    const longPlayerId = "CompletePlayerIdentifier_123456";
    const rosterDemo = {
      ...demo,
      players: [
        { name: longPlayerId, team_number: 2 },
        { name: "OpponentIdentifier_654321", team_number: 3 },
      ],
    };

    const grid = render(<MatchCard {...baseProps(vi.fn())} demo={rosterDemo} />);
    expect(screen.getByText(longPlayerId)).toBeTruthy();
    expect(grid.container.textContent).not.toContain(`${longPlayerId.slice(0, 8)}..`);
    grid.unmount();

    const list = render(<MatchListRow {...baseProps(vi.fn())} demo={rosterDemo} />);
    expect(screen.getByText(longPlayerId)).toBeTruthy();
    expect(list.container.textContent).not.toContain(`${longPlayerId.slice(0, 8)}..`);
  });

  it("quick stars into the default folder on click and manages folders + default rename on hover", async () => {
    vi.useFakeTimers();
    const onLoad = vi.fn();
    const onQuickFavorite = vi.fn().mockResolvedValue(undefined);
    const onToggleFolder = vi.fn().mockResolvedValue(undefined);
    const onCreateFolder = vi.fn().mockResolvedValue(undefined);
    const onRenameFolder = vi.fn().mockResolvedValue(undefined);
    const folders = [
      { id: 1, name: "默认收藏夹", is_default: 1, hidden: 0, total: 2 },
      { id: 2, name: "残局集锦", is_default: 0, hidden: 0, total: 1 },
    ];
    try {
      render(
        <MatchCard
          {...baseProps(onLoad)}
          demo={{ ...demo, folder_ids: [1] }}
          folders={folders}
          defaultFolderId={1}
          onQuickFavorite={onQuickFavorite}
          onToggleFolder={onToggleFolder}
          onCreateFolder={onCreateFolder}
          onRenameFolder={onRenameFolder}
        />
      );
      const star = screen.getByTestId("demo-quick-star-42");
      fireEvent.click(star);
      expect(onQuickFavorite).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }));
      expect(onLoad).not.toHaveBeenCalled();

      fireEvent.mouseEnter(star);
      await act(async () => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByRole("dialog", { name: "收藏夹" })).toBeTruthy();
      fireEvent.click(screen.getByRole("checkbox", { name: /残局集锦/ }));
      expect(onToggleFolder).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }), 2, true);

      fireEvent.click(screen.getByRole("button", { name: "重命名 默认收藏夹" }));
      const renameInput = screen.getByRole("textbox", { name: "收藏夹改名" });
      fireEvent.change(renameInput, { target: { value: "主力收藏" } });
      await act(async () => {
        fireEvent.submit(renameInput.closest("form"));
      });
      expect(onRenameFolder).toHaveBeenCalledWith(1, "主力收藏");

      const newInput = screen.getByRole("textbox", { name: "新建收藏夹名称" });
      fireEvent.change(newInput, { target: { value: "手枪局" } });
      await act(async () => {
        fireEvent.submit(newInput.closest("form"));
      });
      expect(onCreateFolder).toHaveBeenCalledWith(expect.objectContaining({ id: 42 }), "手枪局");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps account edit target compact and places match date pencil after the timestamp aligned to the row", () => {
    const onEditOwner = vi.fn();
    const onEditMatchDate = vi.fn();
    const { container } = render(
      <MatchCard
        {...baseProps(vi.fn())}
        demo={{
          ...demo,
          match_date: "2026-12-18T04:33:00Z",
          players: [{ name: "SUNRISE", steam_id: "76561198000000001", team_number: 2 }],
        }}
        accounts={[{ name: "SUNRISE", steam_id: "76561198000000001" }]}
        onEditOwner={onEditOwner}
        onEditMatchDate={onEditMatchDate}
      />
    );
    const ownerBtn = screen.getByRole("button", { name: "设置 Demo 归属" });
    expect(ownerBtn.className).toContain("w-fit");
    expect(ownerBtn.className).toContain("self-start");
    const dateRow = container.querySelector(".match-card__date");
    expect(dateRow.className).toContain("items-center");
    expect(dateRow.className).toContain("self-start");
    const timeEl = dateRow.querySelector("time");
    const dateBtn = screen.getByRole("button", { name: "编辑比赛时间" });
    expect(timeEl.compareDocumentPosition(dateBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
