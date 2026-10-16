/** Reproducible, loopback-only Elasticsearch experiment runtime (macOS/Linux). */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from "node:fs";
import { resolve, join } from "node:path";
import { platform, arch } from "node:os";
import https from "node:https";

const version = "9.5.5";
const root = resolve(process.env.CITEMINE_ES_RUNTIME_DIR ?? "data/es-runtime");
const home = join(root, `elasticsearch-${version}`);
const clientFile = join(root, "client.json");
const pidFile = join(root, "elasticsearch.pid");
const command = process.argv[2] ?? "status";
const execute = (program, args, options = {}) => {
  const result = spawnSync(program, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} failed (exit ${result.status})`);
};
const readClient = () => {
  const c = JSON.parse(readFileSync(clientFile, "utf8"));
  if (typeof c.username !== "string" || typeof c.password !== "string" || typeof c.ca !== "string") {
    throw new Error("Invalid private ES client configuration; run install.");
  }
  return c;
};
const clientEnvironment = () => {
  const c = readClient();
  return {
    ...process.env,
    CITEMINE_ES_URL: "https://localhost:19200",
    CITEMINE_ES_INDEX: process.env.CITEMINE_ES_INDEX ?? "citemine-es-experiment",
    CITEMINE_ES_USERNAME: c.username,
    CITEMINE_ES_PASSWORD: c.password,
    NODE_EXTRA_CA_CERTS: c.ca,
  };
};
async function sha512(file) {
  const h = createHash("sha512");
  for await (const data of createReadStream(file)) h.update(data);
  return h.digest("hex");
}
async function install() {
  if (!["darwin", "linux"].includes(platform()) || !["arm64", "x64"].includes(arch())) {
    throw new Error("Use the official Docker or Windows distribution on this platform.");
  }
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const artifact = `elasticsearch-${version}-${platform()}-${arch() === "arm64" ? "aarch64" : "x86_64"}.tar.gz`;
  const archive = join(root, artifact);
  const url = `https://artifacts.elastic.co/downloads/elasticsearch/${artifact}`;
  execute("curl", [
    "--fail",
    "--silent",
    "--show-error",
    "--location",
    "--output",
    `${archive}.sha512`,
    `${url}.sha512`,
  ]);
  const expected = readFileSync(`${archive}.sha512`, "utf8").trim().split(/\s+/)[0];
  if (!existsSync(archive) || (await sha512(archive)) !== expected) {
    execute("curl", [
      "--fail",
      "--location",
      "--continue-at",
      "-",
      "--retry",
      "3",
      "--retry-all-errors",
      "--speed-time",
      "30",
      "--speed-limit",
      "1024",
      "--output",
      archive,
      url,
    ]);
  }
  if ((await sha512(archive)) !== expected)
    throw new Error("Elasticsearch archive checksum mismatch; refusing installation.");
  if (!existsSync(home)) execute("tar", ["-xzf", archive, "-C", root]);
  const config = join(home, "config");
  const certs = join(config, "certs");
  mkdirSync(certs, { recursive: true, mode: 0o700 });
  if (!existsSync(join(certs, "ca", "ca.crt"))) {
    execute(join(home, "bin/elasticsearch-certutil"), ["ca", "--silent", "--pem", "--out", join(certs, "ca.zip")]);
    execute("unzip", ["-q", join(certs, "ca.zip"), "-d", certs]);
  }
  if (!existsSync(join(certs, "instance", "instance.crt"))) {
    execute(join(home, "bin/elasticsearch-certutil"), [
      "cert",
      "--silent",
      "--pem",
      "--dns",
      "localhost",
      "--ip",
      "127.0.0.1",
      "--ca-cert",
      join(certs, "ca/ca.crt"),
      "--ca-key",
      join(certs, "ca/ca.key"),
      "--out",
      join(certs, "instance.zip"),
    ]);
    execute("unzip", ["-q", join(certs, "instance.zip"), "-d", certs]);
  }
  configure(config, certs);
  console.log(`Elasticsearch ${version} installed with SHA-512 verification. Private runtime: ${root}`);
}
function configure(config, certs) {
  if (!existsSync(clientFile)) {
    const username = "citemine_experiment";
    const password = randomBytes(32).toString("hex");
    // Credentials remain in a private local file and are never written to logs.
    execute(join(home, "bin/elasticsearch-users"), ["useradd", username, "-p", password, "-r", "superuser"], {
      stdio: "pipe",
    });
    writeFileSync(clientFile, JSON.stringify({ username, password, ca: join(certs, "ca/ca.crt") }), { mode: 0o600 });
  }
  const dataPath = join(root, "indices");
  const logsPath = join(root, "logs");
  mkdirSync(dataPath, { recursive: true });
  mkdirSync(logsPath, { recursive: true });
  writeFileSync(
    join(config, "elasticsearch.yml"),
    [
      "cluster.name: citemine-experiment",
      "node.name: citemine-local",
      "discovery.type: single-node",
      "network.host: 127.0.0.1",
      "http.port: 19200",
      "transport.port: 19300",
      `path.data: ${JSON.stringify(dataPath)}`,
      `path.logs: ${JSON.stringify(logsPath)}`,
      "xpack.security.enabled: true",
      "xpack.security.autoconfiguration.enabled: false",
      "xpack.security.http.ssl.enabled: true",
      "xpack.security.http.ssl.key: certs/instance/instance.key",
      "xpack.security.http.ssl.certificate: certs/instance/instance.crt",
      "xpack.ml.enabled: false",
      "xpack.license.self_generated.type: basic",
      "ingest.geoip.downloader.enabled: false",
      "",
    ].join("\n"),
  );
  writeFileSync(join(config, "jvm.options.d", "citemine.options"), "-Xms2g\n-Xmx2g\n");
}
function status() {
  const c = readClient();
  return new Promise((resolveStatus, reject) => {
    const req = https.get(
      "https://localhost:19200/_cluster/health",
      {
        ca: readFileSync(c.ca),
        auth: `${c.username}:${c.password}`,
        timeout: 5000,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () =>
          res.statusCode === 200 ? resolveStatus(JSON.parse(body)) : reject(new Error(`ES HTTP ${res.statusCode}`)),
        );
      },
    );
    req.on("timeout", () => req.destroy(new Error("ES health timeout")));
    req.on("error", reject);
  });
}
async function start() {
  if (!existsSync(clientFile)) throw new Error("Run install first.");
  if (existsSync(pidFile)) {
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    try {
      process.kill(pid, 0);
      console.log(await status());
      return;
    } catch (err) {
      if (err.code !== "ESRCH") throw err;
    }
  }
  const output = openSync(join(root, "console.log"), "a", 0o600);
  const child = spawn(join(home, "bin/elasticsearch"), ["-p", pidFile], {
    detached: true,
    stdio: ["ignore", output, output],
    env: process.env,
  });
  child.unref();
  closeSync(output);
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const health = await status();
      console.log(health);
      return;
    } catch (err) {
      if (attempt === 59) throw new Error(`ES startup failed: ${err.message}. Inspect ${join(root, "console.log")}`);
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}
async function stop() {
  await status(); // Validate this runtime's credentials before trusting its PID file.
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  if (!Number.isSafeInteger(pid) || pid <= 1) throw new Error("Invalid ES PID file");
  process.kill(pid, "SIGTERM");
  console.log(`Stop requested for local Elasticsearch PID ${pid}.`);
}
if (command === "install") await install();
else if (command === "start") await start();
else if (command === "stop") await stop();
else if (command === "status") console.log(await status());
else if (command === "run") {
  const args = process.argv.slice(3).filter((arg, index) => index !== 0 || arg !== "--");
  if (args.length === 0) throw new Error("Usage: es-local.mjs run -- <program> [arguments]");
  execute(args[0], args.slice(1), { env: clientEnvironment() });
} else throw new Error("Commands: install | start | status | stop | run -- <program> [arguments]");
