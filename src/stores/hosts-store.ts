import { create } from "zustand";
import type { SavedHost, RecentConnection, DuplicateOutcome } from "../types";

interface HostsState {
  hosts: SavedHost[];
  loading: boolean;
  error: string | null;
  recentConnections: RecentConnection[];

  loadHosts: () => Promise<void>;
  saveHost: (host: SavedHost) => Promise<void>;
  /** Resolves with the backend outcome — `credential_error` is set when the
   *  copy's secret didn't come across, so the caller can say so. */
  duplicateHost: (id: string) => Promise<DuplicateOutcome>;
  deleteHost: (id: string) => Promise<void>;
  reorderHosts: (newOrder: SavedHost[]) => Promise<void>;
  loadRecent: () => Promise<void>;
  recordConnection: (hostId: string) => Promise<void>;
}

export const useHostsStore = create<HostsState>((set, get) => ({
  hosts: [],
  loading: false,
  error: null,
  recentConnections: [],

  loadHosts: async () => {
    set({ loading: true, error: null });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const hosts = await invoke<SavedHost[]>("list_hosts");
      set({ hosts });
    } catch (err: unknown) {
      const msg =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: string }).message)
          : "Failed to load hosts";
      set({ error: msg });
    } finally {
      set({ loading: false });
    }
  },

  saveHost: async (host) => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("save_host", { host });
    const hosts = await invoke<SavedHost[]>("list_hosts");
    set({ hosts });
  },

  duplicateHost: async (id) => {
    const { invoke } = await import("@tauri-apps/api/core");
    const hosts = await invoke<SavedHost[]>("list_hosts");
    const orig = hosts.find((h) => h.id === id);
    if (!orig) throw new Error(`host not found: ${id}`);
    const now = new Date().toISOString();
    const duplicate: SavedHost = {
      ...orig,
      id: crypto.randomUUID(),
      label: `${orig.label || orig.host} (copy)`,
      created_at: now,
      updated_at: now,
      last_connected_at: null,
      connection_count: null,
    };
    // Backend duplicate (not plain save_host): it also copies the source's
    // keychain secret under the new id, so a password/passphrase host's copy can
    // actually authenticate. The frontend can't read the secret to copy it here.
    const outcome = await invoke<DuplicateOutcome>("duplicate_host", {
      host: duplicate,
      sourceId: id,
    });
    // The copy is written at this point, so a failed reload must not surface as
    // a failed duplicate: that reported "couldn't duplicate" over a row that
    // exists, dropped the credential_error, and left no card on screen — so the
    // user clicked Duplicate again and got a second row plus a second keychain
    // entry. Fall back to the copy we just built; it's what the backend wrote.
    try {
      const updated = await invoke<SavedHost[]>("list_hosts");
      set({ hosts: updated });
    } catch {
      set({ hosts: [...get().hosts, duplicate] });
    }
    return outcome;
  },

  deleteHost: async (id) => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("delete_host", { id });
    const hosts = await invoke<SavedHost[]>("list_hosts");
    set({ hosts });
  },

  // Optimistically apply a drag-and-drop reordering, then persist it. The UI
  // updates instantly (so the drag feels immediate) and the new order is sent
  // to the backend in the background. If the persist fails we roll back to the
  // previous order so the displayed state never diverges from what's stored.
  reorderHosts: async (newOrder) => {
    const previous = get().hosts;
    set({ hosts: newOrder });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("reorder_hosts", { orderedIds: newOrder.map((h) => h.id) });
    } catch (err) {
      set({ hosts: previous });
      throw err;
    }
  },

  loadRecent: async () => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const recentConnections = await invoke<RecentConnection[]>("list_recent_connections", {
        limit: 10,
      });
      set({ recentConnections });
    } catch {
      // Non-fatal — recent connections are best-effort
    }
  },

  recordConnection: async (hostId) => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("record_connection", { hostId });
      // Reload recent list after recording
      const recentConnections = await invoke<RecentConnection[]>("list_recent_connections", {
        limit: 10,
      });
      set({ recentConnections });
    } catch {
      // Non-fatal
    }
  },
}));

// E2E test hooks. Defined in bundled source (not in injected browser.execute
// callbacks) so the dynamic Tauri-API import resolves — a bare module specifier
// can't be resolved in code injected at runtime. No production code reads these.
if (typeof window !== "undefined") {
  const w = window as unknown as {
    __e2eDuplicateHost?: (id: string) => Promise<DuplicateOutcome>;
    __e2eBackupExport?: (password: string, path: string) => Promise<void>;
    __e2eBackupImport?: (password: string, path: string) => Promise<void>;
    __e2eFactoryReset?: () => Promise<void>;
    __e2eDataCounts?: () => Promise<{ hosts: number; groups: number; snippets: number }>;
    __e2eHostOrder?: () => Promise<string[]>;
  };
  w.__e2eDuplicateHost = (id) => useHostsStore.getState().duplicateHost(id);
  // Persisted host order (labels) — lets the reorder E2E spec confirm the async
  // backend write landed before relaunching to verify it survives a restart.
  w.__e2eHostOrder = async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const hosts = await invoke<SavedHost[]>("list_hosts");
    return hosts.map((h) => h.label);
  };
  w.__e2eBackupExport = async (password, path) => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("backup_export", { password, path });
  };
  w.__e2eBackupImport = async (password, path) => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("backup_import", { password, path });
  };
  w.__e2eFactoryReset = async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("factory_reset");
  };
  w.__e2eDataCounts = async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const [hosts, groups, snippets] = await Promise.all([
      invoke<unknown[]>("list_hosts"),
      invoke<unknown[]>("list_groups"),
      invoke<unknown[]>("list_snippets", { folderId: null }),
    ]);
    return { hosts: hosts.length, groups: groups.length, snippets: snippets.length };
  };
}
