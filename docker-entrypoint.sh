#!/bin/sh
# Hosted volumes (Fly.io) are mounted owned by root, so the app user could not write the database.
# Started as root: hand /data to the `node` user, then drop to it for the app itself.
set -e
if [ "$(id -u)" = "0" ]; then
  chown -R node:node /data
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
