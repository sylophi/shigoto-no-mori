PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE IF NOT EXISTS "effect_sql_migrations" (
  migration_id integer PRIMARY KEY NOT NULL,
  created_at datetime NOT NULL DEFAULT current_timestamp,
  name VARCHAR(255) NOT NULL
);
INSERT INTO effect_sql_migrations VALUES(1,'2026-12-05 19:38:08','tables');
INSERT INTO effect_sql_migrations VALUES(2,'2026-12-05 19:38:08','import_json');
INSERT INTO effect_sql_migrations VALUES(3,'2026-12-05 19:38:08','agent_sessions');
INSERT INTO effect_sql_migrations VALUES(4,'2026-12-05 19:38:08','changes');
INSERT INTO effect_sql_migrations VALUES(5,'2026-12-05 19:38:08','unshelved_at');
INSERT INTO effect_sql_migrations VALUES(6,'2026-12-05 19:38:08','terminals');
INSERT INTO effect_sql_migrations VALUES(7,'2026-12-05 19:38:08','wt_folder');
INSERT INTO effect_sql_migrations VALUES(8,'2026-12-05 19:38:08','running_scripts');
INSERT INTO effect_sql_migrations VALUES(9,'2026-12-05 19:38:08','mirror_agreements');
INSERT INTO effect_sql_migrations VALUES(10,'2026-12-05 19:38:08','mirror_history');
INSERT INTO effect_sql_migrations VALUES(12,'2026-12-05 19:38:08','v2_import');
INSERT INTO effect_sql_migrations VALUES(13,'2026-12-05 19:38:08','moving');
INSERT INTO effect_sql_migrations VALUES(14,'2026-12-05 19:38:08','wt_moves_watched');
INSERT INTO effect_sql_migrations VALUES(15,'2026-12-05 19:38:08','worktree_terminals');
INSERT INTO effect_sql_migrations VALUES(16,'2026-12-05 19:38:08','drop_mirror_invites');
INSERT INTO effect_sql_migrations VALUES(17,'2026-12-05 19:38:08','running_script_groups');
INSERT INTO effect_sql_migrations VALUES(18,'2026-12-05 19:38:08','wt_move_rescan');
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    position INTEGER NOT NULL UNIQUE
  ) STRICT;
INSERT INTO projects VALUES('02EF50A4-C411-48FD-8874-84D5BFCF77B0','repo','/repo',0);
CREATE TABLE project_order (
    path TEXT PRIMARY KEY,
    position INTEGER NOT NULL UNIQUE
  ) STRICT;
CREATE TABLE worktree_marks (
    worktree_id TEXT NOT NULL,
    mark TEXT NOT NULL CHECK (mark IN ('shelved', 'autoPull', 'agentWorking')),
    PRIMARY KEY (worktree_id, mark)
  ) STRICT;
INSERT INTO worktree_marks VALUES('507dcc43f78f','autoPull');
CREATE TABLE shelf_snapshots (
    worktree_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    head TEXT,
    changed INTEGER NOT NULL
  ) STRICT;
CREATE TABLE device (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    device_id TEXT NOT NULL
  ) STRICT;
CREATE TABLE shared_settings (
    key TEXT PRIMARY KEY,
    entry TEXT NOT NULL
  ) STRICT;
CREATE TABLE device_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;
INSERT INTO device_config VALUES('doubutsuNames','true');
INSERT INTO device_config VALUES('autoShelveDays','9');
CREATE TABLE project_config (
    project_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (project_id, key)
  ) STRICT;
INSERT INTO project_config VALUES('02EF50A4-C411-48FD-8874-84D5BFCF77B0','defaultBranch','"main"');
CREATE TABLE worktree_data (
    project_id TEXT NOT NULL,
    worktree_id TEXT NOT NULL,
    title TEXT,
    description TEXT,
    described_at INTEGER,
    ports TEXT,
    PRIMARY KEY (project_id, worktree_id)
  ) STRICT;
INSERT INTO worktree_data VALUES('02EF50A4-C411-48FD-8874-84D5BFCF77B0','d8d3afad1dd9','The fox','kept across the upgrade',1796499493981,NULL);
CREATE TABLE usage (
    log TEXT NOT NULL CHECK (log IN ('project', 'launcher', 'script')),
    scope TEXT NOT NULL,
    name TEXT NOT NULL,
    at INTEGER NOT NULL
  ) STRICT;
CREATE TABLE script_sort (
    project_id TEXT PRIMARY KEY,
    mode TEXT NOT NULL
  ) STRICT;
CREATE TABLE script_lists (
    project_id TEXT NOT NULL,
    list TEXT NOT NULL CHECK (list IN ('order', 'launchRow')),
    position INTEGER NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (project_id, list, position)
  ) STRICT;
CREATE TABLE icon_cache (
    project_path TEXT PRIMARY KEY,
    source_path TEXT,
    updated_at INTEGER NOT NULL
  ) STRICT;
CREATE TABLE clone_verified (
    source_id TEXT NOT NULL,
    path TEXT NOT NULL,
    record TEXT NOT NULL,
    PRIMARY KEY (source_id, path)
  ) STRICT;
INSERT INTO clone_verified VALUES('507dcc43f78f','README.md','45b983be36b73c0788dc9cbcb76cbb80fc7bb057 1796499488.419548296 1796499488.419548296 16777233 527962521 3');
CREATE TABLE agent_sessions (
    harness TEXT NOT NULL,
    session TEXT NOT NULL,
    worktree_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('working', 'waiting', 'idle')),
    at INTEGER NOT NULL,
    waits TEXT NOT NULL,
    title TEXT,
    tool TEXT,
    need TEXT,
    message TEXT,
    PRIMARY KEY (harness, session)
  ) STRICT;
CREATE TABLE changes (
    name TEXT PRIMARY KEY,
    version INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID;
INSERT INTO changes VALUES('agent_sessions',0);
INSERT INTO changes VALUES('device',0);
INSERT INTO changes VALUES('device_config',1);
INSERT INTO changes VALUES('project_config',1);
INSERT INTO changes VALUES('project_order',0);
INSERT INTO changes VALUES('projects',1);
INSERT INTO changes VALUES('script_lists',0);
INSERT INTO changes VALUES('script_sort',0);
INSERT INTO changes VALUES('shared_settings',0);
INSERT INTO changes VALUES('shelf_snapshots',0);
INSERT INTO changes VALUES('unshelved_at',0);
INSERT INTO changes VALUES('usage',0);
INSERT INTO changes VALUES('worktree_data',2);
INSERT INTO changes VALUES('worktree_marks',1);
INSERT INTO changes VALUES('wt_moves',1);
CREATE TABLE unshelved_at (
    worktree_id TEXT PRIMARY KEY,
    at INTEGER NOT NULL
  ) STRICT;
CREATE TABLE wt_moves (
    from_path TEXT PRIMARY KEY,
    to_path TEXT NOT NULL,
    project_id TEXT NOT NULL,
    moved INTEGER NOT NULL DEFAULT 0,
    error TEXT
  ) STRICT;
INSERT INTO wt_moves VALUES('/data/wt/repo/fox','/data/wt/repo/red-fox','02EF50A4-C411-48FD-8874-84D5BFCF77B0',1,NULL);
CREATE TABLE wt_move_scan (
    id INTEGER PRIMARY KEY CHECK (id = 1)
  ) STRICT;
INSERT INTO wt_move_scan VALUES(1);
CREATE TABLE running_scripts (
    run_id TEXT PRIMARY KEY,
    owner_pid INTEGER NOT NULL CHECK (owner_pid >= 2),
    pid INTEGER NOT NULL CHECK (pid >= 2),
    project_id TEXT NOT NULL,
    worktree_id TEXT NOT NULL,
    started_at INTEGER NOT NULL CHECK (started_at > 0),
    command TEXT NOT NULL
  , group_leader INTEGER NOT NULL DEFAULT 1
    CHECK (group_leader IN (0, 1))) STRICT;
CREATE TABLE mirror_agreements (
    session TEXT PRIMARY KEY,
    state TEXT NOT NULL
  ) STRICT;
CREATE TABLE mirror_history (
    worktree_id TEXT PRIMARY KEY,
    events TEXT NOT NULL
  ) STRICT;
CREATE TABLE v2_import (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    files TEXT NOT NULL
  ) STRICT;
INSERT INTO v2_import VALUES(1,'{}');
CREATE TABLE moving (
    from_path TEXT PRIMARY KEY,
    to_path TEXT NOT NULL,
    project_id TEXT NOT NULL,
    link TEXT NOT NULL,
    carried INTEGER NOT NULL DEFAULT 0,
    partial TEXT,
    pid INTEGER NOT NULL,
    started_at INTEGER NOT NULL
  ) STRICT;
CREATE TABLE IF NOT EXISTS "saved_terminals" (
    terminal_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    worktree_id TEXT NOT NULL,
    cwd TEXT NOT NULL,
    opened_at INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    history TEXT NOT NULL
  ) STRICT;
CREATE TRIGGER changes_projects_insert AFTER INSERT ON projects BEGIN UPDATE changes SET version = version + 1 WHERE name = 'projects'; END;
CREATE TRIGGER changes_projects_update AFTER UPDATE ON projects BEGIN UPDATE changes SET version = version + 1 WHERE name = 'projects'; END;
CREATE TRIGGER changes_projects_delete AFTER DELETE ON projects BEGIN UPDATE changes SET version = version + 1 WHERE name = 'projects'; END;
CREATE TRIGGER changes_project_order_insert AFTER INSERT ON project_order BEGIN UPDATE changes SET version = version + 1 WHERE name = 'project_order'; END;
CREATE TRIGGER changes_project_order_update AFTER UPDATE ON project_order BEGIN UPDATE changes SET version = version + 1 WHERE name = 'project_order'; END;
CREATE TRIGGER changes_project_order_delete AFTER DELETE ON project_order BEGIN UPDATE changes SET version = version + 1 WHERE name = 'project_order'; END;
CREATE TRIGGER changes_worktree_marks_insert AFTER INSERT ON worktree_marks BEGIN UPDATE changes SET version = version + 1 WHERE name = 'worktree_marks'; END;
CREATE TRIGGER changes_worktree_marks_update AFTER UPDATE ON worktree_marks BEGIN UPDATE changes SET version = version + 1 WHERE name = 'worktree_marks'; END;
CREATE TRIGGER changes_worktree_marks_delete AFTER DELETE ON worktree_marks BEGIN UPDATE changes SET version = version + 1 WHERE name = 'worktree_marks'; END;
CREATE TRIGGER changes_shelf_snapshots_insert AFTER INSERT ON shelf_snapshots BEGIN UPDATE changes SET version = version + 1 WHERE name = 'shelf_snapshots'; END;
CREATE TRIGGER changes_shelf_snapshots_update AFTER UPDATE ON shelf_snapshots BEGIN UPDATE changes SET version = version + 1 WHERE name = 'shelf_snapshots'; END;
CREATE TRIGGER changes_shelf_snapshots_delete AFTER DELETE ON shelf_snapshots BEGIN UPDATE changes SET version = version + 1 WHERE name = 'shelf_snapshots'; END;
CREATE TRIGGER changes_device_insert AFTER INSERT ON device BEGIN UPDATE changes SET version = version + 1 WHERE name = 'device'; END;
CREATE TRIGGER changes_device_update AFTER UPDATE ON device BEGIN UPDATE changes SET version = version + 1 WHERE name = 'device'; END;
CREATE TRIGGER changes_device_delete AFTER DELETE ON device BEGIN UPDATE changes SET version = version + 1 WHERE name = 'device'; END;
CREATE TRIGGER changes_shared_settings_insert AFTER INSERT ON shared_settings BEGIN UPDATE changes SET version = version + 1 WHERE name = 'shared_settings'; END;
CREATE TRIGGER changes_shared_settings_update AFTER UPDATE ON shared_settings BEGIN UPDATE changes SET version = version + 1 WHERE name = 'shared_settings'; END;
CREATE TRIGGER changes_shared_settings_delete AFTER DELETE ON shared_settings BEGIN UPDATE changes SET version = version + 1 WHERE name = 'shared_settings'; END;
CREATE TRIGGER changes_device_config_insert AFTER INSERT ON device_config BEGIN UPDATE changes SET version = version + 1 WHERE name = 'device_config'; END;
CREATE TRIGGER changes_device_config_update AFTER UPDATE ON device_config BEGIN UPDATE changes SET version = version + 1 WHERE name = 'device_config'; END;
CREATE TRIGGER changes_device_config_delete AFTER DELETE ON device_config BEGIN UPDATE changes SET version = version + 1 WHERE name = 'device_config'; END;
CREATE TRIGGER changes_project_config_insert AFTER INSERT ON project_config BEGIN UPDATE changes SET version = version + 1 WHERE name = 'project_config'; END;
CREATE TRIGGER changes_project_config_update AFTER UPDATE ON project_config BEGIN UPDATE changes SET version = version + 1 WHERE name = 'project_config'; END;
CREATE TRIGGER changes_project_config_delete AFTER DELETE ON project_config BEGIN UPDATE changes SET version = version + 1 WHERE name = 'project_config'; END;
CREATE TRIGGER changes_worktree_data_insert AFTER INSERT ON worktree_data BEGIN UPDATE changes SET version = version + 1 WHERE name = 'worktree_data'; END;
CREATE TRIGGER changes_worktree_data_update AFTER UPDATE ON worktree_data BEGIN UPDATE changes SET version = version + 1 WHERE name = 'worktree_data'; END;
CREATE TRIGGER changes_worktree_data_delete AFTER DELETE ON worktree_data BEGIN UPDATE changes SET version = version + 1 WHERE name = 'worktree_data'; END;
CREATE TRIGGER changes_usage_insert AFTER INSERT ON usage BEGIN UPDATE changes SET version = version + 1 WHERE name = 'usage'; END;
CREATE TRIGGER changes_usage_update AFTER UPDATE ON usage BEGIN UPDATE changes SET version = version + 1 WHERE name = 'usage'; END;
CREATE TRIGGER changes_usage_delete AFTER DELETE ON usage BEGIN UPDATE changes SET version = version + 1 WHERE name = 'usage'; END;
CREATE TRIGGER changes_script_sort_insert AFTER INSERT ON script_sort BEGIN UPDATE changes SET version = version + 1 WHERE name = 'script_sort'; END;
CREATE TRIGGER changes_script_sort_update AFTER UPDATE ON script_sort BEGIN UPDATE changes SET version = version + 1 WHERE name = 'script_sort'; END;
CREATE TRIGGER changes_script_sort_delete AFTER DELETE ON script_sort BEGIN UPDATE changes SET version = version + 1 WHERE name = 'script_sort'; END;
CREATE TRIGGER changes_script_lists_insert AFTER INSERT ON script_lists BEGIN UPDATE changes SET version = version + 1 WHERE name = 'script_lists'; END;
CREATE TRIGGER changes_script_lists_update AFTER UPDATE ON script_lists BEGIN UPDATE changes SET version = version + 1 WHERE name = 'script_lists'; END;
CREATE TRIGGER changes_script_lists_delete AFTER DELETE ON script_lists BEGIN UPDATE changes SET version = version + 1 WHERE name = 'script_lists'; END;
CREATE TRIGGER changes_agent_sessions_insert AFTER INSERT ON agent_sessions BEGIN UPDATE changes SET version = version + 1 WHERE name = 'agent_sessions'; END;
CREATE TRIGGER changes_agent_sessions_update AFTER UPDATE ON agent_sessions BEGIN UPDATE changes SET version = version + 1 WHERE name = 'agent_sessions'; END;
CREATE TRIGGER changes_agent_sessions_delete AFTER DELETE ON agent_sessions BEGIN UPDATE changes SET version = version + 1 WHERE name = 'agent_sessions'; END;
CREATE TRIGGER changes_unshelved_at_insert AFTER INSERT ON unshelved_at BEGIN UPDATE changes SET version = version + 1 WHERE name = 'unshelved_at'; END;
CREATE TRIGGER changes_unshelved_at_update AFTER UPDATE ON unshelved_at BEGIN UPDATE changes SET version = version + 1 WHERE name = 'unshelved_at'; END;
CREATE TRIGGER changes_unshelved_at_delete AFTER DELETE ON unshelved_at BEGIN UPDATE changes SET version = version + 1 WHERE name = 'unshelved_at'; END;
CREATE TRIGGER changes_wt_moves_insert AFTER INSERT ON wt_moves BEGIN UPDATE changes SET version = version + 1 WHERE name = 'wt_moves'; END;
CREATE TRIGGER changes_wt_moves_update AFTER UPDATE ON wt_moves BEGIN UPDATE changes SET version = version + 1 WHERE name = 'wt_moves'; END;
CREATE TRIGGER changes_wt_moves_delete AFTER DELETE ON wt_moves BEGIN UPDATE changes SET version = version + 1 WHERE name = 'wt_moves'; END;
CREATE INDEX usage_by_name ON usage (log, scope, name);
COMMIT;
