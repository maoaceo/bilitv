#!/bin/sh
set -eu
umask 077
mkdir -p /data/logs
# The application writes the initial password under __dirname; persist it too.
ln -sfn /data/admin-password.txt /app/admin-password.txt
exec "$@"
