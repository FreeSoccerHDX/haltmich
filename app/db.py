"""SQLite-Zugriff: eine Verbindung, ein Lock, jede Änderung in einer Transaktion."""
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS person(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar INTEGER NOT NULL, created INTEGER NOT NULL,
  recovery_hash TEXT NOT NULL UNIQUE,
  push_level TEXT NOT NULL DEFAULT 'all',
  push_private INTEGER NOT NULL DEFAULT 0,
  remind_on INTEGER NOT NULL DEFAULT 1,
  remind_times TEXT NOT NULL DEFAULT '07:30,20:30',
  tz TEXT NOT NULL DEFAULT 'Europe/Berlin',
  arrival_token TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS device(
  id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, label TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS subscription(
  device_id TEXT PRIMARY KEY REFERENCES device(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS grp(id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS member(
  group_id TEXT NOT NULL REFERENCES grp(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  joined INTEGER NOT NULL, PRIMARY KEY(group_id, person_id));
CREATE TABLE IF NOT EXISTS invite(
  code_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL,
  group_id TEXT NOT NULL REFERENCES grp(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS transfer(
  code_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL,
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS state(
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  scale TEXT NOT NULL, value INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(person_id, scale));
CREATE TABLE IF NOT EXISTS history(
  id INTEGER PRIMARY KEY, person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  at INTEGER NOT NULL, vals TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS history_person ON history(person_id, at);
CREATE TABLE IF NOT EXISTS pending(
  person_id TEXT PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
  started INTEGER NOT NULL, due INTEGER NOT NULL, baseline TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS arrival(
  person_id TEXT PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE, due INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reminded(
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  day TEXT NOT NULL, time TEXT NOT NULL, PRIMARY KEY(person_id, day, time));
CREATE TABLE IF NOT EXISTS reaction(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL,
  from_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS wish(
  person_id TEXT NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  scale TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY(person_id, scale));
"""


class DB:
    def __init__(self, path: Path):
        self.lock = threading.RLock()
        self.con = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.con.row_factory = sqlite3.Row
        self.con.execute("PRAGMA journal_mode=WAL")
        self.con.execute("PRAGMA foreign_keys=ON")
        self.con.executescript(SCHEMA)

    @contextmanager
    def tx(self):
        with self.lock:
            self.con.execute("BEGIN IMMEDIATE")
            try:
                yield
            except BaseException:
                self.con.execute("ROLLBACK")
                raise
            self.con.execute("COMMIT")

    def run(self, sql, *args):
        with self.lock:
            return self.con.execute(sql, args).rowcount

    def all(self, sql, *args):
        with self.lock:
            return self.con.execute(sql, args).fetchall()

    def one(self, sql, *args):
        with self.lock:
            return self.con.execute(sql, args).fetchone()

    def close(self):
        with self.lock:
            self.con.close()
