package auth

import (
	"context"
	"encoding/json"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/config"
	"github.com/jackc/pgx/v5/pgxpool"
)

type OAuthStore struct {
	pool     *pgxpool.Pool
	defaults config.GitHubOAuthConfig
}

func NewOAuthStore(pool *pgxpool.Pool, defaults config.GitHubOAuthConfig) *OAuthStore {
	return &OAuthStore{pool: pool, defaults: defaults}
}

func (s *OAuthStore) GetGitHubConfig(ctx context.Context) (config.GitHubOAuthConfig, error) {
	var raw []byte
	err := s.pool.QueryRow(ctx, `SELECT value FROM system_settings WHERE key = 'github_oauth'`).Scan(&raw)
	if err != nil {
		return s.defaults, nil
	}
	var cfg config.GitHubOAuthConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return s.defaults, nil
	}
	return cfg, nil
}

func (s *OAuthStore) SaveGitHubConfig(ctx context.Context, next config.GitHubOAuthConfig) (config.GitHubOAuthConfig, error) {
	encoded, err := json.Marshal(next)
	if err != nil {
		return next, err
	}
	_, err = s.pool.Exec(ctx,
		`INSERT INTO system_settings (key, value, updated_at)
		 VALUES ('github_oauth', $1::jsonb, NOW())
		 ON CONFLICT (key) DO UPDATE SET value = $1::jsonb, updated_at = NOW()`,
		string(encoded),
	)
	return next, err
}
