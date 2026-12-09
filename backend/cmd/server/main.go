package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/branch"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/collab"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/config"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/db"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/handler"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/storage"
)

func main() {
	cfg := config.Load()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		cancel()
		log.Fatalf("Failed to connect to PostgreSQL: %v", err)
	}
	defer pool.Close()

	if err := db.RunMigrations(ctx, pool, cfg); err != nil {
		cancel()
		log.Fatalf("Failed to run database migrations: %v", err)
	}
	cancel()

	tokens := auth.NewTokenService(cfg.JWTSecret)
	oauthStore := auth.NewOAuthStore(pool, cfg.GitHubDefaults)
	branchSvc := branch.NewService(pool)
	storageSvc := storage.NewService(cfg)
	hub := collab.NewHub(pool, tokens, branchSvc)

	router := handler.NewRouter(cfg, pool, tokens, oauthStore, branchSvc, storageSvc, hub)

	addr := fmt.Sprintf("%s:%d", cfg.Host, cfg.Port)
	srv := &http.Server{
		Addr:              addr,
		Handler:           router,
		ReadHeaderTimeout: 15 * time.Second,
	}

	go func() {
		log.Printf("DubheFlow Go server running on http://%s", addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Server listen error: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("Graceful shutdown error: %v", err)
	}
}
