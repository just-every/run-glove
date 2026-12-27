-- COMM-009: a person who deals with missed calls can have one device told that a
-- call was missed. Each push subscription now says what it is for. Everything
-- subscribed before this is a technician's and stays about visits.
ALTER TABLE glove_push_subscriptions ADD COLUMN topic TEXT NOT NULL DEFAULT 'visits' CHECK(topic IN ('visits','calls'));
