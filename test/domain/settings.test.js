import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../../db/database.js";
import { createSettingsRepository } from "../../db/settings.repository.js";
import {
  createSettingsService,
  SETTING_KEYS,
  SETTING_INPUTS,
  SETTING_SCHEMAS,
  defaultSettings,
  readSettingField,
} from "../../domain/settings.js";
import {
  SETTING_LABELS,
  SETTING_GROUPS,
  carriedSettings,
} from "../../domain/settings-form.js";
import { OPENAI_MODELS } from "../../domain/models.js";
import { createConfig } from "../../config/index.js";

const testConfig = createConfig({
  MAX_PROMPT_CHARS: "500",
  RATE_LIMIT_MAX: "7",
  RATE_LIMIT_WINDOW_MS: "30000",
  OPENAI_MODEL: "gpt-6.1-terra",
});

function tempSettings() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-settings-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  return {
    settings: createSettingsService({
      repository: createSettingsRepository(db),
      config: testConfig,
    }),
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("with no rows, every setting falls back to its env-derived default", () => {
  const { settings, cleanup } = tempSettings();
  try {
    assert.equal(settings.get("open_signups"), false);
    assert.equal(settings.get("signup_credits"), 0);
    assert.equal(settings.get("max_prompt_chars"), 500);
    assert.equal(settings.get("rate_limit_max"), 7);
    assert.equal(settings.get("rate_limit_window_ms"), 30000);
    assert.equal(settings.get("openai_model"), "gpt-6.1-terra");
  } finally {
    cleanup();
  }
});

test("a stored row overrides the env default", () => {
  const { settings, cleanup } = tempSettings();
  try {
    settings.set("max_prompt_chars", 1234, null);
    assert.equal(settings.get("max_prompt_chars"), 1234);
    assert.equal(
      settings.get("rate_limit_max"),
      7,
      "untouched settings keep their default",
    );
  } finally {
    cleanup();
  }
});

test("a boolean setting survives the round trip as a boolean", () => {
  const { settings, cleanup } = tempSettings();
  try {
    settings.set("open_signups", true, null);
    assert.equal(settings.get("open_signups"), true, 'not the string "true"');
    assert.equal(settings.all().open_signups, true);
  } finally {
    cleanup();
  }
});

test("writing a setting twice keeps the latest value", () => {
  const { settings, cleanup } = tempSettings();
  try {
    settings.set("signup_credits", 5, null);
    settings.set("signup_credits", 9, null);
    assert.equal(settings.get("signup_credits"), 9);
  } finally {
    cleanup();
  }
});

test("an invalid value is refused and the old one stands", () => {
  const { settings, cleanup } = tempSettings();
  try {
    assert.throws(
      () => settings.set("max_prompt_chars", 0, null),
      /max_prompt_chars/,
    );
    assert.throws(
      () => settings.set("max_prompt_chars", "lots", null),
      /max_prompt_chars/,
    );
    assert.throws(
      () => settings.set("open_signups", "yes", null),
      /open_signups/,
    );
    assert.throws(
      () => settings.set("signup_credits", -1, null),
      /signup_credits/,
    );
    assert.equal(
      settings.get("max_prompt_chars"),
      500,
      "the default is untouched",
    );
  } finally {
    cleanup();
  }
});

test("an unknown key is refused rather than stored", () => {
  const { settings, cleanup } = tempSettings();
  try {
    assert.throws(
      () => settings.set("openai_api_key", "sk-secret", null),
      /unknown setting/i,
    );
    assert.throws(
      () => settings.set("host", "0.0.0.0", null),
      /unknown setting/i,
    );
  } finally {
    cleanup();
  }
});

test("the key list does not include anything that belongs in env", () => {
  for (const forbidden of [
    "openai_api_key",
    "host",
    "port",
    "database_path",
    "trust_proxy",
    "stripe_secret_key",
    "stripe_webhook_secret",
  ]) {
    assert.ok(
      !SETTING_KEYS.includes(forbidden),
      `${forbidden} must not be web-editable`,
    );
  }
});

test("every setting says how it is entered", () => {
  assert.deepEqual(
    Object.keys(SETTING_INPUTS).sort(),
    [...SETTING_KEYS].sort(),
    "a setting with no input kind cannot be rendered or parsed",
  );
});

test("every setting says what it is called and where it belongs", () => {
  assert.deepEqual(
    Object.keys(SETTING_LABELS).sort(),
    [...SETTING_KEYS].sort(),
    "a setting with no label renders as a bare key",
  );

  const groups = new Set(SETTING_GROUPS.map((group) => group.key));
  for (const [key, label] of Object.entries(SETTING_LABELS)) {
    assert.ok(
      groups.has(label.group),
      `${key} is in group "${label.group}", which does not exist`,
    );
    assert.ok(
      label.help.length > 20,
      `${key} needs a sentence saying what it governs`,
    );
  }
});

test("payments start switched off", () => {
  assert.equal(defaultSettings(testConfig).payments_live, false);
});

test("payments live is a boolean", () => {
  assert.equal(SETTING_SCHEMAS.payments_live.safeParse("yes").success, false);
  assert.equal(SETTING_SCHEMAS.payments_live.safeParse(true).success, true);
});

test("checkout mode defaults to the hosted implementation", () => {
  assert.equal(defaultSettings(testConfig).checkout_mode, "hosted");
});

test("an unknown checkout mode is refused", () => {
  assert.equal(
    SETTING_SCHEMAS.checkout_mode.safeParse("embedded").success,
    false,
  );
  assert.equal(SETTING_SCHEMAS.checkout_mode.safeParse("hosted").success, true);
});

test("every choice setting offers its choices", () => {
  for (const [key, kind] of Object.entries(SETTING_INPUTS)) {
    if (kind !== "choice") continue;
    const choices = SETTING_LABELS[key].choices;
    assert.ok(
      Array.isArray(choices) && choices.length > 0,
      `${key} has no choices`,
    );
    for (const choice of choices) {
      assert.equal(typeof choice.value, "string");
      assert.equal(typeof choice.label, "string");
    }
  }
});

test("a choice arrives from a form as its raw string", () => {
  assert.equal(
    readSettingField("checkout_mode", { checkout_mode: "hosted" }),
    "hosted",
  );
  assert.equal(readSettingField("checkout_mode", {}), "");
});

test("maintenance is off by default, and its message is never blank", () => {
  const defaults = defaultSettings(createConfig({}));

  assert.equal(
    defaults.maintenance_mode,
    false,
    "a deployment does not start down",
  );
  assert.ok(
    defaults.maintenance_message.length > 0,
    "and never shows an empty page",
  );
});

test("the maintenance message is bounded, because it is rendered on a page", () => {
  assert.equal(
    SETTING_SCHEMAS.maintenance_message.safeParse("Back in ten minutes.")
      .success,
    true,
  );
  assert.equal(
    SETTING_SCHEMAS.maintenance_message.safeParse("x".repeat(400)).success,
    false,
  );
  assert.equal(
    SETTING_SCHEMAS.maintenance_message.safeParse("").success,
    false,
    "and not empty",
  );
});

test("the model is a closed list, so the form can offer every value it accepts", () => {
  const { settings, cleanup } = tempSettings();
  try {
    for (const model of OPENAI_MODELS) {
      settings.set("openai_model", model, null);
      assert.equal(settings.get("openai_model"), model);
    }
    assert.throws(() => settings.set("openai_model", "gpt-4o-mini", null));
  } finally {
    cleanup();
  }
});

test("a saved retired model falls back to the default rather than being used", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-settings-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  try {
    const repository = createSettingsRepository(db);
    repository.write("openai_model", "gpt-5.6-luna", null);
    const settings = createSettingsService({
      repository,
      config: createConfig({}),
    });
    assert.equal(settings.get("openai_model"), "gpt-6-luna");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the model is a choice, so the form renders it as a strip", () => {
  assert.equal(SETTING_INPUTS.openai_model, "choice");
  assert.deepEqual(
    SETTING_LABELS.openai_model.choices.map((choice) => choice.value),
    [...OPENAI_MODELS],
    "a model with no option is one an administrator cannot choose",
  );
});

test("a tab carries every setting it does not show, so a save writes them all", () => {
  const { settings, cleanup } = tempSettings();
  try {
    const values = settings.all();
    const carried = carriedSettings(values, "model");
    const names = carried.map((field) => field.name);

    assert.ok(
      !names.includes("openai_model"),
      "the tab renders this one itself",
    );
    assert.ok(!names.includes("openai_reasoning_effort"), "and this one");
    assert.ok(
      names.includes("max_prompt_chars"),
      "a setting on another tab has to travel",
    );
    assert.ok(names.includes("signup_credits"));
  } finally {
    cleanup();
  }
});

test("a boolean travels only while it is on, because presence is what is read", () => {
  const off = carriedSettings(
    { open_signups: false, signup_credits: 3 },
    "model",
  );
  assert.deepEqual(
    off.map((field) => field.name),
    ["signup_credits"],
    "a switched-off flag must send nothing at all",
  );

  const on = carriedSettings(
    { open_signups: true, signup_credits: 3 },
    "model",
  );
  assert.deepEqual(on.map((field) => field.name).sort(), [
    "open_signups",
    "signup_credits",
  ]);
});

test("carrying plus showing accounts for every setting there is", () => {
  const { settings, cleanup } = tempSettings();
  try {
    const values = settings.all();
    for (const group of SETTING_GROUPS) {
      const shown = Object.keys(values).filter(
        (key) => SETTING_LABELS[key].group === group.key,
      );
      const carried = carriedSettings(values, group.key).map(
        (field) => field.name,
      );
      const booleansOff = Object.keys(values).filter(
        (key) =>
          SETTING_LABELS[key].group !== group.key && values[key] === false,
      );

      assert.deepEqual(
        [...shown, ...carried, ...booleansOff].sort(),
        Object.keys(values).sort(),
        `${group.key} loses a setting`,
      );
    }
  } finally {
    cleanup();
  }
});

test("a setting that no longer exists is not carried back onto the form", () => {
  const carried = carriedSettings(
    {
      openai_model: "gpt-6.1-terra",
      openai_reasoning_effort: "xhigh",
      signup_credits: 3,
    },
    "model",
  );

  assert.deepEqual(
    carried.map((field) => field.name),
    ["signup_credits"],
    "openai_reasoning_effort was removed and must not travel",
  );
});

test("the mail switches are seeded from the environment, like every other setting", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "promptsmith-mail-"));
  const db = openDatabase(path.join(dir, "test.sqlite"));
  try {
    const settings = createSettingsService({
      repository: createSettingsRepository(db),
      config: createConfig({
        MAIL_ENABLED: "true",
        MAIL_CREDENTIALS: "false",
        MAIL_ANALYSIS: "false",
        MAIL_PAYMENTS: "true",
        MAIL_OPERATOR: "desk@example.test",
      }),
    });

    assert.equal(settings.get("mail_enabled"), true);
    assert.equal(settings.get("mail_credentials"), false);
    assert.equal(settings.get("mail_analysis"), false);
    assert.equal(settings.get("mail_payments"), true);
    assert.equal(settings.get("mail_operator"), "desk@example.test");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a deployment that never set an operator address gets an empty one, not undefined", () => {
  const { settings, cleanup } = tempSettings();
  try {
    assert.equal(settings.get("mail_operator"), "");
  } finally {
    cleanup();
  }
});

test("the operator address is an address, or nothing at all", () => {
  const { settings, cleanup } = tempSettings();
  try {
    settings.set("mail_operator", "desk@example.test", null);
    assert.equal(settings.get("mail_operator"), "desk@example.test");

    settings.set("mail_operator", "", null);
    assert.equal(
      settings.get("mail_operator"),
      "",
      "clearing it is how you switch it off",
    );

    assert.throws(
      () => settings.set("mail_operator", "not an address", null),
      /mail_operator/,
    );
    assert.equal(
      settings.get("mail_operator"),
      "",
      "and the refused value did not stick",
    );
  } finally {
    cleanup();
  }
});

test("the sender is an address, or nothing at all", () => {
  const { settings, cleanup } = tempSettings();
  try {
    settings.set("mail_from", "desk@example.test", null);
    assert.equal(settings.get("mail_from"), "desk@example.test");

    settings.set("mail_from", "", null);
    assert.equal(settings.get("mail_from"), "");

    assert.throws(
      () => settings.set("mail_from", "promptsmith", null),
      /mail_from/,
    );
    assert.equal(settings.get("mail_from"), "");
  } finally {
    cleanup();
  }
});

test("mail has a tab of its own, and service is still the last one", () => {
  const keys = SETTING_GROUPS.map((group) => group.key);

  assert.ok(
    keys.includes("mail"),
    "the mail settings need somewhere to render",
  );
  assert.equal(keys.at(-1), "service");
  assert.ok(keys.indexOf("mail") < keys.indexOf("service"));
});

test("the sender name is optional, bounded, and cannot carry a header break", () => {
  const schema = SETTING_SCHEMAS.mail_from_name;

  assert.equal(
    schema.safeParse("").success,
    true,
    "empty means the bare address",
  );
  assert.equal(schema.safeParse("Promptsmith").success, true);
  assert.equal(
    schema.safeParse("x".repeat(81)).success,
    false,
    "a name is not a sentence",
  );
  assert.equal(
    schema.safeParse("Promptsmith\nBcc: attacker@example.test").success,
    false,
    "a newline in a header is the end of it",
  );
  assert.equal(SETTING_INPUTS.mail_from_name, "string");
});

test("the sender name is seeded from the environment like the address beside it", () => {
  const config = createConfig({ MAIL_FROM_NAME: "Promptsmith" });

  assert.equal(defaultSettings(config).mail_from_name, "Promptsmith");
  assert.equal(
    defaultSettings(createConfig({})).mail_from_name,
    "",
    "and empty when unset",
  );
});

test("the settings that accept an empty value say so, so the form does not demand one", () => {
  for (const key of ["mail_from", "mail_operator", "mail_from_name"]) {
    assert.equal(
      SETTING_LABELS[key].optional,
      true,
      `${key} accepts an empty value`,
    );
    assert.equal(
      SETTING_SCHEMAS[key].safeParse("").success,
      true,
      `${key} really does`,
    );
  }

  assert.notEqual(
    SETTING_LABELS.maintenance_message.optional,
    true,
    "and one that must not be blank is not marked",
  );
});

test("self-serve reset is a setting, off until somebody says otherwise", () => {
  assert.equal(
    SETTING_SCHEMAS.allow_password_reset.safeParse(true).success,
    true,
  );
  assert.equal(
    SETTING_SCHEMAS.allow_password_reset.safeParse("yes").success,
    false,
  );
  assert.equal(SETTING_INPUTS.allow_password_reset, "boolean");

  assert.equal(defaultSettings(createConfig({})).allow_password_reset, false);
  assert.equal(
    defaultSettings(createConfig({ ALLOW_PASSWORD_RESET: "true" }))
      .allow_password_reset,
    true,
    "the environment seeds it, as it seeds the others",
  );
});

test("the reset form has a limiter of its own, bounded like the other three", () => {
  assert.equal(SETTING_SCHEMAS.reset_attempts.safeParse(5).success, true);
  assert.equal(SETTING_SCHEMAS.reset_attempts.safeParse(0).success, false);
  assert.equal(SETTING_SCHEMAS.reset_attempts.safeParse(500).success, false);
  assert.equal(SETTING_SCHEMAS.reset_window_ms.safeParse(60_000).success, true);
  assert.equal(SETTING_SCHEMAS.reset_window_ms.safeParse(1000).success, false);

  assert.equal(SETTING_INPUTS.reset_attempts, "number");
  assert.equal(SETTING_INPUTS.reset_window_ms, "number");

  const defaults = defaultSettings(createConfig({}));
  assert.equal(
    defaults.reset_attempts,
    5,
    "five an hour, like the contact form",
  );
  assert.equal(defaults.reset_window_ms, 60 * 60 * 1000);
});

test("the reset settings are on the tabs that already govern their subjects", () => {
  for (const key of [
    "allow_password_reset",
    "reset_attempts",
    "reset_window_ms",
  ]) {
    assert.ok(SETTING_LABELS[key], `${key} needs a label`);
  }
  assert.equal(SETTING_LABELS.allow_password_reset.group, "access");
  assert.equal(SETTING_LABELS.reset_attempts.group, "limits");
  assert.equal(SETTING_LABELS.reset_window_ms.group, "limits");

  assert.match(
    SETTING_LABELS.allow_password_reset.help,
    /administrator/i,
    "the help says an admin can still issue one, because the key name does not",
  );
});
