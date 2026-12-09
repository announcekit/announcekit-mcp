// update_widget must change only the keys it was given. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import updateWidget from "../src/tools/updateWidget.js";

const recordedOptions = {
  headerStyle: "compact",
  logo_image_id: "abc123",
  "widget-header-greeting": "Hi there",
  "widget-header-description": "Old description",
  "modern-widget-primary-color": "F7F9FD",
  "modern-widget-secondary-color": "D9E8FF",
  "modern-widget-background-color": "3778FF",
  "modern-widget-card-background-color": "FFFFFF",
  "modern-widget-text-color": "667D9F",
  navigationItems: JSON.stringify([{ id: "announcements", label: "Updates", checked: true, order: 0 }]),
  "booster-bar-custom-css": ".x { color: red }",
  "mode-float-position": "bottom-right",
  nested: { a: [1, 2, { b: null }] },
};

function widget(layout: string | null, type: string | null = null) {
  return {
    id: "1",
    name: "Main",
    slug: "main",
    mode: "float",
    action: "sidebar",
    type,
    layout,
    content_to_show: "post",
    ga_cookie_status: "disabled",
    options: structuredClone(recordedOptions),
  };
}

function fakeClient(record: ReturnType<typeof widget>) {
  const saves: Array<Record<string, unknown>> = [];
  const client = {
    async graphql(query: string, vars: Record<string, unknown>) {
      if (query.includes("saveWidget")) {
        saves.push(vars);
        return { saveWidget: { ...record, name: vars.name, options: JSON.parse(String(vars.options)) } };
      }
      if (query.includes("hasThemes")) return { project: { plan: { hasThemes: true } } };
      return { widget: structuredClone(record) };
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: client as any, saves };
}

const changedKeys = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
  );

test("a greeting change leaves every other option byte-for-byte the same", async () => {
  const { client, saves } = fakeClient(widget("modern"));
  await updateWidget.handler({ project_id: "9", widget_id: "1", greeting: "Welcome" }, { client });
  assert.equal(saves.length, 1);
  const sent = JSON.parse(String(saves[0].options));
  assert.deepEqual(changedKeys(recordedOptions, sent), ["widget-header-greeting"]);
  assert.equal(sent["widget-header-greeting"], "Welcome");
  assert.deepEqual(Object.keys(sent), Object.keys(recordedOptions));
  // Required fields go back as read; theme and version are not sent.
  assert.equal(saves[0].mode, "float");
  assert.equal(saves[0].action, "sidebar");
  assert.equal(saves[0].ga_cookie_status, "disabled");
  assert.equal(saves[0].content_to_show, "post");
  assert.equal(saves[0].layout, "modern");
  assert.ok(!("theme" in saves[0]) && !("version" in saves[0]));
});

test("a colour change writes only that colour, without '#', upper case", async () => {
  const { client, saves } = fakeClient(widget("modern"));
  await updateWidget.handler({ project_id: "9", widget_id: "1", colors: { primary: "#ff0000" } }, { client });
  const sent = JSON.parse(String(saves[0].options));
  assert.deepEqual(changedKeys(recordedOptions, sent), ["modern-widget-primary-color"]);
  assert.equal(sent["modern-widget-primary-color"], "FF0000");
});

test("a name change sends the options unchanged", async () => {
  const { client, saves } = fakeClient(widget("classic", "nps"));
  await updateWidget.handler({ project_id: "9", widget_id: "1", name: "Renamed" }, { client });
  assert.equal(saves[0].name, "Renamed");
  assert.equal(saves[0].type, "nps");
  assert.deepEqual(changedKeys(recordedOptions, JSON.parse(String(saves[0].options))), []);
});

test("texts or colours on a classic widget are refused and nothing is saved", async () => {
  for (const args of [{ greeting: "Hi" }, { colors: { text: "#000000" } }, { name: "X", description: "D" }]) {
    const { client, saves } = fakeClient(widget("classic"));
    await assert.rejects(
      updateWidget.handler({ project_id: "9", widget_id: "1", ...args }, { client }),
      /modern layout.*dashboard/,
    );
    assert.equal(saves.length, 0);
  }
});

test("an empty call is refused", async () => {
  const { client, saves } = fakeClient(widget("modern"));
  await assert.rejects(updateWidget.handler({ project_id: "9", widget_id: "1" }, { client }), /Nothing to change/);
  assert.equal(saves.length, 0);
});

test("a colour change on a widget with no stored palette starts from the dashboard's default palette", async () => {
  const record = widget("modern");
  for (const k of Object.keys(record.options)) if (k.startsWith("modern-widget-")) delete (record.options as Record<string, unknown>)[k];
  const { client, saves } = fakeClient(record);
  await updateWidget.handler({ project_id: "9", widget_id: "1", colors: { text: "#111111" } }, { client });
  const sent = JSON.parse(String(saves[0].options));
  assert.equal(sent["modern-widget-text-color"], "111111");
  assert.equal(sent["modern-widget-background-color"], "3778FF");
  assert.equal(sent.logo_image_id, "abc123");
});
