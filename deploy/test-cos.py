"""Exercise signed curl requests against a loopback TLS endpoint, without cloud access."""
import hashlib
import http.server
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile
import threading
import time
from urllib.parse import parse_qs, urlsplit

host = "example-1234567890.cos.ap-shanghai.myqcloud.com"
release = "a" * 40 + "-7-1"
payload = os.urandom(200000)
requests = []


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Never print the signed query.

    def do_PUT(self):
        if self.server.slow:
            self.send_response_only(100)
            self.end_headers()
        received = self.rfile.read(int(self.headers["Content-Length"]))
        if self.server.slow:
            assert 0 < len(received) < len(payload)
            requests.append(("PUT", "interrupted"))
            return
        assert received == payload
        if self.server.deny:
            self.respond(403, self.server.error_body)
        else:
            self.respond(200)

    def do_GET(self):
        if self.server.deny:
            self.respond(403)
        elif self.headers.get("Range"):
            assert self.headers["Range"] == "bytes=50000-"
            self.respond(206, payload[50000:])
        else:
            self.respond(200, payload[:50000], truncate=True)

    def respond(self, status, data=b"", truncate=False):
        url = urlsplit(self.path)
        assert url.path == f"/susu/releases/{release}.tar.gz"
        query = parse_qs(url.query)
        assert query["q-ak"] == ["test-id"] and query["q-signature"]
        requests.append((self.command, status))
        self.send_response(status)
        if status == 206:
            self.send_header("Content-Range", "bytes 50000-199999/200000")
        self.send_header("Content-Length", str(len(payload) if truncate else len(data)))
        self.end_headers()
        self.wfile.write(data)


def test(root):
    for name in ("deploy", "susu-ssh", "releases", "bin"):
        (root / name).mkdir()
    for name in ("transfer.sh", "release.sh"):
        script = Path("deploy", name).read_text().replace("/opt/susu-time-machine", str(root))
        (root / "deploy" / name).write_text(script.replace('sleep "$((attempt * 15))"', "sleep 0"))
    (root / "deploy/cos-release.cjs").symlink_to(Path("deploy/cos-release.cjs").resolve())
    (root / "susu-time-machine.tar.gz").write_bytes(payload)
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                    "-subj", "/CN=" + host, "-addext", "subjectAltName=DNS:" + host,
                    "-keyout", "key", "-out", "cert"], cwd=root, check=True, stderr=subprocess.PIPE)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(root / "cert", root / "key")
    server = http.server.HTTPServer(("127.0.0.1", 0), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    server.deny = False
    server.slow = False
    threading.Thread(target=server.serve_forever, daemon=True).start()

    # Mock only SSH. Route real curl to the local server with certificate validation.
    (root / "bin/ssh").write_text("""#!/bin/bash
[[ $1 == -F && $3 == production && $* != *q-signature* ]] || exit 1
shift 3
exec bash -c "$*"
""")
    (root / "bin/curl").write_text(f"""#!/bin/bash
[[ $* != *q-signature* ]] || exit 1
if [[ -f slow ]]; then
  set -- "$@" --limit-rate 512 --speed-time 2 --retry-max-time 1
fi
exec {shutil.which('curl')} "$@" --noproxy '*' --cacert '{root}/cert' \\
  --connect-to '::127.0.0.1:{server.server_port}'
""")
    for path in (root / "bin").iterdir():
        path.chmod(0o700)
    env = dict(PATH=f"{root}/bin:" + os.environ["PATH"], NODE_PATH=os.getenv("NODE_PATH", ""),
               RUNNER_TEMP=str(root), GITHUB_ENV=str(root / "env"), GITHUB_SHA="a" * 40,
               GITHUB_RUN_ID="7", GITHUB_RUN_ATTEMPT="1", DEPLOY_START=str(int(time.time())),
               RELEASE_SHA256=hashlib.sha256(payload).hexdigest())

    def run(phase, **extra):
        result = subprocess.run(["bash", "deploy/transfer.sh", phase], cwd=root, env={**env, **extra},
                                capture_output=True, text=True, timeout=30)
        log = result.stdout + result.stderr
        assert all(token not in log for token in ["q-signature", "test-key", "test-id"])
        print(log, end="")
        result.check_returncode()
        return log

    run("publish")
    assert not (root / "env").exists()
    credentials = dict(DEPLOY_COS_BUCKET="example-1234567890", DEPLOY_COS_REGION="ap-shanghai",
        DEPLOY_COS_SECRET_ID="test-id", DEPLOY_COS_SECRET_KEY="test-key")
    run("publish", **credentials)
    assert (root / "env").read_text().strip() == "COS_PUBLISHED=1"
    assert (root / "susu-ssh/GET").stat().st_mode & 0o777 == 0o600
    run("upload", COS_PUBLISHED="1")
    assert requests == [("PUT", 200), ("GET", 200), ("GET", 206)]
    run("verify", COS_PUBLISHED="1", UPLOAD_ATTEMPT="2")
    archive = root / "releases" / (release + ".tar.gz")
    assert archive.read_bytes() == payload
    archive.unlink()
    server.deny = True
    run("upload", COS_PUBLISHED="1")
    assert requests[-2:] == [("GET", 403), ("GET", 403)]
    assert (root / "env").read_text().endswith("UPLOAD_ATTEMPT=3\n")
    assert Path(str(archive) + ".part").read_bytes() == payload
    (root / "susu-ssh/GET").unlink()
    (root / "env").unlink()
    for body, expected in [
        (b"<Error><Code>AccessDenied</Code><Message>test-key</Message>"
         b"<RequestId>test_123456</RequestId></Error>", "Code=AccessDenied\nRequestId=test_123456"),
        (b"<Error><Code>SignatureDoesNotMatch</Code><StringToSign>q-signature</StringToSign>"
         b"</Error>", "Code=SignatureDoesNotMatch"),
        (b"<Error><Code>test-key</Code></Error>", "Code=Unknown"),
        (b"test-key", "Code=Unknown"),
    ]:
        server.error_body = body
        assert expected in run("publish", **credentials)
        assert requests[-1] == ("PUT", 403) and not (root / "env").exists()
        assert not (root / "susu-ssh/put-response").exists()
        (root / "susu-ssh/GET").unlink()
    server.slow = True
    (root / "slow").touch()
    start = len(requests)
    log = run("publish", **credentials)
    assert "curl exit 28, HTTP 100" in log and "Code=Unknown" not in log
    assert not (root / "env").exists()
    server.shutdown()
    assert requests[start:] == [("PUT", "interrupted")]
    server.server_close()


with tempfile.TemporaryDirectory() as directory:
    test(Path(directory).resolve())
