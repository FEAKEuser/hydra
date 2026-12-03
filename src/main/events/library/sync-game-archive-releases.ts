import { syncGameArchiveReleases } from "@main/services/game-archive-sync";

import { registerEvent } from "../register-event";

registerEvent("syncGameArchiveReleases", () => syncGameArchiveReleases());
