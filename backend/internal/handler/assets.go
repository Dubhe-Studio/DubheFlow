package handler

import (
	"io"
	"net/http"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/storage"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

const maxUploadBytes = 15 * 1024 * 1024 // 15 MB

type AssetsHandler struct {
	pool    *pgxpool.Pool
	tokens  *auth.TokenService
	storage *storage.Service
}

func NewAssetsHandler(pool *pgxpool.Pool, tokens *auth.TokenService, storageSvc *storage.Service) *AssetsHandler {
	return &AssetsHandler{pool: pool, tokens: tokens, storage: storageSvc}
}

func (h *AssetsHandler) RegisterRoutes(r *gin.Engine) {
	r.POST("/api/assets/upload", h.upload)
}

func (h *AssetsHandler) upload(c *gin.Context) {
	user := extractBearerUser(c, h.tokens)
	if user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Authentication required"})
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxUploadBytes+1024*1024)
	fileHeader, err := c.FormFile("file")
	if err != nil {
		// Fallback: accept the first uploaded file under any form field name (matches @fastify/multipart req.file())
		form, formErr := c.MultipartForm()
		if formErr != nil || form == nil || len(form.File) == 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "Image file is required"})
			return
		}
		for _, files := range form.File {
			if len(files) > 0 {
				fileHeader = files[0]
				break
			}
		}
	}
	if fileHeader == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Image file is required"})
		return
	}
	if fileHeader.Size > maxUploadBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "File exceeds 15 MB limit"})
		return
	}

	src, err := fileHeader.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Failed to read uploaded file"})
		return
	}
	defer src.Close()

	data, err := io.ReadAll(io.LimitReader(src, maxUploadBytes+1))
	if err != nil || len(data) > maxUploadBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "File exceeds 15 MB limit"})
		return
	}

	mimeType := fileHeader.Header.Get("Content-Type")
	if !storage.IsAllowedImageMime(mimeType) {
		mimeType = http.DetectContentType(data)
	}
	if !storage.IsAllowedImageMime(mimeType) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Unsupported image type: " + mimeType})
		return
	}

	boardID := c.PostForm("boardId")
	uploaded, err := h.storage.UploadImage(c.Request.Context(), data, mimeType, boardID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to store image asset"})
		return
	}

	assetID := uuid.NewString()
	var boardIDArg any
	if boardID != "" {
		boardIDArg = boardID
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO assets (id, board_id, uploader_id, storage_provider, object_key, public_url, mime_type, size_bytes)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		assetID, boardIDArg, user.ID, uploaded.Provider, uploaded.ObjectKey, uploaded.PublicURL, uploaded.MimeType, uploaded.SizeBytes,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to record image asset"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"assetId":   assetID,
		"url":       uploaded.PublicURL,
		"provider":  uploaded.Provider,
		"mimeType":  uploaded.MimeType,
		"sizeBytes": uploaded.SizeBytes,
	})
}
