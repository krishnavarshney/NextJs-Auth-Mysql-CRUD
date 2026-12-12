const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { registerHooks } = require("node:module");
const next = require("next");

const projectDir = path.resolve(__dirname, "..");

test("next.config.js defines a non-permanent redirect from / to /login", async () => {
  const nextConfig = require(path.join(projectDir, "next.config.js"));
  assert.equal(typeof nextConfig.redirects, "function");

  const redirects = await nextConfig.redirects();
  assert.ok(Array.isArray(redirects));
  assert.deepEqual(redirects, [
    {
      source: "/",
      destination: "/login",
      permanent: false,
    },
  ]);
});

test("GET / returns HTTP 307 with Location: /login without following redirects", async () => {
  const hasProdBuild = fs.existsSync(path.join(projectDir, ".next", "BUILD_ID"));
  const app = next({ dev: !hasProdBuild, dir: projectDir });
  await app.prepare();
  const handle = app.getRequestHandler();

  const server = http.createServer((req, res) => handle(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      redirect: "manual",
    });

    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), "/login");
  } finally {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
    await app.close();
  }
});

test("Home calls router.replace('/login') immediately with no setTimeout delay", async () => {
  const replaceCalls = [];
  const pushCalls = [];
  const effectCleanups = [];
  const setTimeoutCalls = [];

  const mockRouter = {
    replace: (url) => replaceCalls.push(url),
    push: (url) => pushCalls.push(url),
  };

  globalThis.__TEST_MOCK_ROUTER__ = mockRouter;
  globalThis.__TEST_EFFECT_CLEANUPS__ = effectCleanups;

  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "next/router") {
        return { url: "mock:next/router", shortCircuit: true };
      }
      if (specifier === "react") {
        return { url: "mock:react", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === "mock:next/router") {
        return {
          format: "module",
          source:
            "export function useRouter() { return globalThis.__TEST_MOCK_ROUTER__; }",
          shortCircuit: true,
        };
      }
      if (url === "mock:react") {
        return {
          format: "module",
          source:
            "export function useEffect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') { globalThis.__TEST_EFFECT_CLEANUPS__.push(cleanup); } }",
          shortCircuit: true,
        };
      }
      return nextLoad(url, context);
    },
  });

  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (...args) => {
    setTimeoutCalls.push(args);
    return originalSetTimeout(...args);
  };

  try {
    const indexUrl = `${pathToFileURL(path.join(projectDir, "pages", "index.js")).href}?test=${Date.now()}`;
    const { default: Home } = await import(indexUrl);

    const rendered = Home();
    assert.equal(rendered, null);
    assert.deepEqual(replaceCalls, ["/login"]);
    assert.deepEqual(pushCalls, []);
    assert.equal(setTimeoutCalls.length, 0);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    hooks.deregister();
    delete globalThis.__TEST_MOCK_ROUTER__;
    delete globalThis.__TEST_EFFECT_CLEANUPS__;
  }
});
