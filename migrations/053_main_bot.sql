-- The space keeps this name outside the custom Bot handle grammar.
INSERT OR IGNORE INTO bots(id,name,role,memory,provider)
  SELECT '00000000-0000-4000-8000-000000000001','Main Bot','','',
    coalesce(json_extract(config,'$.workProvider'),'codex') FROM settings;
CREATE TABLE IF NOT EXISTS main_bot (
  bot_id TEXT PRIMARY KEY REFERENCES bots,
  chat_model TEXT NOT NULL DEFAULT '',
  work_model TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO main_bot(bot_id) VALUES('00000000-0000-4000-8000-000000000001');
CREATE VIEW IF NOT EXISTS custom_bots AS SELECT * FROM bots WHERE id NOT IN (SELECT bot_id FROM main_bot);
CREATE TABLE IF NOT EXISTS main_goal_models (
  goal_id TEXT PRIMARY KEY REFERENCES bot_goals,
  model TEXT NOT NULL
);
-- Keep historical providers, instructions and directories unchanged.
INSERT OR IGNORE INTO bot_goals(goal_id,bot_id)
  SELECT goal_id,bot_id FROM main_tasks CROSS JOIN main_bot WHERE mode='work';
