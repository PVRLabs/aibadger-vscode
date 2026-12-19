import * as assert from "assert";
import {
  clearActiveAskFlowState,
  createActiveAskFlowState,
} from "./flowState";

suite("ActiveAskFlowState", () => {
  test("retains only the normalized request", () => {
    const request = {
      projectRoot: "/ws",
      scope: "pkg",
      request: "goal text",
      focus: "design" as const,
    };
    assert.deepStrictEqual(createActiveAskFlowState(request), { request });
  });

  test("clear drops the request including scope", () => {
    const state = createActiveAskFlowState({
      projectRoot: "/ws", scope: "pkg", request: "goal", focus: "design",
    });
    clearActiveAskFlowState(state);
    assert.deepStrictEqual(state.request, { projectRoot: "", request: "", focus: "design" });
  });
});
