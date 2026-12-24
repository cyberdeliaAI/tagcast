"""Saved cleanup choices per account. A rule only prepares a preview; it never writes by itself."""

import secrets

from .account_file import AccountFile
from .cleanup import CATEGORIES, checked_mapping
from .library import ConflictError, LibraryError

FILENAME = "cleanup-rules.json"
MAX_RULES = 100


def _valid(rules):
    if not isinstance(rules, list) or len(rules) > MAX_RULES:
        return False
    for rule in rules:
        if not isinstance(rule, dict) or not isinstance(rule.get("id"), str) or rule.get("category") not in CATEGORIES:
            return False
        try:
            if checked_mapping(rule["category"], rule.get("label"), rule.get("replacements"), rule.get("remove", False)) \
                    != {key: rule[key] for key in ("label", "replacements", "remove") if key in rule}:
                return False
        except LibraryError:
            return False
    return True


class CleanupRules:
    def __init__(self, studio):
        self.studio = studio
        self.file = AccountFile(studio, FILENAME, list, _valid)

    def view(self):
        """The saved rules, with how many loaded tracks (or album discs) each would change now."""
        studio = self.studio
        with studio.lock:
            studio._require_client()
        library, _ = studio._library()
        with studio.lock:
            _, rules = self.file.load()
        # Counting reads the whole library, so it happens outside the lock.
        return {"rules": [{**rule, "count": studio.cleanup.count(library, rule)} for rule in rules]}

    def _session(self, body):
        self.studio._require_client()
        if body.get("session") != self.studio.playback_session:
            raise ConflictError("The account or library changed. Reload the library.")

    def save(self, body):
        """Add a rule. A genre label has one rule: saving it again replaces the old one."""
        category = body.get("category")
        mapping = checked_mapping(category, body.get("label"), body.get("replacements"), body.get("remove", False))
        with self.studio.lock:
            self._session(body)
            data, rules = self.file.load()
            same = next((r for r in rules if r["category"] == category and r.get("label") == mapping.get("label")), None)
            if same is None and len(rules) >= MAX_RULES:
                raise LibraryError(f"You can save at most {MAX_RULES} rules. Remove one first.",
                                   code="cleanup_rules.full", params={"count": MAX_RULES})
            rule = {"id": same["id"] if same else secrets.token_hex(8), "category": category, **mapping}
            if same:
                rules[rules.index(same)] = rule
            else:
                rules.append(rule)
            self.file.store(data)
        return self.view()

    def remove(self, body):
        with self.studio.lock:
            self._session(body)
            data, rules = self.file.load()
            rules[:] = [rule for rule in rules if rule["id"] != body.get("id")]
            self.file.store(data)
        return self.view()
