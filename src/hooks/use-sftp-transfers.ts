import { useEffect } from "react";
import { useTransferStore } from "../stores/transfer-store";
import { useSftpStore } from "../stores/sftp-store";
import { useS3Store } from "../stores/s3-store";
import type { TransferEvent } from "../types";

/**
 * Listens to both `sftp:transfer` and `s3:transfer` Tauri events and keeps
 * the transfer-store up to date. Mount this hook once globally (in AppShell)
 * so transfers persist regardless of which page is visible.
 *
 * On mount it calls both `sftp_list_transfers` and `s3_list_s3_transfers`
 * to hydrate any in-flight transfers.
 */
export function useSftpTransfers() {
  const updateTransfer = useTransferStore((s) => s.updateTransfer);
  const hydrate = useTransferStore((s) => s.hydrate);
  const setPopoverOpen = useTransferStore((s) => s.setPopoverOpen);
  const setHostLabel = useTransferStore((s) => s.setHostLabel);

  // Hydrate on mount — both SFTP and S3
  useEffect(() => {
    (async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");

        // Hydrate SFTP transfers
        try {
          const items = await invoke<TransferEvent[]>("sftp_list_transfers");
          hydrate(items);
        } catch {
          /* Backend may not have this command yet */
        }

        // Hydrate SCP transfers
        try {
          const scpItems = await invoke<TransferEvent[]>("scp_list_transfers");
          hydrate(scpItems);
        } catch {
          /* Backend may not have this command yet */
        }

        // Hydrate S3 transfers
        try {
          const s3Items = await invoke<TransferEvent[]>("s3_list_transfers");
          hydrate(s3Items);
        } catch {
          /* Backend may not have this command yet */
        }
      } catch {
        /* Not in Tauri context */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for live SFTP transfer events
  useEffect(() => {
    let aborted = false;
    let unlisten: (() => void) | undefined;

    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (aborted) return;

        const unsub = await listen<TransferEvent>("sftp:transfer", (event) => {
          const transfer = event.payload;

          // Auto-open popover only the first time we see a transfer — checked
          // before updateTransfer() so the id isn't in the map yet. Otherwise
          // every progress event would reopen a popover the user just closed.
          const isNew = !useTransferStore.getState().transfers.has(transfer.transfer_id);

          updateTransfer(transfer);

          // Cache the host label for this session
          if (transfer.sftp_session_id) {
            const sftpSession = useSftpStore.getState().sessions.get(transfer.sftp_session_id);
            if (sftpSession) {
              setHostLabel(transfer.sftp_session_id, sftpSession.label);
            }
          }

          // Auto-open popover when a new transfer starts
          if (isNew && (transfer.status === "InProgress" || transfer.status === "Queued")) {
            if (!useTransferStore.getState().popoverOpen) {
              setPopoverOpen(true);
            }
          }
        });

        if (aborted) {
          unsub();
        } else {
          unlisten = unsub;
        }
      } catch {
        /* Tauri API not available */
      }
    })();

    return () => {
      aborted = true;
      unlisten?.();
    };
  }, [updateTransfer, setPopoverOpen, setHostLabel]);

  // Listen for live SCP transfer events (SCP sessions share the sftp store)
  useEffect(() => {
    let aborted = false;
    let unlisten: (() => void) | undefined;

    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (aborted) return;

        const unsub = await listen<TransferEvent>("scp:transfer", (event) => {
          const transfer = event.payload;

          // Auto-open popover only the first time we see a transfer (see the
          // SFTP listener above for why this is checked before updateTransfer).
          const isNew = !useTransferStore.getState().transfers.has(transfer.transfer_id);

          updateTransfer(transfer);

          // Cache the host label for this session
          if (transfer.scp_session_id) {
            const scpSession = useSftpStore.getState().sessions.get(transfer.scp_session_id);
            if (scpSession) {
              setHostLabel(transfer.scp_session_id, scpSession.label);
            }
          }

          // Auto-open popover when a new transfer starts
          if (isNew && (transfer.status === "InProgress" || transfer.status === "Queued")) {
            if (!useTransferStore.getState().popoverOpen) {
              setPopoverOpen(true);
            }
          }
        });

        if (aborted) {
          unsub();
        } else {
          unlisten = unsub;
        }
      } catch {
        /* Tauri API not available */
      }
    })();

    return () => {
      aborted = true;
      unlisten?.();
    };
  }, [updateTransfer, setPopoverOpen, setHostLabel]);

  // Listen for live S3 transfer events
  useEffect(() => {
    let aborted = false;
    let unlisten: (() => void) | undefined;

    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (aborted) return;

        const unsub = await listen<TransferEvent>("s3:transfer", (event) => {
          const transfer = event.payload;

          // Auto-open popover only the first time we see a transfer (see the
          // SFTP listener above for why this is checked before updateTransfer).
          const isNew = !useTransferStore.getState().transfers.has(transfer.transfer_id);

          updateTransfer(transfer);

          // Cache the host label for this session
          if (transfer.s3_session_id) {
            const s3Session = useS3Store.getState().sessions.get(transfer.s3_session_id);
            if (s3Session) {
              setHostLabel(transfer.s3_session_id, s3Session.label);
            }
          }

          // Auto-open popover when a new transfer starts
          if (isNew && (transfer.status === "InProgress" || transfer.status === "Queued")) {
            if (!useTransferStore.getState().popoverOpen) {
              setPopoverOpen(true);
            }
          }
        });

        if (aborted) {
          unsub();
        } else {
          unlisten = unsub;
        }
      } catch {
        /* Tauri API not available */
      }
    })();

    return () => {
      aborted = true;
      unlisten?.();
    };
  }, [updateTransfer, setPopoverOpen, setHostLabel]);
}

// E2E test hook — emit a synthetic transfer event so specs can drive the
// auto-open behaviour deterministically (the backend's progress events are
// otherwise too fast/short to script). Mirrors the `__e2e*` invoke wrappers in
// the stores; the import is bundled so it resolves inside the app context.
if (typeof window !== "undefined") {
  (
    window as unknown as {
      __e2eEmitTransfer?: (event: string, payload: unknown) => Promise<void>;
    }
  ).__e2eEmitTransfer = async (event, payload) => {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(event, payload);
  };
}
