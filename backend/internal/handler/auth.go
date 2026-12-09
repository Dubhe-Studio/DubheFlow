package handler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/auth"
	"github.com/Dubhe-Studio/DubheFlow/backend/internal/config"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type AuthHandler struct {
	pool   *pgxpool.Pool
	cfg    *config.Config
	tokens *auth.TokenService
	oauth  *auth.OAuthStore
	client *http.Client
}

func NewAuthHandler(pool *pgxpool.Pool, cfg *config.Config, tokens *auth.TokenService, oauth *auth.OAuthStore) *AuthHandler {
	return &AuthHandler{
		pool:   pool,
		cfg:    cfg,
		tokens: tokens,
		oauth:  oauth,
		client: &http.Client{Timeout: 15 * time.Second},
	}
}

func extractBearerUser(c *gin.Context, tokens *auth.TokenService) *auth.AuthUser {
	header := c.GetHeader("Authorization")
	if !strings.HasPrefix(header, "Bearer ") {
		return nil
	}
	return tokens.Verify(strings.TrimSpace(strings.TrimPrefix(header, "Bearer ")))
}

func (h *AuthHandler) RegisterRoutes(r *gin.Engine) {
	r.GET("/api/auth/providers", h.providers)
	r.POST("/api/auth/register", h.register)
	r.POST("/api/auth/login", h.login)
	r.GET("/api/auth/me", h.me)
	r.GET("/api/auth/github", h.githubLogin)
	r.GET("/api/auth/github/callback", h.githubCallback)
}

func (h *AuthHandler) providers(c *gin.Context) {
	gh, _ := h.oauth.GetGitHubConfig(c.Request.Context())
	c.JSON(http.StatusOK, gin.H{
		"github": gin.H{
			"enabled": gh.Enabled && gh.ClientID != "" && gh.ClientSecret != "",
		},
	})
}

func (h *AuthHandler) register(c *gin.Context) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
		Name     string `json:"name"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}

	email := strings.ToLower(strings.TrimSpace(body.Email))
	password := body.Password
	name := strings.TrimSpace(body.Name)
	if name == "" && email != "" {
		name = strings.SplitN(email, "@", 2)[0]
	}
	if name == "" {
		name = "User"
	}

	if email == "" || !strings.Contains(email, "@") || len(password) < 6 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Valid email and password (min 6 chars) are required"})
		return
	}

	var existing string
	if err := h.pool.QueryRow(c.Request.Context(), `SELECT id FROM users WHERE email = $1`, email).Scan(&existing); err == nil {
		c.JSON(http.StatusConflict, gin.H{"error": "Email already registered"})
		return
	}

	id := uuid.NewString()
	passwordHash, err := auth.HashPassword(password)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to hash password"})
		return
	}

	if _, err := h.pool.Exec(c.Request.Context(),
		`INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, 'user')`,
		id, email, name, passwordHash,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to register user"})
		return
	}

	user := auth.AuthUser{ID: id, Email: email, Name: name, Role: "user", AvatarURL: nil}
	token, err := h.tokens.Sign(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to sign token"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"token": token, "user": user})
}

func (h *AuthHandler) login(c *gin.Context) {
	var body struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid JSON body"})
		return
	}

	email := strings.ToLower(strings.TrimSpace(body.Email))
	if email == "" || body.Password == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Email and password are required"})
		return
	}

	var user auth.AuthUser
	var passwordHash *string
	err := h.pool.QueryRow(c.Request.Context(),
		`SELECT id, email, name, role, avatar_url, password_hash FROM users WHERE email = $1`,
		email,
	).Scan(&user.ID, &user.Email, &user.Name, &user.Role, &user.AvatarURL, &passwordHash)
	if err != nil || !auth.VerifyPassword(body.Password, passwordHash) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid credentials"})
		return
	}

	token, err := h.tokens.Sign(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to sign token"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"token": token, "user": user})
}

func (h *AuthHandler) me(c *gin.Context) {
	tokenUser := extractBearerUser(c, h.tokens)
	if tokenUser == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Unauthorized"})
		return
	}

	var user auth.AuthUser
	err := h.pool.QueryRow(c.Request.Context(),
		`SELECT id, email, name, role, avatar_url FROM users WHERE id = $1`,
		tokenUser.ID,
	).Scan(&user.ID, &user.Email, &user.Name, &user.Role, &user.AvatarURL)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "User not found"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"user": user})
}

func (h *AuthHandler) githubLogin(c *gin.Context) {
	gh, _ := h.oauth.GetGitHubConfig(c.Request.Context())
	if !gh.Enabled || gh.ClientID == "" || gh.ClientSecret == "" {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "GitHub OAuth is not enabled by administrator"})
		return
	}

	params := url.Values{}
	params.Set("client_id", gh.ClientID)
	params.Set("redirect_uri", gh.CallbackURL)
	params.Set("scope", "read:user user:email")
	c.Redirect(http.StatusFound, "https://github.com/login/oauth/authorize?"+params.Encode())
}

func (h *AuthHandler) githubCallback(c *gin.Context) {
	code := c.Query("code")
	gh, _ := h.oauth.GetGitHubConfig(c.Request.Context())
	if !gh.Enabled || gh.ClientID == "" || gh.ClientSecret == "" || code == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Invalid GitHub OAuth callback"})
		return
	}

	reqBody, _ := json.Marshal(map[string]string{
		"client_id":     gh.ClientID,
		"client_secret": gh.ClientSecret,
		"code":          code,
		"redirect_uri":  gh.CallbackURL,
	})
	tokenReq, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, "https://github.com/login/oauth/access_token", bytes.NewReader(reqBody))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to construct OAuth request"})
		return
	}
	tokenReq.Header.Set("Accept", "application/json")
	tokenReq.Header.Set("Content-Type", "application/json")

	tokenResp, err := h.client.Do(tokenReq)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Failed to exchange GitHub OAuth token"})
		return
	}
	defer tokenResp.Body.Close()

	var tokenPayload struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(tokenResp.Body).Decode(&tokenPayload); err != nil || tokenPayload.AccessToken == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Failed to exchange GitHub OAuth token"})
		return
	}

	userReq, _ := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, "https://api.github.com/user", nil)
	userReq.Header.Set("Authorization", "Bearer "+tokenPayload.AccessToken)
	userReq.Header.Set("Accept", "application/vnd.github+json")
	userReq.Header.Set("User-Agent", "DubheFlow")

	userResp, err := h.client.Do(userReq)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Failed to fetch GitHub profile"})
		return
	}
	defer userResp.Body.Close()

	var ghUser struct {
		ID        int64   `json:"id"`
		Login     string  `json:"login"`
		Name      string  `json:"name"`
		Email     string  `json:"email"`
		AvatarURL *string `json:"avatar_url"`
	}
	if err := json.NewDecoder(userResp.Body).Decode(&ghUser); err != nil || ghUser.ID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid GitHub user payload"})
		return
	}

	githubID := fmt.Sprintf("%d", ghUser.ID)
	email := strings.ToLower(ghUser.Email)
	if email == "" {
		email = strings.ToLower(ghUser.Login) + "@users.noreply.github.com"
	}
	displayName := ghUser.Name
	if displayName == "" {
		displayName = ghUser.Login
	}

	var user auth.AuthUser
	err = h.pool.QueryRow(c.Request.Context(),
		`SELECT id, email, name, role, avatar_url FROM users WHERE github_id = $1 OR email = $2 LIMIT 1`,
		githubID, email,
	).Scan(&user.ID, &user.Email, &user.Name, &user.Role, &user.AvatarURL)

	if err != nil {
		id := uuid.NewString()
		if _, insErr := h.pool.Exec(c.Request.Context(),
			`INSERT INTO users (id, email, name, avatar_url, role, github_id)
			 VALUES ($1, $2, $3, $4, 'user', $5)`,
			id, email, displayName, ghUser.AvatarURL, githubID,
		); insErr != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create GitHub user"})
			return
		}
		user = auth.AuthUser{
			ID:        id,
			Email:     email,
			Name:      displayName,
			Role:      "user",
			AvatarURL: ghUser.AvatarURL,
		}
	} else {
		_, _ = h.pool.Exec(c.Request.Context(),
			`UPDATE users SET github_id = $1, avatar_url = COALESCE($2, avatar_url), updated_at = NOW() WHERE id = $3`,
			githubID, ghUser.AvatarURL, user.ID,
		)
	}

	token, err := h.tokens.Sign(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to sign token"})
		return
	}

	c.Redirect(http.StatusFound, fmt.Sprintf("%s/?oauth_token=%s", h.cfg.PublicBaseURL, url.QueryEscape(token)))
}
