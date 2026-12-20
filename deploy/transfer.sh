#!/usr/bin/env bash
set -euo pipefail
id=$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT
[[ $id =~ ^[0-9a-f]{40}-[0-9]+-[0-9]+$ && $RELEASE_SHA256 =~ ^[0-9a-f]{64}$ ]]
config=$RUNNER_TEMP/susu-ssh
archive=$RUNNER_TEMP/susu-time-machine.tar.gz
root=/opt/susu-time-machine/releases
attempt=${UPLOAD_ATTEMPT:-0}
log() { echo "$(date -u -Is) $*"; }

upload() {
  while (( attempt < 3 )); do
    if (( attempt )); then
      log "Retrying in $((attempt * 15))s"
      sleep "$((attempt * 15))"
    fi
    attempt=$((attempt + 1))
    local remaining=$((DEPLOY_START + 48 * 60 - $(date +%s)))
    (( remaining > 0 )) || { log "Upload budget exhausted"; exit 1; }
    log "Uploading $id attempt $attempt/3 (budget ${remaining}s)"
    local start=$SECONDS rc
    # Shared with other uploads, exclusive against promotion, pruning and activation.
    if timeout -k 10 "$remaining" rsync --partial --append-verify --info=progress2 \
        --timeout=180 --no-compress --outbuf=L \
        --rsync-path="flock -s -w 20 $root/.deploy.lock rsync" \
        -e "ssh -F $config/config" "$archive" "production:$root/$id.tar.gz.part" |
        stdbuf -oL tr '\r' '\n' | while IFS= read -r line; do
          if [[ -n $line ]]; then log "$line"; fi
        done; then
      log "Uploaded in $((SECONDS - start))s"
      return
    else
      rc=$?
      log "Upload $attempt/3 failed (exit $rc) after $((SECONDS - start))s"
    fi
  done
  log "Upload attempts exhausted"
  exit 1
}

remote() {
  timeout -k 5 "$1" ssh -F "$config/config" production \
    timeout -k 180 "$2" bash -s -- "$3" "$id" "$RELEASE_SHA256" < deploy/release.sh
}

case ${1:?missing phase} in
  prepare)
    umask 077
    mkdir "$config"
    [[ $REMOTE_HOST =~ ^[a-zA-Z0-9.:_-]+$ && $REMOTE_PORT =~ ^[0-9]+$ && $REMOTE_USER =~ ^[a-zA-Z0-9_-]+$ ]]
    printf '%s\n' "${SSH_PRIVATE_KEY:?}" > "$config/key"
    printf '%s\n' "${SSH_KNOWN_HOSTS:?}" > "$config/hosts"
    cat > "$config/config" <<SSH
Host production
  HostName $REMOTE_HOST
  User $REMOTE_USER
  Port $REMOTE_PORT
  IdentityFile "$config/key"
  IdentitiesOnly yes
  UserKnownHostsFile "$config/hosts"
  HostKeyAlias susu-time-machine-production
  StrictHostKeyChecking yes
  BatchMode yes
  ConnectTimeout 20
  ServerAliveInterval 30
  ServerAliveCountMax 3
  Compression no
SSH
    log "Checking SSH and rsync"
    remote 90 60 prepare
    ;;
  upload)
    upload
    echo "UPLOAD_ATTEMPT=$attempt" >> "$GITHUB_ENV"
    ;;
  verify)
    while true; do
      if remote 90 60 verify; then break; else rc=$?; fi
      log "Verification failed after upload $attempt/3 (exit $rc)"
      # Only a confirmed mismatch warrants a fresh upload.
      (( rc == 42 )) || exit "$rc"
      upload
    done
    ;;
  activate) remote 630 420 activate ;;
  *) exit 2 ;;
esac
