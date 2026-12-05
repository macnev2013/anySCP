import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Search, Plus, ArrowLeft, FolderPlus, Import, Cloud } from "lucide-react";
import {
  DndContext,
  closestCenter,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  arrayMove,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { ImportSshConfigModal } from "./ImportSshConfigModal";
import { S3ConnectDialog } from "../s3/S3ConnectDialog";
import { useHostsStore } from "../../stores/hosts-store";
import { useGroupsStore } from "../../stores/groups-store";
import { useSessionStore } from "../../stores/session-store";
import { useUiStore } from "../../stores/ui-store";
import { useTabStore } from "../../stores/tab-store";
import { useSftpStore } from "../../stores/sftp-store";
import { useS3Store } from "../../stores/s3-store";
import type { SavedHost, HostGroup, RecentConnection, S3Connection } from "../../types";
import { HostCard } from "./HostCard";
import { GroupCard } from "./GroupCard";
import { S3Card } from "./S3Card";
import { SortableCard } from "./SortableCard";
import { GroupDeleteDialog } from "./GroupDeleteDialog";
import { GroupModal } from "./GroupModal";
import { ConnectionDialog } from "./ConnectionDialog";
import { RecentConnections } from "./RecentConnections";
import { toast } from "../../stores/toast-store";
import { duplicateS3Connection } from "../../lib/duplicate";

// Abort an in-flight SSH connection attempt on the Rust side. Best-effort:
// the attempt may already have settled, in which case the backend reports it
// found nothing and we simply move on.
async function cancelConnectAttempt(attemptId: string) {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("ssh_cancel_connect", { attemptId });
  } catch {
    /* attempt already finished — nothing to cancel */
  }
}

// ─── Component ───────────────────────────────────────────────────────────────

export function HostsDashboard() {
  const {
    hosts,
    loadHosts,
    recentConnections,
    loadRecent,
    duplicateHost,
    deleteHost,
    reorderHosts,
  } = useHostsStore();
  const { groups, loadGroups, createGroup, deleteGroup, reorderGroups } = useGroupsStore();
  const setEditingHostId = useUiStore((s) => s.setEditingHostId);

  const [query, setQuery] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);

  // Group modal state
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [s3DialogOpen, setS3DialogOpen] = useState(false);

  // Group delete dialog state
  const [deletingGroup, setDeletingGroup] = useState<{
    group: HostGroup;
    hostCount: number;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // S3 connections
  const s3Connections = useS3Store((s) => s.connections);
  const loadS3Connections = useS3Store((s) => s.loadConnections);
  const reorderS3Connections = useS3Store((s) => s.reorderConnections);

  const [editingS3Connection, setEditingS3Connection] = useState<S3Connection | null>(null);

  const handleS3Duplicate = async (conn: S3Connection) => {
    await duplicateS3Connection(conn);
    await loadS3Connections();
  };

  const handleS3Connect = async (conn: S3Connection) => {
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      setConnectingHost(null);
    };
    setConnectingHost({
      label: conn.label,
      error: null,
      retry: () => void handleS3Connect(conn),
      cancel,
    });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("s3_reconnect", { id: conn.id });
      if (cancelled) return;
      useS3Store.getState().openSession(conn.id, conn.label);
      if (conn.bucket) {
        useS3Store.getState().setCurrentBucket(conn.id, conn.bucket);
      }
      setConnectingHost(null);
      useTabStore.getState().addTab({ type: "s3", id: conn.id, label: conn.label });
    } catch (err) {
      if (cancelled) return;
      const msg =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: string }).message)
          : "S3 connection failed";
      setConnectingHost({
        label: conn.label,
        error: msg,
        retry: () => void handleS3Connect(conn),
        cancel: null,
      });
    }
  };

  const handleS3Delete = async (conn: S3Connection) => {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("s3_delete_connection", { id: conn.id });
      await loadS3Connections();
    } catch {
      /* best-effort */
    }
  };

  // Connection dialog state
  const [connectingHost, setConnectingHost] = useState<{
    label: string;
    error: string | null;
    retry: (() => void) | null;
    cancel: (() => void) | null;
  } | null>(null);

  // Load data on mount
  useEffect(() => {
    void loadHosts();
    void loadGroups();
    void loadRecent();
    void loadS3Connections();
  }, [loadHosts, loadGroups, loadRecent, loadS3Connections]);

  // ─── Derived data ─────────────────────────────────────────────────────────

  const hostCountByGroup = useMemo<Record<string, number>>(() => {
    const counts: Record<string, number> = {};
    for (const host of hosts) {
      if (host.group_id) {
        counts[host.group_id] = (counts[host.group_id] ?? 0) + 1;
      }
    }
    for (const conn of s3Connections) {
      if (conn.group_id) {
        counts[conn.group_id] = (counts[conn.group_id] ?? 0) + 1;
      }
    }
    return counts;
  }, [hosts, s3Connections]);

  const filteredHosts = useMemo<SavedHost[]>(() => {
    let result = hosts;

    // Group filter
    if (selectedGroupId !== null) {
      result = result.filter((h) => h.group_id === selectedGroupId);
    }

    // Search filter
    const q = query.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (h) =>
          h.host.toLowerCase().includes(q) ||
          h.label.toLowerCase().includes(q) ||
          h.username.toLowerCase().includes(q),
      );
    }

    return result;
  }, [hosts, selectedGroupId, query]);

  const filteredS3 = useMemo<S3Connection[]>(() => {
    let result = s3Connections;

    // Group filter
    if (selectedGroupId !== null) {
      result = result.filter((c) => c.group_id === selectedGroupId);
    }

    // Search filter
    const q = query.trim().toLowerCase();
    if (q) {
      result = result.filter(
        (c) =>
          c.label.toLowerCase().includes(q) ||
          c.provider.toLowerCase().includes(q) ||
          (c.bucket?.toLowerCase().includes(q) ?? false),
      );
    }

    return result;
  }, [s3Connections, selectedGroupId, query]);

  // ─── Connect handlers ──────────────────────────────────────────────────────

  // Connect directly using saved credentials from the vault.
  // If connection fails (e.g., no saved credential), the error shows in the terminal overlay.
  const connectToHost = useCallback(async (host: SavedHost) => {
    const label = host.label || `${host.username}@${host.host}`;
    const attemptId = crypto.randomUUID();
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      void cancelConnectAttempt(attemptId);
      setConnectingHost(null);
    };
    setConnectingHost({ label, error: null, retry: () => void connectToHost(host), cancel });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const addSession = useSessionStore.getState().addSession;
      const sessionId = await invoke<string>("connect_saved_host", { hostId: host.id, attemptId });
      if (cancelled) {
        void invoke("ssh_disconnect", { sessionId });
        return;
      }
      const hostLabel = host.label || `${host.username}@${host.host}`;
      addSession(sessionId, {
        host: host.host,
        port: host.port,
        username: host.username,
        label: host.label || undefined,
        auth_method: { type: "password", password: "" },
      });
      void useHostsStore.getState().recordConnection(host.id);
      setConnectingHost(null);
      useTabStore.getState().addTab({ type: "terminal", id: sessionId, label: hostLabel });
    } catch (err) {
      if (cancelled) return;
      const msg =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: string }).message)
          : "Connection failed. Check host, port, and credentials.";
      setConnectingHost({ label, error: msg, retry: () => void connectToHost(host), cancel: null });
    }
  }, []);

  const handleRecentConnect = useCallback(async (conn: RecentConnection) => {
    const label = conn.host_label || `${conn.username}@${conn.host}`;
    const attemptId = crypto.randomUUID();
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      void cancelConnectAttempt(attemptId);
      setConnectingHost(null);
    };
    setConnectingHost({ label, error: null, retry: () => void handleRecentConnect(conn), cancel });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const addSession = useSessionStore.getState().addSession;
      const sessionId = await invoke<string>("connect_saved_host", {
        hostId: conn.host_id,
        attemptId,
      });
      if (cancelled) {
        void invoke("ssh_disconnect", { sessionId });
        return;
      }
      const connLabel = conn.host_label || `${conn.username}@${conn.host}`;
      addSession(sessionId, {
        host: conn.host,
        port: conn.port,
        username: conn.username,
        label: conn.host_label || undefined,
        auth_method: { type: "password", password: "" },
      });
      void useHostsStore.getState().recordConnection(conn.host_id);
      setConnectingHost(null);
      useTabStore.getState().addTab({ type: "terminal", id: sessionId, label: connLabel });
    } catch (err) {
      if (cancelled) return;
      const msg =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: string }).message)
          : "Connection failed.";
      setConnectingHost({
        label,
        error: msg,
        retry: () => void handleRecentConnect(conn),
        cancel: null,
      });
    }
  }, []);

  // Explore: connect SSH + open a file browser + switch to Files page.
  // Prefers SFTP; transparently falls back to SCP on the same SSH connection
  // when the server has the SFTP subsystem disabled — the user never picks.
  // NOTE: We don't call addSession — the SSH connection lives in Rust's SshManager
  // but we don't need a terminal pane for file-only connections.
  const exploreHost = useCallback(async (host: SavedHost) => {
    const label = host.label || `${host.username}@${host.host}`;
    const attemptId = crypto.randomUUID();
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
      void cancelConnectAttempt(attemptId);
      setConnectingHost(null);
    };
    setConnectingHost({ label, error: null, retry: () => void exploreHost(host), cancel });
    try {
      const { invoke } = await import("@tauri-apps/api/core");

      const sessionId = await invoke<string>("connect_saved_host_no_pty", {
        hostId: host.id,
        attemptId,
      });
      if (cancelled) {
        // The handshake settled before the cancel landed — tear the bare
        // connection down, otherwise nothing ever references it again.
        void invoke("ssh_disconnect", { sessionId });
        return;
      }

      let explorerSessionId: string;
      let transport: "sftp" | "scp" = "sftp";
      try {
        explorerSessionId = await invoke<string>("sftp_open", { sessionId });
      } catch (sftpErr) {
        // SFTP subsystem unavailable — retry over SCP on the same connection.
        try {
          explorerSessionId = await invoke<string>("scp_open", { sessionId });
          transport = "scp";
        } catch {
          // Surface the original SFTP error if SCP also fails.
          throw sftpErr;
        }
      }

      if (cancelled) {
        // Cancel landed while the explorer channel was opening — drop the
        // explorer session and the connection beneath it; no tab was added.
        if (transport === "sftp") void invoke("sftp_close", { sftpSessionId: explorerSessionId });
        else void invoke("scp_close", { scpSessionId: explorerSessionId });
        void invoke("ssh_disconnect", { sessionId });
        return;
      }

      useSftpStore
        .getState()
        .openSession(
          explorerSessionId,
          sessionId,
          label,
          host.username,
          false,
          host.start_directory ?? undefined,
        );

      setConnectingHost(null);
      useTabStore.getState().addTab({ type: "sftp", id: explorerSessionId, label, transport });
    } catch (err) {
      if (cancelled) return;
      const msg =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: string }).message)
          : "Connection failed.";
      setConnectingHost({ label, error: msg, retry: () => void exploreHost(host), cancel: null });
    }
  }, []);

  // ─── Host action handlers ──────────────────────────────────────────────────

  const handleDeleteHost = useCallback(
    async (id: string) => {
      const host = hosts.find((h) => h.id === id);
      const label = host ? host.label || host.host : "host";
      try {
        await deleteHost(id);
        // deleteHost already reloads the hosts list in the store
      } catch {
        // `delete_host` returns NotFound once the row is already gone (a
        // "Delete Group & Hosts" cascade elsewhere in the session), and
        // propagates any other DB error. Unhandled, the dialog just closed and
        // the card stayed, with an unhandled rejection from the `void` call.
        toast.error(`Couldn't delete "${label}".`);
        // Reload so a card for an already-deleted row doesn't linger.
        // loadHosts reports its own failure through the store's error state.
        await loadHosts();
      }
    },
    [deleteHost, hosts, loadHosts],
  );

  const handleDuplicateHost = useCallback(
    // Delegate to the store, which builds the copy row AND calls the backend
    // `duplicate_host` command so the source's keychain secret is copied under
    // the new id. Inlining `saveHost` here (the old path) skipped that, so a
    // duplicated password/passphrase host couldn't authenticate.
    async (host: SavedHost) => {
      const label = host.label || host.host;
      try {
        const outcome = await duplicateHost(host.id);
        // The copy exists but its secret didn't come across — say so now, rather
        // than letting the first connect fail with "server rejected credentials",
        // which is indistinguishable from a wrong password.
        if (outcome.credential_error) {
          toast.error(
            `Duplicated "${label}", but its saved credential didn't copy — re-enter it on the copy.`,
          );
        }
      } catch {
        // The store throws when the source is gone or the backend write fails;
        // unhandled, the click just did nothing visible.
        toast.error(`Couldn't duplicate "${label}".`);
      }
    },
    [duplicateHost],
  );

  // ─── Drag-and-drop reordering ────────────────────────────────────────────────

  // The whole card is the drag surface, so a drag must only begin on a
  // deliberate gesture — otherwise every click-to-connect would be a drag.
  // Mouse: require a 5px move. Touch: require a 250ms press (with 5px slop) so a
  // tap connects and a scroll still scrolls. Keyboard: focus a card and use the
  // arrow keys (Space/Enter to pick up and drop) — accessible reordering.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = filteredHosts.findIndex((h) => h.id === active.id);
      const newIndex = filteredHosts.findIndex((h) => h.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      // Reorder within the currently visible subset, then splice that new order
      // back into the full host list — hosts hidden by a group/search filter keep
      // their positions. This keeps the persisted global order self-consistent
      // even when the user reorders inside a filtered view.
      const reorderedVisible = arrayMove(filteredHosts, oldIndex, newIndex);
      const visibleIds = new Set(filteredHosts.map((h) => h.id));
      let cursor = 0;
      const newFullOrder = hosts.map((h) =>
        visibleIds.has(h.id) ? reorderedVisible[cursor++] : h,
      );

      void reorderHosts(newFullOrder).catch(() => {
        toast.error("Couldn't save the new host order — reverted.");
      });
    },
    [filteredHosts, hosts, reorderHosts],
  );

  // Reorder the group cards themselves. This is a separate DnD layer from the
  // host reordering above (its own DndContext over the Groups grid), so the two
  // never interfere. `groups` is never filtered, so a plain arrayMove suffices.
  const handleGroupDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = groups.findIndex((g) => g.id === active.id);
      const newIndex = groups.findIndex((g) => g.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      const newOrder = arrayMove(groups, oldIndex, newIndex);
      void reorderGroups(newOrder).catch(() => {
        toast.error("Couldn't save the new group order — reverted.");
      });
    },
    [groups, reorderGroups],
  );

  // Reorder the S3 connection cards. Its own DndContext over the Cloud Storage
  // grid. Like the host handler, we reorder the visible subset then splice it
  // back into the full list so connections hidden by a group/search filter keep
  // their positions; the s3-store applies the optimistic update + rollback.
  const handleS3DragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;

      const oldIndex = filteredS3.findIndex((c) => c.id === active.id);
      const newIndex = filteredS3.findIndex((c) => c.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;

      const reorderedVisible = arrayMove(filteredS3, oldIndex, newIndex);
      const visibleIds = new Set(filteredS3.map((c) => c.id));
      let cursor = 0;
      const newFullOrder = s3Connections.map((c) =>
        visibleIds.has(c.id) ? reorderedVisible[cursor++] : c,
      );

      void reorderS3Connections(newFullOrder).catch(() => {
        toast.error("Couldn't save the new connection order — reverted.");
      });
    },
    [filteredS3, s3Connections, reorderS3Connections],
  );

  // ─── Group handlers ────────────────────────────────────────────────────────

  const handleGroupSelect = (groupId: string) => {
    setSelectedGroupId((prev) => (prev === groupId ? null : groupId));
  };

  const handleGroupDeleteRequest = useCallback(
    (groupId: string) => {
      const group = groups.find((g) => g.id === groupId);
      if (!group) return;
      const hostCount = hostCountByGroup[groupId] ?? 0;
      setDeletingGroup({ group, hostCount });
    },
    [groups, hostCountByGroup],
  );

  const handleGroupDeleteConfirm = useCallback(
    async (deleteHosts: boolean) => {
      if (!deletingGroup) return;
      const { group } = deletingGroup;

      try {
        if (deleteHosts) {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("delete_group_with_hosts", { id: group.id });
          // Reload both hosts and groups
          await Promise.all([loadHosts(), loadGroups()]);
        } else {
          await deleteGroup(group.id);
          // deleteGroup reloads groups; reload hosts too since their group_id may change
          await loadHosts();
        }
        // Only on success: if the deleted group was selected, clear the filter.
        // Clearing it in `finally` reset the sidebar to all hosts even when the
        // delete had failed and the group was still there.
        if (selectedGroupId === group.id) {
          setSelectedGroupId(null);
        }
      } catch {
        // Without this the dialog just closed: no reload, nothing shown, and an
        // unhandled rejection from the `void handleGroupDeleteConfirm(...)` call.
        toast.error(`Couldn't delete "${group.name}".`);
      } finally {
        setDeletingGroup(null);
      }
    },
    [deletingGroup, deleteGroup, loadHosts, loadGroups, selectedGroupId],
  );

  const handleCreateGroup = async (data: { name: string; color: string; icon: string }) => {
    const now = new Date().toISOString();
    await createGroup({
      id: crypto.randomUUID(),
      name: data.name,
      color: data.color,
      icon: data.icon,
      sort_order: groups.length,
      default_username: null,
      created_at: now,
      updated_at: now,
    });
    setGroupModalOpen(false);
  };

  // ─── Active group label (breadcrumb) ──────────────────────────────────────

  const activeGroup = selectedGroupId ? groups.find((g) => g.id === selectedGroupId) : null;

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <div className="flex flex-col h-full overflow-y-scroll bg-bg-base">
        <div className="max-w-4xl w-full mx-auto px-8 py-8 flex flex-col gap-8">
          {/* ── Page title ── */}
          <div>
            <h1 className="text-[length:var(--text-lg)] font-semibold text-text-primary">Hosts</h1>
            <p className="text-[length:var(--text-xs)] text-text-muted mt-1">
              Manage your saved servers, organize them into groups, and connect with one click
            </p>
          </div>

          {/* ── Search bar ── */}
          <div className="relative">
            <Search
              size={16}
              strokeWidth={2}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              data-testid="host-search"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuery("");
              }}
              placeholder="Search hosts..."
              aria-label="Search hosts"
              className={[
                "w-full pl-10 pr-4 py-2.5 rounded-xl text-[length:var(--text-sm)]",
                "bg-bg-surface border border-border text-text-primary placeholder:text-text-muted",
                "outline-none transition-[border-color,box-shadow] duration-[var(--duration-fast)]",
                "focus:border-border-focus focus:ring-2 focus:ring-ring",
              ].join(" ")}
            />
          </div>

          {/* ── Recent connections ── */}
          {recentConnections.length > 0 && (
            <RecentConnections
              connections={recentConnections}
              onConnect={(conn) => void handleRecentConnect(conn)}
            />
          )}

          {/* ── Action buttons ── */}
          <div className="flex gap-2">
            <button
              data-testid="new-host-button"
              onClick={() => setEditingHostId("__new__")}
              className={[
                "flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium uppercase tracking-wide",
                "bg-bg-surface border border-border text-text-secondary",
                "hover:border-border-focus hover:text-text-primary hover:bg-bg-overlay",
                "transition-all duration-[var(--duration-fast)]",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              ].join(" ")}
              title="New Server (Cmd+T)"
            >
              <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
              New Server
            </button>

            <button
              data-testid="new-s3-button"
              onClick={() => setS3DialogOpen(true)}
              className={[
                "flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium uppercase tracking-wide",
                "bg-bg-surface border border-border text-text-secondary",
                "hover:border-border-focus hover:text-text-primary hover:bg-bg-overlay",
                "transition-all duration-[var(--duration-fast)]",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              ].join(" ")}
              title="New S3 Connection"
            >
              <Cloud size={14} strokeWidth={2} aria-hidden="true" />
              New S3
            </button>

            <button
              data-testid="new-group-button"
              onClick={() => setGroupModalOpen(true)}
              className={[
                "flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium uppercase tracking-wide",
                "bg-bg-surface border border-border text-text-secondary",
                "hover:border-border-focus hover:text-text-primary hover:bg-bg-overlay",
                "transition-all duration-[var(--duration-fast)]",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              ].join(" ")}
              title="New Group"
            >
              <FolderPlus size={14} strokeWidth={2} aria-hidden="true" />
              New Group
            </button>

            <button
              data-testid="import-ssh-config-button"
              onClick={() => setImportModalOpen(true)}
              className={[
                "flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium uppercase tracking-wide",
                "bg-bg-surface border border-border text-text-secondary",
                "hover:border-border-focus hover:text-text-primary hover:bg-bg-overlay",
                "transition-all duration-[var(--duration-fast)]",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              ].join(" ")}
              title="Import from SSH Config"
            >
              <Import size={14} strokeWidth={2} aria-hidden="true" />
              Import
            </button>
          </div>

          {/* ── Groups section ── */}
          {groups.length > 0 && (
            <section aria-labelledby="groups-heading">
              <h2
                id="groups-heading"
                className="text-[length:var(--text-xs)] font-semibold uppercase tracking-widest text-text-muted mb-3"
              >
                Groups
              </h2>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleGroupDragEnd}
              >
                <SortableContext items={groups.map((g) => g.id)} strategy={rectSortingStrategy}>
                  <div className="grid grid-cols-3 gap-2.5">
                    {groups.map((group) => (
                      <SortableCard key={group.id} id={group.id}>
                        <GroupCard
                          group={group}
                          hostCount={hostCountByGroup[group.id] ?? 0}
                          isSelected={selectedGroupId === group.id}
                          onSelect={handleGroupSelect}
                          onDelete={handleGroupDeleteRequest}
                        />
                      </SortableCard>
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </section>
          )}

          {/* ── Hosts section ── */}
          <section aria-labelledby="hosts-heading">
            <div className="flex items-center gap-3 mb-3">
              {/* Breadcrumb back button when a group is selected */}
              {activeGroup && (
                <button
                  onClick={() => setSelectedGroupId(null)}
                  className={[
                    "flex items-center gap-1.5 text-[length:var(--text-xs)] text-text-muted",
                    "hover:text-text-secondary transition-colors duration-[var(--duration-fast)]",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded",
                  ].join(" ")}
                  aria-label="Back to all hosts"
                >
                  <ArrowLeft size={13} strokeWidth={2.2} aria-hidden="true" />
                  All Hosts
                </button>
              )}

              <h2
                id="hosts-heading"
                className="text-[length:var(--text-xs)] font-semibold uppercase tracking-widest text-text-muted"
              >
                {activeGroup ? activeGroup.name : "Hosts"}
              </h2>
            </div>

            {/* Host grid or empty state */}
            {filteredHosts.length > 0 ? (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext
                  items={filteredHosts.map((h) => h.id)}
                  strategy={rectSortingStrategy}
                >
                  <div className="grid grid-cols-3 gap-2.5">
                    {filteredHosts.map((host) => (
                      <SortableCard key={host.id} id={host.id}>
                        <HostCard
                          host={host}
                          onConnect={(h) => void connectToHost(h)}
                          onExplore={(h) => void exploreHost(h)}
                          onEdit={setEditingHostId}
                          onDelete={(id) => void handleDeleteHost(id)}
                          onDuplicate={(h) => void handleDuplicateHost(h)}
                        />
                      </SortableCard>
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            ) : (
              <EmptyHostsState
                query={query}
                hasHosts={hosts.length > 0}
                groupFiltered={selectedGroupId !== null}
              />
            )}
          </section>

          {/* ── S3 connections section ── */}
          {filteredS3.length > 0 && (
            <section aria-labelledby="s3-heading">
              <h2
                id="s3-heading"
                className="text-[length:var(--text-xs)] font-semibold uppercase tracking-widest text-text-muted mb-3"
              >
                Cloud Storage
              </h2>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleS3DragEnd}
              >
                <SortableContext items={filteredS3.map((c) => c.id)} strategy={rectSortingStrategy}>
                  <div className="grid grid-cols-3 gap-2.5">
                    {filteredS3.map((conn) => (
                      <SortableCard key={conn.id} id={conn.id}>
                        <S3Card
                          conn={conn}
                          onConnect={(c) => void handleS3Connect(c)}
                          onEdit={(c) => setEditingS3Connection(c)}
                          onDuplicate={(c) => void handleS3Duplicate(c)}
                          onDelete={(c) => void handleS3Delete(c)}
                        />
                      </SortableCard>
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </section>
          )}
        </div>
      </div>

      {/* ── Group create modal ── */}
      <GroupModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        onSave={handleCreateGroup}
      />

      {/* ── Group delete confirmation dialog ── */}
      {deletingGroup && (
        <GroupDeleteDialog
          group={deletingGroup.group}
          hostCount={deletingGroup.hostCount}
          onConfirm={(deleteHosts) => void handleGroupDeleteConfirm(deleteHosts)}
          onCancel={() => setDeletingGroup(null)}
        />
      )}

      {s3DialogOpen && (
        <S3ConnectDialog
          onClose={() => {
            setS3DialogOpen(false);
            void loadS3Connections();
          }}
        />
      )}

      {editingS3Connection && (
        <S3ConnectDialog
          editConnection={editingS3Connection}
          onClose={() => {
            setEditingS3Connection(null);
            void loadS3Connections();
          }}
        />
      )}

      {importModalOpen && (
        <ImportSshConfigModal
          onClose={() => setImportModalOpen(false)}
          onImported={() => void loadHosts()}
        />
      )}

      {connectingHost && (
        <ConnectionDialog
          label={connectingHost.label}
          error={connectingHost.error}
          onClose={() => setConnectingHost(null)}
          onRetry={connectingHost.retry ?? undefined}
          onCancel={connectingHost.cancel ?? undefined}
        />
      )}
    </>
  );
}

// ─── Empty states ─────────────────────────────────────────────────────────────

interface EmptyHostsStateProps {
  query: string;
  hasHosts: boolean;
  groupFiltered: boolean;
}

function EmptyHostsState({ query, hasHosts, groupFiltered }: EmptyHostsStateProps) {
  if (query.trim()) {
    return (
      <p className="text-[length:var(--text-sm)] text-text-muted py-8 text-center">
        No hosts match &ldquo;{query}&rdquo;
      </p>
    );
  }

  if (groupFiltered) {
    return (
      <p className="text-[length:var(--text-sm)] text-text-muted py-8 text-center">
        No hosts in this group yet.
      </p>
    );
  }

  if (!hasHosts) {
    return (
      <p className="text-[length:var(--text-sm)] text-text-muted py-8 text-center">
        No saved hosts yet. Connect to a server to save it here.
      </p>
    );
  }

  return null;
}
