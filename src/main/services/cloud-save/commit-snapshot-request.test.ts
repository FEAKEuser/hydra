import assert from "node:assert/strict";
import { describe, it } from "node:test";

// @ts-ignore The Node ESM test runner requires the source extension.
import { buildCommitSnapshotRequest } from "./commit-snapshot-request.ts";

describe("Cloud Save commit request", () => {
  it("keeps the cloud request untouched outside local WebDAV mode", () => {
    assert.deepEqual(
      buildCommitSnapshotRequest("pending", "steam", "730", false),
      { pendingSnapshotId: "pending" }
    );
  });

  it("uses the API object id for local WebDAV receipts", () => {
    assert.deepEqual(
      buildCommitSnapshotRequest("pending", "launchbox", "123:slug", true),
      { pendingSnapshotId: "pending", shop: "launchbox", objectId: "123" }
    );
  });

  it("keeps ordinary ids unchanged", () => {
    assert.deepEqual(
      buildCommitSnapshotRequest("pending", "steam", "730", true),
      { pendingSnapshotId: "pending", shop: "steam", objectId: "730" }
    );
  });
});
