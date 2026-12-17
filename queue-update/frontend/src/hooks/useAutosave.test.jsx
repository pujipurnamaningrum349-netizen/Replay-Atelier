import { renderHook, act } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAutosave } from "./useAutosave";

const setup = (put) => renderHook(
  ({ value, dirty }) => useAutosave(value, dirty, () => put(value), 120),
  { initialProps: { value: 0, dirty: false } }
);
const pass = () => act(async () => { await vi.advanceTimersByTimeAsync(150); });
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("skips hydration, coalesces edits and cancels discarded changes", async () => {
  const put = vi.fn();
  const h = setup(put);
  await pass();
  expect(put).not.toHaveBeenCalled();
  h.rerender({ value: 1, dirty: true });
  h.rerender({ value: 2, dirty: true });
  await pass();
  expect(put.mock.calls).toEqual([[2]]);
  h.rerender({ value: 3, dirty: true });
  h.rerender({ value: 2, dirty: false });
  await pass();
  expect(put).toHaveBeenCalledTimes(1);
});
it("serializes updates and flushes the last edit on navigation", async () => {
  let release;
  const put = vi.fn().mockImplementationOnce(() => new Promise(done => { release = done; }));
  const h = setup(put);
  h.rerender({ value: 1, dirty: true });
  await pass();
  h.rerender({ value: 2, dirty: true });
  await pass();
  expect(put).toHaveBeenCalledTimes(1);
  h.rerender({ value: 3, dirty: true });
  h.unmount();
  release();
  await pass();
  expect(put.mock.calls).toEqual([[1], [3]]);
});
it("does not loop after an error and permits manual retry", async () => {
  const put = vi.fn(async () => ({ ok: false }));
  const h = setup(put);
  h.rerender({ value: 7, dirty: true });
  await pass();
  h.rerender({ value: 7, dirty: true });
  await pass();
  expect(put).toHaveBeenCalledTimes(1);
  await act(async () => { await h.result.current(); });
  await pass();
  expect(put).toHaveBeenCalledTimes(2);
});

