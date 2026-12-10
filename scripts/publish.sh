#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
npm test
exec npm publish --registry=https://registry.npmjs.org --access public --tag next
