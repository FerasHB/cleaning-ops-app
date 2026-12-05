// scripts/check-recovery-ack-reconfirm.mjs
// S-1 (P1-2 Gerätetest, iOS + Android): Nach einer fehlgeschlagenen
// Export-Bestätigung darf KEIN weiterer Tap ohne neue, ausdrückliche
// Checkbox-Bestätigung eine Bestätigung an den Server senden.
//
// Verhaltenstest der ECHTEN Komponente RecoveryExportSection.tsx: Sie wird
// mit TypeScript transpiliert und in einer kleinen Hook-Laufzeit gerendert
// (useState/useRef/useMemo/useEffect mit echten Zustandsübergängen und
// gebündeltem Re-Render wie bei React). Gedrückt wird über die gerenderten
// Elemente; ein Element mit disabled=true ignoriert den Tap wie
// TouchableOpacity. Der Recovery-Kern ist der echte
// services/account/recoveryExport.core.ts, nur Gerät/Server sind Fakes.
//
// Ausführen: node --experimental-strip-types --test scripts/check-recovery-ack-reconfirm.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import * as core from "../services/account/recoveryExport.core.ts";

const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const EXPORT_ID = "0b6c3a52-8a1e-4c55-9d10-6f1f6f0a1a11";
const FP = "a".repeat(64);
const ACK = "profile:deleteAccount.recovery.acknowledgeButton";
const EXPORT = "profile:deleteAccount.recovery.exportButton";
const SHARE = "profile:deleteAccount.recovery.shareButton";
const ACKED = "profile:deleteAccount.recovery.acknowledged";

function serverResponse() {
  const text = `{"people": {"p1": "Emil Eins"}, "recovery": {"cases": [{"id": "c0", "state": "approved"}], "events": [{"id": 1, "event_type": "case_opened"}], "format": "work_recovery_export_v1", "company_id": "x", "action_refs": [], "submissions": [{"id": "s0", "claimed_ops": [{"km": 1.50, "seq": 12345678901234567890}]}]}, "export_id": "${EXPORT_ID}", "fingerprint": "${FP}", "generated_at": "2026-12-05T10:00:00+00:00", "record_counts": {"cases": 1, "events": 1, "action_refs": 0, "submissions": 1}, "open_case_count": 0}`;
  return {
    format: "work_recovery_export_file_v1",
    export_id: EXPORT_ID,
    fingerprint: FP,
    generated_at: "2026-12-05T10:00:00+00:00",
    record_counts: { cases: 1, submissions: 1, action_refs: 0, events: 1 },
    open_case_count: 0,
    file_text: text,
    file_sha256: sha(text),
  };
}

// Steuerbares Fake-Gerät + Server. acknowledge() bleibt offen, bis der Test
// es mit resolveAck()/rejectAck() beendet — so lassen sich Doppel-Taps,
// parallele Anfragen und späte Antworten exakt nachstellen.
function fakeDeps() {
  const files = new Map();
  const pendingAcks = [];
  const deps = {
    platform: "android",
    fetches: 0,
    acks: 0,
    async fetchExportFile() { deps.fetches += 1; return serverResponse(); },
    async writeFile(name, text) { files.set(`file://${name}`, text); return { uri: `file://${name}` }; },
    async readFile(uri) { return files.get(uri); },
    async sha256Hex(text) { return sha(text); },
    acknowledge() {
      deps.acks += 1;
      return new Promise((resolve, reject) => pendingAcks.push({ resolve, reject }));
    },
    async ensureSecureDirectory() { return true; },
    async protectFile() { return true; },
    async fileExists(name) { return files.has(`file://${name}`); },
    async deleteFile(name) { files.delete(`file://${name}`); },
    resolveAck() { pendingAcks.shift().resolve(); },
    rejectAck(err) { pendingAcks.shift().reject(err); },
    get pending() { return pendingAcks.length; },
  };
  return deps;
}

// ---------------------------------------------------------------------------
// Minimale Hook-Laufzeit (ein Funktionsbaustein, Host-Elemente als Strings).
// setState plant genau ein gebündeltes Re-Render (Microtask), wie React es
// nach einem Ereignis tut; Effekte laufen nach dem Render bei geänderten deps.
// ---------------------------------------------------------------------------
function createRoot(Component, initialProps) {
  const slots = [];
  let cursor = 0;
  let props = initialProps;
  let tree = null;
  let renderQueued = false;
  let pendingEffects = [];
  const depsChanged = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));

  const React = {
    Fragment: "Fragment",
    createElement: (type, p, ...children) => ({
      type,
      props: { ...p, children: children.length === 1 ? children[0] : children },
    }),
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { value: typeof init === "function" ? init() : init };
      const slot = slots[i];
      const set = (v) => {
        const next = typeof v === "function" ? v(slot.value) : v;
        if (Object.is(next, slot.value)) return;
        slot.value = next;
        queueRender();
      };
      return [slot.value, set];
    },
    useRef(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: init };
      return slots[i];
    },
    useMemo(fn, deps) {
      const i = cursor++;
      if (!(i in slots) || depsChanged(slots[i].deps, deps)) slots[i] = { deps, value: fn() };
      return slots[i].value;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!(i in slots) || depsChanged(slots[i].deps, deps)) {
        slots[i] = { deps };
        pendingEffects.push(fn);
      }
    },
  };

  function render() {
    renderQueued = false;
    cursor = 0;
    tree = Component(props);
    const effects = pendingEffects;
    pendingEffects = [];
    for (const fn of effects) fn();
  }
  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    queueMicrotask(render);
  }

  return {
    React,
    mount() { render(); },
    setProps(next) { props = { ...props, ...next }; queueRender(); },
    rerender() { queueRender(); },
    get tree() { return tree; },
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

function walk(node, visit) {
  if (node == null || typeof node !== "object") return;
  if (Array.isArray(node)) { node.forEach((n) => walk(n, visit)); return; }
  visit(node);
  walk(node.props?.children, visit);
}
function textOf(node) {
  if (node == null || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.props?.children);
}
function findPressable(tree, label) {
  let hit = null;
  walk(tree, (n) => {
    if (!hit && n.type === "TouchableOpacity" && textOf(n).includes(label)) hit = n;
  });
  return hit;
}
function findCheckbox(tree) {
  let hit = null;
  walk(tree, (n) => { if (!hit && n.props?.accessibilityRole === "checkbox") hit = n; });
  return hit;
}
function findAckButton(tree) {
  // Während der Bestätigung zeigt der Button nur einen Spinner.
  return findPressable(tree, ACK) ??
    (() => {
      let hit = null;
      walk(tree, (n) => {
        if (!hit && n.type === "TouchableOpacity" && n.props?.accessibilityRole === "button") {
          let spinner = false;
          walk(n.props.children, (c) => { if (c.type === "ActivityIndicator") spinner = true; });
          if (spinner) hit = n;
        }
      });
      return hit;
    })();
}
// TouchableOpacity mit disabled ignoriert Taps.
function press(node) {
  if (!node || node.props.disabled) return false;
  node.props.onPress();
  return true;
}
const has = (tree, label) => textOf(tree).includes(label);

function mountSection(overrides = {}) {
  const deps = fakeDeps();
  let root;
  const source = readFileSync(
    new URL("../features/profile/components/RecoveryExportSection.tsx", import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.React, esModuleInterop: true,
  } }).outputText;
  const theme = new Proxy({}, { get: () => new Proxy({}, { get: () => 8 }) });
  const imports = {
    "react": null, // unten gesetzt (braucht die Laufzeit)
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "react-native": {
      StyleSheet: { create: (v) => v },
      View: "View", Text: "Text", TouchableOpacity: "TouchableOpacity", ActivityIndicator: "ActivityIndicator",
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "@/hooks/useAppTheme": { useAppTheme: () => theme },
    "@/services/account/recoveryExport": {
      recoveryExportDeps: deps,
      shareRecoveryExportFile: async () => {},
    },
    "@/services/account/recoveryExport.core": core,
    "@/utils/dialogs": { alertDialog: async () => {}, confirmDialog: async () => true },
  };
  const exports = {};
  const blocking = [];
  const props = {
    companyName: "QA Firma",
    disabled: false,
    resetKey: 0,
    requiredByServer: false,
    onBlockingChange: (b) => blocking.push(b),
    ...overrides,
  };
  // Laufzeit braucht die Komponente, die Komponente braucht React: späte Bindung.
  let Section;
  root = createRoot((p) => Section(p), props);
  imports.react = { __esModule: true, default: root.React, ...root.React };
  vm.runInNewContext(code, {
    exports,
    require: (name) => {
      if (name in imports) return imports[name];
      throw Error(`Unexpected import ${name}`);
    },
    queueMicrotask, setImmediate, Promise, Object, Error, String, Math,
  }, { filename: "RecoveryExportSection.tsx" });
  Section = exports.RecoveryExportSection;
  root.mount();
  return { root, deps, blocking };
}

// Export ausführen, Checkbox setzen: Ausgangslage für jede Bestätigung.
async function exportAndCheck(env) {
  assert.ok(press(findPressable(env.root.tree, EXPORT)), "Export-Button drückbar");
  await flush();
  assert.equal(env.deps.fetches, 1);
  assert.ok(has(env.root.tree, SHARE), "Export geschrieben und geprüft");
  const box = findCheckbox(env.root.tree);
  assert.equal(box.props.accessibilityState.checked, false);
  assert.equal(findAckButton(env.root.tree).props.disabled, true, "ohne Checkbox kein Bestätigen");
  assert.ok(press(box));
  await flush();
  assert.equal(findCheckbox(env.root.tree).props.accessibilityState.checked, true);
  assert.equal(findAckButton(env.root.tree).props.disabled, false);
}

const transportError = () => ({ message: "TypeError: Network request failed" });
const staleError = () => ({ message: "recovery_export_stale" });

test("S-1: retryable failure clears the checkbox, keeps the export and disables Bestätigen", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  assert.ok(press(findAckButton(env.root.tree)));
  await flush();
  assert.equal(env.deps.acks, 1);
  env.deps.rejectAck(transportError());
  await flush();

  const tree = env.root.tree;
  assert.equal(findCheckbox(tree).props.accessibilityState.checked, false, "Checkbox zurückgesetzt");
  assert.equal(findAckButton(tree).props.disabled, true, "Bestätigen wieder gesperrt");
  assert.ok(has(tree, "profile:deleteAccount.recovery.failed"), "Fehler sichtbar");
  assert.ok(has(tree, SHARE), "geprüfter Export bleibt erhalten (kein Neu-Export nötig)");
  assert.equal(press(findAckButton(tree)), false, "Tap auf gesperrten Button wirkt nicht");
  await flush();
  assert.equal(env.deps.acks, 1, "keine zweite Server-Bestätigung");
  assert.equal(env.blocking.at(-1), true, "Löschung bleibt gesperrt");
});

test("S-1: retry needs a fresh explicit checkbox tap and then succeeds without a new export", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  press(findAckButton(env.root.tree));
  await flush();
  env.deps.rejectAck(transportError());
  await flush();

  assert.ok(press(findCheckbox(env.root.tree)), "Nutzer bestätigt erneut");
  await flush();
  assert.ok(press(findAckButton(env.root.tree)));
  await flush();
  assert.equal(env.deps.acks, 2);
  env.deps.resolveAck();
  await flush();
  assert.ok(has(env.root.tree, ACKED), "bestätigt");
  assert.equal(env.deps.fetches, 1, "derselbe geprüfte Export wurde wiederverwendet");
  assert.equal(env.blocking.at(-1), false);
});

test("S-1: stale failure invalidates the prepared export and requires a new export", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  press(findAckButton(env.root.tree));
  await flush();
  env.deps.rejectAck(staleError());
  await flush();

  const tree = env.root.tree;
  assert.ok(has(tree, "profile:deleteAccount.recovery.stale"));
  assert.equal(findCheckbox(tree), null, "keine Checkbox ohne gültigen Export");
  assert.equal(findAckButton(tree), null, "kein Bestätigen ohne gültigen Export");
  assert.ok(findPressable(tree, EXPORT), "nur Neu-Export möglich");
  assert.equal(env.deps.acks, 1);
  assert.equal(env.blocking.at(-1), true);
});

test("rapid double tap sends exactly one acknowledgement", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  const button = findAckButton(env.root.tree);
  // Zwei Taps auf dasselbe (noch nicht neu gerenderte) Element.
  press(button);
  press(button);
  await flush();
  assert.equal(env.deps.acks, 1, "nur eine Anfrage");
  env.deps.resolveAck();
  await flush();
  assert.ok(has(env.root.tree, ACKED));
  assert.equal(env.deps.pending, 0);
});

test("re-checking and tapping again while a request is in flight sends no second request", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  const box = findCheckbox(env.root.tree);
  const button = findAckButton(env.root.tree);
  press(button);
  // Weitere Taps auf die noch nicht neu gerenderten Elemente: Checkbox
  // (setzt die verbrauchte Bestätigung neu) und sofort wieder Bestätigen.
  box.props.onPress();
  button.props.onPress();
  await flush();
  assert.equal(env.deps.acks, 1, "keine parallele zweite Anfrage");
  env.deps.rejectAck(transportError());
  await flush();
  assert.equal(findCheckbox(env.root.tree).props.accessibilityState.checked, false,
    "auch eine während der Anfrage gesetzte Checkbox gilt nach dem Fehler nicht");
  assert.equal(findAckButton(env.root.tree).props.disabled, true);
  button.props.onPress();
  await flush();
  assert.equal(env.deps.acks, 1);
});

test("a checkbox tap delivered during a successful request does not arm another acknowledgement", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  const box = findCheckbox(env.root.tree);
  const button = findAckButton(env.root.tree);
  press(button);
  box.props.onPress(); // alter Handler, Anfrage läuft noch
  await flush();
  env.deps.resolveAck();
  await flush();
  assert.ok(has(env.root.tree, ACKED));
  button.props.onPress(); // später an den alten Bestätigen-Handler zugestellt
  await flush();
  assert.equal(env.deps.acks, 1, "keine zweite Bestätigung nach Erfolg");
});

test("a tap delivered to the pre-failure handler cannot bypass re-confirmation", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  const armedButton = findAckButton(env.root.tree); // Handler aus dem Zustand "Checkbox gesetzt"
  press(armedButton);
  await flush();
  env.deps.rejectAck(transportError());
  await flush();
  // Späte Zustellung eines Taps an den alten, noch "scharfen" Handler.
  armedButton.props.onPress();
  await flush();
  assert.equal(env.deps.acks, 1, "veralteter Handler sendet nichts");
  assert.equal(findCheckbox(env.root.tree).props.accessibilityState.checked, false);
});

test("reconnect / app re-renders after a failure never acknowledge by themselves", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  press(findAckButton(env.root.tree));
  await flush();
  env.deps.rejectAck(transportError());
  await flush();
  // Netz zurück, App wieder aktiv, Eltern-Screen rendert mehrfach neu.
  for (let i = 0; i < 5; i++) { env.root.rerender(); await flush(); }
  env.root.setProps({ disabled: true }); await flush();
  env.root.setProps({ disabled: false }); await flush();
  await new Promise((r) => setTimeout(r, 50));
  await flush();
  assert.equal(env.deps.acks, 1, "keine automatische Bestätigung");
  assert.equal(findCheckbox(env.root.tree).props.accessibilityState.checked, false);
  assert.equal(findAckButton(env.root.tree).props.disabled, true);
});

test("a late acknowledgement result after a reset is ignored", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  press(findAckButton(env.root.tree));
  await flush();
  env.root.setProps({ resetKey: 1 }); // z. B. Server-Ablehnung beim Löschen
  await flush();
  env.deps.resolveAck();
  await flush();
  assert.ok(!has(env.root.tree, ACKED), "späte Erfolgsmeldung füllt nichts wieder auf");
  assert.ok(findPressable(env.root.tree, EXPORT));
  assert.equal(findCheckbox(env.root.tree), null);
});

test("a late acknowledgement failure after a reset shows no error and arms nothing", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  press(findAckButton(env.root.tree));
  await flush();
  env.root.setProps({ resetKey: 1 });
  await flush();
  env.deps.rejectAck(transportError());
  await flush();
  assert.ok(!has(env.root.tree, "profile:deleteAccount.recovery.failed"));
  assert.equal(findCheckbox(env.root.tree), null);
  assert.equal(env.deps.acks, 1);
});

test("unchecking before the tap prevents the acknowledgement", async () => {
  const env = mountSection();
  await exportAndCheck(env);
  const armedButton = findAckButton(env.root.tree);
  press(findCheckbox(env.root.tree)); // wieder abgewählt
  await flush();
  assert.equal(findAckButton(env.root.tree).props.disabled, true);
  armedButton.props.onPress(); // veralteter Handler aus "gesetzt"
  await flush();
  assert.equal(env.deps.acks, 0);
});

test("core: ackFailureState resets the confirmation for every error kind", () => {
  const kinds = ["transport", "unknown", "unauthenticated", "not_authorized", "not_confirmed",
    "not_required", "verify_failed", "invalid_response", "stale"];
  for (const kind of kinds) {
    const s = core.ackFailureState(kind);
    assert.equal(s.savedOutside, false, kind);
    assert.equal(s.keepPrepared, kind !== "stale", kind);
    assert.equal(s.phase, kind === "stale" ? "idle" : "written", kind);
  }
});
