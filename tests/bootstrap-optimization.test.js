const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");

function readFile(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

function loadPostcssConfig(nodeEnv) {
  const configPath = path.join(repoRoot, "postcss.config.js");
  const prevNodeEnv = process.env.NODE_ENV;
  delete require.cache[require.resolve(configPath)];
  process.env.NODE_ENV = nodeEnv;
  try {
    return require(configPath);
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = prevNodeEnv;
    }
    delete require.cache[require.resolve(configPath)];
  }
}

test("pages/_app.js keeps global Bootstrap CSS and does not import Bootstrap JS or useRouter", () => {
  const appSource = readFile("pages/_app.js");
  assert.match(appSource, /import\s+["']bootstrap\/dist\/css\/bootstrap\.css["']/);
  assert.doesNotMatch(appSource, /bootstrap\/dist\/js\/bootstrap/);
  assert.doesNotMatch(appSource, /bootstrap\/js\/dist\//);
  assert.doesNotMatch(appSource, /useRouter/);
});

test("lib/useBootstrapWidgets.js dynamically imports only collapse, dropdown, and modal", () => {
  const hookSource = readFile("lib/useBootstrapWidgets.js");
  assert.match(hookSource, /import\(["']bootstrap\/js\/dist\/collapse["']\)/);
  assert.match(hookSource, /import\(["']bootstrap\/js\/dist\/dropdown["']\)/);
  assert.match(hookSource, /import\(["']bootstrap\/js\/dist\/modal["']\)/);
  assert.doesNotMatch(hookSource, /bootstrap\/dist\/js\/bootstrap/);
  assert.doesNotMatch(hookSource, /bootstrap\/js\/dist\/tooltip/);
});

test("only pages/dashboard.js and pages/profile.js call useBootstrapWidgets", () => {
  const widgetRoutes = ["pages/dashboard.js", "pages/profile.js"];
  const nonWidgetRoutes = [
    "pages/index.js",
    "pages/login.js",
    "pages/signup.js",
    "pages/edit-user/[id].js",
  ];

  for (const route of widgetRoutes) {
    const src = readFile(route);
    assert.match(src, /useBootstrapWidgets\(\)/, `${route} should call useBootstrapWidgets()`);
  }

  for (const route of nonWidgetRoutes) {
    const src = readFile(route);
    assert.doesNotMatch(src, /useBootstrapWidgets/, `${route} should not reference useBootstrapWidgets`);
    assert.doesNotMatch(src, /bootstrap\/(dist\/js|js\/dist)/, `${route} should not import Bootstrap JS`);
  }
});

test("postcss.config.js enables PurgeCSS only in production with required content globs and safelist", () => {
  const prodConfig = loadPostcssConfig("production");
  assert.ok(Array.isArray(prodConfig.plugins), "production plugins should be an array");
  const purgeEntry = prodConfig.plugins.find(
    (entry) => Array.isArray(entry) && entry[0] === "@fullhuman/postcss-purgecss"
  );
  assert.ok(purgeEntry, "production postcss.config.js should enable @fullhuman/postcss-purgecss");

  const purgeOptions = purgeEntry[1];
  assert.ok(purgeOptions.content.includes("./pages/**/*.{js,jsx}"));
  assert.ok(purgeOptions.content.includes("./components/**/*.{js,jsx}"));

  const requiredSafelist = [
    "show",
    "collapsing",
    "fade",
    "modal-open",
    "modal-backdrop",
    "modal-static",
    "was-validated",
    "is-invalid",
    "dropdown-menu",
    "dropdown-menu-end",
    "navbar-collapse",
    "btn-close",
  ];
  for (const cls of requiredSafelist) {
    assert.ok(
      purgeOptions.safelist.standard.includes(cls),
      `safelist.standard should include "${cls}"`
    );
  }
  assert.ok(
    purgeOptions.safelist.greedy.some((pattern) => pattern.test("data-bs-toggle")),
    "safelist should preserve data-bs-* attribute selectors"
  );

  const devConfig = loadPostcssConfig("development");
  assert.deepEqual(devConfig.plugins, [], "development postcss.config.js should not enable PurgeCSS");
});
