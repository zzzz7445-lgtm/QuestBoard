const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, 'data', 'deadlines.db');
const db = new Database(DB_PATH);

// WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS items (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    slack_msg_ts    TEXT,
    slack_channel   TEXT,
    slack_permalink TEXT,
    raw_text        TEXT NOT NULL,
    suggested_date  TEXT,
    confirmed_date  TEXT,
    status          TEXT NOT NULL DEFAULT 'pending',
    title           TEXT,
    note            TEXT,
    priority        TEXT NOT NULL DEFAULT 'normal',
    tags            TEXT NOT NULL DEFAULT '[]',
    notified_d2     INTEGER NOT NULL DEFAULT 0,
    notified_d1     INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT DEFAULT (datetime('now','localtime')),
    updated_at      TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE INDEX IF NOT EXISTS idx_status ON items(status);
  CREATE INDEX IF NOT EXISTS idx_confirmed_date ON items(confirmed_date);

  CREATE TABLE IF NOT EXISTS notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    content    TEXT NOT NULL,
    color      TEXT NOT NULL DEFAULT 'y',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now','localtime')),
    updated_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS routines (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    title      TEXT NOT NULL,
    repeat_type TEXT NOT NULL DEFAULT 'weekly',
    repeat_value TEXT NOT NULL DEFAULT '[]',
    priority   TEXT NOT NULL DEFAULT 'normal',
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS holidays (
    date       TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    custom     INTEGER NOT NULL DEFAULT 1
  );
`);

// Migration: add sort_order if missing
try { db.exec('ALTER TABLE notes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0'); } catch(_) {}

// --- Query helpers ---

const stmts = {
  getAll: db.prepare(`SELECT * FROM items WHERE status != 'dismissed' ORDER BY
    CASE status WHEN 'pending' THEN 0 WHEN 'registered' THEN 1 WHEN 'done' THEN 2 END,
    COALESCE(confirmed_date, suggested_date, '9999-12-31') ASC`),

  getByStatus: db.prepare(`SELECT * FROM items WHERE status = ? ORDER BY
    COALESCE(confirmed_date, suggested_date, '9999-12-31') ASC`),

  getById: db.prepare('SELECT * FROM items WHERE id = ?'),

  getBySlackMsg: db.prepare('SELECT * FROM items WHERE slack_msg_ts = ? AND slack_channel = ?'),

  insert: db.prepare(`INSERT INTO items (slack_msg_ts, slack_channel, slack_permalink, raw_text, suggested_date, confirmed_date, status, title, priority, tags)
    VALUES (@slack_msg_ts, @slack_channel, @slack_permalink, @raw_text, @suggested_date, @confirmed_date, COALESCE(@status, 'pending'), @title, @priority, @tags)`),

  update: db.prepare(`UPDATE items SET
    confirmed_date = COALESCE(@confirmed_date, confirmed_date),
    status = COALESCE(@status, status),
    title = COALESCE(@title, title),
    note = COALESCE(@note, note),
    priority = COALESCE(@priority, priority),
    tags = COALESCE(@tags, tags),
    notified_d2 = COALESCE(@notified_d2, notified_d2),
    notified_d1 = COALESCE(@notified_d1, notified_d1),
    updated_at = datetime('now','localtime')
    WHERE id = @id`),

  dismiss: db.prepare("UPDATE items SET status = 'dismissed', updated_at = datetime('now','localtime') WHERE id = ?"),

  // For scheduler: find items needing notification
  needsD2: db.prepare(`SELECT * FROM items WHERE status = 'registered' AND notified_d2 = 0
    AND confirmed_date = date('now', 'localtime', '+2 days')`),

  needsD1: db.prepare(`SELECT * FROM items WHERE status = 'registered' AND notified_d1 = 0
    AND confirmed_date = date('now', 'localtime', '+1 day')`),

  upcomingWeek: db.prepare(`SELECT * FROM items WHERE status = 'registered'
    AND confirmed_date BETWEEN date('now','localtime') AND date('now','localtime','+7 days')
    ORDER BY confirmed_date ASC`),

  overdue: db.prepare(`SELECT * FROM items WHERE status = 'registered'
    AND confirmed_date < date('now','localtime')
    ORDER BY confirmed_date ASC`),

  stats: db.prepare(`SELECT
    SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
    SUM(CASE WHEN status = 'registered' THEN 1 ELSE 0 END) as registered,
    SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) as done,
    SUM(CASE WHEN status = 'registered' AND confirmed_date BETWEEN date('now','localtime') AND date('now','localtime','+7 days') THEN 1 ELSE 0 END) as this_week,
    SUM(CASE WHEN status = 'registered' AND confirmed_date < date('now','localtime') THEN 1 ELSE 0 END) as overdue
    FROM items WHERE status != 'dismissed'`),
};

const noteStmts = {
  getAll:    db.prepare('SELECT * FROM notes ORDER BY sort_order ASC, created_at DESC'),
  getById:   db.prepare('SELECT * FROM notes WHERE id = ?'),
  insert:    db.prepare('INSERT INTO notes (content, color, sort_order) VALUES (@content, @color, (SELECT COALESCE(MIN(sort_order),1)-1 FROM notes))'),
  update:    db.prepare(`UPDATE notes SET
    content = COALESCE(@content, content),
    color   = COALESCE(@color, color),
    updated_at = datetime('now','localtime')
    WHERE id = @id`),
  updateOrder: db.prepare('UPDATE notes SET sort_order = @sort_order WHERE id = @id'),
  delete:    db.prepare('DELETE FROM notes WHERE id = ?'),
};

const holidayStmts = {
  getAll:     db.prepare('SELECT * FROM holidays ORDER BY date'),
  getByMonth: db.prepare("SELECT * FROM holidays WHERE date LIKE @month || '%'"),
  insert:     db.prepare('INSERT OR REPLACE INTO holidays (date, name, custom) VALUES (@date, @name, @custom)'),
  delete:     db.prepare('DELETE FROM holidays WHERE date = ?'),
};

const routineStmts = {
  getAll:  db.prepare('SELECT * FROM routines WHERE active = 1 ORDER BY created_at DESC'),
  getById: db.prepare('SELECT * FROM routines WHERE id = ?'),
  insert:  db.prepare('INSERT INTO routines (title, repeat_type, repeat_value, priority) VALUES (@title, @repeat_type, @repeat_value, @priority)'),
  update:  db.prepare('UPDATE routines SET title=COALESCE(@title,title), repeat_type=COALESCE(@repeat_type,repeat_type), repeat_value=COALESCE(@repeat_value,repeat_value), priority=COALESCE(@priority,priority) WHERE id=@id'),
  delete:  db.prepare('UPDATE routines SET active=0 WHERE id=?'),
};

module.exports = { db, stmts, noteStmts, holidayStmts, routineStmts };
