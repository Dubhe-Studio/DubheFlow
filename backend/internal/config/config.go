package config

import (
	"os"
	"strconv"
	"strings"
)

type S3Config struct {
	Endpoint       string
	Region         string
	Bucket         string
	AccessKeyID    string
	SecretAccessKey string
	PublicBaseURL  string
	ForcePathStyle bool
}

type GitHubOAuthConfig struct {
	Enabled      bool   `json:"enabled"`
	ClientID     string `json:"clientId"`
	ClientSecret string `json:"clientSecret"`
	CallbackURL  string `json:"callbackUrl"`
}

type Config struct {
	Port           int
	Host           string
	NodeEnv        string
	PublicBaseURL  string
	JWTSecret      string
	DatabaseURL    string
	AdminEmail     string
	AdminPassword  string
	AdminName      string
	UploadsDir     string
	FrontendDist   string
	S3             S3Config
	GitHubDefaults GitHubOAuthConfig
}

func envOrDefault(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok && v != "" {
		return v
	}
	return fallback
}

func Load() *Config {
	port := 3000
	if raw := os.Getenv("PORT"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			port = parsed
		}
	}

	forcePathStyle := true
	if raw, ok := os.LookupEnv("S3_FORCE_PATH_STYLE"); ok {
		forcePathStyle = raw == "true"
	}

	return &Config{
		Port:          port,
		Host:          envOrDefault("HOST", "0.0.0.0"),
		NodeEnv:       envOrDefault("NODE_ENV", "development"),
		PublicBaseURL: strings.TrimRight(envOrDefault("PUBLIC_BASE_URL", "http://localhost:5173"), "/"),
		JWTSecret:     envOrDefault("JWT_SECRET", "dubheflow-dev-secret-change-me"),
		DatabaseURL:   envOrDefault("DATABASE_URL", "postgres://dubheflow:dubheflow@localhost:5432/dubheflow"),
		AdminEmail:    envOrDefault("ADMIN_EMAIL", "admin@dubheflow.local"),
		AdminPassword: envOrDefault("ADMIN_PASSWORD", "ChangeMe123!"),
		AdminName:     envOrDefault("ADMIN_NAME", "Admin"),
		UploadsDir:    envOrDefault("UPLOADS_DIR", "uploads"),
		FrontendDist:  envOrDefault("FRONTEND_DIST", "../frontend/dist"),
		S3: S3Config{
			Endpoint:        os.Getenv("S3_ENDPOINT"),
			Region:          envOrDefault("S3_REGION", "auto"),
			Bucket:          os.Getenv("S3_BUCKET"),
			AccessKeyID:     os.Getenv("S3_ACCESS_KEY_ID"),
			SecretAccessKey: os.Getenv("S3_SECRET_ACCESS_KEY"),
			PublicBaseURL:   strings.TrimRight(os.Getenv("S3_PUBLIC_BASE_URL"), "/"),
			ForcePathStyle:  forcePathStyle,
		},
		GitHubDefaults: GitHubOAuthConfig{
			Enabled:      os.Getenv("GITHUB_OAUTH_ENABLED") == "true",
			ClientID:     os.Getenv("GITHUB_CLIENT_ID"),
			ClientSecret: os.Getenv("GITHUB_CLIENT_SECRET"),
			CallbackURL:  envOrDefault("GITHUB_CALLBACK_URL", "http://localhost:3000/api/auth/github/callback"),
		},
	}
}
