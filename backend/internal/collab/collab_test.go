package collab

import (
	"bytes"
	"testing"
)

func TestVarUintRoundTrip(t *testing.T) {
	cases := []uint64{0, 1, 127, 128, 300, 16384, 1<<28 + 42}
	for _, want := range cases {
		encoded := WriteVarUint(nil, want)
		got, n, err := ReadVarUint(encoded)
		if err != nil {
			t.Fatalf("ReadVarUint(%d) error: %v", want, err)
		}
		if got != want || n != len(encoded) {
			t.Fatalf("ReadVarUint(%d) = (%d, %d), want (%d, %d)", want, got, n, want, len(encoded))
		}
	}
}

func TestUpdateLogFramingAndMerge(t *testing.T) {
	legacyRaw := []byte{1, 2, 3, 4, 5}
	decodedLegacy := DecodeUpdateLog(legacyRaw)
	if len(decodedLegacy) != 1 || !bytes.Equal(decodedLegacy[0], legacyRaw) {
		t.Fatalf("legacy decode failed: %v", decodedLegacy)
	}

	u1 := []byte{10, 20, 30}
	u2 := []byte{40, 50}
	framed := EncodeUpdateLog([][]byte{u1, EmptyYjsUpdate, u2})
	decoded := DecodeUpdateLog(framed)
	if len(decoded) != 2 || !bytes.Equal(decoded[0], u1) || !bytes.Equal(decoded[1], u2) {
		t.Fatalf("framed decode mismatch: %v", decoded)
	}

	mergedRaw, mergedList := MergeUpdateLogs(legacyRaw, framed)
	if len(mergedList) != 3 {
		t.Fatalf("expected 3 merged updates, got %d", len(mergedList))
	}
	reDecoded := DecodeUpdateLog(mergedRaw)
	if len(reDecoded) != 3 || !bytes.Equal(reDecoded[0], legacyRaw) || !bytes.Equal(reDecoded[2], u2) {
		t.Fatalf("re-decoded merged log mismatch: %v", reDecoded)
	}
}

func TestParseRoomName(t *testing.T) {
	boardID, branchID, ok := ParseRoomName("/board:abc-123:branch:def-456")
	if !ok || boardID != "abc-123" || branchID != "def-456" {
		t.Fatalf("unexpected parse result: %q %q %v", boardID, branchID, ok)
	}
	if _, _, ok := ParseRoomName("invalid-room"); ok {
		t.Fatalf("expected invalid room to fail")
	}
}
