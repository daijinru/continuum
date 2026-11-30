ALTER TABLE main_tasks ADD COLUMN language TEXT NOT NULL DEFAULT 'zh-CN' CHECK(language IN ('en','zh-CN'));
