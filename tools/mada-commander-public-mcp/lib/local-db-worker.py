"""Fixed local SQLite worker. Only a private scratch database is accepted."""
import json
import math
import re
import sqlite3
import sys
import time

READ = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_RECURSIVE}
WRITE = READ | {
    sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE,
    sqlite3.SQLITE_CREATE_TABLE, sqlite3.SQLITE_CREATE_INDEX,
    sqlite3.SQLITE_DROP_TABLE, sqlite3.SQLITE_DROP_INDEX,
    sqlite3.SQLITE_CREATE_VIEW, sqlite3.SQLITE_DROP_VIEW,
    sqlite3.SQLITE_ALTER_TABLE, sqlite3.SQLITE_REINDEX,
}
FUNCTIONS = set("""
    count sum total avg min max abs round lower upper length substr substring
    replace trim ltrim rtrim coalesce ifnull nullif typeof hex unhex unicode char
    instr like glob quote printf format date time datetime julianday strftime
    unixepoch json json_array json_object json_extract json_valid json_type
    json_array_length json_quote iif concat concat_ws changes last_insert_rowid
    sqlite_rename_table sqlite_rename_column sqlite_rename_test sqlite_rename_quotefix
    sqlite_drop_column
""".split())


def authorizer(write):
    allowed = WRITE if write else READ

    def check(code, first, second, database, trigger):
        if code == sqlite3.SQLITE_FUNCTION:
            return sqlite3.SQLITE_OK if (second or "").lower() in FUNCTIONS else sqlite3.SQLITE_DENY
        if code not in allowed or (database and database not in ("main", "temp")):
            return sqlite3.SQLITE_DENY
        # No user-defined triggers, attached DBs, extension loading, or virtual tables.
        if trigger:
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    return check


def split_sql(sql):
    statements, start = [], 0
    for m in re.finditer(";", sql):
        end = m.end()
        if sqlite3.complete_statement(sql[start:end]):
            part = sql[start:end].strip()
            if part:
                statements.append(part)
            start = end
            if len(statements) > 40:
                raise ValueError("statement limit")
    tail = sql[start:].strip()
    if tail:
        statements.append(tail)
    if not statements or len(statements) > 40:
        raise ValueError("statement limit")
    return statements


def cell(value):
    if isinstance(value, bytes):
        return {"blobBytes": len(value)}
    if isinstance(value, str):
        return value[:300]
    if isinstance(value, int) and abs(value) > 9007199254740991:
        return str(value)
    if isinstance(value, float) and not math.isfinite(value):
        return None
    return value


def result_rows(cursor, limit):
    if cursor.description is None or len(cursor.description) > 30:
        raise ValueError("query columns outside limits")
    columns = [str(row[0])[:160] for row in cursor.description]
    rows = cursor.fetchmany(limit + 1)
    return {
        "columns": columns, "rows": [[cell(value) for value in row] for row in rows[:limit]],
        "truncated": len(rows) > limit,
    }


def main(request, db):
    operation = request["operation"]
    conn = sqlite3.connect(db, timeout=1.0, isolation_level=None)
    deadline = time.monotonic() + 6.0
    steps = 0

    def progress():
        nonlocal steps
        steps += 1000
        return int(steps > 3000000 or time.monotonic() > deadline)

    try:
        try:
            conn.enable_load_extension(False)
        except (AttributeError, sqlite3.Error):
            pass
        conn.execute("PRAGMA trusted_schema=OFF")
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA recursive_triggers=OFF")
        conn.execute("PRAGMA journal_mode=DELETE")
        conn.execute("PRAGMA temp_store=MEMORY")
        conn.execute("PRAGMA max_page_count=8192")
        for name, value in (
            ("SQLITE_LIMIT_LENGTH", 1048576), ("SQLITE_LIMIT_SQL_LENGTH", 128000),
            ("SQLITE_LIMIT_COLUMN", 100), ("SQLITE_LIMIT_COMPOUND_SELECT", 20),
            ("SQLITE_LIMIT_ATTACHED", 0), ("SQLITE_LIMIT_VARIABLE_NUMBER", 100),
            ("SQLITE_LIMIT_EXPR_DEPTH", 100), ("SQLITE_LIMIT_TRIGGER_DEPTH", 0),
        ):
            conn.setlimit(getattr(sqlite3, name), value)
        conn.set_progress_handler(progress, 1000)
        if operation == "start":
            return {"engine": "SQLite", "version": sqlite3.sqlite_version}
        if operation == "apply":
            statements = split_sql(request["sql"])
            before = conn.total_changes
            conn.execute("BEGIN IMMEDIATE")
            try:
                conn.set_authorizer(authorizer(True))
                for statement in statements:
                    cur = conn.execute(statement)
                    cur.close()
                conn.set_authorizer(None)
                conn.commit()
            except BaseException:
                conn.set_authorizer(None)
                conn.rollback()
                raise
            return {"applied": True, "statements": len(statements), "changes": conn.total_changes - before}
        if operation in ("query", "plan"):
            conn.execute("PRAGMA query_only=ON")
            conn.set_authorizer(authorizer(False))
            sql = request["sql"]
            if operation == "plan":
                sql = "EXPLAIN QUERY PLAN " + sql
            return result_rows(conn.execute(sql), request.get("limit", 50))
        if operation == "tables":
            cur = conn.execute("SELECT name,type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT 101")
            rows = cur.fetchall()
            return {"tables": [{"name": r[0], "type": r[1]} for r in rows[:100]], "truncated": len(rows) > 100}
        if operation == "table_info":
            name = request["tableName"]
            if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,79}", name):
                raise ValueError("invalid table")
            if not conn.execute("SELECT 1 FROM sqlite_schema WHERE name=? AND type IN ('table','view')", (name,)).fetchone():
                raise ValueError("missing table")
            columns = conn.execute('SELECT cid,name,type,"notnull",dflt_value,pk FROM pragma_table_info(?)', (name,)).fetchall()
            indexes = conn.execute('SELECT seq,name,"unique",origin,partial FROM pragma_index_list(?)', (name,)).fetchall()
            return {
                "tableName": name,
                "columns": [{"name": r[1], "type": r[2], "notNull": bool(r[3]), "primaryKey": bool(r[5]), "hasDefault": r[4] is not None} for r in columns[:100]],
                "indexes": [{"name": r[1], "unique": bool(r[2])} for r in indexes[:100]],
                "truncated": len(columns) > 100 or len(indexes) > 100,
            }
        raise ValueError("unknown operation")
    finally:
        conn.close()


try:
    raw = sys.stdin.read(300001)
    if len(raw) > 300000:
        raise ValueError("input limit")
    data = main(json.loads(raw), sys.argv[1])
    print(json.dumps({"ok": True, "result": data}, ensure_ascii=True, allow_nan=False))
except sqlite3.Error as e:
    # Do not forward SQL snippets, file paths, or values from SQLite errors.
    print(json.dumps({"ok": False, "error": getattr(e, "sqlite_errorname", "SQLITE_ERROR")}))
except (ValueError, KeyError, TypeError):
    print(json.dumps({"ok": False, "error": "INVALID_SQLITE_REQUEST"}))
