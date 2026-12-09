ALTER TABLE project_choice_patterns ADD COLUMN incident INTEGER NOT NULL DEFAULT 0 CHECK(incident IN (0,1));

-- A component and symptom can also appear in an example, guide or different
-- product. Require an actual incident interpretation to reuse this choice.
CREATE VIEW incident_project_memories AS
SELECT r.memory_id FROM project_choice_patterns p
JOIN chat_memory_requests r ON r.message_id=p.proposal AND r.applied=1
JOIN chat_memory m ON m.id=r.memory_id AND m.kind='project' AND p.subject=m.subject AND p.cue=m.cue
WHERE p.incident=1;
