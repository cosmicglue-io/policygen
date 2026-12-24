import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { defaultConfig, type PolicygenConfig } from "../src/config";
import { renderTemplate } from "../src/utils/renderTemplate";

const PAY = "privacy_policy.information_we_collect.disclosed.payment_data";
const KEPT = "privacy_policy.data_retention.duration_default";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "policygen-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

function config(extra: Partial<PolicygenConfig> = {}): PolicygenConfig {
  return {
    ...defaultConfig,
    entity: { name: "Acme", website: "https://acme.example", address: "" },
    ...extra,
    output: {
      ...defaultConfig.output,
      privacyFilePath: path.join(dir, "privacy.html"),
      termsFilePath: path.join(dir, "terms.html"),
      ...extra.output,
    },
    privacy: {
      ...(defaultConfig.privacy as NonNullable<PolicygenConfig["privacy"]>),
      privacyEmail: "privacy@acme.example",
      ...extra.privacy,
    },
  };
}
const read = (name = "privacy") =>
  fs.readFileSync(path.join(dir, `${name}.html`), "utf-8");

describe("overrides", () => {
  test("replace, extend and drop stock text", async () => {
    await renderTemplate(
      config({
        privacy: { paymentData: true, webTracking: true } as never,
        overrides: {
          [PAY]: "Paid through <strong>Stripe</strong>.",
          [KEPT]: ["{{stock}}", "Delete it in settings."],
          "privacy_policy.web_tracking.web_beacons": "",
        },
      }),
      "privacy",
    );
    const page = read();
    expect(page).toContain("Paid through <strong>Stripe</strong>.");
    expect(page).toMatch(
      /as long as you maintain an account with us\.<\/p>\s*<p class="paragraph">Delete it in settings\./,
    );
    expect(page).not.toContain("web beacons");
    expect(page).not.toMatch(/<p[^>]*>\s*<\/p>/);
    expect(page).not.toContain("policygen:omit");
    expect(page).not.toMatch(/privacy_policy\.\w/);
  });

  test("fill in the stock text's variables", async () => {
    await renderTemplate(
      config({
        overrides: { "privacy_policy.contact.text": "Ask {{privacy_email}}." },
      }),
      "privacy",
    );
    expect(read()).toContain("Ask privacy@acme.example.");
  });

  test("reject a key or variable that does not exist", async () => {
    await expect(
      renderTemplate(
        config({ overrides: { "privacy_policy.nope": "x" } }),
        "privacy",
      ),
    ).rejects.toThrow('there is no text called "privacy_policy.nope"');
    await expect(
      renderTemplate(
        config({ overrides: { "privacy_policy.contact.text": "{{nope}}" } }),
        "privacy",
      ),
    ).rejects.toThrow("has no variable {{nope}}");
  });

  test("still escape the config's plain text", async () => {
    await renderTemplate(
      config({
        privacy: {
          thirdPartyDisclosure: true,
          thirdPartyDisclosureEntities: ["<b>Bold</b>"],
        } as never,
      }),
      "privacy",
    );
    expect(read()).toContain("&lt;b&gt;Bold&lt;/b&gt;");
  });
});

describe("sections", () => {
  const section = {
    id: "section-google",
    title: "Google & you",
    after: "section-data-retention",
    content: ["First.", { list: ["One", "Two"] }],
  };

  test("follow the section they name, on the page and in its contents", async () => {
    await renderTemplate(
      config({ privacy: { sections: [section] } as never }),
      "privacy",
    );
    const page = read();
    const order = [
      'href="#section-data-retention"',
      'href="#section-google" class="link">Google &amp; you<',
      '<section id="section-data-retention"',
      '<section id="section-google"',
      "<li>Two</li>",
    ].map((text) => page.indexOf(text));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("must follow a section that is on the page", async () => {
    await expect(
      renderTemplate(
        config({
          privacy: {
            sections: [{ ...section, after: "section-coppa" }],
          } as never,
        }),
        "privacy",
      ),
    ).rejects.toThrow("isn't on the page");
  });
});

test("classes replace the framework's", async () => {
  await renderTemplate(
    config({ output: { classes: { link: "policy-link" } } as never }),
    "privacy",
  );
  expect(read()).toContain('class="policy-link"');
  expect(read()).not.toContain('class="link"');
});

test("a page with markers keeps everything outside them", async () => {
  const page = path.join(dir, "privacy.html");
  fs.writeFileSync(
    page,
    "<header>Mine</header>\n<!-- policygen:start -->old<!-- policygen:end -->\n<footer>Mine</footer>\n",
  );
  await renderTemplate(config(), "privacy");
  await renderTemplate(config(), "privacy");
  expect(read()).toMatch(/^<header>Mine<\/header>\n<!-- policygen:start -->/);
  expect(read()).toMatch(/<!-- policygen:end -->\n<footer>Mine<\/footer>\n$/);
  expect(read()).not.toContain("old<");
  expect(read().match(/<h1/g)).toHaveLength(1);
});

test("the date changes only when the text does", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  for (const type of ["privacy", "terms"] as const) {
    vi.setSystemTime(new Date(2026, 0, 5, 12));
    await renderTemplate(config(), type);
    vi.setSystemTime(new Date(2026, 1, 9, 12));
    await renderTemplate(config(), type);
    expect(read(type)).toContain("Last updated January 5, 2026");
    await renderTemplate(
      config({
        entity: {
          name: "Acme Two",
          website: "https://acme.example",
          address: "",
        },
      }),
      type,
    );
    expect(read(type)).toContain("Last updated February 9, 2026");
  }
});

test("every link to a section leads somewhere", async () => {
  await renderTemplate(
    config({
      privacy: { securityMeasures: true, thirdPartyDisclosure: true } as never,
    }),
    "privacy",
  );
  for (const [, id] of read().matchAll(/href="#([^"]+)"/g)) {
    expect(read()).toContain(`id="${id}"`);
  }
});
