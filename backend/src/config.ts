export const config = {
  port: Number(process.env.PORT ?? 3000),
  host: process.env.HOST ?? '0.0.0.0',
  nodeEnv: process.env.NODE_ENV ?? 'development',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  jwtSecret: process.env.JWT_SECRET ?? 'dubheflow-dev-secret-change-me',
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://dubheflow:dubheflow@localhost:5432/dubheflow',
  adminEmail: process.env.ADMIN_EMAIL ?? 'admin@dubheflow.local',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'ChangeMe123!',
  adminName: process.env.ADMIN_NAME ?? 'Admin',
  s3: {
    endpoint: process.env.S3_ENDPOINT ?? '',
    region: process.env.S3_REGION ?? 'auto',
    bucket: process.env.S3_BUCKET ?? '',
    accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
    publicBaseUrl: (process.env.S3_PUBLIC_BASE_URL ?? '').replace(/\/$/, ''),
    forcePathStyle: (process.env.S3_FORCE_PATH_STYLE ?? 'true') === 'true',
  },
  githubDefaults: {
    enabled: process.env.GITHUB_OAUTH_ENABLED === 'true',
    clientId: process.env.GITHUB_CLIENT_ID ?? '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
    callbackUrl:
      process.env.GITHUB_CALLBACK_URL ?? 'http://localhost:3000/api/auth/github/callback',
  },
};
