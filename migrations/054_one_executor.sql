-- Migration 053 already stored the new-work executor on the built-in Bot.
-- Keep per-assignment pins in main_goal_models for existing work.
UPDATE settings SET config=json_remove(config,'$.chatProvider','$.workProvider');
UPDATE main_bot SET chat_model='',work_model='';
