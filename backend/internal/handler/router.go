package handler

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/branch"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/collab"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/config"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/storage"
	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
)

func NewRouter(
	cfg *config.Config,
	pool *pgxpool.Pool,
	tokens *auth.TokenService,
	oauth *auth.OAuthStore,
	branchSvc *branch.Service,
	storageSvc *storage.Service,
	hub *collab.Hub,
) *gin.Engine {
	if cfg.NodeEnv == "production" {
		gin.SetMode(gin.ReleaseMode)
	}

	r := gin.Default()
	r.MaxMultipartMemory = maxUploadBytes

	r.Use(cors.New(cors.Config{
		AllowOriginFunc:  func(origin string) bool { return true },
		AllowMethods:     []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Accept", "Authorization"},
		AllowCredentials: true,
		MaxAge:           12 * time.Hour,
	}))

	// Local fallback uploads directory
	_ = os.MkdirAll(cfg.UploadsDir, 0o755)
	r.Static("/uploads", cfg.UploadsDir)

	r.GET("/api/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"status":    "ok",
			"service":   "dubheflow",
			"runtime":   "go",
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
	})

	NewAuthHandler(pool, cfg, tokens, oauth).RegisterRoutes(r)
	NewAdminHandler(tokens, oauth).RegisterRoutes(r)
	NewBoardsHandler(pool, tokens, branchSvc).RegisterRoutes(r)
	NewBranchesHandler(pool, tokens, branchSvc, hub).RegisterRoutes(r)
	NewAssetsHandler(pool, tokens, storageSvc).RegisterRoutes(r)

	// y-websocket collaboration endpoint: ws(s)://<host>/collab/board:<boardId>:branch:<branchId>?token=<jwt>
	r.GET("/collab/*room", func(c *gin.Context) {
		hub.HandleWebSocket(c.Writer, c.Request, c.Param("room"))
	})

	// Serve built Vue SPA in production / Docker container
	frontendDist, _ := filepath.Abs(cfg.FrontendDist)
	if info, err := os.Stat(frontendDist); err == nil && info.IsDir() {
		r.NoRoute(func(c *gin.Context) {
			reqPath := c.Request.URL.Path
			if strings.HasPrefix(reqPath, "/api/") || strings.HasPrefix(reqPath, "/collab") {
				c.JSON(http.StatusNotFound, gin.H{"error": "Not found"})
				return
			}

			cleaned := filepath.Clean(strings.TrimPrefix(reqPath, "/"))
			candidate := filepath.Join(frontendDist, cleaned)
			if cleaned != "." && strings.HasPrefix(candidate, frontendDist) {
				if st, err := os.Stat(candidate); err == nil && !st.IsDir() {
					c.File(candidate)
					return
				}
			}
			c.File(filepath.Join(frontendDist, "index.html"))
		})
	}

	return r
}
