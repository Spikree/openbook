-- Agents are now confined to a private folder of ticked files. Sessions saved
-- before that may hold files read under the old rules, so they are forgotten.
-- The visible conversation is untouched.
DELETE FROM `agent_sessions`;
