import { describe, expect, it } from "vitest";

import { findLocalDemoPlayer, playerDisplayName, playerIdentityKey, playerIdentitySuffix } from "./playerIdentity.js";

describe("player identity", () => {
  it("keeps identical display names distinct by SteamID", () => {
    const first = { name: "same", steam_id64: "76561198000000001" };
    const second = { name: "same", steam_id64: "76561198000000002" };

    expect(playerDisplayName(first)).toBe("same");
    expect(playerDisplayName(second)).toBe("same");
    expect(playerIdentityKey(first)).toBe("steamid:76561198000000001");
    expect(playerIdentityKey(second)).toBe("steamid:76561198000000002");
    expect(playerIdentitySuffix(first)).toBe("00000001");
    expect(playerIdentitySuffix(second)).toBe("00000002");
  });

  it("matches the local account by ID when names differ across platforms", () => {
    const steamId = "76561198000000002";
    const duplicate = { name: "same", steam_id64: "76561198000000001", account_id: "39734274" };
    const self = { name: "same", steam_id64: steamId };
    expect(findLocalDemoPlayer([duplicate, self], steamId)).toBe(self);
    const perfectWorld = { name: "different name", account_id: "39734274" };
    expect(findLocalDemoPlayer([duplicate, perfectWorld], steamId)).toBe(perfectWorld);
    expect(findLocalDemoPlayer([duplicate, { name: "same" }], steamId)).toBeNull();
  });
});
