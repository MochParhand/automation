CREATE INDEX usage_month_lookup ON api_usage(division_id,created_at);
CREATE FUNCTION budget_available(did uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT monthly_budget_usd=0 OR monthly_budget_usd > COALESCE(
   (SELECT sum(estimated_cost_usd) FROM api_usage WHERE division_id=did
     AND created_at>=date_trunc('month',now())),0)
 FROM divisions WHERE id=did
$$;

CREATE TABLE activity_events (
 id bigserial PRIMARY KEY,
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor text NOT NULL,
 action text NOT NULL,
 target text NOT NULL,
 status int NOT NULL
);

CREATE FUNCTION task_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
   INSERT INTO activity_events(actor,action,target,status)
   SELECT d.name || ' / ' || a.name, NEW.status, NEW.id::text, 200
   FROM agents a JOIN divisions d ON d.id=a.division_id WHERE a.id=NEW.agent_id;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER task_activity AFTER INSERT OR UPDATE OF status ON tasks
 FOR EACH ROW EXECUTE FUNCTION task_event();

CREATE FUNCTION validate_chain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT NEW.is_active AND EXISTS(SELECT FROM agents WHERE next_agent_id=NEW.id) THEN
   RAISE EXCEPTION 'Putuskan sambungan masuk sebelum menonaktifkan agen' USING ERRCODE='23514';
 END IF;
 IF NEW.next_agent_id IS NULL THEN RETURN NEW; END IF;
 IF NOT NEW.is_active OR NOT EXISTS(SELECT FROM agents WHERE id=NEW.next_agent_id AND division_id=NEW.division_id AND is_active) THEN
   RAISE EXCEPTION 'Pilih agen aktif dalam divisi yang sama' USING ERRCODE='23514';
 END IF;
 IF EXISTS(WITH RECURSIVE chain(id) AS (
    SELECT NEW.next_agent_id UNION SELECT a.next_agent_id FROM agents a JOIN chain c ON a.id=c.id
 ) SELECT FROM chain WHERE id=NEW.id) THEN
   RAISE EXCEPTION 'Alur tidak boleh kembali ke agen sebelumnya' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_chain BEFORE INSERT OR UPDATE OF next_agent_id,is_active ON agents
 FOR EACH ROW EXECUTE FUNCTION validate_chain();
