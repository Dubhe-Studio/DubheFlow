package collab

import (
	"bytes"
	"encoding/binary"
)

// Magic header for DubheFlow pure-Go framed Yjs update log.
// Format: "DFY1" + repeated [uint32 big-endian len][raw Yjs update bytes].
// Any stored BYTEA that does not start with "DFY1" is treated as a legacy
// single raw Yjs update (from the previous Node.js/Hocuspocus backend).
var stateLogMagic = []byte{'D', 'F', 'Y', '1'}

// EmptyYjsUpdate is the canonical Y.encodeStateAsUpdate(new Y.Doc()) payload.
var EmptyYjsUpdate = []byte{0, 0}

// DecodeUpdateLog extracts all Yjs binary updates from either a DFY1 framed log
// or a legacy single raw Yjs update buffer.
func DecodeUpdateLog(raw []byte) [][]byte {
	if len(raw) == 0 {
		return nil
	}
	if len(raw) >= len(stateLogMagic) && bytes.Equal(raw[:len(stateLogMagic)], stateLogMagic) {
		var updates [][]byte
		offset := len(stateLogMagic)
		for offset+4 <= len(raw) {
			uLen := int(binary.BigEndian.Uint32(raw[offset : offset+4]))
			offset += 4
			if uLen <= 0 || offset+uLen > len(raw) {
				break
			}
			u := make([]byte, uLen)
			copy(u, raw[offset:offset+uLen])
			updates = append(updates, u)
			offset += uLen
		}
		return updates
	}
	// Legacy raw single Yjs update from Hocuspocus/Node
	cp := make([]byte, len(raw))
	copy(cp, raw)
	return [][]byte{cp}
}

// EncodeUpdateLog serializes a slice of Yjs binary updates into DFY1 framed format.
func EncodeUpdateLog(updates [][]byte) []byte {
	if len(updates) == 0 {
		return nil
	}
	total := len(stateLogMagic)
	for _, u := range updates {
		if len(u) == 0 || bytes.Equal(u, EmptyYjsUpdate) {
			continue
		}
		total += 4 + len(u)
	}
	if total == len(stateLogMagic) {
		return nil
	}

	out := make([]byte, 0, total)
	out = append(out, stateLogMagic...)
	var lenBuf [4]byte
	for _, u := range updates {
		if len(u) == 0 || bytes.Equal(u, EmptyYjsUpdate) {
			continue
		}
		binary.BigEndian.PutUint32(lenBuf[:], uint32(len(u)))
		out = append(out, lenBuf[:]...)
		out = append(out, u...)
	}
	return out
}

// MergeUpdateLogs merges target and source Yjs update logs in CRDT-safe order,
// deduplicating identical binary updates.
func MergeUpdateLogs(targetRaw, sourceRaw []byte) ([]byte, [][]byte) {
	targetUpdates := DecodeUpdateLog(targetRaw)
	sourceUpdates := DecodeUpdateLog(sourceRaw)

	merged := make([][]byte, 0, len(targetUpdates)+len(sourceUpdates))
	seen := make(map[string]struct{}, len(targetUpdates)+len(sourceUpdates))

	appendUnique := func(list [][]byte) {
		for _, u := range list {
			if len(u) == 0 || bytes.Equal(u, EmptyYjsUpdate) {
				continue
			}
			key := string(u)
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			merged = append(merged, u)
		}
	}

	appendUnique(targetUpdates)
	appendUnique(sourceUpdates)

	return EncodeUpdateLog(merged), merged
}
