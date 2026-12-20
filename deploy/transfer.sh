#!/usr/bin/env bash
set -euo pipefail
id=$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT
[[ $id =~ ^[0-9a-f]{40}-[0-9]+-[0-9]+$ && $RELEASE_SHA256 =~ ^[0-9a-f]{64}$ ]]
config=$RUNNER_TEMP/susu-ssh
archive=$RUNNER_TEMP/susu-time-machine.tar.gz
root=/opt/susu-time-machine/releases
attempt=${UPLOAD_ATTEMPT:-0}
log() { echo "$(date -u -Is) $*"; }

# COS errors can echo signatures and request details. Never log the raw XML.
cos_error() {
  python3 - "$1" <<'PYTHON'
import re
import sys
from xml.etree import ElementTree

try:
    with open(sys.argv[1], "rb") as response:
        error = ElementTree.fromstring(response.read(16384))
except (OSError, ValueError, LookupError, ElementTree.ParseError):
    print("Code=Unknown")
    sys.exit()

code = error.findtext("Code")
if code not in {"AccessDenied", "AccessForbidden", "InvalidAccessKeyId", "InvalidToken",
                "SignatureDoesNotMatch", "RequestTimeTooSkewed", "ExpiredToken",
                "NoSuchBucket", "InvalidArgument", "SlowDown", "InternalError"}:
    code = "Unknown"
print("Code=" + code)
request = error.findtext("RequestId", "")
if re.fullmatch(r"[a-zA-Z0-9_-]{8,128}", request):
    print("RequestId=" + request)
PYTHON
}

publish() {
  if [[ -z ${DEPLOY_COS_BUCKET:-}${DEPLOY_COS_REGION:-}${DEPLOY_COS_SECRET_ID:-}${DEPLOY_COS_SECRET_KEY:-} ]]; then
    log "COS not configured, using rsync"
    return
  fi
  if (( DEPLOY_START + 48 * 60 - $(date +%s) < 900 )); then
    log "Insufficient time for COS upload and download, using rsync"
    return
  fi
  if ! node deploy/cos-release.cjs "$id"; then
    echo "::warning::$(date -u -Is) COS configuration invalid, using rsync"
    return
  fi
  log "Publishing $id to COS"
  local stats response=$config/put-response rc=0 bytes
  bytes=$(stat -c %s "$archive")
  # A single PUT restarts at byte zero. Only retry early transient failures.
  # Stop if throughput stays below the rate required by the 160s deadline.
  stats=$(curl -q --silent --fail-with-body --proto '=https' --connect-timeout 20 \
      --max-time 160 --speed-limit "$((bytes / 160 + 1))" --speed-time 30 \
      --retry 1 --retry-delay 10 --retry-max-time 25 --upload-file "$archive" \
      --write-out '%{http_code} %{size_upload} bytes at %{speed_upload} B/s' \
      --output "$response" --config - < "$config/PUT") || rc=$?
  if (( rc == 0 )) && [[ $stats == '200 '* ]]; then
    log "COS upload HTTP $stats in ${SECONDS}s"
    echo "COS_PUBLISHED=1" >> "$GITHUB_ENV"
  else
    if (( rc == 28 )); then
      log "COS transfer timed out or stayed below the required upload rate"
    elif [[ -s $response ]]; then
      cos_error "$response" || log "COS error details unavailable"
    fi
    echo "::warning::$(date -u -Is) COS upload failed (curl exit $rc, HTTP ${stats:-unknown}) after ${SECONDS}s, using rsync"
  fi
  rm -f -- "$config/PUT" "$response"
}

download() {
  # Exclusive lock prevents a disconnected receiver racing a retry or rsync.
  # Only the curl configuration travels on stdin. No signed URL in argv.
  local stats rc
  if stats=$(timeout -k 10 460 ssh -F "$config/config" production \
      "umask 077 && test ! -L $root/$id.tar.gz.part && flock -w 20 $root/.deploy.lock \
       curl -q --silent --fail --proto =https --connect-timeout 20 --max-time 400 \
       --speed-limit 1024 --speed-time 120 --continue-at - --output $root/$id.tar.gz.part \
       --write-out '%{http_code} %{size_download} bytes at %{speed_download} B/s' --config -" \
       < "$config/GET"); then
    log "COS download HTTP $stats"
    [[ $stats == '200 '* || $stats == '206 '* ]]
  else
    rc=$?
    log "COS download failed (HTTP ${stats:-unknown}, exit $rc)"
    return "$rc"
  fi
}

upload() {
  while (( attempt < 3 )); do
    if (( attempt )); then
      log "Retrying in $((attempt * 15))s"
      sleep "$((attempt * 15))"
    fi
    attempt=$((attempt + 1))
    local remaining=$((DEPLOY_START + 48 * 60 - $(date +%s)))
    (( remaining > 0 )) || { log "Upload budget exhausted"; exit 1; }
    local start=$SECONDS rc
    if [[ ${COS_PUBLISHED:-} == 1 ]] && (( attempt <= 2 && remaining >= 470 )); then
      log "Downloading $id from COS attempt $attempt/3"
      if download; then
        log "Downloaded in $((SECONDS - start))s"
        return
      fi
      log "COS attempt $attempt/3 failed after $((SECONDS - start))s"
      continue
    fi
    log "Uploading $id via rsync attempt $attempt/3 (budget ${remaining}s)"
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
  publish) publish ;;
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
