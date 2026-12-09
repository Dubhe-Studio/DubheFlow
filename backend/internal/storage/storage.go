package storage

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/Dubhe-Studio/DubheFlow/backend/internal/config"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
)

type UploadedAsset struct {
	Provider  string
	ObjectKey string
	PublicURL string
	MimeType  string
	SizeBytes int
}

var mimeToExt = map[string]string{
	"image/png":     "png",
	"image/jpeg":    "jpg",
	"image/webp":    "webp",
	"image/gif":     "gif",
	"image/svg+xml": "svg",
}

func IsAllowedImageMime(mimeType string) bool {
	_, ok := mimeToExt[mimeType]
	return ok
}

type Service struct {
	cfg        *config.Config
	s3Client   *s3.Client
	uploadsDir string
}

func NewService(cfg *config.Config) *Service {
	svc := &Service{
		cfg:        cfg,
		uploadsDir: cfg.UploadsDir,
	}
	if cfg.S3.Bucket != "" && cfg.S3.AccessKeyID != "" && cfg.S3.SecretAccessKey != "" {
		s3Cfg := aws.Config{
			Region: cfg.S3.Region,
			Credentials: credentials.NewStaticCredentialsProvider(
				cfg.S3.AccessKeyID,
				cfg.S3.SecretAccessKey,
				"",
			),
		}
		svc.s3Client = s3.NewFromConfig(s3Cfg, func(o *s3.Options) {
			o.UsePathStyle = cfg.S3.ForcePathStyle
			if cfg.S3.Endpoint != "" {
				o.BaseEndpoint = aws.String(cfg.S3.Endpoint)
			}
		})
	}
	return svc
}

func (s *Service) UploadImage(ctx context.Context, data []byte, mimeType string, boardID string) (*UploadedAsset, error) {
	ext := mimeToExt[mimeType]
	if ext == "" {
		ext = "bin"
	}
	folder := boardID
	if folder == "" {
		folder = "shared"
	}
	objectKey := fmt.Sprintf("boards/%s/%d-%s.%s", folder, time.Now().UnixMilli(), uuid.NewString(), ext)

	if s.s3Client != nil {
		cacheControl := "public, max-age=31536000, immutable"
		_, err := s.s3Client.PutObject(ctx, &s3.PutObjectInput{
			Bucket:       aws.String(s.cfg.S3.Bucket),
			Key:          aws.String(objectKey),
			Body:         bytes.NewReader(data),
			ContentType:  aws.String(mimeType),
			CacheControl: aws.String(cacheControl),
		})
		if err != nil {
			return nil, fmt.Errorf("s3 put object: %w", err)
		}

		var publicURL string
		switch {
		case s.cfg.S3.PublicBaseURL != "":
			publicURL = fmt.Sprintf("%s/%s", s.cfg.S3.PublicBaseURL, objectKey)
		case s.cfg.S3.Endpoint != "":
			publicURL = fmt.Sprintf("%s/%s/%s", strings.TrimRight(s.cfg.S3.Endpoint, "/"), s.cfg.S3.Bucket, objectKey)
		default:
			publicURL = fmt.Sprintf("https://%s.s3.%s.amazonaws.com/%s", s.cfg.S3.Bucket, s.cfg.S3.Region, objectKey)
		}

		return &UploadedAsset{
			Provider:  "s3",
			ObjectKey: objectKey,
			PublicURL: publicURL,
			MimeType:  mimeType,
			SizeBytes: len(data),
		}, nil
	}

	targetPath := filepath.Join(s.uploadsDir, filepath.FromSlash(objectKey))
	if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
		return nil, fmt.Errorf("mkdir uploads dir: %w", err)
	}
	if err := os.WriteFile(targetPath, data, 0o644); err != nil {
		return nil, fmt.Errorf("write local upload: %w", err)
	}

	return &UploadedAsset{
		Provider:  "local",
		ObjectKey: objectKey,
		PublicURL: "/uploads/" + objectKey,
		MimeType:  mimeType,
		SizeBytes: len(data),
	}, nil
}
