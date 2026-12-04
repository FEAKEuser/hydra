import type { PanSouSearchResult } from "@types";

import { searchPanSou } from "@main/services/pansou";

import { registerEvent } from "../register-event";

const searchPansou = async (
  _event: Electron.IpcMainInvokeEvent,
  query: string
): Promise<PanSouSearchResult> => searchPanSou(query);

registerEvent("searchPansou", searchPansou);
