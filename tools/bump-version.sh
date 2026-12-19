#!/bin/sh
# Give every CSS/JS reference a new ?v= tag so browsers fetch fresh files after a deploy.
# Usage: tools/bump-version.sh   (run from the repo root before committing)
set -e
NEW=$(date +%Y%m%d%H%M)
OLD=$(grep -o 'main.js?v=[0-9]*' index.html | cut -d= -f2)
[ -n "$OLD" ] || { echo "no version tag found"; exit 1; }
sed -i "s/?v=$OLD/?v=$NEW/g" index.html sw.js js/*.js
echo "version $OLD -> $NEW"
