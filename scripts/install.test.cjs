const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");

for (const corrupt of [true, false]) {
  test("portable installer preserves the old installation for " + (corrupt ? "corrupt" : "incomplete") + " archives", (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "crossusage-install-test-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const bin = path.join(root, "bin");
    const downloads = path.join(root, "downloads");
    fs.mkdirSync(bin);
    fs.mkdirSync(downloads);
    fs.writeFileSync(path.join(root, "release.json"), JSON.stringify({ assets: [{
      name: "crossusage_1.6.1_linux_amd64.tar.gz",
      browser_download_url: "https://example.invalid/fixture.tar.gz",
    }] }));
    const archive = path.join(root, "fixture.tar.gz");
    if (corrupt) {
      fs.writeFileSync(archive, "not an archive");
    } else {
      const contents = path.join(root, "contents");
      fs.mkdirSync(contents);
      fs.writeFileSync(path.join(contents, "README"), "No executable in this archive");
      execFileSync("tar", ["-czf", archive, "-C", contents, "."]);
    }
    const shim = (name, lines) => fs.writeFileSync(path.join(bin, name), "#!/bin/bash\nset -eu\n" + lines.join("\n") + "\n", { mode: 0o755 });
    shim("uname", ['case "$1" in -m) echo x86_64 ;; -s) echo Linux ;; esac']);
    shim("curl", [
      'dest=""',
      'while (( $# )); do',
      '  if [[ "$1" == -o ]]; then shift; dest="$1"; fi',
      '  shift',
      'done',
      'if [[ -z "$dest" ]]; then',
      '  cat "$INSTALL_TEST_ROOT/release.json"',
      'else',
      '  stat -c "%a" "$(dirname "$dest")" > "$INSTALL_TEST_ROOT/download-mode"',
      '  cp "$INSTALL_TEST_ROOT/fixture.tar.gz" "$dest"',
      'fi',
    ]);
    // Reject any mutation outside the fixture even if the installer regresses.
    // HOME remains untouched; no network or installed application is used.
    for (const command of ["rm", "mkdir", "mv", "ln", "chmod"]) {
      shim(command, [
        'for arg in "$@"; do',
        '  case "$arg" in',
        '    -*) ;;',
        '    "$INSTALL_TEST_ROOT"/*) ;;',
        '    *) echo "outside fixture" >> "$INSTALL_TEST_ROOT/unsafe-mutations"; exit 97 ;;',
        '  esac',
        'done',
        'exec /usr/bin/' + command + ' "$@"',
      ]);
    }
    const result = spawnSync("bash", [path.join(__dirname, "install.sh")], {
      env: { ...process.env, PATH: bin + ":" + process.env.PATH, TMPDIR: downloads,
        INSTALL_TEST_ROOT: root, INSTALL_KIND: "tarball", INSTALL_MODE: "full", GITHUB_REPO: "test/fixture" },
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.equal(fs.existsSync(path.join(root, "unsafe-mutations")), false, "old installation must not be touched before validation");
    assert.equal(fs.readFileSync(path.join(root, "download-mode"), "utf8").trim(), "700");
    assert.deepEqual(fs.readdirSync(downloads), [], "private download directory must be cleaned up on failure");
    if (!corrupt) assert.match(result.stderr, /existing installation kept/);
  });
}

test("portable installer replaces the old installation with a valid archive", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "crossusage-install-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  const downloads = path.join(root, "downloads");
  const contents = path.join(root, "contents");
  const app = path.join(home, ".local/lib/crossusage-app");
  const localBin = path.join(home, ".local/bin");
  for (const dir of [bin, downloads, contents, app, localBin]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(app, "stale"), "old version");
  const script = (file, body) => fs.writeFileSync(file, "#!/bin/bash\n" + body + "\n", { mode: 0o755 });
  script(path.join(contents, "crossusage"), "echo gui");
  script(path.join(contents, "crossusage-cli"), "echo fixture-cli");
  const archive = path.join(root, "fixture.tar.gz");
  execFileSync("tar", ["-czf", archive, "-C", contents, "."]);
  fs.writeFileSync(path.join(root, "release.json"), JSON.stringify({ assets: [{
    name: "crossusage_1.7.0_linux_amd64.tar.gz",
    browser_download_url: "https://example.invalid/fixture.tar.gz",
  }] }));
  script(path.join(bin, "uname"), 'case "$1" in -m) echo x86_64 ;; -s) echo Linux ;; esac');
  script(path.join(bin, "curl"), [
    'dest=""',
    'while (( $# )); do if [[ "$1" == -o ]]; then shift; dest="$1"; fi; shift; done',
    'if [[ -z "$dest" ]]; then cat "$INSTALL_TEST_ROOT/release.json"; else cp "$INSTALL_TEST_ROOT/fixture.tar.gz" "$dest"; fi',
  ].join("\n"));
  const result = spawnSync("bash", [path.join(__dirname, "install.sh")], {
    env: { ...process.env, HOME: home, PATH: bin + ":" + localBin + ":" + process.env.PATH, TMPDIR: downloads,
      INSTALL_TEST_ROOT: root, INSTALL_KIND: "tarball", INSTALL_MODE: "full", GITHUB_REPO: "test/fixture" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(app, "stale")), false);
  for (const name of ["crossusage", "crossusage-cli"]) {
    assert.equal(fs.realpathSync(path.join(localBin, name)), fs.realpathSync(path.join(app, name)));
  }
  assert.match(result.stdout, /crossusage-cli --json list: ok/);
  assert.deepEqual(fs.readdirSync(downloads), []);
});
