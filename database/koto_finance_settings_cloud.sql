CREATE TABLE public.koto_finance_settings_cloud (
 user_id uuid PRIMARY KEY REFERENCES public.koto_finance_cloud(user_id) ON DELETE CASCADE,
 settings jsonb NOT NULL CHECK (jsonb_typeof(settings)='object' AND settings->>'version'='1' AND jsonb_typeof(settings->'accounts')='array' AND jsonb_typeof(settings->'categories')='object' AND jsonb_typeof(settings->'ledgerMeta')='object' AND jsonb_typeof(settings->'preferences')='object'),
 revision bigint NOT NULL DEFAULT 1 CHECK (revision >= 1),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.koto_finance_settings_cloud ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.koto_finance_settings_cloud FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.koto_finance_settings_cloud TO authenticated;
GRANT UPDATE (settings,revision,updated_at) ON TABLE public.koto_finance_settings_cloud TO authenticated;
CREATE POLICY "Finance settings owner read" ON public.koto_finance_settings_cloud FOR SELECT TO authenticated USING ((select auth.uid())=user_id);
CREATE POLICY "Finance settings owner insert" ON public.koto_finance_settings_cloud FOR INSERT TO authenticated WITH CHECK ((select auth.uid())=user_id);
CREATE POLICY "Finance settings owner update" ON public.koto_finance_settings_cloud FOR UPDATE TO authenticated USING ((select auth.uid())=user_id) WITH CHECK ((select auth.uid())=user_id);
