import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const styles = readFileSync(
  new URL("../packages/client/src/index.css", import.meta.url),
  "utf8",
);

function conditionalBlock(marker) {
  const start = styles.indexOf(marker);
  assert.notEqual(start, -1, `missing ${marker}`);
  const open = styles.indexOf("{", start);
  let depth = 1;
  for (let index = open + 1; index < styles.length; index += 1) {
    if (styles[index] === "{") depth += 1;
    if (styles[index] === "}") depth -= 1;
    if (depth === 0) return styles.slice(open + 1, index);
  }
  assert.fail(`unterminated ${marker}`);
}

function selectorPattern(selector) {
  return selector
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
}

function cssBlock(selector, source = styles) {
  const match = source.match(
    new RegExp(`${selectorPattern(selector)}\\s*\\{([^}]+)\\}`),
  );
  assert(match, `missing CSS block for ${selector}`);
  return match[1];
}

function declaration(block, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(new RegExp(`${escaped}\\s*:\\s*([^;]+)`));
  assert(match, `missing ${property} declaration`);
  return match[1].trim();
}

function px(value) {
  const match = value.match(/^(\d+)px$/);
  assert(match, `expected a pixel value, received ${value}`);
  return Number(match[1]);
}

test("320px, 390px, and 500px leave document scrolling to the root", () => {
  assert.doesNotMatch(
    styles,
    /(?:html|body)\s*(?:,\s*(?:html|body)\s*)?\{[^}]*overflow-x\s*:\s*(?:hidden|clip)/s,
    "document overflow must not be globally hidden",
  );

  const mobile = conditionalBlock("@media (max-width: 720px)");
  assert.equal(
    declaration(cssBlock(".auth-page", mobile), "overflow"),
    "visible",
    "the mobile auth page must not become a nested scroll owner",
  );
  assert.match(
    cssBlock(".auth-page::before,\n.auth-page::after", mobile),
    /display\s*:\s*none/,
    "off-canvas auth decorations must not contribute to mobile scroll width",
  );
  const mobileShell = cssBlock(".auth-shell", mobile);
  assert.match(mobileShell, /width\s*:\s*100%/);
  assert.match(
    mobileShell,
    /grid-template-columns\s*:\s*minmax\(0,\s*1fr\)/,
  );
  assert.match(cssBlock(".auth-panel"), /min-width\s*:\s*0/);

  for (const viewport of [320, 390, 500]) {
    const narrow = viewport <= 380
      ? conditionalBlock("@media (max-width: 380px)")
      : mobile;
    const pagePadding = Number(
      declaration(cssBlock(".auth-page", narrow), "padding").match(
        /max\((\d+)px/,
      )?.[1],
    );
    const panelPadding = Number(
      declaration(cssBlock(".auth-panel", narrow), "padding").match(
        /^\d+px\s+(\d+)px/,
      )?.[1],
    );
    const shellBorder = px(declaration(cssBlock(".auth-shell"), "border").split(" ")[0]);
    const tabs = cssBlock(".auth-tabs");
    const tabsGap = px(declaration(tabs, "gap"));
    const tabsPadding = px(declaration(tabs, "padding"));
    const tabsBorder = px(declaration(tabs, "border").split(" ")[0]);
    const contentWidth = viewport
      - (2 * pagePadding)
      - (2 * shellBorder)
      - (2 * panelPadding);
    const minimumTabsWidth = (2 * 44)
      + tabsGap
      + (2 * tabsPadding)
      + (2 * tabsBorder);
    assert(
      contentWidth >= minimumTabsWidth,
      `${viewport}px auth panel must fit both 44px tabs without overflow`,
    );
  }
});

test("desktop decorations stay inside auth-page scroll bounds", () => {
  assert.equal(declaration(cssBlock(".auth-page::before"), "right"), "0");
  assert.match(
    styles,
    /\.auth-page::after\s*\{\s*width:[^}]*bottom\s*:\s*0;[^}]*left\s*:\s*0;/,
  );
});

test("every auth control keeps at least a 44px by 44px hit target", () => {
  const controls = [
    ".auth-tab",
    ".auth-page .auth-field > input,\n.auth-page .auth-password input",
    ".auth-password-toggle",
    ".auth-submit",
    ".auth-install-button",
  ];

  for (const selector of controls) {
    const block = cssBlock(selector);
    assert(
      px(declaration(block, "min-height")) >= 44,
      `${selector} must be at least 44px high`,
    );
    assert(
      px(declaration(block, "min-width")) >= 44,
      `${selector} must be at least 44px wide`,
    );
  }
});

test("auth controls inherit the system font stack", () => {
  const controls = [
    ".auth-tab",
    ".auth-page .auth-field > input,\n.auth-page .auth-password input",
    ".auth-password-toggle",
    ".auth-submit",
    ".auth-install-button",
  ];

  for (const selector of controls) {
    assert.match(
      cssBlock(selector),
      /font(?:-family)?\s*:\s*inherit/,
      `${selector} must inherit the auth page font`,
    );
  }
});

function moduleUrl(source) {
  return `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
}

async function loadLazyView() {
  const reactUrl = moduleUrl(`
    export class Component {}
    export const createElement = (type, props) => ({ type, props });
    export const createRef = () => ({ current: null });
    export const lazy = (loader) => ({ loader });
  `);
  const jsxRuntimeUrl = moduleUrl(`
    export const Fragment = Symbol("Fragment");
    export const jsx = (type, props) => ({ type, props });
    export const jsxs = jsx;
  `);
  const recoveryUrl = moduleUrl(`
    export function reportLazyBoundaryFailure(error) {
      globalThis.__cloudPhotoRegisterRecoveryCalls.push(String(error));
      return true;
    }
  `);
  const source = readFileSync(
    new URL("../packages/client/src/components/shared/ErrorBoundary.tsx", import.meta.url),
    "utf8",
  )
    .replace('"react"', JSON.stringify(reactUrl))
    .replace('"../../pwa/deploymentRecovery"', JSON.stringify(recoveryUrl));
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: "ErrorBoundary.tsx",
  }).outputText.replace('"react/jsx-runtime"', JSON.stringify(jsxRuntimeUrl));
  return (await import(moduleUrl(compiled))).lazyView;
}

test("a rejected or suppressed register preload can be retried without remounting other views", async () => {
  const lazyView = await loadLazyView();
  const other = lazyView(async () => ({ default: () => null }));
  const unaffected = other({}).type;
  for (const suppressed of [false, true]) {
    globalThis.__cloudPhotoRegisterRecoveryCalls = [];
    try {
      let requests = 0;
      const success = { default: () => null };
      const register = lazyView(async () => {
        if (++requests > 1) return success;
        if (suppressed) return undefined;
        throw new Error("register chunk blocked");
      });
      register.preload();
      const first = register({ active: true }).type;
      const failure = await first.loader().catch(error => error);
      assert.equal(requests, 1, "preload and render must share one request");
      assert.deepEqual(globalThis.__cloudPhotoRegisterRecoveryCalls, suppressed ? [] : ["Error: register chunk blocked"]);
      assert.equal(register({ active: false }).type, first);
      failure.reset();
      const next = register({ active: true }).type;
      assert.notEqual(next, first, "retry must not rethrow the previous React.lazy rejection");
      assert.equal(await next.loader(), success);
      assert.equal(requests, 2);
      assert.equal(other({}).type, unaffected);
    } finally {
      delete globalThis.__cloudPhotoRegisterRecoveryCalls;
    }
  }
});
