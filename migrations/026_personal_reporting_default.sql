ALTER TABLE chat_memory ADD COLUMN scope TEXT NOT NULL DEFAULT 'subject'
  CHECK(scope='subject' OR (scope='profile' AND kind='preference' AND subject='' AND cue=''));
CREATE UNIQUE INDEX chat_personal_reporting_default ON chat_memory(scope) WHERE scope='profile' AND kind IS NOT NULL;
