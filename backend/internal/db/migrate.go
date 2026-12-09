package db

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/config"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

const migrationSQL = `
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  github_id TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS boards (
  id UUID PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  default_permission TEXT NOT NULL DEFAULT 'read' CHECK (default_permission IN ('read', 'fork', 'edit')),
  schema_version INT NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS board_permissions (
  board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL CHECK (permission IN ('read', 'fork', 'edit')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (board_id, user_id)
);

CREATE TABLE IF NOT EXISTS board_branches (
  id UUID PRIMARY KEY,
  board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  parent_branch_id UUID REFERENCES board_branches(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  yjs_state BYTEA,
  snapshot_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (board_id, name)
);

CREATE TABLE IF NOT EXISTS pull_requests (
  id UUID PRIMARY KEY,
  board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  source_branch_id UUID NOT NULL REFERENCES board_branches(id) ON DELETE CASCADE,
  target_branch_id UUID NOT NULL REFERENCES board_branches(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'merged', 'closed')),
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  merged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  diff_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS board_snapshots (
  id UUID PRIMARY KEY,
  board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES board_branches(id) ON DELETE CASCADE,
  schema_version INT NOT NULL DEFAULT 2,
  yjs_state BYTEA NOT NULL,
  elements_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assets (
  id UUID PRIMARY KEY,
  board_id UUID REFERENCES boards(id) ON DELETE SET NULL,
  uploader_id UUID REFERENCES users(id) ON DELETE SET NULL,
  storage_provider TEXT NOT NULL,
  object_key TEXT NOT NULL,
  public_url TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_board_branches_board_id ON board_branches(board_id);
CREATE INDEX IF NOT EXISTS idx_pull_requests_board_id ON pull_requests(board_id);
CREATE INDEX IF NOT EXISTS idx_board_snapshots_branch_id ON board_snapshots(branch_id);
`

func RunMigrations(ctx context.Context, pool *pgxpool.Pool, cfg *config.Config) error {
	if _, err := pool.Exec(ctx, migrationSQL); err != nil {
		return fmt.Errorf("run schema migration: %w", err)
	}

	ghBytes, err := json.Marshal(cfg.GitHubDefaults)
	if err != nil {
		return fmt.Errorf("marshal github defaults: %w", err)
	}
	if _, err := pool.Exec(ctx,
		`INSERT INTO system_settings (key, value)
		 VALUES ('github_oauth', $1::jsonb)
		 ON CONFLICT (key) DO NOTHING`,
		string(ghBytes),
	); err != nil {
		return fmt.Errorf("seed github oauth settings: %w", err)
	}

	var existingID string
	err = pool.QueryRow(ctx, `SELECT id FROM users WHERE role = 'admin' LIMIT 1`).Scan(&existingID)
	if err != nil {
		// No admin user exists yet; bootstrap initial admin & welcome board.
		adminID := uuid.NewString()
		passwordHash, hashErr := auth.HashPassword(cfg.AdminPassword)
		if hashErr != nil {
			return fmt.Errorf("hash initial admin password: %w", hashErr)
		}

		if _, err := pool.Exec(ctx,
			`INSERT INTO users (id, email, name, password_hash, role)
			 VALUES ($1, $2, $3, $4, 'admin')
			 ON CONFLICT (email) DO NOTHING`,
			adminID, strings.ToLower(cfg.AdminEmail), cfg.AdminName, passwordHash,
		); err != nil {
			return fmt.Errorf("insert initial admin: %w", err)
		}

		boardID := uuid.NewString()
		branchID := uuid.NewString()
		if _, err := pool.Exec(ctx,
			`INSERT INTO boards (id, title, description, owner_id, default_permission)
			 VALUES ($1, $2, $3, $4, 'fork')`,
			boardID,
			"Welcome to DubheFlow",
			"Default starter whiteboard supporting real-time collaboration and branching.",
			adminID,
		); err != nil {
			return fmt.Errorf("insert welcome board: %w", err)
		}

		if _, err := pool.Exec(ctx,
			`INSERT INTO board_branches (id, board_id, name, is_default, created_by)
			 VALUES ($1, $2, 'main', TRUE, $3)`,
			branchID, boardID, adminID,
		); err != nil {
			return fmt.Errorf("insert default main branch: %w", err)
		}
	}

	return nil
}
