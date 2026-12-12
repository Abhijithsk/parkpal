#!/usr/bin/env node
// Copies .env.example -> .env if .env does not exist yet (cross-platform replacement for `cp -n`).
import { copyFileSync, existsSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists — leaving it untouched.');
} else {
  copyFileSync('.env.example', '.env');
  console.log('Created .env from .env.example (dev-only credentials).');
}
