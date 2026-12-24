-- 汉字骑士（Hanzi Knight）— 只读统计库
--
-- 隐私边界：
--   · 不存 IP
--   · 不存孩子原始错答文本
--   · 不存姓名、学校等可识别信息
--   · code 仅为 6 位家庭码，不可反查身份

CREATE TABLE IF NOT EXISTS rounds (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  code           TEXT    NOT NULL DEFAULT '',
  day            INTEGER NOT NULL DEFAULT 0,
  stars          INTEGER NOT NULL DEFAULT 0,
  completed_days INTEGER NOT NULL DEFAULT 0,
  correct        INTEGER NOT NULL DEFAULT 0,
  total          INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hk_rounds_created ON rounds(created_at);
CREATE INDEX IF NOT EXISTS idx_hk_rounds_code    ON rounds(code);

CREATE TABLE IF NOT EXISTS answers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  round_id   INTEGER NOT NULL DEFAULT 0,
  code       TEXT    NOT NULL DEFAULT '',
  day        INTEGER NOT NULL DEFAULT 0,
  item_id    TEXT    NOT NULL DEFAULT '',
  mode       TEXT    NOT NULL DEFAULT '',
  char       TEXT    NOT NULL DEFAULT '',
  correct    INTEGER NOT NULL DEFAULT 0,
  ms         INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hk_answers_round   ON answers(round_id);
CREATE INDEX IF NOT EXISTS idx_hk_answers_char    ON answers(char);
CREATE INDEX IF NOT EXISTS idx_hk_answers_created ON answers(created_at);

CREATE TABLE IF NOT EXISTS draws (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  code       TEXT    NOT NULL DEFAULT '',
  milestone  INTEGER NOT NULL DEFAULT 0,
  prize_id   TEXT    NOT NULL DEFAULT '',
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_hk_draws_created ON draws(created_at);
CREATE INDEX IF NOT EXISTS idx_hk_draws_code    ON draws(code);
