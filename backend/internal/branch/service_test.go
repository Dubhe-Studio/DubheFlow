package branch

import (
	"testing"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
)

func TestComputeBranchDiffAndMerge(t *testing.T) {
	target := []map[string]any{
		{"id": "el-1", "type": "rect", "zIndex": float64(1), "x": float64(10)},
		{"id": "el-2", "type": "text", "zIndex": float64(2), "text": "old"},
	}
	source := []map[string]any{
		{"id": "el-2", "type": "text", "zIndex": float64(2), "text": "new"},
		{"id": "el-3", "type": "ellipse", "zIndex": float64(3)},
	}

	diff := ComputeBranchDiff(source, target)
	if diff.AddedCount != 1 || diff.ModifiedCount != 1 || diff.RemovedCount != 1 {
		t.Fatalf("unexpected diff counts: %+v", diff)
	}

	merged := MergeSnapshotElements(target, source)
	if len(merged) != 3 {
		t.Fatalf("expected 3 merged elements, got %d", len(merged))
	}
	if merged[1]["text"] != "new" {
		t.Fatalf("expected source modification to take precedence, got %v", merged[1]["text"])
	}
}

func TestScryptPasswordRoundTrip(t *testing.T) {
	hash, err := auth.HashPassword("ChangeMe123!")
	if err != nil {
		t.Fatalf("HashPassword error: %v", err)
	}
	if !auth.VerifyPassword("ChangeMe123!", &hash) {
		t.Fatalf("expected password to verify")
	}
	if auth.VerifyPassword("WrongPass!", &hash) {
		t.Fatalf("expected wrong password to fail")
	}
}
