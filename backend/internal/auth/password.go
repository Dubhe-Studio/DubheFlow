package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"strings"

	"golang.org/x/crypto/scrypt"
)

const (
	scryptN      = 16384 // Matches Node.js crypto.scryptSync default N
	scryptR      = 8     // Matches Node.js crypto.scryptSync default r
	scryptP      = 1     // Matches Node.js crypto.scryptSync default p
	scryptKeyLen = 64
)

// HashPassword produces "<saltHex>:<derivedHex>" compatible with the legacy Node.js backend.
func HashPassword(password string) (string, error) {
	saltBytes := make([]byte, 16)
	if _, err := rand.Read(saltBytes); err != nil {
		return "", fmt.Errorf("generate salt: %w", err)
	}
	saltHex := hex.EncodeToString(saltBytes)
	derived, err := scrypt.Key([]byte(password), []byte(saltHex), scryptN, scryptR, scryptP, scryptKeyLen)
	if err != nil {
		return "", fmt.Errorf("derive scrypt key: %w", err)
	}
	return saltHex + ":" + hex.EncodeToString(derived), nil
}

// VerifyPassword verifies a password against "<saltHex>:<derivedHex>" in constant time.
func VerifyPassword(password string, storedHash *string) bool {
	if storedHash == nil || !strings.Contains(*storedHash, ":") {
		return false
	}
	parts := strings.SplitN(*storedHash, ":", 2)
	saltHex, keyHex := parts[0], parts[1]

	storedBytes, err := hex.DecodeString(keyHex)
	if err != nil {
		return false
	}
	derived, err := scrypt.Key([]byte(password), []byte(saltHex), scryptN, scryptR, scryptP, scryptKeyLen)
	if err != nil || len(derived) != len(storedBytes) {
		return false
	}
	return subtle.ConstantTimeCompare(derived, storedBytes) == 1
}
