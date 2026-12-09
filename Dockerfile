# syntax=docker/dockerfile:1.7

FROM node:20-alpine AS frontend-builder
WORKDIR /app

COPY package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY frontend/package.json ./frontend/

RUN npm install

COPY packages ./packages
COPY frontend ./frontend
COPY scripts ./scripts

# Optionally bundle commercial-free SC, FontPixel, and Unifont WOFF2 assets into the image
ARG BUNDLE_FONTS=true
RUN if [ "$BUNDLE_FONTS" = "true" ]; then node scripts/fetch-fonts.mjs; fi

RUN npm run build:shared && npm run build:frontend

FROM golang:1.23-alpine AS backend-builder
WORKDIR /src/backend

COPY backend/go.mod backend/go.sum ./
RUN go mod download

COPY backend/ ./
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/dubheflow-server ./cmd/server

FROM alpine:3.20 AS runtime
RUN apk add --no-cache ca-certificates wget

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV FRONTEND_DIST=/app/frontend/dist
ENV UPLOADS_DIR=/app/backend/uploads

COPY --from=backend-builder /out/dubheflow-server /app/dubheflow-server
COPY --from=frontend-builder /app/frontend/dist /app/frontend/dist

RUN mkdir -p /app/backend/uploads

WORKDIR /app/backend
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["/app/dubheflow-server"]
