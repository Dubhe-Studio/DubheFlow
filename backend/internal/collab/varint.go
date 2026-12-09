package collab

import "errors"

var (
	ErrTruncatedVarUint = errors.New("truncated varuint")
	ErrTruncatedBytes   = errors.New("truncated byte slice")
)

// WriteVarUint appends a lib0-compatible unsigned variable-length integer.
func WriteVarUint(buf []byte, v uint64) []byte {
	for v > 0x7f {
		buf = append(buf, byte(0x80|(v&0x7f)))
		v >>= 7
	}
	return append(buf, byte(v&0x7f))
}

// ReadVarUint reads a lib0-compatible unsigned variable-length integer.
func ReadVarUint(data []byte) (uint64, int, error) {
	var result uint64
	var shift uint
	for i, b := range data {
		result |= uint64(b&0x7f) << shift
		if b < 0x80 {
			return result, i + 1, nil
		}
		shift += 7
		if shift >= 64 {
			return 0, 0, ErrTruncatedVarUint
		}
	}
	return 0, 0, ErrTruncatedVarUint
}

// WriteVarUint8Array appends a length-prefixed byte slice in lib0 format.
func WriteVarUint8Array(buf []byte, payload []byte) []byte {
	buf = WriteVarUint(buf, uint64(len(payload)))
	return append(buf, payload...)
}

// ReadVarUint8Array reads a length-prefixed byte slice in lib0 format.
func ReadVarUint8Array(data []byte) ([]byte, int, error) {
	length, n, err := ReadVarUint(data)
	if err != nil {
		return nil, 0, err
	}
	end := n + int(length)
	if end < n || end > len(data) {
		return nil, 0, ErrTruncatedBytes
	}
	out := make([]byte, int(length))
	copy(out, data[n:end])
	return out, end, nil
}
