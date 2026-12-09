package handler

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/branch"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/permissions"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type BoardsHandler struct {
	pool      *pgxpool.Pool
	tokens    *auth.TokenService
	branchSvc *branch.Service
}

func NewBoardsHandler(pool *pgxpool.Pool, tokens *auth.TokenService, branchSvc *branch.Service) *BoardsHandler {
	return &BoardsHandler{pool: pool, tokens: tokens, branchSvc: branchSvc}
}

func (h *BoardsHandler) RegisterRoutes(r *gin.Engine) {
	r.GET("/api/boards", h.listBoards)
	r.POST("/api/boards", h.createBoard)
	r.GET("/api/boards/:boardId", h.getBoard)
	r.PATCH("/api/boards/:boardId", h.updateBoard)
	r.GET("/api/boards/:boardId/permissions", h.listPermissions)
	r.PUT("/api/boards/:boardId/permissions", h.upsertPermission)
	r.DELETE("/api/boards/:boardId/permissions/:userId", h.deletePermission)
	r.POST("/api/boards/:boardId/snapshots", h.createSnapshot)
}

func userIDAndRole(u *auth.AuthUser) (*string, string) {
	if u == nil {
		return nil, ""
	}
	return &u.ID, u.Role
}

func (h *BoardsHandler) listBoards(c *gin.Context) {
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	rows, err := h.pool.Query(c.Request.Context(),
		`SELECT b.id, b.title, b.description, b.owner_id, u.name AS owner_name,
		        b.default_permission, COALESCE(br.id::text, '') AS default_branch_id, b.updated_at
		 FROM boards b
		 JOIN users u ON u.id = b.owner_id
		 LEFT JOIN board_branches br ON br.board_id = b.id AND br.is_default = TRUE
		 ORDER BY b.updated_at DESC`,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to list boards"})
		return
	}
	defer rows.Close()

	boards := make([]gin.H, 0)
	for rows.Next() {
		var id, title, desc, ownerID, ownerName, defaultPerm, defaultBranchID string
		var updatedAt time.Time
		if err := rows.Scan(&id, &title, &desc, &ownerID, &ownerName, &defaultPerm, &defaultBranchID, &updatedAt); err != nil {
			continue
		}
		access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), id, uid, role)
		effectivePerm := defaultPerm
		var caps any
		if access != nil {
			effectivePerm = string(access.Tier)
			caps = access.Capabilities
		}
		boards = append(boards, gin.H{
			"id":                  id,
			"title":               title,
			"description":         desc,
			"owner_id":            ownerID,
			"owner_name":          ownerName,
			"default_permission":  defaultPerm,
			"default_branch_id":   defaultBranchID,
			"updated_at":          updatedAt.Format(time.RFC3339),
			"effectivePermission": effectivePerm,
			"capabilities":        caps,
		})
	}

	c.JSON(http.StatusOK, gin.H{"boards": boards})
}

func (h *BoardsHandler) createBoard(c *gin.Context) {
	user := extractBearerUser(c, h.tokens)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}

	var body struct {
		Title             string `json:"title"`
		Description       string `json:"description"`
		DefaultPermission string `json:"defaultPermission"`
	}
	_ = c.ShouldBindJSON(&body)

	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Untitled Board"
	}
	description := strings.TrimSpace(body.Description)
	defaultPerm := string(permissions.TierRead)
	if permissions.IsValidTier(body.DefaultPermission) {
		defaultPerm = body.DefaultPermission
	}

	boardID := uuid.NewString()
	branchID := uuid.NewString()

	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO boards (id, title, description, owner_id, default_permission, schema_version)
		 VALUES ($1, $2, $3, $4, $5, $6)`,
		boardID, title, description, user.ID, defaultPerm, permissions.CurrentSchemaVersion,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create board"})
		return
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO board_branches (id, board_id, name, is_default, created_by)
		 VALUES ($1, $2, 'main', TRUE, $3)`,
		branchID, boardID, user.ID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create default branch"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"board": gin.H{
			"id":                 boardID,
			"title":              title,
			"description":        description,
			"owner_id":           user.ID,
			"default_permission": defaultPerm,
			"default_branch_id":  branchID,
		},
	})
}

func (h *BoardsHandler) getBoard(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Board not found"})
		return
	}

	var id, title, desc, ownerID, defaultPerm, ownerName string
	var schemaVersion int
	var createdAt, updatedAt time.Time
	err := h.pool.QueryRow(c.Request.Context(),
		`SELECT b.id, b.title, b.description, b.owner_id, b.default_permission, b.schema_version,
		        u.name AS owner_name, b.created_at, b.updated_at
		 FROM boards b
		 JOIN users u ON u.id = b.owner_id
		 WHERE b.id = $1`,
		boardID,
	).Scan(&id, &title, &desc, &ownerID, &defaultPerm, &schemaVersion, &ownerName, &createdAt, &updatedAt)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Board not found"})
		return
	}

	rows, err := h.pool.Query(c.Request.Context(),
		`SELECT br.id, br.name, br.is_default, br.parent_branch_id, br.created_by,
		        u.name AS creator_name, br.created_at, br.updated_at
		 FROM board_branches br
		 JOIN users u ON u.id = br.created_by
		 WHERE br.board_id = $1
		 ORDER BY br.is_default DESC, br.created_at ASC`,
		boardID,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to fetch branches"})
		return
	}
	defer rows.Close()

	branches := make([]gin.H, 0)
	for rows.Next() {
		var bID, bName, createdBy, creatorName string
		var isDefault bool
		var parentBranchID *string
		var bCreatedAt, bUpdatedAt time.Time
		if err := rows.Scan(&bID, &bName, &isDefault, &parentBranchID, &createdBy, &creatorName, &bCreatedAt, &bUpdatedAt); err != nil {
			continue
		}
		branches = append(branches, gin.H{
			"id":               bID,
			"name":             bName,
			"is_default":       isDefault,
			"parent_branch_id": parentBranchID,
			"created_by":       createdBy,
			"creator_name":     creatorName,
			"created_at":       bCreatedAt.Format(time.RFC3339),
			"updated_at":       bUpdatedAt.Format(time.RFC3339),
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"board": gin.H{
			"id":                 id,
			"title":              title,
			"description":        desc,
			"owner_id":           ownerID,
			"default_permission": defaultPerm,
			"schema_version":     schemaVersion,
			"owner_name":         ownerName,
			"created_at":         createdAt.Format(time.RFC3339),
			"updated_at":         updatedAt.Format(time.RFC3339),
		},
		"branches": branches,
		"access":   access,
	})
}

func (h *BoardsHandler) updateBoard(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil || !access.Capabilities.CanEditMain {
		c.JSON(http.StatusForbidden, gin.H{"error": "Edit permission required"})
		return
	}

	var body struct {
		Title             *string `json:"title"`
		Description       *string `json:"description"`
		DefaultPermission *string `json:"defaultPermission"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}

	fields := make([]string, 0, 3)
	values := make([]any, 0, 4)

	if body.Title != nil {
		t := strings.TrimSpace(*body.Title)
		if t == "" {
			t = "Untitled Board"
		}
		values = append(values, t)
		fields = append(fields, fmt.Sprintf("title = $%d", len(values)))
	}
	if body.Description != nil {
		values = append(values, strings.TrimSpace(*body.Description))
		fields = append(fields, fmt.Sprintf("description = $%d", len(values)))
	}
	if body.DefaultPermission != nil && permissions.IsValidTier(*body.DefaultPermission) {
		if !access.Capabilities.CanManageMembers {
			c.JSON(http.StatusForbidden, gin.H{"error": "Only board owner can update default permission"})
			return
		}
		values = append(values, *body.DefaultPermission)
		fields = append(fields, fmt.Sprintf("default_permission = $%d", len(values)))
	}

	if len(fields) > 0 {
		values = append(values, boardID)
		sql := fmt.Sprintf("UPDATE boards SET %s, updated_at = NOW() WHERE id = $%d", strings.Join(fields, ", "), len(values))
		if _, err := h.pool.Exec(c.Request.Context(), sql, values...); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update board"})
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h *BoardsHandler) listPermissions(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Board not found"})
		return
	}

	rows, err := h.pool.Query(c.Request.Context(),
		`SELECT bp.user_id, bp.permission, u.email, u.name, u.avatar_url
		 FROM board_permissions bp
		 JOIN users u ON u.id = bp.user_id
		 WHERE bp.board_id = $1
		 ORDER BY u.name ASC`,
		boardID,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to list permissions"})
		return
	}
	defer rows.Close()

	members := make([]gin.H, 0)
	for rows.Next() {
		var userID, perm, email, name string
		var avatarURL *string
		if err := rows.Scan(&userID, &perm, &email, &name, &avatarURL); err != nil {
			continue
		}
		members = append(members, gin.H{
			"user_id":    userID,
			"permission": perm,
			"email":      email,
			"name":       name,
			"avatar_url": avatarURL,
		})
	}

	c.JSON(http.StatusOK, gin.H{"members": members})
}

func (h *BoardsHandler) upsertPermission(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil || !access.Capabilities.CanManageMembers {
		c.JSON(http.StatusForbidden, gin.H{"error": "Owner permission required to manage collaborators"})
		return
	}

	var body struct {
		Email      string `json:"email"`
		Permission string `json:"permission"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}

	email := strings.ToLower(strings.TrimSpace(body.Email))
	if email == "" || !permissions.IsValidTier(body.Permission) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Valid email and permission (read | fork | edit) required"})
		return
	}

	var targetID string
	if err := h.pool.QueryRow(c.Request.Context(), `SELECT id FROM users WHERE email = $1`, email).Scan(&targetID); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "User with that email not found"})
		return
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO board_permissions (board_id, user_id, permission, updated_at)
		 VALUES ($1, $2, $3, NOW())
		 ON CONFLICT (board_id, user_id) DO UPDATE SET permission = $3, updated_at = NOW()`,
		boardID, targetID, body.Permission,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update permission"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h *BoardsHandler) deletePermission(c *gin.Context) {
	boardID := c.Param("boardId")
	targetUserID := c.Param("userId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil || !access.Capabilities.CanManageMembers {
		c.JSON(http.StatusForbidden, gin.H{"error": "Owner permission required"})
		return
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`DELETE FROM board_permissions WHERE board_id = $1 AND user_id = $2`,
		boardID, targetUserID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete permission"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h *BoardsHandler) createSnapshot(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil || user == nil {
		c.JSON(http.StatusForbidden, gin.H{"error": "Forbidden"})
		return
	}

	var body struct {
		BranchID string `json:"branchId"`
	}
	_ = c.ShouldBindJSON(&body)

	var branchID string
	var yjsState []byte
	var snapshotJSON []byte
	err := h.pool.QueryRow(c.Request.Context(),
		`SELECT id, yjs_state, snapshot_json FROM board_branches WHERE id = $1 AND board_id = $2`,
		body.BranchID, boardID,
	).Scan(&branchID, &yjsState, &snapshotJSON)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Branch not found"})
		return
	}

	if yjsState == nil {
		yjsState = []byte{}
	}
	if len(snapshotJSON) == 0 {
		snapshotJSON = []byte("[]")
	}

	snapshotID := uuid.NewString()
	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO board_snapshots (id, board_id, branch_id, schema_version, yjs_state, elements_json, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
		snapshotID, boardID, branchID, permissions.CurrentSchemaVersion, yjsState, string(snapshotJSON), user.ID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save snapshot"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"snapshotId": snapshotID})
}
