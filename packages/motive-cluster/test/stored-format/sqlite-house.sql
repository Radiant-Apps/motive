BEGIN TRANSACTION;
CREATE TABLE IF NOT EXISTS "motive_stored_namespace" (id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS "motive_stored_version" (version INTEGER PRIMARY KEY);
INSERT INTO motive_stored_version VALUES(1297044481);
CREATE TABLE IF NOT EXISTS "motive_stored_cluster" (id INTEGER PRIMARY KEY CHECK(id=1), prefix TEXT NOT NULL);
INSERT INTO motive_stored_cluster VALUES(1,'motive_stored_c');
CREATE TABLE IF NOT EXISTS "motive_stored_heads" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq>=0), epoch INTEGER NOT NULL CHECK(epoch>0),
    start_id TEXT NOT NULL, status TEXT NOT NULL, manifest_digest TEXT, head_json TEXT NOT NULL,
    updated_at DOUBLE PRECISION NOT NULL, birth_digest TEXT, incident_id TEXT, resolving TEXT, through INTEGER NOT NULL DEFAULT 0,
    fields_json TEXT, PRIMARY KEY(chart_name,instance_id));
INSERT INTO motive_stored_heads VALUES('House','sending',1,1,'XpiSisUcaPuELT9rPOc+','running','006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4','{"version":1,"providers":{},"status":"Running","states":{"state:House/":{"_tag":"House"},"state:House/Upstairs":{"_tag":"Upstairs"},"state:House/Upstairs.Front":{"_tag":"Front","rings":0}},"history":{},"work":{"mount:state:House%2fUpstairs.Front/Activity/Press":{"token":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"XpiSisUcaPuELT9rPOc+\"]","single":{"revision":1,"microstep":1,"ordinal":0,"ref":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"XpiSisUcaPuELT9rPOc+\"]","attempt":1,"status":"Running","delivery":{"ref":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"XpiSisUcaPuELT9rPOc+\"]","epoch":1,"attempt":1,"delivery":1,"through":0,"finished":false},"input":null}}},"ancestors":[],"depth":0,"delegations":{}}',1798136582694.0,'eb045d78d273107348b0300c01d29b7552d622abbc6faf81b3ec55359aa9950c',NULL,NULL,0,NULL);
INSERT INTO motive_stored_heads VALUES('House','telling',1,1,'dbmbDdyAdLLj/CkFMxps','running','006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4','{"version":1,"providers":{},"status":"Running","states":{"state:House/":{"_tag":"House"},"state:House/Upstairs":{"_tag":"Upstairs"},"state:House/Upstairs.Front":{"_tag":"Front","rings":0}},"history":{},"work":{"mount:state:House%2fUpstairs.Front/Activity/Press":{"token":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"dbmbDdyAdLLj/CkFMxps\"]","single":{"revision":1,"microstep":1,"ordinal":0,"ref":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"dbmbDdyAdLLj/CkFMxps\"]","attempt":1,"status":"Running","delivery":{"ref":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"dbmbDdyAdLLj/CkFMxps\"]","epoch":1,"attempt":1,"delivery":1,"through":0,"finished":false},"input":null}}},"ancestors":[],"depth":0,"delegations":{}}',1798136582714.0,'eb045d78d273107348b0300c01d29b7552d622abbc6faf81b3ec55359aa9950c',NULL,NULL,0,NULL);
INSERT INTO motive_stored_heads VALUES('House','told',3,1,'KJ/keqBfyByyojhqTnA9','running','006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4','{"version":1,"providers":{},"status":"Running","states":{"state:House/":{"_tag":"House"},"state:House/Upstairs":{"_tag":"Upstairs"},"state:House/Upstairs.Front":{"_tag":"Front","rings":0}},"history":{},"work":{},"ancestors":[],"depth":0,"delegations":{}}',1798136582740.0,'eb045d78d273107348b0300c01d29b7552d622abbc6faf81b3ec55359aa9950c',NULL,NULL,0,NULL);
CREATE TABLE IF NOT EXISTS "motive_stored_head_fields" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, digest TEXT NOT NULL, value_json TEXT NOT NULL, PRIMARY KEY(chart_name,instance_id,digest));
CREATE TABLE IF NOT EXISTS "motive_stored_manifests" (digest TEXT PRIMARY KEY, manifest_json TEXT NOT NULL);
INSERT INTO motive_stored_manifests VALUES('006fcf18015d6fdf0ab65125700b8cffa1f64bf368fb4239a32c130e18379bc4','{"accepts":[],"emits":["Upstairs/Front/Heard"],"formatVersion":1,"lineage":null,"mounts":[{"definition":"Press","id":"mount:state:House%2fUpstairs.Front/Activity/Press","kind":"Activity","mode":"single","name":"Press","owner":"state:House/Upstairs.Front","resources":[],"retry":null,"retryVersion":null,"subscriptions":[]}],"name":"House","slots":[],"states":[{"fields":[],"id":"state:House/","initial":[],"kind":"Compound","parent":null,"path":""},{"fields":[],"id":"state:House/Upstairs","initial":[],"kind":"Compound","parent":"state:House/","path":"Upstairs"},{"fields":["rings"],"id":"state:House/Upstairs.Front","initial":[],"kind":"Atomic","parent":"state:House/Upstairs","path":"Upstairs.Front"}]}');
CREATE TABLE IF NOT EXISTS "motive_stored_members" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, mount_id TEXT NOT NULL, member_key TEXT NOT NULL, member_json TEXT NOT NULL, fields_json TEXT, PRIMARY KEY(chart_name,instance_id,mount_id,member_key));
CREATE TABLE IF NOT EXISTS "motive_stored_member_fields" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, mount_id TEXT NOT NULL, member_key TEXT NOT NULL, digest TEXT NOT NULL, value_json TEXT NOT NULL, PRIMARY KEY(chart_name,instance_id,mount_id,member_key,digest));
CREATE TABLE IF NOT EXISTS "motive_stored_receipts" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, address TEXT NOT NULL, receipt_key TEXT NOT NULL, content_digest TEXT,
    position_seq INTEGER, expires_at DOUBLE PRECISION, PRIMARY KEY(chart_name,instance_id,address,receipt_key),
    CHECK((content_digest IS NULL) = (position_seq IS NULL)));
CREATE TABLE IF NOT EXISTS "motive_stored_births" (parent_chart TEXT NOT NULL, parent_instance TEXT NOT NULL, child_chart TEXT NOT NULL, child_instance TEXT NOT NULL,
    mount_id TEXT NOT NULL, member_key TEXT NOT NULL, generation TEXT NOT NULL, attempt INTEGER NOT NULL, delegations_json TEXT NOT NULL,
    input_json TEXT NOT NULL, ancestors_json TEXT NOT NULL, depth INTEGER NOT NULL, parent_seq INTEGER NOT NULL,
    PRIMARY KEY(child_chart,child_instance));
CREATE TABLE IF NOT EXISTS "motive_stored_ownership" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, generation TEXT NOT NULL, attempt INTEGER NOT NULL, open INTEGER NOT NULL, PRIMARY KEY(chart_name,instance_id));
CREATE TABLE IF NOT EXISTS "motive_stored_provider_ledgers" (provider_id TEXT PRIMARY KEY, chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, revision BIGINT NOT NULL, ledger_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS "motive_stored_provider_changes" (provider_id TEXT NOT NULL, revision BIGINT NOT NULL, undo_json TEXT NOT NULL, PRIMARY KEY(provider_id,revision));
CREATE TABLE IF NOT EXISTS "motive_stored_provider_entries" (provider_id TEXT NOT NULL, grant_id TEXT NOT NULL, entry_json TEXT NOT NULL, PRIMARY KEY(provider_id,grant_id));
CREATE TABLE IF NOT EXISTS "motive_stored_provider_obligations" (provider_id TEXT NOT NULL, obligation_id TEXT NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL,
    next_deliver_at DOUBLE PRECISION, PRIMARY KEY(provider_id,obligation_id));
CREATE TABLE IF NOT EXISTS "motive_stored_publication_obligations" (provider_id TEXT NOT NULL, obligation_id TEXT NOT NULL, payload_json TEXT NOT NULL,
    PRIMARY KEY(provider_id,obligation_id));
CREATE TABLE IF NOT EXISTS "motive_stored_preparations" (run_id TEXT NOT NULL, provider_id TEXT NOT NULL, path_id TEXT NOT NULL,
    disposition TEXT NOT NULL CHECK(disposition IN ('Preparing','Committed','Abandoning')), obligation_id TEXT,
    CHECK((disposition='Preparing')=(obligation_id IS NULL)), PRIMARY KEY(run_id,provider_id,path_id));
CREATE TABLE IF NOT EXISTS "motive_stored_provider_fences" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, epoch INTEGER NOT NULL CHECK(epoch>0), start_id TEXT NOT NULL, PRIMARY KEY(chart_name,instance_id));
INSERT INTO motive_stored_provider_fences VALUES('House','sending',1,'XpiSisUcaPuELT9rPOc+');
INSERT INTO motive_stored_provider_fences VALUES('House','telling',1,'dbmbDdyAdLLj/CkFMxps');
INSERT INTO motive_stored_provider_fences VALUES('House','told',1,'KJ/keqBfyByyojhqTnA9');
CREATE TABLE IF NOT EXISTS "motive_stored_duties" (id TEXT PRIMARY KEY, chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, seq INTEGER NOT NULL, action_index INTEGER NOT NULL, kind TEXT NOT NULL,
    source TEXT NOT NULL, destination TEXT NOT NULL, lane TEXT, payload_json TEXT NOT NULL, origin_json TEXT, status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, claim_epoch INTEGER, next_deliver_at DOUBLE PRECISION,
    UNIQUE(chart_name,instance_id,seq,action_index));
INSERT INTO motive_stored_duties VALUES('60d6151801702e9372b24bee123d6f7327fe648ac1184c7eea3cf436ee7cbbe5','House','sending',1,0,'Activity','Boot','["Ref/v1","House","sending","mount:state:House%2fUpstairs.Front/Activity/Press",null,1,1,0,"XpiSisUcaPuELT9rPOc+"]',NULL,'{"kind":"Activity","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","ref":"[\"Ref/v1\",\"House\",\"sending\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"XpiSisUcaPuELT9rPOc+\"]","attempt":1,"meta":{"instanceId":"sending","seq":1,"receivedAt":1798136582694,"messageId":"314304e1-c973-4095-a3d3-ffd7c76842db"}}',NULL,'delivering',1,1,NULL);
INSERT INTO motive_stored_duties VALUES('e26bb2dbfff778cf081db09f52e6123e39cae95bd461257ee0886ba2d733797f','House','telling',1,0,'Activity','Boot','["Ref/v1","House","telling","mount:state:House%2fUpstairs.Front/Activity/Press",null,1,1,0,"dbmbDdyAdLLj/CkFMxps"]',NULL,'{"kind":"Activity","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","ref":"[\"Ref/v1\",\"House\",\"telling\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"dbmbDdyAdLLj/CkFMxps\"]","attempt":1,"meta":{"instanceId":"telling","seq":1,"receivedAt":1798136582714,"messageId":"b5b7c7b2-005b-4974-8f79-e3a448617df9"}}',NULL,'delivering',1,1,NULL);
INSERT INTO motive_stored_duties VALUES('["Settlement/v1","House","told",2,0,"KJ/keqBfyByyojhqTnA9"]','House','told',2,0,'Emit','Step','Upstairs/Front/Heard','emit/Upstairs/Front/Heard','{"kind":"Emit","address":"Upstairs/Front/Heard","event":{"_tag":"Heard"},"origin":{"state":2,"phase":"activity","microstep":0},"provenance":{"_tag":"ExternalAdmission","admissionId":"5163034e-0ffe-4fd1-a8e9-0e592376b409"}}',NULL,'delivering',1,1,NULL);
CREATE TABLE IF NOT EXISTS "motive_stored_park_incidents" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, incident_id TEXT NOT NULL, seq INTEGER NOT NULL, occurred_at DOUBLE PRECISION NOT NULL,
    cause_json TEXT NOT NULL, PRIMARY KEY(chart_name,instance_id,incident_id));
CREATE TABLE IF NOT EXISTS "motive_stored_park_duties" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, incident_id TEXT NOT NULL, duty_id TEXT NOT NULL, seq INTEGER NOT NULL, action_index INTEGER NOT NULL,
    duty_json TEXT NOT NULL, PRIMARY KEY(chart_name,instance_id,incident_id,duty_id));
CREATE TABLE IF NOT EXISTS "motive_stored_park_dispositions" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, request_id TEXT NOT NULL, incident_id TEXT NOT NULL, command_json TEXT NOT NULL,
    disposition_json TEXT NOT NULL, PRIMARY KEY(chart_name,instance_id,request_id));
CREATE TABLE IF NOT EXISTS "motive_stored_steps" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, seq INTEGER NOT NULL, occurred_at DOUBLE PRECISION NOT NULL, event_json TEXT NOT NULL,
    provenance_json TEXT NOT NULL, trace_json TEXT NOT NULL, undo_json TEXT NOT NULL, rules TEXT, PRIMARY KEY(chart_name,instance_id,seq));
INSERT INTO motive_stored_steps VALUES('House','sending',1,1798136582694.0,'{"_tag":"Start"}','{"_tag":"ExternalAdmission","admissionId":"314304e1-c973-4095-a3d3-ffd7c76842db"}','[{"index":1,"trigger":"boot","exits":[],"entries":[0,1,2],"winners":[]}]','{"fields":[],"removed":[],"replaced":[],"changed":[]}','ce74e45d4fdddb0a');
INSERT INTO motive_stored_steps VALUES('House','telling',1,1798136582714.0,'{"_tag":"Start"}','{"_tag":"ExternalAdmission","admissionId":"b5b7c7b2-005b-4974-8f79-e3a448617df9"}','[{"index":1,"trigger":"boot","exits":[],"entries":[0,1,2],"winners":[]}]','{"fields":[],"removed":[],"replaced":[],"changed":[]}','ce74e45d4fdddb0a');
INSERT INTO motive_stored_steps VALUES('House','told',1,1798136582721.0,'{"_tag":"Start"}','{"_tag":"ExternalAdmission","admissionId":"8c52bfe6-49b5-42e7-920a-7f8aca709fd0"}','[{"index":1,"trigger":"boot","exits":[],"entries":[0,1,2],"winners":[]}]','{"fields":[],"removed":[],"replaced":[],"changed":[]}','ce74e45d4fdddb0a');
INSERT INTO motive_stored_steps VALUES('House','told',2,1798136582733.0,'{"_tag":"ActivityEmit","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","packet":{"_tag":"Emit","ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"KJ/keqBfyByyojhqTnA9\"]","epoch":1,"attempt":1,"delivery":1,"through":0,"n":1}}','{"_tag":"ExternalAdmission","admissionId":"5163034e-0ffe-4fd1-a8e9-0e592376b409"}','[]','{"fields":[{"path":["work","mount:state:House%2fUpstairs.Front/Activity/Press","single","delivery","through"],"value":0}],"removed":[],"replaced":[],"changed":[]}','ce74e45d4fdddb0a');
INSERT INTO motive_stored_steps VALUES('House','told',3,1798136582740.0,'{"_tag":"Outcome","mountId":"mount:state:House%2fUpstairs.Front/Activity/Press","packet":{"_tag":"Finish","ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"KJ/keqBfyByyojhqTnA9\"]","epoch":1,"attempt":1,"delivery":1,"through":1}}','{"_tag":"ExternalAdmission","admissionId":"db3280c8-ca72-43f8-b32b-770e5e0e7bf6"}','[{"index":1,"trigger":"w:0:Done:","exits":[],"entries":[],"winners":[{"source":2,"position":1}]}]','{"fields":[{"path":["work","mount:state:House%2fUpstairs.Front/Activity/Press"],"value":{"token":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"KJ/keqBfyByyojhqTnA9\"]","single":{"revision":1,"microstep":1,"ordinal":0,"ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"KJ/keqBfyByyojhqTnA9\"]","attempt":1,"status":"Running","delivery":{"ref":"[\"Ref/v1\",\"House\",\"told\",\"mount:state:House%2fUpstairs.Front/Activity/Press\",null,1,1,0,\"KJ/keqBfyByyojhqTnA9\"]","epoch":1,"attempt":1,"delivery":1,"through":1,"finished":false},"input":null}}}],"removed":[],"replaced":[],"changed":[]}','ce74e45d4fdddb0a');
CREATE TABLE IF NOT EXISTS "motive_stored_migration_fences" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, migration_epoch TEXT NOT NULL, root_chart TEXT NOT NULL, root_instance TEXT NOT NULL,
    migration_id TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('open','closed')),
    created_at DOUBLE PRECISION NOT NULL, updated_at DOUBLE PRECISION NOT NULL, PRIMARY KEY(chart_name,instance_id));
CREATE TABLE IF NOT EXISTS "motive_stored_migration_receipts" (chart_name TEXT NOT NULL, instance_id TEXT NOT NULL, migration_id TEXT NOT NULL, source_seq INTEGER NOT NULL CHECK(source_seq>0),
    target_seq INTEGER NOT NULL CHECK(target_seq=source_seq+1), migration_epoch TEXT NOT NULL,
    committed_at DOUBLE PRECISION NOT NULL, PRIMARY KEY(chart_name,instance_id,migration_id,source_seq));
CREATE TABLE IF NOT EXISTS "motive_stored_c_namespace" (id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS "motive_stored_c_storage" (id INTEGER PRIMARY KEY CHECK(id=1), prefix TEXT NOT NULL);
INSERT INTO motive_stored_c_storage VALUES(1,'motive_stored');
CREATE TABLE IF NOT EXISTS "motive_stored_c_migrations" (
  migration_id integer PRIMARY KEY NOT NULL,
  created_at datetime NOT NULL DEFAULT current_timestamp,
  name VARCHAR(255) NOT NULL
);
INSERT INTO motive_stored_c_migrations VALUES(1,'2026-12-24 18:23:02','create_tables');
INSERT INTO motive_stored_c_migrations VALUES(2,'2026-12-24 18:23:02','entity_type_size');
INSERT INTO motive_stored_c_migrations VALUES(3,'2026-12-24 18:23:02','pg_messages_rowid_index');
INSERT INTO motive_stored_c_migrations VALUES(4,'2026-12-24 18:23:02','mssql_lookup_indexes');
INSERT INTO motive_stored_c_migrations VALUES(5,'2026-12-24 18:23:02','retention_index');
INSERT INTO motive_stored_c_migrations VALUES(6,'2026-12-24 18:23:02','address_index');
CREATE TABLE IF NOT EXISTS "motive_stored_c_messages" (
              id INTEGER PRIMARY KEY,
              message_id TEXT,
              shard_id TEXT NOT NULL,
              entity_type TEXT NOT NULL,
              entity_id TEXT NOT NULL,
              kind INTEGER NOT NULL,
              tag TEXT,
              payload TEXT,
              headers TEXT,
              trace_id TEXT,
              span_id TEXT,
              sampled BOOLEAN,
              processed BOOLEAN NOT NULL DEFAULT FALSE,
              request_id INTEGER NOT NULL,
              reply_id INTEGER,
              last_reply_id INTEGER,
              last_read TEXT,
              deliver_at INTEGER,
              UNIQUE (message_id)
            );
INSERT INTO motive_stored_c_messages VALUES(261921629251043328,NULL,'default:8','Statechart/House','sending',0,'Apply','{"id":"314304e1-c973-4095-a3d3-ffd7c76842db","body":"{\"kind\":\"Start\"}"}','{}','6ceb8e414d30085f884419309baf7541','63ddcf2c17b66a2b',1,1,261921629251043328,NULL,261921629334929409,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629334929408,NULL,'default:8','Statechart/House','sending',0,'Perform','{}','{}','6ceb8e414d30085f884419309baf7541','d97e1b14cf10b215',1,1,261921629334929408,NULL,261921629372678144,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629351706624,NULL,'default:13','Statechart/House','telling',0,'Apply','{"id":"b5b7c7b2-005b-4974-8f79-e3a448617df9","body":"{\"kind\":\"Start\"}"}','{}','9cd655306000eb6b94ab23ddcfd00337','d501c54d730db8cc',1,1,261921629351706624,NULL,261921629393649664,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629389455360,NULL,'default:13','Statechart/House','telling',0,'Perform','{}','{}','9cd655306000eb6b94ab23ddcfd00337','29e49718c5fcbfe2',1,1,261921629389455360,NULL,261921629406232576,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629397843969,NULL,'default:7','Statechart/House','told',0,'Apply','{"id":"8c52bfe6-49b5-42e7-920a-7f8aca709fd0","body":"{\"kind\":\"Start\"}"}','{}','a26dc6129e027b82b2cf351142e15e5b','70be2c41d80b18ab',1,1,261921629397843969,NULL,261921629418815489,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629418815488,NULL,'default:7','Statechart/House','told',0,'Perform','{}','{}','a26dc6129e027b82b2cf351142e15e5b','24334665e25f4944',1,1,261921629418815488,NULL,261921629431398400,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629448175616,NULL,'default:8','Statechart/House','sending',0,'Apply','{"id":"6e352b55-d83c-4e9c-be72-66d9f80de131","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"sending\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"XpiSisUcaPuELT9rPOc+\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"_tag\":\"Send\",\"n\":1}},\"address\":\"Ring/\",\"event\":{\"_tag\":\"Ring\"}},\"claim\":{\"id\":\"60d6151801702e9372b24bee123d6f7327fe648ac1184c7eea3cf436ee7cbbe5\",\"epoch\":1,\"attempt\":1}}"}','{}','6ceb8e414d30085f884419309baf7541','cb8dfb5b60ae790e',1,0,261921629448175616,NULL,NULL,NULL,NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629452369920,NULL,'default:13','Statechart/House','telling',0,'Apply','{"id":"1c1d45bd-9c8a-4ce9-866b-af26f4ec96fe","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"_tag\":\"Emit\",\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"telling\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"dbmbDdyAdLLj/CkFMxps\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"through\":0,\"n\":1}},\"address\":\"Heard/\",\"event\":{\"_tag\":\"Heard\"}},\"claim\":{\"id\":\"e26bb2dbfff778cf081db09f52e6123e39cae95bd461257ee0886ba2d733797f\",\"epoch\":1,\"attempt\":1}}"}','{}','9cd655306000eb6b94ab23ddcfd00337','ac3631aef6eb4359',1,0,261921629452369920,NULL,NULL,NULL,NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629456564224,NULL,'default:7','Statechart/House','told',0,'Apply','{"id":"5163034e-0ffe-4fd1-a8e9-0e592376b409","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"_tag\":\"Emit\",\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"told\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"KJ/keqBfyByyojhqTnA9\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"through\":0,\"n\":1}},\"address\":\"Heard/\",\"event\":{\"_tag\":\"Heard\"}},\"claim\":{\"id\":\"a10a8dfac7d7588d6375a76dffd2af840ba28a6c4702c4b962ad458d237c0ee9\",\"epoch\":1,\"attempt\":1}}"}','{}','a26dc6129e027b82b2cf351142e15e5b','c5e99af676ad03c9',1,1,261921629456564224,NULL,261921629473341440,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629469147136,NULL,'default:7','Statechart/House','told',0,'Perform','{}','{}','a26dc6129e027b82b2cf351142e15e5b','7d038095dd2d304e',1,1,261921629469147136,NULL,261921629490118656,'2026-12-24 18:23:02',NULL);
INSERT INTO motive_stored_c_messages VALUES(261921629481730048,NULL,'default:7','Statechart/House','told',0,'Apply','{"id":"db3280c8-ca72-43f8-b32b-770e5e0e7bf6","body":"{\"kind\":\"Packet\",\"message\":{\"header\":{\"mountId\":\"mount:state:House%2fUpstairs.Front/Activity/Press\",\"packet\":{\"_tag\":\"Finish\",\"ref\":\"[\\\"Ref/v1\\\",\\\"House\\\",\\\"told\\\",\\\"mount:state:House%2fUpstairs.Front/Activity/Press\\\",null,1,1,0,\\\"KJ/keqBfyByyojhqTnA9\\\"]\",\"epoch\":1,\"attempt\":1,\"delivery\":1,\"through\":1}},\"exit\":{\"_tag\":\"Success\",\"value\":null}},\"claim\":{\"id\":\"a10a8dfac7d7588d6375a76dffd2af840ba28a6c4702c4b962ad458d237c0ee9\",\"epoch\":1,\"attempt\":1}}"}','{}','a26dc6129e027b82b2cf351142e15e5b','8a7330345583ca91',1,1,261921629481730048,NULL,261921629502701568,'2026-12-24 18:23:02',NULL);
CREATE TABLE IF NOT EXISTS "motive_stored_c_replies" (
              id INTEGER PRIMARY KEY,
              kind INTEGER,
              request_id INTEGER NOT NULL,
              payload TEXT NOT NULL,
              sequence INTEGER,
              acked BOOLEAN NOT NULL DEFAULT FALSE,
              UNIQUE (request_id, kind),
              UNIQUE (request_id, sequence)
            );
INSERT INTO motive_stored_c_replies VALUES(261921629334929409,0,261921629251043328,'{"_tag":"Success","value":"{\"type\":\"Started\",\"seq\":1}"}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629372678144,0,261921629334929408,'{"_tag":"Success","value":null}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629393649664,0,261921629351706624,'{"_tag":"Success","value":"{\"type\":\"Started\",\"seq\":1}"}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629406232576,0,261921629389455360,'{"_tag":"Success","value":null}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629418815489,0,261921629397843969,'{"_tag":"Success","value":"{\"type\":\"Started\",\"seq\":1}"}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629431398400,0,261921629418815488,'{"_tag":"Success","value":null}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629473341440,0,261921629456564224,'{"_tag":"Success","value":"{\"type\":\"Step\",\"meta\":{\"instanceId\":\"told\",\"seq\":2,\"receivedAt\":1798136582733,\"messageId\":\"5163034e-0ffe-4fd1-a8e9-0e592376b409\"},\"committed\":true,\"outcome\":\"Handled\",\"family\":[],\"microsteps\":0,\"trace\":[]}"}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629490118656,0,261921629469147136,'{"_tag":"Success","value":null}',NULL,0);
INSERT INTO motive_stored_c_replies VALUES(261921629502701568,0,261921629481730048,'{"_tag":"Success","value":"{\"type\":\"Step\",\"meta\":{\"instanceId\":\"told\",\"seq\":3,\"receivedAt\":1798136582740,\"messageId\":\"db3280c8-ca72-43f8-b32b-770e5e0e7bf6\"},\"committed\":true,\"outcome\":\"Handled\",\"family\":[],\"microsteps\":1,\"trace\":[{\"index\":1,\"trigger\":\"w:0:Done:\",\"exits\":[],\"entries\":[],\"winners\":[{\"source\":2,\"position\":1}]}]}"}',NULL,0);
CREATE INDEX "motive_stored_by_status" ON "motive_stored_heads"(chart_name,status,updated_at,instance_id);
CREATE INDEX "motive_stored_by_parent" ON "motive_stored_births"(parent_chart,parent_instance,child_chart,child_instance);
CREATE INDEX "motive_stored_live_work" ON "motive_stored_duties"(chart_name,instance_id,seq,action_index) WHERE status IN ('pending','delivering');
CREATE INDEX "motive_stored_ordered_work" ON "motive_stored_duties"(chart_name,instance_id,lane,seq,action_index) WHERE lane IS NOT NULL;
CREATE INDEX "motive_stored_held" ON "motive_stored_duties"(chart_name,instance_id,action_index) WHERE source='Held';
CREATE INDEX "motive_stored_by_batch" ON "motive_stored_duties"(chart_name,instance_id,seq,next_deliver_at) WHERE next_deliver_at IS NOT NULL;
CREATE INDEX "motive_stored_wake" ON "motive_stored_duties"(next_deliver_at,chart_name,instance_id) WHERE next_deliver_at IS NOT NULL;
CREATE INDEX "motive_stored_expiry" ON "motive_stored_provider_obligations"(next_deliver_at,provider_id,obligation_id) WHERE next_deliver_at IS NOT NULL;
CREATE INDEX "motive_stored_retained" ON "motive_stored_receipts"(expires_at,chart_name,instance_id) WHERE expires_at IS NOT NULL AND content_digest IS NOT NULL;
CREATE INDEX "motive_stored_provider_book" ON "motive_stored_provider_ledgers"(chart_name,instance_id,provider_id);
CREATE INDEX "motive_stored_received" ON "motive_stored_preparations"(provider_id);
CREATE INDEX "motive_stored_published" ON "motive_stored_preparations"(obligation_id);
CREATE INDEX "motive_stored_incident_order" ON "motive_stored_park_incidents"(chart_name,instance_id,occurred_at,incident_id);
CREATE INDEX "motive_stored_incident_tasks" ON "motive_stored_park_duties"(chart_name,instance_id,incident_id,seq,action_index);
CREATE INDEX "motive_stored_members_by_key" ON "motive_stored_members"(chart_name,instance_id,member_key);
CREATE INDEX "motive_stored_fences_by_epoch" ON "motive_stored_migration_fences"(migration_epoch,status);
CREATE INDEX "motive_stored_fences_by_root" ON "motive_stored_migration_fences"(root_chart,root_instance);
CREATE INDEX "motive_stored_migrations_by_epoch" ON "motive_stored_migration_receipts"(migration_epoch);
CREATE INDEX "motive_stored_migrations_by_target" ON "motive_stored_migration_receipts"(chart_name,instance_id,target_seq);
CREATE INDEX "motive_stored_c_messages_shard_idx"
              ON "motive_stored_c_messages" (shard_id, processed, last_read, deliver_at)
            ;
CREATE INDEX "motive_stored_c_messages_request_id_idx"
              ON "motive_stored_c_messages" (request_id)
            ;
CREATE INDEX "motive_stored_c_replies_request_lookup_idx"
            ON "motive_stored_c_replies" (request_id, kind, acked);
CREATE INDEX "motive_stored_c_messages_retention_idx" ON "motive_stored_c_messages" (entity_type, processed, last_reply_id);
CREATE INDEX "motive_stored_c_messages_address_idx" ON "motive_stored_c_messages" (entity_type, entity_id, tag);
CREATE INDEX "motive_stored_c_scheduled" ON "motive_stored_c_messages"(deliver_at,shard_id)
      WHERE processed=false AND deliver_at IS NOT NULL;
COMMIT;
