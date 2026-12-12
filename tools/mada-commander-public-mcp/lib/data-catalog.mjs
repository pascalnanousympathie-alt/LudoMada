const str=(maxLength,minLength=1)=>({type:"string",maxLength,minLength});
const num=(minimum,maximum)=>({type:"integer",minimum,maximum});
const file=str(240),session={sessionId:str(36,36)},source={...session,relativeFile:file};
export const dataOperations={
 db_session_start:["Create a private, temporary SQLite development database for the paired project. No external database connection.",{},"write"],
 db_migration_apply:["Apply a bounded local SQL migration transaction to an owned temporary SQLite database. No production or external database access.",source,"write"],
 db_query:["Run one bounded read-only SQL query from a workspace SQL file against an owned temporary SQLite database.",{...source,limit:num(1,50)}],
 db_table_list:["List user tables and views in an owned temporary SQLite database.",session],
 db_table_info:["Inspect columns and index names in one table of an owned temporary SQLite database.",{...session,tableName:str(80)}],
 db_query_plan:["Inspect a SQLite query plan for one read-only local SQL file in an owned temporary database.",source],
 db_export_csv:["Export bounded read-only query results from an owned temporary database to a new formula-safe workspace CSV.",{...source,destination:file,limit:num(1,100)},"write"],
 db_session_close:["Close and remove only the owned temporary SQLite development database.",session,"write"],
 workflow_start:["Validate a local JSON QA plan and create an owned in-memory workflow from allowlisted local inspection tools.",{relativeFile:file},"write"],
 workflow_step:["Execute the next allowlisted step in an owned workflow and record its actual assertion outcome.",session,"write"],
 workflow_run:["Execute up to three remaining local QA workflow steps, stopping on a failed assertion or handler.",{...session,maxSteps:num(1,3)},"write"],
 workflow_status:["Inspect progress and bounded evidence of an owned local workflow.",session],
 workflow_cancel:["Cancel future steps of an owned workflow between executions; no background process is started.",session,"write"],
 workflow_report:["Save an owned workflow's bounded evidence as a new verified workspace JSON report.",{...session,destination:file},"write"]
};
