"use strict";

// Saved cleanup choices. A rule fills in the category (and the genre label with its replacements)
// and prepares the normal preview; approving and starting stay separate steps. The counts come
// from the loaded library, so new uploads show up here without starting anything.
const cleanupRules = {items: null, request: 0, busy: false, error: ""};
const CLEANUP_RULE_COUNT = {"album-artists": "cleanupRules.count.discs"};

function resetCleanupRules() {
  Object.assign(cleanupRules, {items: null, busy: false, error: "", request: cleanupRules.request + 1});
}

const sameRule = (rule, category, label) => rule.category === category && (category !== "genre-labels" || rule.label === label);

function cleanupRuleText(rule) {
  if (rule.category !== "genre-labels") return cleanupCategoryLabel(rule.category);
  return rule.remove ? TagcastI18n.text("cleanupRules.label.remove", {label: rule.label}) : TagcastI18n.text("cleanupRules.label.replace", {label: rule.label, names: rule.replacements.join(" · ")});
}

function cleanupRuleRow(rule, disabled) {
  const text = cleanupRuleText(rule), off = disabled || cleanupRules.busy ? "disabled" : "";
  return `<li><span><strong>${escapeHtml(text)}</strong> <span class="muted">${rule.count ? TagcastI18n.html(CLEANUP_RULE_COUNT[rule.category] || "cleanupRules.count.tracks", {count: rule.count}) : TagcastI18n.html("cleanupRules.count.none")}</span></span>
    <button type="button" class="button small" data-cleanup-rule="${escapeHtml(rule.id)}" aria-label="${TagcastI18n.html("cleanupRules.previewLabel", {rule: text})}" ${off || (rule.count ? "" : "disabled")}>${TagcastI18n.html("cleanup.action.preview")}</button>
    <button type="button" class="text-action" data-cleanup-rule-remove="${escapeHtml(rule.id)}" aria-label="${TagcastI18n.html("cleanupRules.removeLabel", {rule: text})}" ${off}>${TagcastI18n.html("common.remove")}</button></li>`;
}

function cleanupRulesPanel(disabled) {
  const {items, error} = cleanupRules;
  if (error) return `<p class="error-text">${escapeHtml(error)}</p>`;
  if (!items?.length) return "";
  return `<section class="cleanup-rules" aria-labelledby="cleanup-rules-heading"><h3 id="cleanup-rules-heading" tabindex="-1">${TagcastI18n.html("cleanupRules.heading")}</h3>
    <p class="muted">${TagcastI18n.html("cleanupRules.intro")}</p><ul>${items.map(rule => cleanupRuleRow(rule, disabled)).join("")}</ul></section>`;
}

// The choice in the form, as the server checks and stores it; null while it is incomplete.
function cleanupChoice() {
  const {category, ruleLabel, ruleText, removeLabel} = cleanupView;
  if (!category || category === "years") return null;
  if (category !== "genre-labels") return {category};
  const replacements = removeLabel ? [] : ruleText.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
  if (!ruleLabel || (!removeLabel && !replacements.length)) return null;
  return {category, label: ruleLabel, replacements, ...(removeLabel ? {remove: true} : {})};
}

function cleanupChoiceSaved() {
  const choice = cleanupChoice(), rule = choice && cleanupRules.items?.find(item => sameRule(item, choice.category, choice.label));
  return Boolean(rule) && JSON.stringify([rule.replacements, Boolean(rule.remove)]) === JSON.stringify([choice.replacements, Boolean(choice.remove)]);
}

function cleanupRuleButton(disabled) {
  if (!cleanupRules.items || cleanupRules.error) return "";
  const saved = cleanupChoiceSaved();
  return `<button type="button" class="button" id="cleanup-rule-save" ${disabled || cleanupRules.busy || saved || !cleanupChoice() ? "disabled" : ""}>${TagcastI18n.html(saved ? "cleanupRules.saved" : "cleanupRules.save")}</button>`;
}

// Typing replacements does not redraw the form; only this button follows it.
function updateCleanupRuleButton() {
  const button = $("#cleanup-rule-save"), saved = cleanupChoiceSaved();
  if (!button) return;
  button.disabled = cleanupView.busy || cleanupRules.busy || cleanupView.data?.state === "running" || saved || !cleanupChoice();
  button.textContent = TagcastI18n.text(saved ? "cleanupRules.saved" : "cleanupRules.save");
}

const repaintRules = () => keepFocusWhile($("#cleanup"), renderCleanup);

async function changeCleanupRules(path, body) {
  if (cleanupRules.busy || !live()) return false;
  cleanupRules.request += 1; cleanupRules.busy = true;
  const current = stillCurrent(cleanupRules);
  if (body) repaintRules();
  try {
    const data = await api(path, body && {session: state.connection.playback_session, ...body});
    if (!current()) return false;
    cleanupRules.items = data.rules; cleanupRules.error = "";
    return true;
  } catch (error) {
    if (!current()) return false;
    if (body) $("#cleanup-status").textContent = TagcastI18n.errorText(error); else cleanupRules.error = TagcastI18n.errorText(error);
    return false;
  } finally { if (current()) { cleanupRules.busy = false; repaintRules(); } }
}

const fetchCleanupRules = () => changeCleanupRules("/api/cleanup/rules");

$("#cleanup").addEventListener("click", async event => {
  if (event.target.closest("#cleanup-rule-save")) {
    const choice = cleanupChoice();
    if (choice && await changeCleanupRules("/api/cleanup/rules/save", choice)) {
      setActionStatus("#cleanup-status", TagcastI18n.text("cleanupRules.toast.saved"));
      $("#cleanup-rules-heading")?.focus({preventScroll: true});
    }
    return;
  }
  const remove = event.target.closest("[data-cleanup-rule-remove]"), use = event.target.closest("[data-cleanup-rule]");
  if (remove) {
    if (await changeCleanupRules("/api/cleanup/rules/remove", {id: remove.dataset.cleanupRuleRemove})) {
      setActionStatus("#cleanup-status", TagcastI18n.text("cleanupRules.toast.removed"));
      ($("#cleanup-rules-heading") || $("#cleanup-category"))?.focus({preventScroll: true});
    }
    return;
  }
  const rule = use && cleanupRules.items?.find(item => item.id === use.dataset.cleanupRule);
  if (!rule || cleanupView.busy) return;
  Object.assign(cleanupView, {category: rule.category, ruleLabel: rule.label || "", ruleText: (rule.replacements || []).join("\n"), removeLabel: rule.remove === true, draftChanged: true});
  repaintRules();
  await cleanupAction("preview");
});

// What the other page scripts use; every other name stays private to this module.
Object.assign(globalThis, {cleanupRulesPanel, cleanupRuleButton, updateCleanupRuleButton, fetchCleanupRules, resetCleanupRules});
