import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { BoardElement, migrateAndNormalizeElement } from '@dubheflow/shared';
import { apiRequest } from '../api/client';
import type { OnlinePeer } from '../stores/board';

const PEER_COLORS = ['#38bdf8', '#a855f7', '#ec4899', '#10b981', '#f59e0b', '#ef4444'];

export interface YjsBridgeCallbacks {
  onElementsChanged: (elements: BoardElement[]) => void;
  onPeersChanged: (peers: OnlinePeer[]) => void;
  onSyncStatusChanged: (synced: boolean) => void;
}

function parseRoomName(roomName: string): { boardId: string; branchId: string } | null {
  const parts = roomName.split(':');
  if (parts.length === 4 && parts[0] === 'board' && parts[2] === 'branch') {
    return { boardId: parts[1], branchId: parts[3] };
  }
  return null;
}

export class YjsBridge {
  public readonly doc: Y.Doc;
  public readonly yElements: Y.Map<Record<string, unknown>>;
  public readonly undoManager: Y.UndoManager;
  private provider: WebsocketProvider | null = null;
  private callbacks: YjsBridgeCallbacks;
  private localColor: string;
  private localName: string;
  private activeRoom: { boardId: string; branchId: string } | null = null;
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: YjsBridgeCallbacks, userName = 'Guest') {
    this.callbacks = callbacks;
    this.doc = new Y.Doc();
    this.yElements = this.doc.getMap<Record<string, unknown>>('elements');
    this.undoManager = new Y.UndoManager(this.yElements, { captureTimeout: 350 });
    this.localName = userName;
    this.localColor = PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)];

    this.yElements.observe((event) => {
      this.emitElements();
      if (event.transaction.local) {
        this.scheduleSnapshotSync();
      }
    });
  }

  connect(roomName: string, token: string | null, offlineMode: boolean) {
    this.disconnectProvider();
    this.activeRoom = parseRoomName(roomName);

    if (offlineMode) {
      this.callbacks.onSyncStatusChanged(false);
      this.emitElements();
      return;
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${wsProtocol}//${window.location.host}/collab`;

    this.provider = new WebsocketProvider(wsUrl, roomName, this.doc, {
      params: token ? { token } : {},
    });

    this.provider.on('sync', (isSynced: boolean) => {
      this.callbacks.onSyncStatusChanged(isSynced);
      this.emitElements();
    });

    this.provider.on('status', (event: { status: string }) => {
      if (event.status === 'disconnected') {
        this.callbacks.onSyncStatusChanged(false);
      }
    });

    this.provider.awareness.setLocalStateField('user', {
      name: this.localName,
      color: this.localColor,
    });

    this.provider.awareness.on('change', () => {
      this.emitPeers();
    });
  }

  updateUserIdentity(name: string) {
    this.localName = name;
    this.provider?.awareness.setLocalStateField('user', {
      name: this.localName,
      color: this.localColor,
    });
  }

  broadcastCursor(cursor: { x: number; y: number } | null) {
    this.provider?.awareness.setLocalStateField('cursor', cursor);
  }

  upsertElement(el: BoardElement) {
    const normalized = migrateAndNormalizeElement(el as unknown as Record<string, unknown>);
    this.doc.transact(() => {
      this.yElements.set(normalized.id, normalized as unknown as Record<string, unknown>);
    });
  }

  upsertElements(elements: BoardElement[]) {
    this.doc.transact(() => {
      for (const el of elements) {
        const normalized = migrateAndNormalizeElement(el as unknown as Record<string, unknown>);
        this.yElements.set(normalized.id, normalized as unknown as Record<string, unknown>);
      }
    });
  }

  deleteElements(ids: string[]) {
    this.doc.transact(() => {
      for (const id of ids) {
        this.yElements.delete(id);
      }
    });
  }

  undo() {
    this.undoManager.undo();
  }

  redo() {
    this.undoManager.redo();
  }

  getAllElements(): BoardElement[] {
    const list: BoardElement[] = [];
    this.yElements.forEach((raw, id) => {
      if (raw && typeof raw === 'object') {
        list.push(migrateAndNormalizeElement({ ...raw, id: raw.id ?? id }));
      }
    });
    return list.sort((a, b) => a.zIndex - b.zIndex);
  }

  private scheduleSnapshotSync() {
    if (!this.activeRoom || !this.provider) return;
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
    }
    const { boardId, branchId } = this.activeRoom;
    this.snapshotTimer = setTimeout(() => {
      const elements = this.getAllElements();
      void apiRequest(`/api/boards/${boardId}/branches/${branchId}/snapshot`, {
        method: 'PUT',
        body: JSON.stringify({ elements }),
      }).catch(() => {
        // Ignore snapshot sync errors (e.g. read-only user or offline)
      });
    }, 1500);
  }

  private emitElements() {
    this.callbacks.onElementsChanged(this.getAllElements());
  }

  private emitPeers() {
    const awareness = this.provider?.awareness;
    if (!awareness) {
      this.callbacks.onPeersChanged([]);
      return;
    }
    const localId = awareness.clientID;
    const peers: OnlinePeer[] = [];
    awareness.getStates().forEach((state, clientId) => {
      if (clientId === localId) return;
      const user = state.user as { name?: string; color?: string } | undefined;
      peers.push({
        clientId,
        name: user?.name || 'Collaborator',
        color: user?.color || '#38bdf8',
        cursor: (state.cursor as { x: number; y: number } | null) ?? null,
      });
    });
    this.callbacks.onPeersChanged(peers);
  }

  private disconnectProvider() {
    if (this.snapshotTimer) {
      clearTimeout(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    if (this.provider) {
      this.provider.destroy();
      this.provider = null;
    }
  }

  destroy() {
    this.disconnectProvider();
    this.undoManager.destroy();
    this.doc.destroy();
  }
}
