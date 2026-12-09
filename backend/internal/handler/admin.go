package handler

import (
	"net/http"
	"strings"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/config"
	"github.com/gin-gonic/gin"
)

type AdminHandler struct {
	tokens *auth.TokenService
	oauth  *auth.OAuthStore
}

func NewAdminHandler(tokens *auth.TokenService, oauth *auth.OAuthStore) *AdminHandler {
	return &AdminHandler{tokens: tokens, oauth: oauth}
}

func (h *AdminHandler) RegisterRoutes(r *gin.Engine) {
	r.GET("/api/admin/settings/github-oauth", h.getGitHubOAuth)
	r.PUT("/api/admin/settings/github-oauth", h.updateGitHubOAuth)
}

func (h *AdminHandler) getGitHubOAuth(c *gin.Context) {
	user := extractBearerUser(c, h.tokens)
	if user == nil || user.Role != "admin" {
		c.JSON(http.StatusForbidden, gin.H{"error": "Administrator privileges required"})
		return
	}
	cfg, _ := h.oauth.GetGitHubConfig(c.Request.Context())
	c.JSON(http.StatusOK, gin.H{
		"enabled":                cfg.Enabled,
		"clientId":               cfg.ClientID,
		"clientSecretConfigured": cfg.ClientSecret != "",
		"callbackUrl":            cfg.CallbackURL,
	})
}

func (h *AdminHandler) updateGitHubOAuth(c *gin.Context) {
	user := extractBearerUser(c, h.tokens)
	if user == nil || user.Role != "admin" {
		c.JSON(http.StatusForbidden, gin.H{"error": "Administrator privileges required"})
		return
	}

	var body struct {
		Enabled      *bool   `json:"enabled"`
		ClientID     *string `json:"clientId"`
		ClientSecret *string `json:"clientSecret"`
		CallbackURL  *string `json:"callbackUrl"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}

	current, _ := h.oauth.GetGitHubConfig(c.Request.Context())
	next := config.GitHubOAuthConfig{
		Enabled:      current.Enabled,
		ClientID:     current.ClientID,
		ClientSecret: current.ClientSecret,
		CallbackURL:  current.CallbackURL,
	}
	if body.Enabled != nil {
		next.Enabled = *body.Enabled
	}
	if body.ClientID != nil {
		next.ClientID = strings.TrimSpace(*body.ClientID)
	}
	if body.ClientSecret != nil && strings.TrimSpace(*body.ClientSecret) != "" {
		next.ClientSecret = strings.TrimSpace(*body.ClientSecret)
	}
	if body.CallbackURL != nil {
		next.CallbackURL = strings.TrimSpace(*body.CallbackURL)
	}

	updated, err := h.oauth.SaveGitHubConfig(c.Request.Context(), next)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save GitHub OAuth settings"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"enabled":                updated.Enabled,
		"clientId":               updated.ClientID,
		"clientSecretConfigured": updated.ClientSecret != "",
		"callbackUrl":            updated.CallbackURL,
	})
}
