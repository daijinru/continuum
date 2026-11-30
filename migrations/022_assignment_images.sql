ALTER TABLE main_tasks ADD COLUMN image_message TEXT REFERENCES main_messages(id);
ALTER TABLE user_messages ADD COLUMN image_message TEXT REFERENCES main_messages(id);
