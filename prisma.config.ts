import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' }) // Loads .env.local first
dotenv.config()                       // Fallback to .env

import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Fallback allows `prisma generate` during CI/Vercel installs before DB env is injected
    url: process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/know2show',
  },
})