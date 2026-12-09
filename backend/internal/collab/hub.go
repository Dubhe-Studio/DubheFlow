package collab

import (
	"bytes"
	"context"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/branch"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	messageSync           uint64 = 0
	messageAwareness      uint64 = 1
	messageQueryAwareness uint64 = 3

	syncStep1 uint64 = 0
	syncStep2 uint64 = 1
	syncUpdate uint64 = 2

	persistDebounce = 1500 * time.Millisecond
	persistMaxWait  = 8000 * time.Millisecond
)

var upgrader = websocket.Upgrader{
	ReadBufferSize:  8192,
	WriteBufferSize: 8192,
	CheckOrigin: func(r *http.Request) bool {
		return true
	},
}

type clientConn struct {
	ws       *websocket.Conn
	readOnly bool
	send     chan []byte
}

type room struct {
	name          string
	boardID       string
	branchID      string
	mu            sync.Mutex
	clients       map[*clientConn]struct{}
	updates       [][]byte
	dirty         bool
	debounceTimer *time.Timer
	firstDirtyAt  time.Time
}

type Hub struct {
	pool      *pgxpool.Pool
	tokens    *auth.TokenService
	branchSvc *branch.Service
	mu        sync.Mutex
	rooms     map[string]*room
}

func NewHub(pool *pgxpool.Pool, tokens *auth.TokenService, branchSvc *branch.Service) *Hub {
	return &Hub{
		pool:      pool,
		tokens:    tokens,
		branchSvc: branchSvc,
		rooms:     make(map[string]*room),
	}
}

func ParseRoomName(name string) (boardID, branchID string, ok bool) {
	cleaned := strings.TrimPrefix(name, "/")
	parts := strings.Split(cleaned, ":")
	if len(parts) == 4 && parts[0] == "board" && parts[2] == "branch" && parts[1] != "" && parts[3] != "" {
		return parts[1], parts[3], true
	}
	return "", "", false
}

func RoomName(boardID, branchID string) string {
	return "board:" + boardID + ":branch:" + branchID
}

// HandleWebSocket authenticates, enforces 3-tier branch RBAC, and serves the y-websocket protocol.
func (h *Hub) HandleWebSocket(w http.ResponseWriter, r *http.Request, rawRoom string) {
	boardID, branchID, ok := ParseRoomName(rawRoom)
	if !ok {
		http.Error(w, "Invalid room identifier", http.StatusBadRequest)
		return
	}

	tokenStr := r.URL.Query().Get("token")
	if tokenStr == "" {
		if authHdr := r.Header.Get("Authorization"); strings.HasPrefix(authHdr, "Bearer ") {
			tokenStr = strings.TrimSpace(strings.TrimPrefix(authHdr, "Bearer "))
		}
	}

	user := h.tokens.Verify(tokenStr)
	var userID *string
	var userRole string
	if user != nil {
		userID = &user.ID
		userRole = user.Role
	}

	access, err := h.branchSvc.ResolveBoardAccess(r.Context(), boardID, userID, userRole)
	if err != nil || access == nil {
		http.Error(w, "Board not found", http.StatusNotFound)
		return
	}

	var isDefault bool
	err = h.pool.QueryRow(r.Context(),
		`SELECT is_default FROM board_branches WHERE id = $1 AND board_id = $2`,
		branchID, boardID,
	).Scan(&isDefault)
	if err != nil {
		http.Error(w, "Branch not found", http.StatusNotFound)
		return
	}

	canWrite := access.Capabilities.CanEditMain || (access.Capabilities.CanEditBranch && !isDefault)

	ws, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	rm, err := h.getOrLoadRoom(r.Context(), RoomName(boardID, branchID), boardID, branchID)
	if err != nil {
		_ = ws.Close()
		return
	}

	client := &clientConn{
		ws:       ws,
		readOnly: !canWrite,
		send:     make(chan []byte, 64),
	}

	rm.mu.Lock()
	rm.clients[client] = struct{}{}
	rm.mu.Unlock()

	go h.writePump(client)

	// Proactively initiate Yjs SyncStep1 (empty state vector) so client syncs promptly.
	client.trySend(buildSyncStep1Empty())

	h.readPump(rm, client)
}

// BroadcastMergedUpdates pushes newly merged Yjs updates into an active room if any clients are connected.
func (h *Hub) BroadcastMergedUpdates(boardID, branchID string, newUpdates [][]byte) {
	if len(newUpdates) == 0 {
		return
	}
	name := RoomName(boardID, branchID)
	h.mu.Lock()
	rm, exists := h.rooms[name]
	h.mu.Unlock()
	if !exists {
		return
	}

	rm.mu.Lock()
	defer rm.mu.Unlock()
	for _, u := range newUpdates {
		if len(u) == 0 || bytes.Equal(u, EmptyYjsUpdate) {
			continue
		}
		rm.updates = append(rm.updates, u)
		frame := buildSyncUpdateFrame(u)
		for c := range rm.clients {
			c.trySend(frame)
		}
	}
}

func (h *Hub) getOrLoadRoom(ctx context.Context, name, boardID, branchID string) (*room, error) {
	h.mu.Lock()
	if existing, ok := h.rooms[name]; ok {
		h.mu.Unlock()
		return existing, nil
	}
	rm := &room{
		name:     name,
		boardID:  boardID,
		branchID: branchID,
		clients:  make(map[*clientConn]struct{}),
	}
	h.rooms[name] = rm
	h.mu.Unlock()

	var rawState []byte
	err := h.pool.QueryRow(ctx,
		`SELECT yjs_state FROM board_branches WHERE id = $1 AND board_id = $2`,
		branchID, boardID,
	).Scan(&rawState)
	if err == nil && len(rawState) > 0 {
		rm.mu.Lock()
		rm.updates = DecodeUpdateLog(rawState)
		rm.mu.Unlock()
	}

	return rm, nil
}

func (h *Hub) readPump(rm *room, client *clientConn) {
	defer func() {
		h.removeClient(rm, client)
		close(client.send)
		_ = client.ws.Close()
	}()

	client.ws.SetReadLimit(16 * 1024 * 1024)
	_ = client.ws.SetReadDeadline(time.Now().Add(90 * time.Second))
	client.ws.SetPongHandler(func(string) error {
		return client.ws.SetReadDeadline(time.Now().Add(90 * time.Second))
	})

	for {
		msgType, data, err := client.ws.ReadMessage()
		if err != nil {
			return
		}
		if msgType != websocket.BinaryMessage || len(data) == 0 {
			continue
		}
		h.handleMessage(rm, client, data)
	}
}

func (h *Hub) writePump(client *clientConn) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case msg, ok := <-client.send:
			_ = client.ws.SetWriteDeadline(time.Now().Add(15 * time.Second))
			if !ok {
				_ = client.ws.WriteMessage(websocket.CloseMessage, []byte{})
				return
			}
			if err := client.ws.WriteMessage(websocket.BinaryMessage, msg); err != nil {
				return
			}
		case <-ticker.C:
			_ = client.ws.SetWriteDeadline(time.Now().Add(15 * time.Second))
			if err := client.ws.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		}
	}
}

func (c *clientConn) trySend(msg []byte) {
	select {
	case c.send <- msg:
	default:
	}
}

func (h *Hub) handleMessage(rm *room, sender *clientConn, data []byte) {
	outerType, n, err := ReadVarUint(data)
	if err != nil {
		return
	}
	payload := data[n:]

	switch outerType {
	case messageSync:
		syncType, m, err := ReadVarUint(payload)
		if err != nil {
			return
		}
		body := payload[m:]

		switch syncType {
		case syncStep1:
			// Client sent its state vector; reply with all stored updates as SyncStep2.
			rm.mu.Lock()
			snapshot := make([][]byte, len(rm.updates))
			copy(snapshot, rm.updates)
			rm.mu.Unlock()

			if len(snapshot) == 0 {
				sender.trySend(buildSyncStep2Frame(EmptyYjsUpdate))
			} else {
				for _, u := range snapshot {
					sender.trySend(buildSyncStep2Frame(u))
				}
			}

		case syncStep2, syncUpdate:
			if sender.readOnly {
				// Enforce read-only tier at the WebSocket protocol boundary.
				return
			}
			update, _, err := ReadVarUint8Array(body)
			if err != nil || len(update) == 0 || bytes.Equal(update, EmptyYjsUpdate) {
				return
			}

			broadcastFrame := buildSyncUpdateFrame(update)
			rm.mu.Lock()
			rm.updates = append(rm.updates, update)
			h.schedulePersistLocked(rm)
			for c := range rm.clients {
				if c != sender {
					c.trySend(broadcastFrame)
				}
			}
			rm.mu.Unlock()
		}

	case messageAwareness, messageQueryAwareness:
		// Relay awareness (cursor/presence) to all other peers in the room.
		rm.mu.Lock()
		for c := range rm.clients {
			if c != sender {
				c.trySend(data)
			}
		}
		rm.mu.Unlock()
	}
}

func (h *Hub) schedulePersistLocked(rm *room) {
	now := time.Now()
	if !rm.dirty {
		rm.dirty = true
		rm.firstDirtyAt = now
	}
	if rm.debounceTimer != nil {
		rm.debounceTimer.Stop()
	}
	delay := persistDebounce
	if elapsed := now.Sub(rm.firstDirtyAt); elapsed >= persistMaxWait {
		delay = 0
	} else if remaining := persistMaxWait - elapsed; remaining < delay {
		delay = remaining
	}
	rm.debounceTimer = time.AfterFunc(delay, func() {
		h.persistRoom(rm)
	})
}

func (h *Hub) persistRoom(rm *room) {
	rm.mu.Lock()
	if !rm.dirty {
		rm.mu.Unlock()
		return
	}
	encoded := EncodeUpdateLog(rm.updates)
	rm.dirty = false
	rm.debounceTimer = nil
	rm.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_, err := h.pool.Exec(ctx,
		`UPDATE board_branches
		 SET yjs_state = $1, updated_at = NOW()
		 WHERE id = $2 AND board_id = $3`,
		encoded, rm.branchID, rm.boardID,
	)
	if err != nil {
		log.Printf("[collab] failed to persist room %s: %v", rm.name, err)
	}
}

func (h *Hub) removeClient(rm *room, client *clientConn) {
	rm.mu.Lock()
	delete(rm.clients, client)
	empty := len(rm.clients) == 0
	if empty && rm.debounceTimer != nil {
		rm.debounceTimer.Stop()
		rm.debounceTimer = nil
	}
	rm.mu.Unlock()

	if empty {
		h.persistRoom(rm)
		h.mu.Lock()
		rm.mu.Lock()
		if len(rm.clients) == 0 {
			delete(h.rooms, rm.name)
		}
		rm.mu.Unlock()
		h.mu.Unlock()
	}
}

func buildSyncStep1Empty() []byte {
	var buf []byte
	buf = WriteVarUint(buf, messageSync)
	buf = WriteVarUint(buf, syncStep1)
	buf = WriteVarUint8Array(buf, []byte{0})
	return buf
}

func buildSyncStep2Frame(update []byte) []byte {
	var buf []byte
	buf = WriteVarUint(buf, messageSync)
	buf = WriteVarUint(buf, syncStep2)
	buf = WriteVarUint8Array(buf, update)
	return buf
}

func buildSyncUpdateFrame(update []byte) []byte {
	var buf []byte
	buf = WriteVarUint(buf, messageSync)
	buf = WriteVarUint(buf, syncUpdate)
	buf = WriteVarUint8Array(buf, update)
	return buf
}
