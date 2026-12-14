-- Cursor monótono del manifiesto: cada INSERT/UPDATE de un boleto consume la secuencia.
CREATE FUNCTION "tickets_bump_seq"() RETURNS trigger AS $$
BEGIN
  NEW.updated_seq := nextval('tickets_seq');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER "tickets_bump_seq" BEFORE INSERT OR UPDATE ON "tickets"
FOR EACH ROW EXECUTE FUNCTION "tickets_bump_seq"();
