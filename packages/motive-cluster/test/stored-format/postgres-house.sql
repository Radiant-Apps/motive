CREATE TABLE public.motive_stored_births (
    parent_chart text NOT NULL,
    parent_instance text NOT NULL,
    child_chart text NOT NULL,
    child_instance text NOT NULL,
    mount_id text NOT NULL,
    member_key text NOT NULL,
    generation text NOT NULL,
    attempt integer NOT NULL,
    delegations_json text NOT NULL,
    input_json text NOT NULL,
    ancestors_json text NOT NULL,
    depth integer NOT NULL,
    parent_seq double precision NOT NULL
);
CREATE TABLE public.motive_stored_c_messages (
    id bigint NOT NULL,
    rowid bigint NOT NULL,
    message_id character varying(255),
    shard_id character varying(50) NOT NULL,
    entity_type character varying(150) NOT NULL,
    entity_id character varying(255) NOT NULL,
    kind integer NOT NULL,
    tag character varying(50),
    payload text,
    headers text,
    trace_id character varying(32),
    span_id character varying(16),
    sampled boolean,
    processed boolean DEFAULT false NOT NULL,
    request_id bigint NOT NULL,
    reply_id bigint,
    last_reply_id bigint,
    last_read timestamp without time zone,
    deliver_at bigint
);
CREATE SEQUENCE public.motive_stored_c_messages_rowid_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.motive_stored_c_messages_rowid_seq OWNED BY public.motive_stored_c_messages.rowid;
CREATE TABLE public.motive_stored_c_migrations (
    migration_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    name text NOT NULL
);
CREATE TABLE public.motive_stored_c_replies (
    id bigint NOT NULL,
    rowid bigint NOT NULL,
    kind integer,
    request_id bigint NOT NULL,
    payload text NOT NULL,
    sequence integer,
    acked boolean DEFAULT false NOT NULL
);
CREATE SEQUENCE public.motive_stored_c_replies_rowid_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.motive_stored_c_replies_rowid_seq OWNED BY public.motive_stored_c_replies.rowid;
CREATE TABLE public.motive_stored_c_storage (
    id integer NOT NULL,
    prefix text NOT NULL,
    CONSTRAINT motive_stored_c_storage_id_check CHECK ((id = 1))
);
CREATE TABLE public.motive_stored_cluster (
    id integer NOT NULL,
    prefix text NOT NULL,
    CONSTRAINT motive_stored_cluster_id_check CHECK ((id = 1))
);
CREATE TABLE public.motive_stored_duties (
    id text NOT NULL,
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    seq double precision NOT NULL,
    action_index integer NOT NULL,
    kind text NOT NULL,
    source text NOT NULL,
    destination text NOT NULL,
    lane text,
    payload_json text NOT NULL,
    origin_json text,
    status text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    claim_epoch integer,
    next_deliver_at double precision
);
CREATE TABLE public.motive_stored_head_fields (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    digest text NOT NULL,
    value_json text NOT NULL
);
CREATE TABLE public.motive_stored_heads (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    seq double precision NOT NULL,
    epoch integer NOT NULL,
    start_id text NOT NULL,
    status text NOT NULL,
    manifest_digest text,
    head_json text NOT NULL,
    updated_at double precision NOT NULL,
    birth_digest text,
    incident_id text,
    resolving text,
    through double precision DEFAULT 0 NOT NULL,
    fields_json text,
    CONSTRAINT motive_stored_heads_epoch_check CHECK ((epoch > 0)),
    CONSTRAINT motive_stored_heads_seq_check CHECK ((seq >= (0)::double precision))
);
CREATE TABLE public.motive_stored_manifests (
    digest text NOT NULL,
    manifest_json text NOT NULL
);
CREATE TABLE public.motive_stored_member_fields (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    mount_id text NOT NULL,
    member_key text NOT NULL,
    digest text NOT NULL,
    value_json text NOT NULL
);
CREATE TABLE public.motive_stored_members (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    mount_id text NOT NULL,
    member_key text NOT NULL,
    member_json text NOT NULL,
    fields_json text
);
CREATE TABLE public.motive_stored_migration_fences (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    migration_epoch text NOT NULL,
    root_chart text NOT NULL,
    root_instance text NOT NULL,
    migration_id text NOT NULL,
    status text NOT NULL,
    created_at double precision NOT NULL,
    updated_at double precision NOT NULL,
    CONSTRAINT motive_stored_migration_fences_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);
CREATE TABLE public.motive_stored_migration_receipts (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    migration_id text NOT NULL,
    source_seq double precision NOT NULL,
    target_seq double precision NOT NULL,
    migration_epoch text NOT NULL,
    committed_at double precision NOT NULL,
    CONSTRAINT motive_stored_migration_receipts_check CHECK ((target_seq = (source_seq + (1)::double precision))),
    CONSTRAINT motive_stored_migration_receipts_source_seq_check CHECK ((source_seq > (0)::double precision))
);
CREATE TABLE public.motive_stored_ownership (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    generation text NOT NULL,
    attempt integer NOT NULL,
    open integer NOT NULL
);
CREATE TABLE public.motive_stored_park_dispositions (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    request_id text NOT NULL,
    incident_id text NOT NULL,
    command_json text NOT NULL,
    disposition_json text NOT NULL
);
CREATE TABLE public.motive_stored_park_duties (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    incident_id text NOT NULL,
    duty_id text NOT NULL,
    seq double precision NOT NULL,
    action_index integer NOT NULL,
    duty_json text NOT NULL
);
CREATE TABLE public.motive_stored_park_incidents (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    incident_id text NOT NULL,
    seq double precision NOT NULL,
    occurred_at double precision NOT NULL,
    cause_json text NOT NULL
);
CREATE TABLE public.motive_stored_preparations (
    run_id text NOT NULL,
    provider_id text NOT NULL,
    path_id text NOT NULL,
    disposition text NOT NULL,
    obligation_id text,
    CONSTRAINT motive_stored_preparations_check CHECK (((disposition = 'Preparing'::text) = (obligation_id IS NULL))),
    CONSTRAINT motive_stored_preparations_disposition_check CHECK ((disposition = ANY (ARRAY['Preparing'::text, 'Committed'::text, 'Abandoning'::text])))
);
CREATE TABLE public.motive_stored_provider_changes (
    provider_id text NOT NULL,
    revision bigint NOT NULL,
    undo_json text NOT NULL
);
CREATE TABLE public.motive_stored_provider_entries (
    provider_id text NOT NULL,
    grant_id text NOT NULL,
    entry_json text NOT NULL
);
CREATE TABLE public.motive_stored_provider_fences (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    epoch integer NOT NULL,
    start_id text NOT NULL,
    CONSTRAINT motive_stored_provider_fences_epoch_check CHECK ((epoch > 0))
);
CREATE TABLE public.motive_stored_provider_ledgers (
    provider_id text NOT NULL,
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    revision bigint NOT NULL,
    ledger_json text NOT NULL
);
CREATE TABLE public.motive_stored_provider_obligations (
    provider_id text NOT NULL,
    obligation_id text NOT NULL,
    kind text NOT NULL,
    payload_json text NOT NULL,
    next_deliver_at double precision
);
CREATE TABLE public.motive_stored_publication_obligations (
    provider_id text NOT NULL,
    obligation_id text NOT NULL,
    payload_json text NOT NULL
);
CREATE TABLE public.motive_stored_receipts (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    address text NOT NULL,
    receipt_key text NOT NULL,
    content_digest text,
    position_seq double precision,
    expires_at double precision,
    CONSTRAINT motive_stored_receipts_check CHECK (((content_digest IS NULL) = (position_seq IS NULL)))
);
CREATE TABLE public.motive_stored_steps (
    chart_name text NOT NULL,
    instance_id text NOT NULL,
    seq double precision NOT NULL,
    occurred_at double precision NOT NULL,
    event_json text NOT NULL,
    provenance_json text NOT NULL,
    trace_json text NOT NULL,
    undo_json text NOT NULL,
    rules text
);
CREATE TABLE public.motive_stored_version (
    version integer NOT NULL
);
ALTER TABLE ONLY public.motive_stored_c_messages ALTER COLUMN rowid SET DEFAULT nextval('public.motive_stored_c_messages_rowid_seq'::regclass);
ALTER TABLE ONLY public.motive_stored_c_replies ALTER COLUMN rowid SET DEFAULT nextval('public.motive_stored_c_replies_rowid_seq'::regclass);
INSERT INTO public.motive_stored_c_messages VALUES (261921643964661760, 1, NULL, 'default:8', 'Statechart/House', 'sending', 0, 'Apply', '{"id":"bb33989d-7618-4890-9114-0206e2b59054","body":"{\"kind\":\"Start\"}"}', '{}', 'af599443d0b75b531f8a47fce94b2749', '6ac7fc46dc5368bd', true, true, 261921643964661760, NULL, 261921644287623168, '2026-12-24 18:23:06.248077', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921644518309888, 4, NULL, 'default:8', 'Statechart/House', 'sending', 0, 'Apply', '{"id":"b8e41daf-e480-470f-90fe-320969ac71d7","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"sending\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"GBrBTqo2dfQpCZ9Zb2f/\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"_tag\":\"Send\",\"n\":1}},\"address\":\"Ring/\",\"event\":{\"_tag\":\"Ring\"}},\"claim\":{\"id\":\"9d1cf3cc71a41aa971ec12ee5be1ec545d125557247462bc81b4a2ecc5b2819f\",\"epoch\":1,\"attempt\":1}}"}', '{}', 'af599443d0b75b531f8a47fce94b2749', '58b2e998a95689ab', true, false, 261921644518309888, NULL, NULL, NULL, NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921644275040256, 2, NULL, 'default:8', 'Statechart/House', 'sending', 0, 'Perform', '{}', '{}', 'af599443d0b75b531f8a47fce94b2749', '686263f17b312462', true, true, 261921644275040256, NULL, 261921644505726976, '2026-12-24 18:23:06.341784', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921644379897857, 3, NULL, 'default:13', 'Statechart/House', 'telling', 0, 'Apply', '{"id":"58b69e15-8312-43a1-9805-8f3492dc57ab","body":"{\"kind\":\"Start\"}"}', '{}', 'caa91a8fbd6b1ed3dde2961bf66e84cc', '4093d1d095545a6b', true, true, 261921644379897857, NULL, 261921644598001664, '2026-12-24 18:23:06.341784', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921644769968128, 7, NULL, 'default:13', 'Statechart/House', 'telling', 0, 'Apply', '{"id":"a0ff55dd-4fd5-4bfe-a61f-3c496eacaf3f","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"_tag\":\"Emit\",\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"telling\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"VF3Mp8KXHxqMNXObVitf\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"through\":0,\"n\":1}},\"address\":\"Heard/\",\"event\":{\"_tag\":\"Heard\"}},\"claim\":{\"id\":\"dc2f6d53f8f8d0e4a6a55a7323e169b0eeb3d6e67df4bc6a65f03aea6e1f9dfd\",\"epoch\":1,\"attempt\":1}}"}', '{}', 'caa91a8fbd6b1ed3dde2961bf66e84cc', 'c5ff484cd3e24a40', true, false, 261921644769968128, NULL, NULL, NULL, NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921644589613056, 5, NULL, 'default:13', 'Statechart/House', 'telling', 0, 'Perform', '{}', '{}', 'caa91a8fbd6b1ed3dde2961bf66e84cc', '4378d749fe8a2514', true, true, 261921644589613056, NULL, 261921644761579520, '2026-12-24 18:23:06.411551', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921644673499136, 6, NULL, 'default:7', 'Statechart/House', 'told', 0, 'Apply', '{"id":"2cafbf42-40df-4b22-a8ac-a12b6388bfac","body":"{\"kind\":\"Start\"}"}', '{}', 'd1c42160ad44d87c7a32aadb4577272e', 'c1b9820c519fd365', true, true, 261921644673499136, NULL, 261921644874825728, '2026-12-24 18:23:06.411551', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921644862242816, 8, NULL, 'default:7', 'Statechart/House', 'told', 0, 'Perform', '{}', '{}', 'd1c42160ad44d87c7a32aadb4577272e', '12dbc8069f028bc0', true, true, 261921644862242816, NULL, 261921644996460544, '2026-12-24 18:23:06.469019', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921645004849152, 9, NULL, 'default:7', 'Statechart/House', 'told', 0, 'Apply', '{"id":"58e8f2cb-106c-449f-bc51-aa217702a238","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"_tag\":\"Emit\",\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"told\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"nBlwxRVpIzR6TwL0GiE3\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"through\":0,\"n\":1}},\"address\":\"Heard/\",\"event\":{\"_tag\":\"Heard\"}},\"claim\":{\"id\":\"9ed437f69d91088e2bd195670b252cb183609f20fc7926a0542151cd19a46e7a\",\"epoch\":1,\"attempt\":1}}"}', '{}', 'd1c42160ad44d87c7a32aadb4577272e', '82d4e62e394a6d5c', true, true, 261921645004849152, NULL, 261921645172621312, '2026-12-24 18:23:06.491509', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921645155844096, 10, NULL, 'default:7', 'Statechart/House', 'told', 0, 'Perform', '{}', '{}', 'd1c42160ad44d87c7a32aadb4577272e', 'c8499023483173b1', true, true, 261921645155844096, NULL, 261921645365559296, '2026-12-24 18:23:06.550185', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921645256507392, 11, NULL, 'default:7', 'Statechart/House', 'told', 0, 'Apply', '{"id":"2b9e75ca-c7a4-44cc-b6e8-8e88598fc23e","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"_tag\":\"Finish\",\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"told\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"nBlwxRVpIzR6TwL0GiE3\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"through\":1}},\"exit\":{\"_tag\":\"Success\",\"value\":null}},\"claim\":{\"id\":\"9ed437f69d91088e2bd195670b252cb183609f20fc7926a0542151cd19a46e7a\",\"epoch\":1,\"attempt\":1}}"}', '{}', 'd1c42160ad44d87c7a32aadb4577272e', '4c69d187527ee862', true, true, 261921645256507392, NULL, 261921645545914368, '2026-12-24 18:23:06.550185', NULL);
INSERT INTO public.motive_stored_c_messages VALUES (261921645277478912, 12, NULL, 'default:7', 'Statechart/House', 'told', 0, 'Perform', '{}', '{}', '68a7504c2f8584326a8cbf38b6cfeae8', '5d0d3e1f9b5b042a', true, true, 261921645277478912, NULL, 261921645680132096, '2026-12-24 18:23:06.558692', NULL);
INSERT INTO public.motive_stored_c_migrations VALUES (1, '2026-12-24 18:23:06.142269+00', 'create_tables');
INSERT INTO public.motive_stored_c_migrations VALUES (2, '2026-12-24 18:23:06.142269+00', 'entity_type_size');
INSERT INTO public.motive_stored_c_migrations VALUES (3, '2026-12-24 18:23:06.142269+00', 'pg_messages_rowid_index');
INSERT INTO public.motive_stored_c_migrations VALUES (4, '2026-12-24 18:23:06.142269+00', 'mssql_lookup_indexes');
INSERT INTO public.motive_stored_c_migrations VALUES (5, '2026-12-24 18:23:06.142269+00', 'retention_index');
INSERT INTO public.motive_stored_c_migrations VALUES (6, '2026-12-24 18:23:06.142269+00', 'address_index');
INSERT INTO public.motive_stored_c_replies VALUES (261921644287623168, 1, 0, 261921643964661760, '{"_tag":"Success","value":"{\"type\":\"Started\",\"seq\":1}"}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921644505726976, 2, 0, 261921644275040256, '{"_tag":"Success","value":null}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921644598001664, 3, 0, 261921644379897857, '{"_tag":"Success","value":"{\"type\":\"Started\",\"seq\":1}"}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921644761579520, 4, 0, 261921644589613056, '{"_tag":"Success","value":null}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921644874825728, 5, 0, 261921644673499136, '{"_tag":"Success","value":"{\"type\":\"Started\",\"seq\":1}"}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921644996460544, 6, 0, 261921644862242816, '{"_tag":"Success","value":null}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921645172621312, 7, 0, 261921645004849152, '{"_tag":"Success","value":"{\"type\":\"Step\",\"meta\":{\"instanceId\":\"told\",\"seq\":2,\"receivedAt\":1798136586451,\"messageId\":\"58e8f2cb-106c-449f-bc51-aa217702a238\"},\"committed\":true,\"outcome\":\"Handled\",\"family\":[],\"microsteps\":0,\"trace\":[]}"}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921645365559296, 8, 0, 261921645155844096, '{"_tag":"Success","value":null}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921645545914368, 9, 0, 261921645256507392, '{"_tag":"Success","value":"{\"type\":\"Step\",\"meta\":{\"instanceId\":\"told\",\"seq\":3,\"receivedAt\":1798136586543,\"messageId\":\"2b9e75ca-c7a4-44cc-b6e8-8e88598fc23e\"},\"committed\":true,\"outcome\":\"Handled\",\"family\":[],\"microsteps\":1,\"trace\":[{\"index\":1,\"trigger\":\"w:0:Done:\",\"exits\":[],\"entries\":[],\"winners\":[{\"source\":2,\"position\":1}]}]}"}', NULL, false);
INSERT INTO public.motive_stored_c_replies VALUES (261921645680132096, 10, 0, 261921645277478912, '{"_tag":"Success","value":null}', NULL, false);
INSERT INTO public.motive_stored_c_storage VALUES (1, 'motive_stored');
INSERT INTO public.motive_stored_cluster VALUES (1, 'motive_stored_c');
INSERT INTO public.motive_stored_duties VALUES ('9d1cf3cc71a41aa971ec12ee5be1ec545d125557247462bc81b4a2ecc5b2819f', 'House', 'sending', 1, 0, 'Activity', 'Boot', '["Ref/v1","House","sending","mount:state:House%2fUpstairs.Front/Activity/Press",null,1,1,0,"GBrBTqo2dfQpCZ9Zb2f/"]', NULL, '{"kind":"Activity","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","ref":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"GBrBTqo2dfQpCZ9Zb2f/\"]","attempt":1,"meta":{"instanceId":"sending","seq":1,"receivedAt":1798136586229,"messageId":"bb33989d-7618-4890-9114-0206e2b59054"}}', NULL, 'delivering', 1, 1, NULL);
INSERT INTO public.motive_stored_duties VALUES ('dc2f6d53f8f8d0e4a6a55a7323e169b0eeb3d6e67df4bc6a65f03aea6e1f9dfd', 'House', 'telling', 1, 0, 'Activity', 'Boot', '["Ref/v1","House","telling","mount:state:House%2fUpstairs.Front/Activity/Press",null,1,1,0,"VF3Mp8KXHxqMNXObVitf"]', NULL, '{"kind":"Activity","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","ref":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"VF3Mp8KXHxqMNXObVitf\"]","attempt":1,"meta":{"instanceId":"telling","seq":1,"receivedAt":1798136586317,"messageId":"58b69e15-8312-43a1-9805-8f3492dc57ab"}}', NULL, 'delivering', 1, 1, NULL);
INSERT INTO public.motive_stored_duties VALUES ('["Settlement/v1","House","told",2,0,"nBlwxRVpIzR6TwL0GiE3"]', 'House', 'told', 2, 0, 'Emit', 'Step', 'Upstairs/Front/Heard', 'emit/Upstairs/Front/Heard', '{"kind":"Emit","address":"Upstairs/Front/Heard","event":{"_tag":"Heard"},"origin":{"state":2,"phase":"activity","microstep":0},"provenance":{"_tag":"ExternalAdmission","admissionId":"58e8f2cb-106c-449f-bc51-aa217702a238"}}', NULL, 'delivering', 1, 1, NULL);
INSERT INTO public.motive_stored_heads VALUES ('House', 'sending', 1, 1, 'GBrBTqo2dfQpCZ9Zb2f/', 'running', '006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4', '{"version":1,"providers":{},"status":"Running","states":{"state:House/":{"_tag":"House"},"state:House/Upstairs":{"_tag":"Upstairs"},"state:House/Upstairs.Front":{"_tag":"Front","rings":0}},"history":{},"work":{"mount:state:House%2fUpstairs.Front/Activity/Press":{"token":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"GBrBTqo2dfQpCZ9Zb2f/\"]","single":{"revision":1,"microstep":1,"ordinal":0,"ref":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"GBrBTqo2dfQpCZ9Zb2f/\"]","attempt":1,"status":"Running","delivery":{"ref":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"GBrBTqo2dfQpCZ9Zb2f/\"]","epoch":1,"attempt":1,"delivery":1,"through":0,"finished":false},"input":null}}},"ancestors":[],"depth":0,"delegations":{}}', 1798136586229, 'eb045d78d273107348b0300c01d29b7552d622abbc6faf81b3ec55359aa9950c', NULL, NULL, 0, NULL);
INSERT INTO public.motive_stored_heads VALUES ('House', 'telling', 1, 1, 'VF3Mp8KXHxqMNXObVitf', 'running', '006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4', '{"version":1,"providers":{},"status":"Running","states":{"state:House/":{"_tag":"House"},"state:House/Upstairs":{"_tag":"Upstairs"},"state:House/Upstairs.Front":{"_tag":"Front","rings":0}},"history":{},"work":{"mount:state:House%2fUpstairs.Front/Activity/Press":{"token":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"VF3Mp8KXHxqMNXObVitf\"]","single":{"revision":1,"microstep":1,"ordinal":0,"ref":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"VF3Mp8KXHxqMNXObVitf\"]","attempt":1,"status":"Running","delivery":{"ref":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"VF3Mp8KXHxqMNXObVitf\"]","epoch":1,"attempt":1,"delivery":1,"through":0,"finished":false},"input":null}}},"ancestors":[],"depth":0,"delegations":{}}', 1798136586317, 'eb045d78d273107348b0300c01d29b7552d622abbc6faf81b3ec55359aa9950c', NULL, NULL, 0, NULL);
INSERT INTO public.motive_stored_heads VALUES ('House', 'told', 3, 1, 'nBlwxRVpIzR6TwL0GiE3', 'running', '006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4', '{"version":1,"providers":{},"status":"Running","states":{"state:House/":{"_tag":"House"},"state:House/Upstairs":{"_tag":"Upstairs"},"state:House/Upstairs.Front":{"_tag":"Front","rings":0}},"history":{},"work":{},"ancestors":[],"depth":0,"delegations":{}}', 1798136586543, 'eb045d78d273107348b0300c01d29b7552d622abbc6faf81b3ec55359aa9950c', NULL, NULL, 0, NULL);
INSERT INTO public.motive_stored_manifests VALUES ('006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4', '{"accepts":[],"emits":["Upstairs/Front/Heard"],"formatVersion":1,"lineage":null,"mounts":[{"definition":"Press","id":"mount:state:House%2fUpstairs.Front/Activity/Press","kind":"Activity","mode":"single","name":"Press","owner":"state:House/Upstairs.Front","resources":[],"retry":null,"retryVersion":null,"subscriptions":[]}],"name":"House","slots":[],"states":[{"fields":[],"id":"state:House/","initial":[],"kind":"Compound","parent":null,"path":""},{"fields":[],"id":"state:House/Upstairs","initial":[],"kind":"Compound","parent":"state:House/","path":"Upstairs"},{"fields":["rings"],"id":"state:House/Upstairs.Front","initial":[],"kind":"Atomic","parent":"state:House/Upstairs","path":"Upstairs.Front"}]}');
INSERT INTO public.motive_stored_provider_fences VALUES ('House', 'sending', 1, 'GBrBTqo2dfQpCZ9Zb2f/');
INSERT INTO public.motive_stored_provider_fences VALUES ('House', 'telling', 1, 'VF3Mp8KXHxqMNXObVitf');
INSERT INTO public.motive_stored_provider_fences VALUES ('House', 'told', 1, 'nBlwxRVpIzR6TwL0GiE3');
INSERT INTO public.motive_stored_steps VALUES ('House', 'sending', 1, 1798136586229, '{"_tag":"Start"}', '{"_tag":"ExternalAdmission","admissionId":"bb33989d-7618-4890-9114-0206e2b59054"}', '[{"index":1,"trigger":"boot","exits":[],"entries":[0,1,2],"winners":[]}]', '{"fields":[],"removed":[],"replaced":[],"changed":[]}', 'ce74e45d4fdddb0a');
INSERT INTO public.motive_stored_steps VALUES ('House', 'telling', 1, 1798136586317, '{"_tag":"Start"}', '{"_tag":"ExternalAdmission","admissionId":"58b69e15-8312-43a1-9805-8f3492dc57ab"}', '[{"index":1,"trigger":"boot","exits":[],"entries":[0,1,2],"winners":[]}]', '{"fields":[],"removed":[],"replaced":[],"changed":[]}', 'ce74e45d4fdddb0a');
INSERT INTO public.motive_stored_steps VALUES ('House', 'told', 1, 1798136586388, '{"_tag":"Start"}', '{"_tag":"ExternalAdmission","admissionId":"2cafbf42-40df-4b22-a8ac-a12b6388bfac"}', '[{"index":1,"trigger":"boot","exits":[],"entries":[0,1,2],"winners":[]}]', '{"fields":[],"removed":[],"replaced":[],"changed":[]}', 'ce74e45d4fdddb0a');
INSERT INTO public.motive_stored_steps VALUES ('House', 'told', 2, 1798136586451, '{"_tag":"ActivityEmit","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","packet":{"_tag":"Emit","ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"nBlwxRVpIzR6TwL0GiE3\"]","epoch":1,"attempt":1,"delivery":1,"through":0,"n":1}}', '{"_tag":"ExternalAdmission","admissionId":"58e8f2cb-106c-449f-bc51-aa217702a238"}', '[]', '{"fields":[{"path":["work","mount:state:House%2fUpstairs.Front/Activity/Press","single","delivery","through"],"value":0}],"removed":[],"replaced":[],"changed":[]}', 'ce74e45d4fdddb0a');
INSERT INTO public.motive_stored_steps VALUES ('House', 'told', 3, 1798136586543, '{"_tag":"Outcome","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","packet":{"_tag":"Finish","ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"nBlwxRVpIzR6TwL0GiE3\"]","epoch":1,"attempt":1,"delivery":1,"through":1}}', '{"_tag":"ExternalAdmission","admissionId":"2b9e75ca-c7a4-44cc-b6e8-8e88598fc23e"}', '[{"index":1,"trigger":"w:0:Done:","exits":[],"entries":[],"winners":[{"source":2,"position":1}]}]', '{"fields":[{"path":["work","mount:state:House%2fUpstairs.Front/Activity/Press"],"value":{"token":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"nBlwxRVpIzR6TwL0GiE3\"]","single":{"revision":1,"microstep":1,"ordinal":0,"ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"nBlwxRVpIzR6TwL0GiE3\"]","attempt":1,"status":"Running","delivery":{"ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"nBlwxRVpIzR6TwL0GiE3\"]","epoch":1,"attempt":1,"delivery":1,"through":1,"finished":false},"input":null}}}],"removed":[],"replaced":[],"changed":[]}', 'ce74e45d4fdddb0a');
INSERT INTO public.motive_stored_version VALUES (1297044481);
SELECT pg_catalog.setval('public.motive_stored_c_messages_rowid_seq', 12, true);
SELECT pg_catalog.setval('public.motive_stored_c_replies_rowid_seq', 10, true);
ALTER TABLE ONLY public.motive_stored_births
    ADD CONSTRAINT motive_stored_births_pkey PRIMARY KEY (child_chart, child_instance);
ALTER TABLE ONLY public.motive_stored_c_messages
    ADD CONSTRAINT motive_stored_c_messages_message_id_key UNIQUE (message_id);
ALTER TABLE ONLY public.motive_stored_c_messages
    ADD CONSTRAINT motive_stored_c_messages_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.motive_stored_c_migrations
    ADD CONSTRAINT motive_stored_c_migrations_pkey PRIMARY KEY (migration_id);
ALTER TABLE ONLY public.motive_stored_c_replies
    ADD CONSTRAINT motive_stored_c_replies_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.motive_stored_c_replies
    ADD CONSTRAINT motive_stored_c_replies_request_id_kind_key UNIQUE (request_id, kind);
ALTER TABLE ONLY public.motive_stored_c_replies
    ADD CONSTRAINT motive_stored_c_replies_request_id_sequence_key UNIQUE (request_id, sequence);
ALTER TABLE ONLY public.motive_stored_c_storage
    ADD CONSTRAINT motive_stored_c_storage_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.motive_stored_cluster
    ADD CONSTRAINT motive_stored_cluster_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.motive_stored_duties
    ADD CONSTRAINT motive_stored_duties_chart_name_instance_id_seq_action_inde_key UNIQUE (chart_name, instance_id, seq, action_index);
ALTER TABLE ONLY public.motive_stored_duties
    ADD CONSTRAINT motive_stored_duties_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.motive_stored_head_fields
    ADD CONSTRAINT motive_stored_head_fields_pkey PRIMARY KEY (chart_name, instance_id, digest);
ALTER TABLE ONLY public.motive_stored_heads
    ADD CONSTRAINT motive_stored_heads_pkey PRIMARY KEY (chart_name, instance_id);
ALTER TABLE ONLY public.motive_stored_manifests
    ADD CONSTRAINT motive_stored_manifests_pkey PRIMARY KEY (digest);
ALTER TABLE ONLY public.motive_stored_member_fields
    ADD CONSTRAINT motive_stored_member_fields_pkey PRIMARY KEY (chart_name, instance_id, mount_id, member_key, digest);
ALTER TABLE ONLY public.motive_stored_members
    ADD CONSTRAINT motive_stored_members_pkey PRIMARY KEY (chart_name, instance_id, mount_id, member_key);
ALTER TABLE ONLY public.motive_stored_migration_fences
    ADD CONSTRAINT motive_stored_migration_fences_pkey PRIMARY KEY (chart_name, instance_id);
ALTER TABLE ONLY public.motive_stored_migration_receipts
    ADD CONSTRAINT motive_stored_migration_receipts_pkey PRIMARY KEY (chart_name, instance_id, migration_id, source_seq);
ALTER TABLE ONLY public.motive_stored_ownership
    ADD CONSTRAINT motive_stored_ownership_pkey PRIMARY KEY (chart_name, instance_id);
ALTER TABLE ONLY public.motive_stored_park_dispositions
    ADD CONSTRAINT motive_stored_park_dispositions_pkey PRIMARY KEY (chart_name, instance_id, request_id);
ALTER TABLE ONLY public.motive_stored_park_duties
    ADD CONSTRAINT motive_stored_park_duties_pkey PRIMARY KEY (chart_name, instance_id, incident_id, duty_id);
ALTER TABLE ONLY public.motive_stored_park_incidents
    ADD CONSTRAINT motive_stored_park_incidents_pkey PRIMARY KEY (chart_name, instance_id, incident_id);
ALTER TABLE ONLY public.motive_stored_preparations
    ADD CONSTRAINT motive_stored_preparations_pkey PRIMARY KEY (run_id, provider_id, path_id);
ALTER TABLE ONLY public.motive_stored_provider_changes
    ADD CONSTRAINT motive_stored_provider_changes_pkey PRIMARY KEY (provider_id, revision);
ALTER TABLE ONLY public.motive_stored_provider_entries
    ADD CONSTRAINT motive_stored_provider_entries_pkey PRIMARY KEY (provider_id, grant_id);
ALTER TABLE ONLY public.motive_stored_provider_fences
    ADD CONSTRAINT motive_stored_provider_fences_pkey PRIMARY KEY (chart_name, instance_id);
ALTER TABLE ONLY public.motive_stored_provider_ledgers
    ADD CONSTRAINT motive_stored_provider_ledgers_pkey PRIMARY KEY (provider_id);
ALTER TABLE ONLY public.motive_stored_provider_obligations
    ADD CONSTRAINT motive_stored_provider_obligations_pkey PRIMARY KEY (provider_id, obligation_id);
ALTER TABLE ONLY public.motive_stored_publication_obligations
    ADD CONSTRAINT motive_stored_publication_obligations_pkey PRIMARY KEY (provider_id, obligation_id);
ALTER TABLE ONLY public.motive_stored_receipts
    ADD CONSTRAINT motive_stored_receipts_pkey PRIMARY KEY (chart_name, instance_id, address, receipt_key);
ALTER TABLE ONLY public.motive_stored_steps
    ADD CONSTRAINT motive_stored_steps_pkey PRIMARY KEY (chart_name, instance_id, seq);
ALTER TABLE ONLY public.motive_stored_version
    ADD CONSTRAINT motive_stored_version_pkey PRIMARY KEY (version);
CREATE INDEX motive_stored_by_batch ON public.motive_stored_duties USING btree (chart_name, instance_id, seq, next_deliver_at) WHERE (next_deliver_at IS NOT NULL);
CREATE INDEX motive_stored_by_parent ON public.motive_stored_births USING btree (parent_chart, parent_instance, child_chart, child_instance);
CREATE INDEX motive_stored_by_status ON public.motive_stored_heads USING btree (chart_name, status, updated_at, instance_id) INCLUDE (seq, incident_id);
CREATE INDEX motive_stored_c_messages_address_idx ON public.motive_stored_c_messages USING btree (entity_type, entity_id, tag);
CREATE INDEX motive_stored_c_messages_request_id_idx ON public.motive_stored_c_messages USING btree (request_id);
CREATE INDEX motive_stored_c_messages_retention_idx ON public.motive_stored_c_messages USING btree (entity_type, processed, last_reply_id);
CREATE INDEX motive_stored_c_messages_rowid_idx ON public.motive_stored_c_messages USING btree (rowid);
CREATE INDEX motive_stored_c_messages_shard_idx ON public.motive_stored_c_messages USING btree (shard_id, processed, last_read, deliver_at);
CREATE INDEX motive_stored_c_replies_request_lookup_idx ON public.motive_stored_c_replies USING btree (request_id, kind, acked);
CREATE INDEX motive_stored_c_scheduled ON public.motive_stored_c_messages USING btree (deliver_at, shard_id) WHERE ((processed = false) AND (deliver_at IS NOT NULL));
CREATE INDEX motive_stored_expiry ON public.motive_stored_provider_obligations USING btree (next_deliver_at, provider_id, obligation_id) WHERE (next_deliver_at IS NOT NULL);
CREATE INDEX motive_stored_fences_by_epoch ON public.motive_stored_migration_fences USING btree (migration_epoch, status);
CREATE INDEX motive_stored_fences_by_root ON public.motive_stored_migration_fences USING btree (root_chart, root_instance);
CREATE INDEX motive_stored_held ON public.motive_stored_duties USING btree (chart_name, instance_id, action_index) WHERE (source = 'Held'::text);
CREATE INDEX motive_stored_incident_order ON public.motive_stored_park_incidents USING btree (chart_name, instance_id, occurred_at, incident_id);
CREATE INDEX motive_stored_incident_tasks ON public.motive_stored_park_duties USING btree (chart_name, instance_id, incident_id, seq, action_index);
CREATE INDEX motive_stored_live_work ON public.motive_stored_duties USING btree (chart_name, instance_id, seq, action_index) WHERE (status = ANY (ARRAY['pending'::text, 'delivering'::text]));
CREATE INDEX motive_stored_members_by_key ON public.motive_stored_members USING btree (chart_name, instance_id, member_key);
CREATE INDEX motive_stored_migrations_by_epoch ON public.motive_stored_migration_receipts USING btree (migration_epoch);
CREATE INDEX motive_stored_migrations_by_target ON public.motive_stored_migration_receipts USING btree (chart_name, instance_id, target_seq);
CREATE INDEX motive_stored_ordered_work ON public.motive_stored_duties USING btree (chart_name, instance_id, lane, seq, action_index) WHERE (lane IS NOT NULL);
CREATE INDEX motive_stored_provider_book ON public.motive_stored_provider_ledgers USING btree (chart_name, instance_id, provider_id);
CREATE INDEX motive_stored_published ON public.motive_stored_preparations USING btree (obligation_id text_pattern_ops);
CREATE INDEX motive_stored_received ON public.motive_stored_preparations USING btree (provider_id);
CREATE INDEX motive_stored_retained ON public.motive_stored_receipts USING btree (expires_at, chart_name, instance_id) WHERE ((expires_at IS NOT NULL) AND (content_digest IS NOT NULL));
CREATE INDEX motive_stored_wake ON public.motive_stored_duties USING btree (next_deliver_at, chart_name, instance_id) WHERE (next_deliver_at IS NOT NULL);
