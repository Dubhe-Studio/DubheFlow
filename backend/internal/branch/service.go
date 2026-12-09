package branch

import (
	"context"
	"encoding/json"
	"sort"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/permissions"
	"github.com/jackc/pgx/v5/pgxpool"
)

type ResolvedBoardAccess struct {
	BoardID      string                   `json:"boardId"`
	OwnerID      string                   `json:"ownerId"`
	Tier         permissions.Tier         `json:"tier"`
	IsOwner      bool                     `json:"isOwner"`
	Capabilities permissions.Capabilities `json:"capabilities"`
}

type DiffSummary struct {
	Added         []string `json:"added"`
	Modified      []string `json:"modified"`
	Removed       []string `json:"removed"`
	AddedCount    int      `json:"addedCount"`
	ModifiedCount int      `json:"modifiedCount"`
	RemovedCount  int      `json:"removedCount"`
}

type Service struct {
	pool *pgxpool.Pool
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool}
}

func (s *Service) ResolveBoardAccess(ctx context.Context, boardID string, userID *string, userRole string) (*ResolvedBoardAccess, error) {
	var id, ownerID, defaultPerm string
	err := s.pool.QueryRow(ctx,
		`SELECT id, owner_id, default_permission FROM boards WHERE id = $1`,
		boardID,
	).Scan(&id, &ownerID, &defaultPerm)
	if err != nil {
		return nil, nil
	}

	isOwner := userID != nil && (*userID == ownerID || userRole == "admin")
	tier := permissions.Tier(defaultPerm)

	if userID != nil && !isOwner {
		var explicitPerm string
		if err := s.pool.QueryRow(ctx,
			`SELECT permission FROM board_permissions WHERE board_id = $1 AND user_id = $2`,
			boardID, *userID,
		).Scan(&explicitPerm); err == nil && permissions.IsValidTier(explicitPerm) {
			tier = permissions.Tier(explicitPerm)
		}
	}

	effectiveTier := tier
	if isOwner {
		effectiveTier = permissions.TierEdit
	}

	return &ResolvedBoardAccess{
		BoardID:      id,
		OwnerID:      ownerID,
		Tier:         effectiveTier,
		IsOwner:      isOwner,
		Capabilities: permissions.GetCapabilities(effectiveTier, isOwner),
	}, nil
}

// ParseSnapshotElements parses a JSON array of board elements into a slice of maps.
func ParseSnapshotElements(raw []byte) []map[string]any {
	if len(raw) == 0 {
		return []map[string]any{}
	}
	var list []map[string]any
	if err := json.Unmarshal(raw, &list); err != nil {
		return []map[string]any{}
	}
	if list == nil {
		return []map[string]any{}
	}
	return list
}

func elementID(el map[string]any) string {
	if v, ok := el["id"].(string); ok {
		return v
	}
	return ""
}

func elementZIndex(el map[string]any) float64 {
	if v, ok := el["zIndex"].(float64); ok {
		return v
	}
	return 0
}

// ComputeBranchDiff compares source and target board element snapshots.
func ComputeBranchDiff(sourceElements, targetElements []map[string]any) DiffSummary {
	sourceMap := make(map[string]string, len(sourceElements))
	for _, el := range sourceElements {
		id := elementID(el)
		if id == "" {
			continue
		}
		b, _ := json.Marshal(el)
		sourceMap[id] = string(b)
	}

	targetMap := make(map[string]string, len(targetElements))
	for _, el := range targetElements {
		id := elementID(el)
		if id == "" {
			continue
		}
		b, _ := json.Marshal(el)
		targetMap[id] = string(b)
	}

	added := []string{}
	modified := []string{}
	removed := []string{}

	for id, srcJSON := range sourceMap {
		tgtJSON, exists := targetMap[id]
		if !exists {
			added = append(added, id)
		} else if srcJSON != tgtJSON {
			modified = append(modified, id)
		}
	}
	for id := range targetMap {
		if _, exists := sourceMap[id]; !exists {
			removed = append(removed, id)
		}
	}

	sort.Strings(added)
	sort.Strings(modified)
	sort.Strings(removed)

	return DiffSummary{
		Added:         added,
		Modified:      modified,
		Removed:       removed,
		AddedCount:    len(added),
		ModifiedCount: len(modified),
		RemovedCount:  len(removed),
	}
}

// MergeSnapshotElements merges source elements onto target elements by ID and sorts by zIndex.
func MergeSnapshotElements(targetElements, sourceElements []map[string]any) []map[string]any {
	byID := make(map[string]map[string]any, len(targetElements)+len(sourceElements))
	for _, el := range targetElements {
		if id := elementID(el); id != "" {
			byID[id] = el
		}
	}
	for _, el := range sourceElements {
		if id := elementID(el); id != "" {
			byID[id] = el
		}
	}

	merged := make([]map[string]any, 0, len(byID))
	for _, el := range byID {
		merged = append(merged, el)
	}
	sort.SliceStable(merged, func(i, j int) bool {
		zi, zj := elementZIndex(merged[i]), elementZIndex(merged[j])
		if zi != zj {
			return zi < zj
		}
		return elementID(merged[i]) < elementID(merged[j])
	})
	return merged
}
