#!/bin/sh
set -e

npx prisma generate
npx prisma migrate deploy

exec ./node_modules/.bin/next start -H 0.0.0.0 -p 3000
