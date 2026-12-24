import ejs from "ejs";
import i18next, { type TFunction } from "i18next";
import type { CustomSection } from "../config";

const OMIT = "<!--policygen:omit-->";
const START = "<!-- policygen:start -->";
const END = "<!-- policygen:end -->";

/** Text that is already HTML, which `<%= %>` must not escape again. */
class Html {
  constructor(private readonly html: string) {}
  toString() {
    return this.html;
  }
}

/** The templates' `<%= %>`: escapes text, except an override's HTML. */
export function renderText(value: unknown): string {
  if (value === undefined || value === null) return "";
  return value instanceof Html
    ? value.toString()
    : ejs.escapeXML(String(value));
}

/** Wraps `t` so that a key in `overrides` gives the config's own wording. */
export function overrideText(
  t: TFunction,
  overrides: Record<string, string | string[]>,
  paragraphClass: string,
) {
  for (const key of Object.keys(overrides)) {
    if (!i18next.exists(key)) {
      throw new Error(`overrides: there is no text called "${key}"`);
    }
  }
  return (key: string, options?: Record<string, unknown> | string) => {
    const stock = t(key, options as never) as unknown as string;
    const own: string | string[] | undefined = overrides[key];
    if (own === undefined) return stock;
    if (own.length === 0) return new Html(OMIT);
    const variables: Record<string, unknown> =
      typeof options === "object" ? { ...options, stock } : { stock };
    const paragraphs = [own].flat().map((text) =>
      text.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name) => {
        if (!(name in variables)) {
          throw new Error(`overrides: "${key}" has no variable ${match}`);
        }
        return String(variables[name]);
      }),
    );
    return new Html(paragraphs.join(`</p>\n<p class="${paragraphClass}">`));
  };
}

/** Removes the elements whose text an override dropped. */
export function removeOmitted(html: string): string {
  const element = new RegExp(
    `[ \\t]*<(\\w+)[^<>]*>\\s*${OMIT}\\s*</\\1>\\n?`,
    "g",
  );
  return html.replace(element, "").split(OMIT).join("");
}

/** Adds the config's own sections, and lists them in the page's contents. */
export function addSections(
  html: string,
  sections: CustomSection[],
  css: Record<string, string>,
): string {
  let page = html;
  for (const { id, title, after, content } of sections) {
    const start = page.indexOf(`<section id="${after}"`);
    const end = page.indexOf("</section>", start) + "</section>".length;
    const entry = page.indexOf(`<li><a href="#${after}"`);
    const entryEnd = page.indexOf("</li>", entry) + "</li>".length;
    if (start < 0 || entry < 0) {
      throw new Error(
        `sections: "${id}" follows "${after}", which isn't on the page`,
      );
    }
    const heading = ejs.escapeXML(title);
    const body = content.map((item) =>
      typeof item === "string"
        ? `    <p class="${css.paragraph}">${item}</p>`
        : `    <ul class="${css.list}">\n${item.list.map((text) => `      <li>${text}</li>`).join("\n")}\n    </ul>`,
    );
    page = [
      page.slice(0, entryEnd),
      `\n      <li><a href="#${id}" class="${css.link}">${heading}</a></li>`,
      page.slice(entryEnd, end),
      `\n\n  <section id="${id}" class="${css.section}">\n    <h2 class="${css.subheading}">${heading}</h2>\n${body.join("\n")}\n  </section>`,
      page.slice(end),
    ].join("");
  }
  return page;
}

/**
 * Puts the policy between the markers of a page that has them, so it can live
 * inside a page of your own. Any other file is replaced whole.
 */
export function embed(existing: string, policy: string): string {
  const start = existing.indexOf(START);
  const end = existing.indexOf(END);
  if (start < 0 || end < start) return policy;
  return `${existing.slice(0, start + START.length)}\n${policy.trim()}\n${existing.slice(end)}`;
}

/**
 * The page as it already is, when nothing but its date would change. `text` is
 * the "Last updated" line with a NUL where the date goes.
 */
export function keepDate(
  existing: string,
  text: string,
  render: (date: string) => string,
): string | undefined {
  const [before, after] = text.split("\0");
  const start = existing.indexOf(before);
  if (!before || start < 0) return undefined;
  const from = start + before.length;
  const date = existing.slice(from, existing.indexOf(after || "<", from));
  return render(date) === existing ? existing : undefined;
}
