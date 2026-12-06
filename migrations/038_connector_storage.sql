-- Store stages the early v37 tables and recreates the canonical schema in the same transaction.
INSERT INTO connector_connections
  SELECT id,provider,source,identity,state,cursor,last_success,next_check,failures,has_secret
  FROM connections_v37 ORDER BY rowid;
INSERT INTO connector_subscriptions
  SELECT id,connection_id,event_type,filter,project_id,instruction,language,enabled,revision
  FROM subscriptions_v37 ORDER BY rowid;
INSERT INTO connector_events
  SELECT connection_id,event_id,kind,filter,resource,link,occurred FROM events_v37 ORDER BY rowid;
INSERT INTO connector_decisions
  SELECT connection_id,event_id,subscription_id,revision,expected_filter,outcome,goal_id
  FROM decisions_v37 ORDER BY rowid;

DROP TABLE decisions_v37;
DROP TABLE events_v37;
DROP TABLE subscriptions_v37;
DROP TABLE connections_v37;
