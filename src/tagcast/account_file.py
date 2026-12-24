"""One small local JSON file with a separate part for every iBroadcast account.

A file that cannot be read is reported and never replaced, so nothing in it is lost.
Callers hold ``Studio.lock`` around load() and store(); the files are small and local.
"""

from .library import LibraryError


class AccountFile:
    def __init__(self, studio, filename, empty, valid):
        self.studio, self.filename, self.empty, self.valid = studio, filename, empty, valid

    def load(self):
        """The whole file, and this account's part of it."""
        studio = self.studio
        data = studio._read(self.filename)
        if data is None and not (studio.home / self.filename).exists():
            data = {"version": 1, "accounts": {}}
        if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("accounts"), dict) \
                or not all(map(self.valid, data["accounts"].values())):
            raise LibraryError(f"Tagcast cannot read {self.filename}, so it was left as it is. Check it in the settings folder.",
                               code="local_file.unreadable", params={"file": self.filename})
        return data, data["accounts"].setdefault(str(studio.library_user), self.empty())

    def store(self, data):
        try:
            self.studio._write(self.filename, data)
        except OSError as error:
            raise LibraryError(f"Tagcast could not save {self.filename}. Check the settings folder.",
                               code="local_file.not_saved", params={"file": self.filename}) from error
