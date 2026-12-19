import json
import sqlite3
from contextlib import contextmanager

class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript('''
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events (boot TEXT, cursor INTEGER, received REAL, payload TEXT,
          PRIMARY KEY(boot,cursor));
        CREATE TABLE IF NOT EXISTS telemetry (device TEXT, boot TEXT, seq INTEGER, received REAL,
          payload TEXT, PRIMARY KEY(device,boot,seq));
        CREATE INDEX IF NOT EXISTS telemetry_device_time ON telemetry(device, received, seq);
        CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, time REAL, kind TEXT, detail TEXT);
        CREATE TABLE IF NOT EXISTS incidents (id TEXT PRIMARY KEY, zone TEXT, status TEXT, created REAL, assessment TEXT);
        CREATE TABLE IF NOT EXISTS missions (id TEXT PRIMARY KEY, event_id TEXT, status TEXT, detail TEXT);
        CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY, event_id TEXT, mission_id TEXT, time REAL,
          filename TEXT, sha256 TEXT, metadata TEXT);
        CREATE TABLE IF NOT EXISTS commands (id TEXT PRIMARY KEY, time REAL, payload TEXT, status TEXT);
        ''')
        self.db.commit()
    @contextmanager
    def transaction(self):
        self.db.execute('BEGIN IMMEDIATE')
        try:
            yield self
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise
    def get(self, key, default=None):
        row = self.db.execute('SELECT value FROM kv WHERE key=?', (key,)).fetchone()
        return json.loads(row[0]) if row else default
    def set(self, key, value):
        self.db.execute('INSERT OR REPLACE INTO kv VALUES (?,?)', (key, json.dumps(value, allow_nan=False)))
    def audit(self, now, kind, detail):
        self.db.execute('INSERT INTO audit(time,kind,detail) VALUES (?,?,?)', (now, kind, json.dumps(detail)))
    def rows(self, sql, args=()):
        return [dict(r) for r in self.db.execute(sql,args).fetchall()]
