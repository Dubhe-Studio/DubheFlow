package handler

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/branch"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/collab"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/permissions"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

var branchNameSanitizer = regexp.MustCompile(`[^a-zA-Z0-9/_-]`)

type BranchesHandler struct {
	pool      *pgxpool.Pool
	tokens    *auth.TokenService
	branchSvc *branch.Service
	hub       *collab.Hub
}

func NewBranchesHandler(pool *pgxpool.Pool, tokens *auth.TokenService, branchSvc *branch.Service, hub *collab.Hub) *BranchesHandler {
	return &BranchesHandler{pool: pool, tokens: tokens, branchSvc: branchSvc, hub: hub}
}

func (h *BranchesHandler) RegisterRoutes(r *gin.Engine) {
	r.POST("/api/boards/:boardId/branches", h.createBranch)
	r.PUT("/api/boards/:boardId/branches/:branchId/snapshot", h.updateBranchSnapshot)
	r.GET("/api/boards/:boardId/prs", h.listPRs)
	r.POST("/api/boards/:boardId/prs", h.openPR)
	r.POST("/api/boards/:boardId/prs/:prId/merge", h.mergePR)
	r.POST("/api/boards/:boardId/prs/:prId/close", h.closePR)
}

func (h *BranchesHandler) createBranch(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, &user.ID, user.Role)
	if access == nil || !access.Capabilities.CanForkBranch {
		c.JSON(http.StatusForbidden, gin.H{"error": "Fork or Edit permission required to create a branch"})
		return
	}

	var body struct {
		Name           string `json:"name"`
		SourceBranchID string `json:"sourceBranchId"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}

	name := branchNameSanitizer.ReplaceAllString(strings.TrimSpace(body.Name), "-")
	if name == "" || name == "main" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Valid non-main branch name is required"})
		return
	}

	var sourceID string
	var sourceState []byte
	var sourceSnapshot []byte
	var err error
	if body.SourceBranchID != "" {
		err = h.pool.QueryRow(c.Request.Context(),
			`SELECT id, yjs_state, snapshot_json FROM board_branches WHERE id = $1 AND board_id = $2`,
			body.SourceBranchID, boardID,
		).Scan(&sourceID, &sourceState, &sourceSnapshot)
	} else {
		err = h.pool.QueryRow(c.Request.Context(),
			`SELECT id, yjs_state, snapshot_json FROM board_branches WHERE board_id = $1 AND is_default = TRUE`,
			boardID,
		).Scan(&sourceID, &sourceState, &sourceSnapshot)
	}
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Source branch not found"})
		return
	}
	if len(sourceSnapshot) == 0 {
		sourceSnapshot = []byte("[]")
	}

	branchID := uuid.NewString()
	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO board_branches (id, board_id, name, is_default, parent_branch_id, created_by, yjs_state, snapshot_json)
		 VALUES ($1, $2, $3, FALSE, $4, $5, $6, $7::jsonb)`,
		branchID, boardID, name, sourceID, user.ID, sourceState, string(sourceSnapshot),
	); err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": "Branch name already exists on this board"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"branch": gin.H{
			"id":               branchID,
			"board_id":         boardID,
			"name":             name,
			"is_default":       false,
			"parent_branch_id": sourceID,
			"created_by":       user.ID,
		},
	})
}

// updateBranchSnapshot stores canonical normalized elements JSON reported by an authorized client
// so server-side PR diffing and snapshot exports stay accurate without a Node/Yjs runtime.
func (h *BranchesHandler) updateBranchSnapshot(c *gin.Context) {
	boardID := c.Param("boardId")
	branchID := c.Param("branchId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Board not found"})
		return
	}

	var isDefault bool
	if err := h.pool.QueryRow(c.Request.Context(),
		`SELECT is_default FROM board_branches WHERE id = $1 AND board_id = $2`,
		branchID, boardID,
	).Scan(&isDefault); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Branch not found"})
		return
	}

	canWrite := access.Capabilities.CanEditMain || (access.Capabilities.CanEditBranch && !isDefault)
	if !canWrite {
		c.JSON(http.StatusForbidden, gin.H{"error": "Write permission required"})
		return
	}

	var body struct {
		Elements []map[string]any `json:"elements"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}
	if body.Elements == nil {
		body.Elements = []map[string]any{}
	}
	encoded, err := json.Marshal(body.Elements)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid elements payload"})
		return
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`UPDATE board_branches SET snapshot_json = $1::jsonb, updated_at = NOW() WHERE id = $2 AND board_id = $3`,
		string(encoded), branchID, boardID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to update branch snapshot"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"ok": true})
}

func (h *BranchesHandler) listPRs(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	uid, role := userIDAndRole(user)

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, uid, role)
	if access == nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Board not found"})
		return
	}

	rows, err := h.pool.Query(c.Request.Context(),
		`SELECT pr.id, pr.title, pr.description, pr.status, pr.diff_summary,
		        pr.source_branch_id, sb.name AS source_branch_name,
		        pr.target_branch_id, tb.name AS target_branch_name,
		        pr.author_id, au.name AS author_name,
		        pr.merged_by, mu.name AS merged_by_name,
		        pr.created_at, pr.updated_at
		 FROM pull_requests pr
		 JOIN board_branches sb ON sb.id = pr.source_branch_id
		 JOIN board_branches tb ON tb.id = pr.target_branch_id
		 JOIN users au ON au.id = pr.author_id
		 LEFT JOIN users mu ON mu.id = pr.merged_by
		 WHERE pr.board_id = $1
		 ORDER BY pr.created_at DESC`,
		boardID,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to list pull requests"})
		return
	}
	defer rows.Close()

	prs := make([]gin.H, 0)
	for rows.Next() {
		var id, title, desc, status, srcID, srcName, tgtID, tgtName, authorID, authorName string
		var mergedBy, mergedByName *string
		var diffRaw []byte
		var createdAt, updatedAt time.Time
		if err := rows.Scan(
			&id, &title, &desc, &status, &diffRaw,
			&srcID, &srcName, &tgtID, &tgtName,
			&authorID, &authorName, &mergedBy, &mergedByName,
			&createdAt, &updatedAt,
		); err != nil {
			continue
		}

		var diffSummary map[string]any
		if len(diffRaw) > 0 {
			_ = json.Unmarshal(diffRaw, &diffSummary)
		}
		if diffSummary == nil {
			diffSummary = map[string]any{}
		}

		prs = append(prs, gin.H{
			"id":                 id,
			"title":              title,
			"description":        desc,
			"status":             status,
			"diff_summary":       diffSummary,
			"source_branch_id":   srcID,
			"source_branch_name": srcName,
			"target_branch_id":   tgtID,
			"target_branch_name": tgtName,
			"author_id":          authorID,
			"author_name":        authorName,
			"merged_by":          mergedBy,
			"merged_by_name":     mergedByName,
			"created_at":         createdAt.Format(time.RFC3339),
			"updated_at":         updatedAt.Format(time.RFC3339),
		})
	}

	c.JSON(http.StatusOK, gin.H{"pullRequests": prs})
}

func (h *BranchesHandler) openPR(c *gin.Context) {
	boardID := c.Param("boardId")
	user := extractBearerUser(c, h.tokens)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, &user.ID, user.Role)
	if access == nil || !access.Capabilities.CanOpenPR {
		c.JSON(http.StatusForbidden, gin.H{"error": "Fork or Edit permission required to open a PR"})
		return
	}

	var body struct {
		SourceBranchID string `json:"sourceBranchId"`
		TargetBranchID string `json:"targetBranchId"`
		Title          string `json:"title"`
		Description    string `json:"description"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}

	if body.SourceBranchID == "" || body.TargetBranchID == "" || body.SourceBranchID == body.TargetBranchID {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Distinct sourceBranchId and targetBranchId are required"})
		return
	}

	var srcSnap, tgtSnap []byte
	if err := h.pool.QueryRow(c.Request.Context(),
		`SELECT snapshot_json FROM board_branches WHERE board_id = $1 AND id = $2`,
		boardID, body.SourceBranchID,
	).Scan(&srcSnap); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Source or target branch not found"})
		return
	}
	if err := h.pool.QueryRow(c.Request.Context(),
		`SELECT snapshot_json FROM board_branches WHERE board_id = $1 AND id = $2`,
		boardID, body.TargetBranchID,
	).Scan(&tgtSnap); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Source or target branch not found"})
		return
	}

	diffSummary := branch.ComputeBranchDiff(
		branch.ParseSnapshotElements(srcSnap),
		branch.ParseSnapshotElements(tgtSnap),
	)
	diffJSON, _ := json.Marshal(diffSummary)

	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Merge branch changes"
	}
	desc := strings.TrimSpace(body.Description)

	prID := uuid.NewString()
	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO pull_requests (id, board_id, source_branch_id, target_branch_id, title, description, status, author_id, diff_summary)
		 VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, $8::jsonb)`,
		prID, boardID, body.SourceBranchID, body.TargetBranchID, title, desc, user.ID, string(diffJSON),
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to open pull request"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"id": prID, "diffSummary": diffSummary})
}

func (h *BranchesHandler) mergePR(c *gin.Context) {
	boardID := c.Param("boardId")
	prID := c.Param("prId")
	user := extractBearerUser(c, h.tokens)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, &user.ID, user.Role)
	if access == nil || !access.Capabilities.CanMergePR {
		c.JSON(http.StatusForbidden, gin.H{"error": "Edit or Owner permission required to merge a PR"})
		return
	}

	var status, sourceBranchID, targetBranchID string
	err := h.pool.QueryRow(c.Request.Context(),
		`SELECT status, source_branch_id, target_branch_id FROM pull_requests WHERE id = $1 AND board_id = $2`,
		prID, boardID,
	).Scan(&status, &sourceBranchID, &targetBranchID)
	if err != nil || status != "open" {
		c.JSON(http.StatusNotFound, gin.H{"error": "Open Pull Request not found"})
		return
	}

	var srcState, srcSnap, tgtState, tgtSnap []byte
	if err := h.pool.QueryRow(c.Request.Context(),
		`SELECT yjs_state, snapshot_json FROM board_branches WHERE id = $1`, sourceBranchID,
	).Scan(&srcState, &srcSnap); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Branch state missing"})
		return
	}
	if err := h.pool.QueryRow(c.Request.Context(),
		`SELECT yjs_state, snapshot_json FROM board_branches WHERE id = $1`, targetBranchID,
	).Scan(&tgtState, &tgtSnap); err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "Branch state missing"})
		return
	}

	mergedState, _ := collab.MergeUpdateLogs(tgtState, srcState)
	sourceUpdates := collab.DecodeUpdateLog(srcState)

	mergedElements := branch.MergeSnapshotElements(
		branch.ParseSnapshotElements(tgtSnap),
		branch.ParseSnapshotElements(srcSnap),
	)
	mergedSnapJSON, _ := json.Marshal(mergedElements)

	if _, err := h.pool.Exec(c.Request.Context(),
		`UPDATE board_branches SET yjs_state = $1, snapshot_json = $2::jsonb, updated_at = NOW() WHERE id = $3`,
		mergedState, string(mergedSnapJSON), targetBranchID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to persist merged branch"})
		return
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`UPDATE pull_requests SET status = 'merged', merged_by = $1, updated_at = NOW() WHERE id = $2`,
		user.ID, prID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to mark PR merged"})
		return
	}

	// Push merged updates live to any active WebSocket collaborators on the target branch.
	h.hub.BroadcastMergedUpdates(boardID, targetBranchID, sourceUpdates)

	c.JSON(http.StatusOK, gin.H{
		"ok":                 true,
		"mergedElementCount": len(mergedElements),
		"schemaVersion":      permissions.CurrentSchemaVersion,
	})
}

func (h *BranchesHandler) closePR(c *gin.Context) {
	boardID := c.Param("boardId")
	prID := c.Param("prId")
	user := extractBearerUser(c, h.tokens)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}

	access, _ := h.branchSvc.ResolveBoardAccess(c.Request.Context(), boardID, &user.ID, user.Role)
	if access == nil || !access.Capabilities.CanOpenPR {
		c.JSON(http.StatusForbidden, gin.H{"error": "Forbidden"})
		return
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`UPDATE pull_requests SET status = 'closed', updated_at = NOW() WHERE id = $1 AND board_id = $2`,
		prID, boardID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to close PR"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"ok": true})
}
