#!/bin/sh
# Builds KingVegas.exe (Windows) and a Linux copy for the tests. The web page is built in.
set -e
cd "$(dirname "$0")"
rm -rf web && cp -r ../web web
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -H windowsgui" -o dist/KingVegas.exe .
go build -o dist/kingvegas-test .
