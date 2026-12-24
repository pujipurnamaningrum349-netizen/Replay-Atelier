import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAutomaticUpdates } from "./useAutomaticUpdates";

const hour = 3600000;
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("respects the switch and defers overdue checks until idle", () => {
  const check = vi.fn();
  const run = (enabled, busy, status) => ({ check, enabled, busy, status });
  const { rerender } = renderHook(useAutomaticUpdates, { initialProps: run(false, false) });
  vi.advanceTimersByTime(hour);
  expect(check).not.toHaveBeenCalled();
  rerender(run(true, false));
  vi.advanceTimersByTime(0);
  expect(check).toHaveBeenCalledWith({ manual: false });
  rerender(run(true, false, "not-available"));
  vi.advanceTimersByTime(5 * hour);
  rerender(run(true, true, "not-available"));
  vi.advanceTimersByTime(2 * hour);
  expect(check).toHaveBeenCalledOnce();
  rerender(run(true, false, "not-available"));
  vi.advanceTimersByTime(0);
  expect(check).toHaveBeenCalledTimes(2);
});

it("retries a failed background check and leaves active updates alone", () => {
  const check = vi.fn();
  const { rerender } = renderHook(status => useAutomaticUpdates({ enabled: true, busy: false, status, check }),
    { initialProps: "error" });
  vi.advanceTimersByTime(hour / 2 - 1);
  expect(check).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(check).toHaveBeenCalledOnce();
  for (const status of ["checking", "available", "downloading", "downloaded"]) {
    rerender(status);
    vi.advanceTimersByTime(12 * hour);
    expect(check).toHaveBeenCalledOnce();
  }
});
